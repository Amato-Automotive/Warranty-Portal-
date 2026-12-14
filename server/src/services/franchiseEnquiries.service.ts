import { v4 as uuidv4 } from 'uuid';
import db from '../config/database.js';
import { isContextEnabled } from './notificationSettings.service.js';
import { placeOf } from './asmTerritoryQuery.js';
import { canonicalState, titleCase } from './asmTerritory.js';
import { franchiseAsmIdFor } from './franchiseAreas.js';
import { WhatsAppService } from './whatsapp.service.js';
import { phoneForMessage, siteFields, type SiteLead, type ManualLead } from './franchiseLeadFields.js';

export { siteFields, tenDigits, readManualLead, phoneForMessage, type SiteLead, type ManualLead } from './franchiseLeadFields.js';

/**
 * Franchise enquiries from autoformindia.com (1 Dec 2026).
 *
 * The website's read-only feed (GET /api/v1/leads-portal/franchise, header
 * x-portal-key) is read every 5 minutes with `updated_since`, as its team
 * recommends. Each lead is kept by its website id: a new one is added, a
 * changed one has its website fields refreshed. The portal's own work on it
 * (ASM, status, application) is never touched by the sync.
 *
 * A lead goes to the ASM of its state (franchiseAreas); its pincode says the
 * state when the website sent only that. A state with no ASM stays with head
 * office, which the applicant's form then names. Older leads, with neither,
 * are for head office only (admin_only); the admin may still give one to an ASM.
 *
 * Nothing is read until the key is set (AUTOFORM_PORTAL_KEY) and the admin
 * switches the sync on, after seeing what the first run would bring in.
 */

const FEED = 'franchise';
const BASE = 'https://api.autoformindia.com/api/v1/leads-portal';
const PAGE = 500;
/** The very first run takes every lead the website has. */
export const FIRST_SINCE = '2000-01-01T00:00:00Z';

export const portalKeySet = () => Boolean(process.env.AUTOFORM_PORTAL_KEY?.trim());

/** One page of the feed, oldest change first. */
async function fetchPage(since: string): Promise<{ items: SiteLead[]; next: string | null }> {
    const url = `${BASE}/${FEED}?updated_since=${encodeURIComponent(since)}&limit=${PAGE}`;
    const ctrl = new AbortController();
    const timer = setTimeout(() => ctrl.abort(), 30_000);
    try {
        const res = await fetch(url, { headers: { 'x-portal-key': String(process.env.AUTOFORM_PORTAL_KEY ?? '').trim() }, signal: ctrl.signal });
        if (res.status === 401) throw new Error('The website did not accept the portal key (401)');
        if (res.status === 429) throw new Error('The website asked us to slow down (429); the next run carries on');
        if (!res.ok) throw new Error(`The website answered ${res.status}`);
        const body: any = await res.json();
        const data = body?.data ?? {};
        return { items: Array.isArray(data.items) ? data.items : [], next: data.next?.updated_since ?? null };
    } finally { clearTimeout(timer); }
}

/** Every lead changed since `since`, page after page, and where to start next time. */
export async function fetchChanged(since: string): Promise<{ items: SiteLead[]; since: string }> {
    const all: SiteLead[] = [];
    for (let i = 0; i < 200; i++) {
        const { items, next } = await fetchPage(since);
        all.push(...items);
        if (!next) break;
        since = next;
        if (items.length < PAGE) break;
    }
    return { items: all, since };
}

export interface EnquiryPlace { state: string | null; city: string | null }

/** Where the enquiry is: its state and city, else the pincode's. */
async function placeFor(lead: { state?: string | null; city?: string | null; pincode?: string | null }): Promise<EnquiryPlace> {
    if (canonicalState(lead.state)) return { state: lead.state ?? null, city: lead.city ?? null };
    const p = lead.pincode ? await placeOf(lead.pincode) : null;
    const state = canonicalState(p?.state);
    return state ? { state, city: lead.city ?? (titleCase(p?.district) || null) } : { state: lead.state ?? null, city: lead.city ?? null };
}

/** The ASM for a franchise enquiry from that place; none when the state has none, or the ASM is switched off. */
async function asmForPlace(place: EnquiryPlace): Promise<{ id: string; name: string } | null> {
    const id = franchiseAsmIdFor(place);
    if (!id) return null;
    const [[a]]: any = await db.execute('SELECT id, name FROM asms WHERE id = ? AND is_active = 1', [id]);
    return a ? { id: String(a.id), name: a.name } : null;
}

/** Who the form message names when the enquiry has no ASM: head office's name and number, as the admin set them. */
export async function headOfficeContact(): Promise<{ name: string; phone: string } | null> {
    const [[s]]: any = await db.execute('SELECT contact_name, contact_phone FROM franchise_enquiry_sync WHERE feed = ?', [FEED]);
    return s?.contact_name && phoneForMessage(s.contact_phone) ? { name: s.contact_name, phone: s.contact_phone } : null;
}
export async function setHeadOfficeContact(c: { name: string; phone: string } | null) {
    await db.execute(
        `INSERT INTO franchise_enquiry_sync (feed, contact_name, contact_phone) VALUES (?, ?, ?)
         ON DUPLICATE KEY UPDATE contact_name = VALUES(contact_name), contact_phone = VALUES(contact_phone)`, [FEED, c?.name ?? null, c?.phone ?? null]);
}

/** Whose name and number the applicant's form message carries: the enquiry's ASM, else head office. */
export async function formSender(asmId: string | null): Promise<{ name: string; phone: string | null; asm: boolean } | null> {
    if (asmId) {
        const [[a]]: any = await db.execute('SELECT name, phone_number FROM asms WHERE id = ?', [asmId]);
        return a ? { name: a.name, phone: phoneForMessage(a.phone_number), asm: true } : null;
    }
    const ho = await headOfficeContact();
    return ho ? { name: ho.name, phone: phoneForMessage(ho.phone), asm: false } : null;
}

const historyEntry = (what: string, extra: Record<string, unknown> = {}) => ({ at: new Date().toISOString(), what, ...extra });

/** An enquiry that came in longer ago than this is not announced to the ASM when it is synced. */
const ALERT_WITHIN_MS = 3 * 24 * 3600_000;

/**
 * WhatsApp to the enquiry's ASM that it is theirs (template af_asm_franchise_enquiry_asm, OFF until
 * switched on in WhatsApp Settings). Written in the enquiry's history either way.
 */
export async function alertAsm(enquiryId: string): Promise<boolean> {
    const [[e]]: any = await db.execute(
        `SELECT e.id, e.name, e.mobile, e.location, e.pincode, e.store_name, e.history, a.name AS asm_name, a.phone_number, a.is_active
           FROM franchise_enquiries e JOIN asms a ON a.id = e.asm_id WHERE e.id = ?`, [enquiryId]);
    if (!e || !e.is_active || !e.phone_number) return false;
    const dash = (v: unknown) => String(v ?? '').replace(/\s+/g, ' ').trim() || '-';
    const place = [e.location, e.pincode].filter(Boolean).join(', ');
    const ok = await WhatsAppService.sendAsmFranchiseEnquiry(e.phone_number,
        [dash(e.asm_name), dash(e.name), dash(e.mobile), dash(place), dash(e.store_name)], String(e.id));
    const list = typeof e.history === 'string' ? JSON.parse(e.history) : e.history ?? [];
    list.push(historyEntry('asm_alert', { asm: e.asm_name, ok }));
    await db.execute('UPDATE franchise_enquiries SET history = ? WHERE id = ?', [JSON.stringify(list.slice(-200)), e.id]);
    return ok;
}

/**
 * The application form to a new website enquiry's applicant, by itself, in the name of the ASM it
 * was given to, or of head office where the state has no ASM (switch "franchise_application_form_auto", OFF until turned on in WhatsApp Settings).
 */
export async function autoSendForm(enquiryId: string): Promise<boolean> {
    if (!(await isContextEnabled('franchise_application_form_auto'))) return false;
    const [[e]]: any = await db.execute(
        `SELECT e.id, e.name, e.mobile, e.form_token, e.form_sent_at, e.filled_at, e.history, e.asm_id, e.admin_only
           FROM franchise_enquiries e WHERE e.id = ?`, [enquiryId]);
    const from = e && !e.admin_only ? await formSender(e.asm_id) : null;
    if (!e || !from?.phone || e.form_sent_at || e.filled_at || !/^[6-9]\d{9}$/.test(String(e.mobile ?? ''))) return false;
    if (!e.form_token) await db.execute('UPDATE franchise_enquiries SET form_token = ? WHERE id = ? AND form_token IS NULL', [uuidv4(), e.id]);
    const [[t]]: any = await db.execute('SELECT form_token FROM franchise_enquiries WHERE id = ?', [e.id]);
    const ok = await WhatsAppService.sendFranchiseApplicationForm(e.mobile, String(e.name || 'there').trim(), from.name, from.phone, t.form_token, String(e.id), 'franchise_application_form_auto');
    if (!ok) return false;
    const list = typeof e.history === 'string' ? JSON.parse(e.history) : e.history ?? [];
    list.push(historyEntry('form_sent', { by: 'Automatic' }));
    await db.execute(
        `UPDATE franchise_enquiries SET form_sent_at = NOW(), form_sent_by = 'Automatic', status = IF(status IN ('new', 'contacted'), 'form_sent', status), history = ? WHERE id = ?`,
        [JSON.stringify(list.slice(-200)), e.id]);
    return true;
}

const placeText = (p: EnquiryPlace) => [p.city, p.state].filter(Boolean).join(', ');

export interface SyncResult { fetched: number; added: number; updated: number; to_asm: number; no_asm: number; admin_only: number; since: string }

/**
 * Reads the feed and saves it. With `dryRun` nothing is written and the saved
 * starting point does not move: it says what a real run would bring in.
 */
export async function runFranchiseSync(opts: { dryRun?: boolean } = {}): Promise<SyncResult> {
    if (!portalKeySet()) throw new Error('The portal key is not set (AUTOFORM_PORTAL_KEY)');
    const [[state]]: any = await db.execute('SELECT since FROM franchise_enquiry_sync WHERE feed = ?', [FEED]);
    const from = state?.since || FIRST_SINCE;
    const { items, since } = await fetchChanged(from);

    const ids = [...new Set(items.map(i => Number(i.id)).filter(Number.isFinite))];
    const known = new Set<number>();
    for (let i = 0; i < ids.length; i += 500) {
        const [rows]: any = await db.query("SELECT ext_id FROM franchise_enquiries WHERE source = 'website' AND ext_id IN (?)", [ids.slice(i, i + 500)]);
        for (const r of rows) known.add(Number(r.ext_id));
    }

    const r: SyncResult = { fetched: items.length, added: 0, updated: 0, to_asm: 0, no_asm: 0, admin_only: 0, since };
    const seen = new Set<number>();
    /* A lead changed twice in one run comes twice: its last copy wins. */
    const latest = new Map<number, SiteLead>();
    for (const it of items) latest.set(Number(it.id), it);

    for (const [id, it] of latest) {
        if (!Number.isFinite(id) || seen.has(id)) continue;
        seen.add(id);
        const f = siteFields(it);
        if (known.has(id)) {
            r.updated++;
            if (opts.dryRun) continue;
            await db.execute(
                `UPDATE franchise_enquiries SET name = ?, mobile = ?, email = ?, location = ?, store_name = ?, store_area = ?, category = ?, site_status = ?, site_updated_at = ?,
                        pincode = COALESCE(pincode, ?), state = COALESCE(?, state), city = COALESCE(?, city)
                  WHERE source = 'website' AND ext_id = ?`,
                [f.name, f.mobile, f.email, f.location, f.store_name, f.store_area, f.category, f.site_status, f.site_updated_at, f.pincode, f.state, f.city, id]);
            continue;
        }
        r.added++;
        const place = await placeFor(f);
        const adminOnly = !place.state && !f.pincode;
        const asm = await asmForPlace(place);
        if (adminOnly) r.admin_only++; else if (asm) r.to_asm++; else r.no_asm++;
        if (opts.dryRun) continue;
        const history = [historyEntry('received', { from: 'website' })];
        if (asm) history.push(historyEntry('asm', { asm: asm.name, place: placeText(place) }));
        const [ins]: any = await db.execute(
            `INSERT IGNORE INTO franchise_enquiries (source, ext_id, name, mobile, email, state, city, pincode, location, store_name, store_area, category, site_status, received_at, site_updated_at, asm_id, asm_by, admin_only, status, history)
             VALUES ('website', ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, 'new', ?)`,
            [id, f.name, f.mobile, f.email, place.state, place.city, f.pincode, f.location, f.store_name, f.store_area, f.category, f.site_status, f.received_at, f.site_updated_at,
                asm?.id ?? null, asm ? 'state' : null, adminOnly ? 1 : 0, JSON.stringify(history)]);
        if (ins.insertId) await db.execute('UPDATE franchise_enquiries SET enquiry_no = ? WHERE id = ?', [`FE-${String(ins.insertId).padStart(4, '0')}`, ins.insertId]);
        /* Only a fresh enquiry is announced: the first import of old leads must message no one. The form goes first, so the ASM's alert finds it sent. */
        if (ins.insertId && !adminOnly && f.received_at && Date.now() - f.received_at.getTime() < ALERT_WITHIN_MS) {
            await autoSendForm(String(ins.insertId)).catch(err => console.error('[Franchise enquiries] automatic form failed:', err?.message));
            if (asm) await alertAsm(String(ins.insertId)).catch(err => console.error('[Franchise enquiries] ASM alert failed:', err?.message));
        }
    }

    if (!opts.dryRun) {
        await db.execute(
            `INSERT INTO franchise_enquiry_sync (feed, since, last_run_at, last_result) VALUES (?, ?, NOW(), ?)
             ON DUPLICATE KEY UPDATE since = VALUES(since), last_run_at = NOW(), last_result = VALUES(last_result)`,
            [FEED, since, JSON.stringify({ ...r, ok: true })]);
    }
    return r;
}

/** The sync's state for the admin: on or off, the key, the last run. */
export async function syncState() {
    const [[s]]: any = await db.execute('SELECT enabled, since, last_run_at, last_result, contact_name, contact_phone FROM franchise_enquiry_sync WHERE feed = ?', [FEED]);
    const result = typeof s?.last_result === 'string' ? JSON.parse(s.last_result) : s?.last_result ?? null;
    return { key_set: portalKeySet(), enabled: Boolean(s?.enabled), since: s?.since ?? null, last_run_at: s?.last_run_at ?? null, last_result: result,
        contact: s?.contact_name && s?.contact_phone ? { name: s.contact_name, phone: s.contact_phone } : null };
}

export async function setSyncEnabled(on: boolean) {
    await db.execute(
        `INSERT INTO franchise_enquiry_sync (feed, enabled) VALUES (?, ?) ON DUPLICATE KEY UPDATE enabled = VALUES(enabled)`, [FEED, on ? 1 : 0]);
}

/** Every 5 minutes, when the key is set and the admin has switched it on. */
export function startFranchiseSyncSchedule() {
    const tick = async () => {
        try {
            if (!portalKeySet()) return;
            const { enabled } = await syncState();
            if (!enabled) return;
            const r = await runFranchiseSync();
            if (r.added || r.updated) console.log(`[Franchise enquiries] ${r.added} new, ${r.updated} changed (${r.to_asm} to ASMs, ${r.no_asm} no ASM, ${r.admin_only} head office only)`);
        } catch (err: any) {
            console.error('[Franchise enquiries] sync failed:', err?.message);
            await db.execute(
                `INSERT INTO franchise_enquiry_sync (feed, last_run_at, last_result) VALUES (?, NOW(), ?)
                 ON DUPLICATE KEY UPDATE last_run_at = NOW(), last_result = VALUES(last_result)`,
                [FEED, JSON.stringify({ ok: false, error: String(err?.message ?? err).slice(0, 250) })]).catch(() => {});
        }
    };
    setTimeout(tick, 75_000).unref?.();
    setInterval(tick, 5 * 60 * 1000).unref?.();
}

/**
 * An enquiry added by hand by the ASM (theirs) or head office (the ASM they
 * pick, else the state's). One enquiry per number: a number already here
 * gives back that enquiry instead of a second one.
 */
export async function createManualEnquiry(lead: ManualLead, opts: { by: string; asm?: { id: string; name: string } | null; byPlace?: boolean }):
    Promise<{ id: string; existing: boolean; asm: { id: string; name: string } | null }> {
    const [[had]]: any = await db.execute('SELECT id, asm_id FROM franchise_enquiries WHERE mobile = ? ORDER BY id DESC LIMIT 1', [lead.mobile]);
    if (had) return { id: String(had.id), existing: true, asm: null };

    const place = await placeFor(lead);
    if (!lead.location) lead = { ...lead, location: placeText(place) || null };
    let asm = opts.asm ?? null;
    let asmBy: string | null = asm ? (opts.by.endsWith('(ASM)') ? 'asm' : 'admin') : null;
    if (!asm && opts.byPlace) {
        asm = await asmForPlace(place);
        if (asm) asmBy = 'state';
    }
    const history: any[] = [historyEntry('received', { from: 'manual', by: opts.by })];
    if (asm && asmBy !== 'asm') history.push(historyEntry('asm', { asm: asm.name, ...(asmBy === 'state' ? { place: placeText(place) } : { by: opts.by }) }));
    const [ins]: any = await db.execute(
        `INSERT INTO franchise_enquiries (source, name, mobile, email, state, city, pincode, location, store_name, store_area, category, received_at, asm_id, asm_by, admin_only, status, history)
         VALUES ('manual', ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, NOW(), ?, ?, 0, 'new', ?)`,
        [lead.name, lead.mobile, lead.email, place.state, place.city, lead.pincode, lead.location, lead.store_name, lead.store_area, lead.category, asm?.id ?? null, asmBy, JSON.stringify(history)]);
    await db.execute('UPDATE franchise_enquiries SET enquiry_no = ? WHERE id = ?', [`FE-${String(ins.insertId).padStart(4, '0')}`, ins.insertId]);
    return { id: String(ins.insertId), existing: false, asm };
}
