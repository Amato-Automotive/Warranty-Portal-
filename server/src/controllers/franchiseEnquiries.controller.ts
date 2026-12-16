import { Request, Response } from 'express';
import { v4 as uuidv4 } from 'uuid';
import db from '../config/database.js';
import { AuthRequest } from '../middleware/auth.js';
import { ActivityLogService } from '../services/activity-log.service.js';
import { WhatsAppService } from '../services/whatsapp.service.js';
import { isContextEnabled } from '../services/notificationSettings.service.js';
import { readApplication, readAssessment, readStatus, STATUS_LABEL, type FormFiles } from '../services/franchiseApplication.js';
import { alertAsm, createManualEnquiry, formSender, phoneForMessage, setHeadOfficeContact, readManualLead, runFranchiseSync, setSyncEnabled, syncState } from '../services/franchiseEnquiries.service.js';

/**
 * Franchise enquiries (1 Dec 2026): head office sees them all; the ASM sees
 * the ones given to them (never the head-office-only older leads); the
 * applicant fills the application on a link the ASM sends on WhatsApp.
 */

const FORM_BASE = (process.env.FRONTEND_URL || 'https://warranty2.autoformindia.co.in').replace(/\/(login.*)?$/, '');
const formLink = (token: string) => `${FORM_BASE}/franchise-form/${token}`;

const parse = <T>(v: unknown, fallback: T): T => {
    if (v == null) return fallback;
    if (typeof v === 'string') { try { return JSON.parse(v) as T; } catch { return fallback; } }
    return v as T;
};

const LIST_COLS = `e.id, e.enquiry_no, e.source, e.ext_id, e.name, e.mobile, e.email, e.state, e.city, e.pincode, e.location, e.store_name, e.store_area, e.category,
    e.site_status, e.received_at, e.asm_id, e.asm_by, e.admin_only, e.status, e.filled_by, e.filled_at, e.form_sent_at, e.updated_at,
    a.name AS asm_name, JSON_UNQUOTE(JSON_EXTRACT(e.application, '$.brand')) AS applied_brand`;

const card = (r: any) => ({
    id: String(r.id), enquiry_no: r.enquiry_no, source: r.source, name: r.name, mobile: r.mobile, email: r.email, state: r.state ?? null, city: r.city ?? null, pincode: r.pincode, location: r.location,
    store_name: r.store_name, store_area: r.store_area, category: r.category, site_status: r.site_status, received_at: r.received_at,
    asm_id: r.asm_id ?? null, asm_name: r.asm_name ?? null, asm_by: r.asm_by ?? null, admin_only: Boolean(r.admin_only),
    status: r.status, applied_brand: r.applied_brand && r.applied_brand !== 'null' ? r.applied_brand : null, filled_by: r.filled_by ?? null, filled_at: r.filled_at ?? null, form_sent_at: r.form_sent_at ?? null, updated_at: r.updated_at,
});

async function load(id: string) {
    const [[r]]: any = await db.execute(
        `SELECT ${LIST_COLS}, e.application, e.assessment, e.history, e.filled_by_name, e.form_token, e.form_sent_by
           FROM franchise_enquiries e LEFT JOIN asms a ON a.id = e.asm_id WHERE e.id = ?`, [id]);
    return r ?? null;
}

const detail = (r: any, opts: { link?: boolean } = {}) => ({
    ...card(r),
    application: parse(r.application, null), assessment: parse(r.assessment, null), history: parse<any[]>(r.history, []),
    filled_by_name: r.filled_by_name ?? null, form_sent_by: r.form_sent_by ?? null,
    form_link: opts.link && r.form_token ? formLink(r.form_token) : null,
});

async function addHistory(id: string, entry: Record<string, unknown>) {
    const [[r]]: any = await db.execute('SELECT history FROM franchise_enquiries WHERE id = ?', [id]);
    const list = parse<any[]>(r?.history, []);
    list.push({ at: new Date().toISOString(), ...entry });
    await db.execute('UPDATE franchise_enquiries SET history = ? WHERE id = ?', [JSON.stringify(list.slice(-200)), id]);
}

/** Statuses an ASM may set only with a note. */
const NEEDS_NOTE = new Set(['approved', 'closed']);

const who = (req: AuthRequest, asmName?: string | null) => req.user?.role === 'asm' ? `${asmName || (req.user as any)?.name || 'ASM'} (ASM)` : `Head office${(req.user as any)?.name ? ` · ${(req.user as any).name}` : ''}`;

const logAction = (req: AuthRequest, actionType: string, r: any, details: Record<string, unknown> = {}) =>
    ActivityLogService.log({
        adminId: req.user!.id, adminName: (req.user as any)?.name, adminEmail: (req.user as any)?.email,
        actionType, targetType: 'FRANCHISE_ENQUIRY', targetId: String(r.id), targetName: r.enquiry_no ?? undefined,
        details, ipAddress: req.ip || req.socket?.remoteAddress,
    }).catch(() => {});

async function myAsm(req: AuthRequest): Promise<{ id: string; name: string } | null> {
    const [[a]]: any = await db.execute('SELECT id, name FROM asms WHERE profile_id = ? LIMIT 1', [req.user!.id]);
    return a ? { id: String(a.id), name: a.name } : null;
}

/** An enquiry this ASM may work: given to them, and not a head-office-only lead. */
async function asmEnquiry(req: AuthRequest, res: Response) {
    const asm = await myAsm(req);
    if (!asm) { res.status(403).json({ success: false, error: 'Your ASM account was not found' }); return null; }
    const r = await load(String(req.params.id));
    if (!r || String(r.asm_id ?? '') !== asm.id || r.admin_only) { res.status(404).json({ success: false, error: 'Enquiry not found' }); return null; }
    return { asm, r };
}

/** Status and note, from the admin or the ASM. */
async function applyUpdate(req: AuthRequest, res: Response, r: any, by: string) {
    const status = req.body?.status != null ? readStatus(req.body.status) : null;
    if (req.body?.status != null && !status) return res.status(400).json({ success: false, error: 'Unknown status' });
    const note = String(req.body?.note ?? '').trim().slice(0, 1000);
    if (status && status !== r.status) {
        await db.execute('UPDATE franchise_enquiries SET status = ? WHERE id = ?', [status, r.id]);
        await addHistory(r.id, { what: 'status', from: r.status, to: status, by });
    }
    if (note) await addHistory(r.id, { what: 'note', note, by });
    if (status && status !== r.status) logAction(req, 'FRANCHISE_ENQUIRY_STATUS', r, { from: r.status, to: status });
    return res.json({ success: true, enquiry: detail(await load(r.id), { link: true }) });
}

/** The form's token, made on first ask. */
async function tokenFor(r: any): Promise<string> {
    if (!r.form_token) await db.execute('UPDATE franchise_enquiries SET form_token = ? WHERE id = ? AND form_token IS NULL', [uuidv4(), r.id]);
    const [[t]]: any = await db.execute('SELECT form_token FROM franchise_enquiries WHERE id = ?', [r.id]);
    return t.form_token as string;
}

/** The application link to the applicant on WhatsApp, in the name of the enquiry's ASM with the ASM's number, or head office's where there is no ASM. */
async function sendForm(req: AuthRequest, res: Response, r: any, by: string) {
    if (!r.mobile || String(r.mobile).length !== 10) return res.status(400).json({ success: false, error: 'This enquiry has no 10-digit mobile number' });
    if (r.filled_at) return res.status(400).json({ success: false, error: 'The application is already filled' });
    const from = await formSender(r.asm_id ?? null);
    if (!from) return res.status(400).json({ success: false, error: 'This enquiry has no ASM, and the message gives the applicant a name and number. Add the head office contact at the top of Franchise Enquiries, or give the enquiry to an ASM.' });
    if (!from.phone) return res.status(400).json({ success: false, error: `${from.name} has no 10-digit mobile number in the portal, and the message gives it to the applicant. Add it under ASMs, or copy the link and share it yourself.` });
    if (!(await isContextEnabled('franchise_application_form'))) {
        return res.status(400).json({ success: false, error: 'The WhatsApp form message is switched off. Head office turns it on in WhatsApp Settings once the template is approved; meanwhile copy the link and share it yourself.' });
    }
    const token = await tokenFor(r);
    const ok = await WhatsAppService.sendFranchiseApplicationForm(r.mobile, String(r.name || 'there').trim(), from.name, from.phone, token, String(r.id));
    if (!ok) return res.status(502).json({ success: false, error: 'WhatsApp did not take the message. Try again, or copy the link and share it yourself.' });
    await db.execute(
        `UPDATE franchise_enquiries SET form_sent_at = NOW(), form_sent_by = ?, status = IF(status IN ('new', 'contacted'), 'form_sent', status) WHERE id = ?`, [by, r.id]);
    await addHistory(r.id, { what: 'form_sent', by });
    logAction(req, 'FRANCHISE_FORM_SENT', r);
    return res.json({ success: true, enquiry: detail(await load(r.id), { link: true }) });
}

/** An enquiry added by hand: { mobile, name, state, city, email?, pincode?, store_name?, category? }. A number already here answers 409 with that enquiry's id. */
async function addManual(req: AuthRequest, res: Response, opts: { by: string; asm?: { id: string; name: string } | null; byPlace?: boolean; mine?: string }) {
    const lead = readManualLead(req.body ?? {});
    if ('errors' in lead) return res.status(400).json({ success: false, error: lead.errors.join('. ') });
    const made = await createManualEnquiry(lead.value, opts);
    if (made.existing) {
        const had = await load(made.id);
        const yours = !opts.mine || (String(had?.asm_id ?? '') === opts.mine && !had?.admin_only);
        return res.status(409).json({
            success: false, existing_id: yours ? made.id : null,
            error: yours ? `This number already has an enquiry (${had?.enquiry_no ?? made.id})` : 'This number already has an enquiry with another area manager. Ask head office.',
        });
    }
    const r = await load(made.id);
    logAction(req, 'FRANCHISE_ENQUIRY_ADDED', r, { asm: made.asm?.name ?? null });
    /* Head office adding it for an ASM: the ASM hears of it (when that message is switched on). */
    if (made.asm && !opts.mine) await alertAsm(made.id).catch(err => console.error('[Franchise enquiries] ASM alert failed:', err?.message));
    return res.json({ success: true, enquiry: detail(await load(made.id), { link: true }) });
}

/** The files a form brought: their public URLs by field. */
function filesOf(req: Request): FormFiles {
    const f = (req as any).files as Record<string, any[]> | undefined;
    return {
        gst_certificate: f?.gst_certificate?.[0]?.path ?? null,
        view_photo: f?.view_photo?.[0]?.path ?? null,
        store_images: (f?.store_images ?? []).map(x => x.path),
    };
}

/** Body fields sent as JSON in one multipart field, or as plain fields. */
const bodyOf = (req: Request, key: string) => {
    const raw = (req.body ?? {})[key];
    return typeof raw === 'string' ? parse<any>(raw, {}) : raw ?? req.body ?? {};
};

export class FranchiseEnquiriesController {
    /* ---------------- Head office ---------------- */

    /**
     * GET /api/franchise-enquiries/admin — every enquiry, newest first, with
     * its application and assessment for head office's filters, columns and
     * Excel export (16 Dec 2026). Not the form token: the link stays behind
     * its own button.
     */
    static async adminList(_req: AuthRequest, res: Response) {
        try {
            const [rows]: any = await db.query(
                `SELECT ${LIST_COLS}, e.application, e.assessment, e.filled_by_name, e.form_sent_by
                   FROM franchise_enquiries e LEFT JOIN asms a ON a.id = e.asm_id ORDER BY COALESCE(e.received_at, e.created_at) DESC, e.id DESC`);
            const [asms]: any = await db.query('SELECT id, name, is_active FROM asms ORDER BY name');
            res.json({ success: true, enquiries: rows.map((r: any) => ({
                ...card(r), application: parse(r.application, null), assessment: parse(r.assessment, null),
                filled_by_name: r.filled_by_name ?? null, form_sent_by: r.form_sent_by ?? null,
            })), asms: asms.map((a: any) => ({ id: String(a.id), name: a.name, active: Boolean(a.is_active) })), sync: await syncState() });
        } catch (e) { console.error('[Franchise enquiries] list:', e); res.status(500).json({ success: false, error: 'Could not load the enquiries' }); }
    }

    /** GET /api/franchise-enquiries/admin/:id */
    static async adminGet(req: AuthRequest, res: Response) {
        try {
            const r = await load(String(req.params.id));
            if (!r) return res.status(404).json({ success: false, error: 'Enquiry not found' });
            res.json({ success: true, enquiry: detail(r, { link: true }) });
        } catch (e) { console.error('[Franchise enquiries] get:', e); res.status(500).json({ success: false, error: 'Could not load the enquiry' }); }
    }

    /** PUT /api/franchise-enquiries/admin/:id — { asm_id?, status?, note? }. An ASM given by hand also opens a head-office-only lead to them. */
    static async adminUpdate(req: AuthRequest, res: Response) {
        try {
            const r = await load(String(req.params.id));
            if (!r) return res.status(404).json({ success: false, error: 'Enquiry not found' });
            const by = who(req);
            if (req.body && 'asm_id' in req.body) {
                const asmId = req.body.asm_id ? String(req.body.asm_id) : null;
                if (asmId !== (r.asm_id ?? null)) {
                    let asmName: string | null = null;
                    if (asmId) {
                        const [[a]]: any = await db.execute('SELECT id, name FROM asms WHERE id = ?', [asmId]);
                        if (!a) return res.status(400).json({ success: false, error: 'ASM not found' });
                        asmName = a.name;
                    }
                    await db.execute('UPDATE franchise_enquiries SET asm_id = ?, asm_by = ?, admin_only = ? WHERE id = ?', [asmId, asmId ? 'admin' : null, asmId ? 0 : r.admin_only, r.id]);
                    await addHistory(r.id, { what: 'asm', asm: asmName, from_asm: r.asm_name ?? null, by });
                    logAction(req, 'FRANCHISE_ENQUIRY_ASM', r, { from: r.asm_name ?? null, to: asmName });
                    /* The ASM it is given to hears of it on WhatsApp (when that message is switched on). */
                    if (asmId) await alertAsm(String(r.id)).catch(err => console.error('[Franchise enquiries] ASM alert failed:', err?.message));
                }
            }
            return applyUpdate(req, res, await load(r.id), by);
        } catch (e) { console.error('[Franchise enquiries] update:', e); res.status(500).json({ success: false, error: 'Could not save' }); }
    }

    /** POST /api/franchise-enquiries/admin — an enquiry added by hand; asm_id picks the ASM, else the state's. */
    static async adminCreate(req: AuthRequest, res: Response) {
        try {
            let asm: { id: string; name: string } | null = null;
            if (req.body?.asm_id) {
                const [[a]]: any = await db.execute('SELECT id, name FROM asms WHERE id = ?', [String(req.body.asm_id)]);
                if (!a) return res.status(400).json({ success: false, error: 'ASM not found' });
                asm = { id: String(a.id), name: a.name };
            }
            return await addManual(req, res, { by: who(req), asm, byPlace: !asm });
        } catch (e) { console.error('[Franchise enquiries] add:', e); res.status(500).json({ success: false, error: 'Could not add the enquiry' }); }
    }

    /** POST /api/franchise-enquiries/admin/:id/link */
    static async adminLink(req: AuthRequest, res: Response) {
        try {
            const r = await load(String(req.params.id));
            if (!r) return res.status(404).json({ success: false, error: 'Enquiry not found' });
            res.json({ success: true, link: formLink(await tokenFor(r)) });
        } catch (e) { console.error('[Franchise enquiries] admin link:', e); res.status(500).json({ success: false, error: 'Could not make the link' }); }
    }

    /** POST /api/franchise-enquiries/admin/:id/send-form — in the name of the enquiry's ASM, or head office. */
    static async adminSendForm(req: AuthRequest, res: Response) {
        try {
            const r = await load(String(req.params.id));
            if (!r) return res.status(404).json({ success: false, error: 'Enquiry not found' });
            return await sendForm(req, res, r, who(req));
        } catch (e) { console.error('[Franchise enquiries] admin send form:', e); res.status(500).json({ success: false, error: 'Could not send the form' }); }
    }

    /** GET /api/franchise-enquiries/admin/sync */
    static async syncInfo(_req: AuthRequest, res: Response) {
        try { res.json({ success: true, sync: await syncState() }); }
        catch (e) { console.error('[Franchise enquiries] sync info:', e); res.status(500).json({ success: false, error: 'Could not load the sync' }); }
    }

    /** POST /api/franchise-enquiries/admin/sync/preview — what a run would bring in; writes nothing. */
    static async syncPreview(_req: AuthRequest, res: Response) {
        try { res.json({ success: true, preview: await runFranchiseSync({ dryRun: true }) }); }
        catch (e: any) { res.status(502).json({ success: false, error: e?.message ?? 'Could not reach the website' }); }
    }

    /** POST /api/franchise-enquiries/admin/sync — { on: boolean }. Switching on runs it once at once. */
    static async syncSwitch(req: AuthRequest, res: Response) {
        try {
            const on = req.body?.on === true;
            await setSyncEnabled(on);
            ActivityLogService.log({ adminId: req.user!.id, adminName: (req.user as any)?.name, actionType: on ? 'FRANCHISE_SYNC_ON' : 'FRANCHISE_SYNC_OFF', details: {} }).catch(() => {});
            const result = on ? await runFranchiseSync().catch((e: any) => ({ error: e?.message })) : null;
            res.json({ success: true, result, sync: await syncState() });
        } catch (e) { console.error('[Franchise enquiries] sync switch:', e); res.status(500).json({ success: false, error: 'Could not change it' }); }
    }

    /** PUT /api/franchise-enquiries/admin/contact — { name, phone }: who the form message names when a state has no ASM. Both empty removes it. */
    static async setContact(req: AuthRequest, res: Response) {
        try {
            const name = String(req.body?.name ?? '').replace(/\s+/g, ' ').trim().slice(0, 80);
            const phone = String(req.body?.phone ?? '').replace(/\D/g, '').slice(-10);
            if (name || phone) {
                if (!name) return res.status(400).json({ success: false, error: 'Enter the name' });
                if (!/^[6-9]\d{9}$/.test(phone)) return res.status(400).json({ success: false, error: 'Enter a 10-digit mobile number' });
            }
            await setHeadOfficeContact(name ? { name, phone } : null);
            ActivityLogService.log({ adminId: req.user!.id, adminName: (req.user as any)?.name, actionType: 'FRANCHISE_CONTACT_CHANGED', details: { name: name || null } }).catch(() => {});
            res.json({ success: true, sync: await syncState() });
        } catch (e) { console.error('[Franchise enquiries] contact:', e); res.status(500).json({ success: false, error: 'Could not save the contact' }); }
    }

    /** POST /api/franchise-enquiries/admin/sync/run — now, when it is on. */
    static async syncNow(_req: AuthRequest, res: Response) {
        try {
            if (!(await syncState()).enabled) return res.status(400).json({ success: false, error: 'The website sync is off' });
            res.json({ success: true, result: await runFranchiseSync(), sync: await syncState() });
        } catch (e: any) { res.status(502).json({ success: false, error: e?.message ?? 'Could not reach the website' }); }
    }

    /* ---------------- The ASM ---------------- */

    /** GET /api/asm-portal/franchise-enquiries — the ASM's own, newest first. */
    static async asmList(req: AuthRequest, res: Response) {
        try {
            const asm = await myAsm(req);
            if (!asm) return res.status(403).json({ success: false, error: 'Your ASM account was not found' });
            const [rows]: any = await db.execute(
                `SELECT ${LIST_COLS} FROM franchise_enquiries e LEFT JOIN asms a ON a.id = e.asm_id
                  WHERE e.asm_id = ? AND e.admin_only = 0 ORDER BY COALESCE(e.received_at, e.created_at) DESC, e.id DESC`, [asm.id]);
            res.json({ success: true, enquiries: rows.map(card) });
        } catch (e) { console.error('[Franchise enquiries] asm list:', e); res.status(500).json({ success: false, error: 'Could not load the enquiries' }); }
    }

    /** POST /api/asm-portal/franchise-enquiries — an enquiry the ASM adds by hand; it is theirs. */
    static async asmCreate(req: AuthRequest, res: Response) {
        try {
            const asm = await myAsm(req);
            if (!asm) return res.status(403).json({ success: false, error: 'Your ASM account was not found' });
            return await addManual(req, res, { by: who(req, asm.name), asm, mine: asm.id });
        } catch (e) { console.error('[Franchise enquiries] asm add:', e); res.status(500).json({ success: false, error: 'Could not add the enquiry' }); }
    }

    /** GET /api/asm-portal/franchise-enquiries/:id */
    static async asmGet(req: AuthRequest, res: Response) {
        try {
            const got = await asmEnquiry(req, res);
            if (got) res.json({ success: true, enquiry: detail(got.r, { link: true }) });
        } catch (e) { console.error('[Franchise enquiries] asm get:', e); res.status(500).json({ success: false, error: 'Could not load the enquiry' }); }
    }

    /** PUT /api/asm-portal/franchise-enquiries/:id — { status?, note? } */
    static async asmUpdate(req: AuthRequest, res: Response) {
        try {
            const got = await asmEnquiry(req, res);
            if (!got) return;
            /* An ASM approving or closing an enquiry says why (16 Dec 2026); the note goes in its history. */
            const to = req.body?.status != null ? readStatus(req.body.status) : null;
            if (to && NEEDS_NOTE.has(to) && to !== got.r.status && !String(req.body?.note ?? '').trim()) {
                return res.status(400).json({ success: false, error: `Add a note saying why it is ${STATUS_LABEL[to]?.toLowerCase() ?? to}` });
            }
            return applyUpdate(req, res, got.r, who(req, got.asm.name));
        } catch (e) { console.error('[Franchise enquiries] asm update:', e); res.status(500).json({ success: false, error: 'Could not save' }); }
    }

    /** POST /api/asm-portal/franchise-enquiries/:id/link — the form link, made on first ask, to share by hand. */
    static async asmLink(req: AuthRequest, res: Response) {
        try {
            const got = await asmEnquiry(req, res);
            if (!got) return;
            res.json({ success: true, link: formLink(await tokenFor(got.r)) });
        } catch (e) { console.error('[Franchise enquiries] link:', e); res.status(500).json({ success: false, error: 'Could not make the link' }); }
    }

    /** POST /api/asm-portal/franchise-enquiries/:id/send-form — the application link to the applicant on WhatsApp. */
    static async asmSendForm(req: AuthRequest, res: Response) {
        try {
            const got = await asmEnquiry(req, res);
            if (!got) return;
            return await sendForm(req, res, got.r, who(req, got.asm.name));
        } catch (e) { console.error('[Franchise enquiries] send form:', e); res.status(500).json({ success: false, error: 'Could not send the form' }); }
    }

    /**
     * POST /api/asm-portal/franchise-enquiries/:id/form — the ASM fills the application for the applicant,
     * with the assessment (multipart: `application`, `assessment` as JSON, and the files).
     */
    static async asmFill(req: AuthRequest, res: Response) {
        try {
            const got = await asmEnquiry(req, res);
            if (!got) return;
            const app = readApplication(bodyOf(req, 'application'), filesOf(req));
            if ('errors' in app) return res.status(400).json({ success: false, error: app.errors.join('. ') });
            const ass = readAssessment(bodyOf(req, 'assessment'));
            if ('errors' in ass) return res.status(400).json({ success: false, error: ass.errors.join('. ') });
            const by = who(req, got.asm.name);
            await db.execute(
                `UPDATE franchise_enquiries SET application = ?, assessment = ?, filled_by = 'asm', filled_by_name = ?, filled_at = NOW(),
                        status = IF(status IN ('new', 'contacted', 'form_sent'), 'form_filled', status) WHERE id = ?`,
                [JSON.stringify(app.value), JSON.stringify(ass.value), got.asm.name, got.r.id]);
            await addHistory(got.r.id, { what: got.r.filled_at ? 'form_edited' : 'form_filled', by });
            logAction(req, 'FRANCHISE_FORM_FILLED_BY_ASM', got.r);
            res.json({ success: true, enquiry: detail(await load(got.r.id), { link: true }) });
        } catch (e) { console.error('[Franchise enquiries] asm fill:', e); res.status(500).json({ success: false, error: 'Could not save the form' }); }
    }

    /** PUT /api/asm-portal/franchise-enquiries/:id/assessment — the ASM's own part, e.g. after the applicant filled theirs. */
    static async asmAssess(req: AuthRequest, res: Response) {
        try {
            const got = await asmEnquiry(req, res);
            if (!got) return;
            const ass = readAssessment(req.body ?? {});
            if ('errors' in ass) return res.status(400).json({ success: false, error: ass.errors.join('. ') });
            await db.execute('UPDATE franchise_enquiries SET assessment = ? WHERE id = ?', [JSON.stringify(ass.value), got.r.id]);
            await addHistory(got.r.id, { what: 'assessment', by: who(req, got.asm.name) });
            res.json({ success: true, enquiry: detail(await load(got.r.id), { link: true }) });
        } catch (e) { console.error('[Franchise enquiries] assess:', e); res.status(500).json({ success: false, error: 'Could not save the assessment' }); }
    }

    /* ---------------- The applicant (public link) ---------------- */

    /** GET /api/public/franchise-form/:token — what the form opens with. */
    static async publicGet(req: Request, res: Response) {
        try {
            const token = String(req.params.token ?? '');
            if (!/^[0-9a-f-]{36}$/i.test(token)) return res.status(404).json({ success: false, error: 'This link is not valid' });
            const [[r]]: any = await db.execute(
                `SELECT e.name, e.mobile, e.email, e.pincode, e.location, e.store_name, e.store_area, e.filled_at, a.name AS asm_name
                   FROM franchise_enquiries e LEFT JOIN asms a ON a.id = e.asm_id WHERE e.form_token = ?`, [token]);
            if (!r) return res.status(404).json({ success: false, error: 'This link is not valid' });
            const m = String(r.mobile ?? '');
            res.json({
                success: true, submitted: Boolean(r.filled_at),
                prefill: { client_name: r.name ?? '', email: r.email ?? '', pincode: r.pincode ?? '', store_name: r.store_name ?? '', shop_size_sqft: String(r.store_area ?? '').replace(/[^\d.]/g, '') },
                mobile: m.length === 10 ? `${m.slice(0, 2)}xxxxxx${m.slice(-2)}` : null, asm_name: r.asm_name ?? null,
            });
        } catch (e) { console.error('[Franchise enquiries] public get:', e); res.status(500).json({ success: false, error: 'Could not open the form' }); }
    }

    /** POST /api/public/franchise-form/:token — the applicant's answers (multipart: `application` as JSON, and the files). Once only. */
    static async publicSubmit(req: Request, res: Response) {
        try {
            const token = String(req.params.token ?? '');
            const [[r]]: any = /^[0-9a-f-]{36}$/i.test(token) ? await db.execute('SELECT id, enquiry_no, name, status, filled_at FROM franchise_enquiries WHERE form_token = ?', [token]) : [[null]];
            if (!r) return res.status(404).json({ success: false, error: 'This link is not valid' });
            if (r.filled_at) return res.status(409).json({ success: false, error: 'This application has already been submitted' });
            const app = readApplication(bodyOf(req, 'application'), filesOf(req));
            if ('errors' in app) return res.status(400).json({ success: false, error: app.errors.join('. ') });
            const [u]: any = await db.execute(
                `UPDATE franchise_enquiries SET application = ?, filled_by = 'applicant', filled_by_name = ?, filled_at = NOW(),
                        status = IF(status IN ('new', 'contacted', 'form_sent'), 'form_filled', status) WHERE id = ? AND filled_at IS NULL`,
                [JSON.stringify(app.value), app.value.client_name, r.id]);
            if (!u.affectedRows) return res.status(409).json({ success: false, error: 'This application has already been submitted' });
            await addHistory(String(r.id), { what: 'form_filled', by: 'Applicant' });
            res.json({ success: true });
        } catch (e) { console.error('[Franchise enquiries] public submit:', e); res.status(500).json({ success: false, error: 'Could not submit the form' }); }
    }
}

export { STATUS_LABEL };
