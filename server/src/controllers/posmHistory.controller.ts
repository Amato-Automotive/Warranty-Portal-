import { runPosmSheetSync } from '../services/posmSheetEngine.js';
import { syncDispatchToRequest } from '../services/posmSync.service.js';
import { Response } from 'express';
import db from '../config/database.js';
import { AuthRequest } from '../middleware/auth.js';
import { vendorRepository } from '../repositories/vendor.repository.js';
import { ActivityLogService } from '../services/activity-log.service.js';
import { urgentBy } from './posm.controller.js';
import { v4 as uuidv4 } from 'uuid';
import {
    APPROVAL_LABEL, DEFAULT_LIMITS, approvedOrder, lineLabel, orderParts, storeApprovalView, type OrderItem, DEFAULT_SETTINGS, DEPOTS, NOIDA_SOURCE, POSM_ITEMS, POSM_STATUSES, checkPlantEdit, checkOrderEdit, checkDepotChange, needsReason, noidaGroupKey, orderNeedsApproval, readStatus, summarise,
    type Depot, type LineFlag, type StoreSettings, plantBrand } from '../services/posmHistory.js';
import { allowanceExtras, withExtra } from '../services/posmAllowance.js';
import { approvalOn, approversOf, registerApplier, registerScopes, requestApproval, type ApprovalRow } from '../services/approvalEngine.js';
import type { ApprovalPart } from '../services/approvalFlow.js';

interface PlantOrderPayload { depot: Depot; store_id: string; brand: string; address: string | null; remarks: string | null; request_date: string; items: OrderItem[] }

/** Places a plant order: one dispatch line per design, waiting at the depot. */
async function placePlantOrder(o: PlantOrderPayload, approvalNote: string | null, byId: string | null) {
    const store = await storeInfo(o.store_id);
    if (!store) throw new Error('The store is no longer on the portal');
    const settings = (await allowanceFor([String(store.id)])).out.get(String(store.id))!;
    const remarks = [approvalNote ? `Approved: ${approvalNote}` : null, o.remarks].filter(Boolean).join(' · ') || null;
    const items = o.items.filter(i => i.qty > 0);
    if (!items.length) throw new Error('Nothing is left to send: every line is 0');
    for (const i of items) {
        await db.execute(
            `INSERT INTO posm_dispatch_history (id, source, store_id, store_code, sheet_store_name, city, state, distributor, asm, item, design, major_colour, minor_colour, brand, store_kind, qty, status, request_date, address, remarks, flags, updated_by)
             VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, 'Not updated', ?, ?, ?, '[]', ?)`,
            [uuidv4(), DEPOTS[o.depot], store.id, store.store_code, store.store_name, store.city, store.state, store.distributor, store.asm, i.item, i.design, i.major_colour, i.minor_colour,
                o.brand, settings.store_type === 'new' ? 'New' : 'Old', i.qty, o.request_date, o.address, remarks, byId]);
    }
    return { store, items };
}

/**
 * Over-limit plant orders for the store (Approvals, 7 Dec 2026): open ones
 * show as waiting for head office, and decisions of the last 30 days with
 * what was approved and the approver's note. No depot, urgent or admin names.
 */
export async function storeApprovals(storeId: string) {
    const [rows]: any = await db.execute(
        `SELECT id, ref, status, payload, parts, decision, created_at, updated_at FROM approval_requests
          WHERE type = 'plant_order' AND store_id = ?
            AND (status IN ('waiting','on_hold','asked') OR (status IN ('approved','part','rejected') AND updated_at >= NOW() - INTERVAL 30 DAY))
          ORDER BY created_at DESC LIMIT 20`, [storeId]);
    const parse = (v: any) => (typeof v === 'string' ? JSON.parse(v) : v ?? null);
    return rows.map((r: any) => storeApprovalView({ ...r, payload: parse(r.payload), decision: parse(r.decision) }));
}

const depotName = (d: Depot) => (d === 'ludhiana' ? 'Ludhiana depot' : 'Jaipur depot');

/* FRP and Sample Jacket orders can each have their own approvers (Approvals › Settings › By item). */
registerScopes('plant_order', async () => [{ key: 'FRP', label: 'FRP' }, { key: 'Sample Jacket', label: 'Sample Jacket' }]);

/* An approved over-limit order (all of it, or the approver's quantities) goes to the depot (Approvals, 7 Dec 2026). */
registerApplier('plant_order', async (r: ApprovalRow, values, decider) => {
    const o = r.payload as PlantOrderPayload;
    const items = approvedOrder(o.items, values);
    const placed = await placePlantOrder({ ...o, items }, `${r.ref} by ${decider.name ?? 'the approver'}`, decider.id);
    const total = placed.items.reduce((n, i) => n + i.qty, 0);
    return `Sent to the ${depotName(o.depot)}: ${placed.items.map(i => `${lineLabel(i)} × ${i.qty}`).join(', ')} (${total})`;
});

const istToday = () => new Date(Date.now() + 5.5 * 3600_000).toISOString().slice(0, 10);
const isDayStr = (v: unknown) => typeof v === 'string' && /^\d{4}-\d{2}-\d{2}$/.test(v);
const txt = (v: unknown, max: number) => { const s = String(v ?? '').trim(); return s ? s.slice(0, max) : null; };

/** A portal store with the distributor and ASM its latest POSM line gave. */
async function storeInfo(id: string) {
    if (!id) return null;
    /* The admin store list gives the store's login id; accept that as well as the store id. */
    const [[s]]: any = await db.execute(`SELECT id, store_code, store_name, city, state, COALESCE(allowed_brands, 'AF') AS brand FROM vendor_details WHERE id = ? OR user_id = ? ORDER BY id = ? DESC LIMIT 1`, [id, id, id]);
    if (!s) return null;
    const [[last]]: any = await db.execute(
        `SELECT distributor, asm FROM posm_dispatch_history WHERE store_id = ? AND deleted_at IS NULL AND (distributor IS NOT NULL OR asm IS NOT NULL) ORDER BY COALESCE(dispatch_date, request_date) DESC LIMIT 1`, [s.id]);
    return { id: String(s.id), store_code: s.store_code ?? null, store_name: String(s.store_name ?? '').trim(), city: s.city ?? null, state: s.state ?? null, brand: s.brand, distributor: last?.distributor ?? null, asm: last?.asm ?? null };
}

/**
 * POSM dispatch history: what has been sent to each store, its FRP and
 * Sample Jacket limits, lines not yet linked to a store, and each store's
 * own view of what it has received.
 */

const json = <T>(v: unknown, fallback: T): T => {
    if (v == null) return fallback;
    if (typeof v !== 'string') return v as T;
    try { return JSON.parse(v) as T; } catch { return fallback; }
};
/* A DATE comes back as India midnight (the pool is +05:30); the server itself runs on UTC, so read it in India time. */
const day = (v: unknown) => {
    if (!v) return null;
    if (v instanceof Date) return new Date(v.getTime() + 5.5 * 3600_000).toISOString().slice(0, 10);
    return String(v).slice(0, 10);
};

/** Who raised a POSM request, as the plant reads it. */
const RAISED_BY: Record<string, string> = { franchise: 'Store', vendor: 'Store', admin: 'Head office', asm: 'ASM', distributor: 'Distributor' };
/**
 * A plant line's request note: the item's "Remarks for the team" on the request
 * it came from, and head office's Notes box on that request (15 Dec 2026).
 */
function requestNote(r: { request_id?: unknown; request_line?: unknown; req_items?: unknown; req_role?: string | null; req_notes?: unknown }) {
    if (!r.request_id) return { request_note: null, request_note_by: null, office_note: null };
    const office = String(r.req_notes ?? '').trim() || null;
    let items: any[] = [];
    try { items = typeof r.req_items === 'string' ? JSON.parse(r.req_items) : (r.req_items as any[]) ?? []; } catch { items = []; }
    const note = String(items[Number(r.request_line)]?.values?.remarks ?? '').trim();
    return { request_note: note || null, request_note_by: note ? RAISED_BY[String(r.req_role)] ?? null : null, office_note: office };
}

const LINE_COLS = `id, source, store_id, store_code, sheet_store_name, city, state, distributor, asm, item, design, major_colour, minor_colour, brand, store_kind,
    qty, status, request_date, dispatch_date, delivery_date, expected_dispatch, status_changed_on, courier, docket_no, dispatched_by, reason, remarks, address, match_note, flags, updated_at, request_id, request_line, dispatch_to, dispatch_group, urgent, urgent_by`;

const readLine = (r: any) => ({
    id: r.id, source: r.source, store_id: r.store_id ? String(r.store_id) : null, store_code: r.store_code, sheet_store_name: r.sheet_store_name,
    city: r.city, state: r.state, distributor: r.distributor, asm: r.asm,
    item: r.item, design: r.design, major_colour: r.major_colour, minor_colour: r.minor_colour, brand: r.brand, store_kind: r.store_kind,
    qty: Number(r.qty), status: r.status,
    request_date: day(r.request_date), dispatch_date: day(r.dispatch_date), delivery_date: day(r.delivery_date), expected_dispatch: day(r.expected_dispatch), status_changed_on: day(r.status_changed_on),
    courier: r.courier, docket_no: r.docket_no, dispatched_by: r.dispatched_by, reason: r.reason, remarks: r.remarks, address: r.address, match_note: r.match_note,
    flags: json<LineFlag[]>(r.flags, []), updated_at: r.updated_at,
    request_id: r.request_id ?? null, request_line: r.request_line ?? null, dispatch_to: r.dispatch_to ?? null, ticket_id: r.ticket_id ?? null,
    dispatch_group: r.dispatch_group ?? null,
    /* Marked on the line itself; never shown to the store. */
    urgent: Boolean(r.urgent), urgent_by: r.urgent_by ?? null,
});

/** A line still to go out: urgent only matters until then. */
const OPEN_SQL = `h.status NOT IN ('Dispatched', 'In Transit', 'Delivered', 'Return')`;

const readSettings = (r: any): StoreSettings => r
    ? { store_type: r.store_type === 'new' ? 'new' : 'old', type_assumed: Boolean(r.type_assumed), frp_limit: Number(r.frp_limit), jacket_limit: Number(r.jacket_limit) }
    : DEFAULT_SETTINGS;

const log = (req: AuthRequest, actionType: string, details: Record<string, unknown>) =>
    ActivityLogService.log({ adminId: req.user?.id ?? '', actionType, details }).catch(() => {});

async function settingsFor(storeIds: string[]) {
    const out = new Map<string, StoreSettings>();
    if (!storeIds.length) return out;
    const [rows]: any = await db.query('SELECT * FROM posm_store_settings WHERE store_id IN (?)', [storeIds]);
    for (const r of rows) out.set(String(r.store_id), readSettings(r));
    return out;
}

/* The allowance to count against: the saved one plus any Limit raiser extra (posmAllowance). Never saved back. */
async function allowanceFor(storeIds: string[]) {
    const [saved, extras] = await Promise.all([settingsFor(storeIds), allowanceExtras(storeIds)]);
    const out = new Map<string, StoreSettings>();
    for (const id of storeIds) out.set(id, withExtra(saved.get(id) ?? DEFAULT_SETTINGS, extras.get(id)));
    return { out, saved, extras };
}

export class POSMHistoryController {
    /**
     * Every store with POSM history, like the sheet's Stores tab: what it has had
     * of each item, its limits and whether more needs approval, its distributor,
     * ASM, courier, delivery status and where it was sent from. Lines not linked
     * to a store are listed too, one row per code or name the sheet gave.
     */
    static async stores(req: AuthRequest, res: Response) {
        try {
            const [lines]: any = await db.query(
                `SELECT store_id, store_code, sheet_store_name, city, state, distributor, asm, source, courier, store_kind, item, qty, status, dispatch_date, request_date, flags
                   FROM posm_dispatch_history WHERE deleted_at IS NULL ORDER BY COALESCE(dispatch_date, request_date)`);
            const groups = new Map<string, any[]>();
            let unlinked = 0;
            for (const l of lines) {
                const key = l.store_id ? `store:${l.store_id}` : l.store_code ? `code:${l.store_code}` : `name:${l.sheet_store_name ?? ''}`;
                if (!l.store_id) unlinked++;
                groups.set(key, [...(groups.get(key) ?? []), { ...l, qty: Number(l.qty), dispatch_date: day(l.dispatch_date), request_date: day(l.request_date), flags: json<string[]>(l.flags, []) }]);
            }
            const ids = [...groups.keys()].filter(k => k.startsWith('store:')).map(k => k.slice(6));
            const [stores]: any = ids.length ? await db.query(
                `SELECT vd.id, vd.store_code, vd.store_name, vd.city, vd.state, COALESCE(vd.allowed_brands, 'AF') AS brand FROM vendor_details vd WHERE vd.id IN (?)`, [ids]) : [[]];
            const storeOf = new Map<string, any>(stores.map((s: any) => [String(s.id), s]));
            const settings = (await allowanceFor(ids)).out;
            /* The latest value a line gave (lines are oldest first). */
            const latest = (ls: any[], f: string) => { for (let i = ls.length - 1; i >= 0; i--) if (ls[i][f]) return String(ls[i][f]); return null; };
            const rows = [...groups.entries()].map(([key, ls]) => {
                const linked = key.startsWith('store:');
                const s = linked ? storeOf.get(key.slice(6)) : null;
                const kind = latest(ls, 'store_kind');
                const set = linked ? (settings.get(key.slice(6)) ?? DEFAULT_SETTINGS)
                    : { ...DEFAULT_SETTINGS, ...(kind ? { store_type: /^new/i.test(kind) ? 'new' as const : 'old' as const, type_assumed: false } : {}) };
                const sum = summarise(ls, set);
                const byStatus: Record<string, number> = {};
                for (const l of ls) byStatus[l.status] = (byStatus[l.status] ?? 0) + 1;
                return {
                    key, linked, store_id: linked ? key.slice(6) : null,
                    store_code: s?.store_code ?? ls[0].store_code ?? null,
                    store_name: String(s?.store_name ?? ls[0].sheet_store_name ?? '').trim() || '(no store name in the sheet)',
                    city: s?.city ?? latest(ls, 'city'), state: s?.state ?? latest(ls, 'state'), brand: s?.brand ?? null,
                    distributor: latest(ls, 'distributor'), asm: latest(ls, 'asm'), courier: latest(ls, 'courier'),
                    sent_from: [...new Set(ls.map(l => String(l.source)))],
                    by_status: byStatus,
                    sent_to_asm: ls.some(l => (l.flags as string[]).includes('sent_to_asm')),
                    settings: set, summary: sum, approval_label: APPROVAL_LABEL[sum.approval],
                    flagged: ls.filter(l => (l.flags as string[]).length).length,
                };
            });
            const mine = rows.filter(r => r.linked);
            const count = (a: string) => mine.filter((r: any) => r.summary.approval === a).length;
            res.json({
                success: true, stores: rows,
                totals: {
                    stores: mine.length, unlinked_stores: rows.length - mine.length, lines: lines.length, unlinked,
                    within: count('within'), reached: count('reached'), over: count('over'), new_open: count('new_open'), new_used: count('new_used'),
                    pending_over: mine.filter((r: any) => r.summary.frp.state === 'pending_over' || r.summary.jacket.state === 'pending_over').length,
                    flagged: rows.reduce((n: number, r: any) => n + r.flagged, 0),
                },
            });
        } catch (error) {
            console.error('[POSM history] stores:', error);
            res.status(500).json({ success: false, error: 'Could not load the POSM history' });
        }
    }

    /** Every line, like the sheet's All Dispatches tab, with the store it is linked to. */
    static async lines(req: AuthRequest, res: Response) {
        try {
            const [rows]: any = await db.query(
                `SELECT h.${LINE_COLS.split(',').map(c => c.trim()).join(', h.')}, vd.store_name AS portal_store_name, CASE WHEN vd.id IS NULL THEN NULL ELSE COALESCE(vd.allowed_brands, 'AF') END AS store_brands
                   FROM posm_dispatch_history h LEFT JOIN vendor_details vd ON vd.id = h.store_id
                  WHERE h.deleted_at IS NULL ORDER BY COALESCE(h.dispatch_date, h.request_date) DESC, h.sheet_row`);
            /* store_brands: the linked store's type (AF, AC, AFAC), for the tag beside its name (30 Nov). */
            res.json({ success: true, lines: rows.map((r: any) => ({ ...readLine(r), portal_store_name: r.portal_store_name ? String(r.portal_store_name).trim() : null, store_brands: r.store_brands ?? null })) });
        } catch (error) {
            console.error('[POSM history] lines:', error);
            res.status(500).json({ success: false, error: 'Could not load the lines' });
        }
    }

    /** One store: its settings, totals and every line, newest first. */
    static async store(req: AuthRequest, res: Response) {
        try {
            const storeId = String(req.params.storeId);
            const [[store]]: any = await db.execute('SELECT id, store_code, store_name, city, state FROM vendor_details WHERE id = ?', [storeId]);
            if (!store) return res.status(404).json({ success: false, error: 'Store not found' });
            const [rows]: any = await db.execute(
                `SELECT ${LINE_COLS} FROM posm_dispatch_history WHERE store_id = ? AND deleted_at IS NULL ORDER BY COALESCE(dispatch_date, request_date) DESC, item`, [storeId]);
            const lines = rows.map(readLine);
            /* settings: as saved, for the form; the summary counts the Limit raiser extra too (raised). */
            const a = await allowanceFor([storeId]);
            const settings = a.saved.get(storeId) ?? DEFAULT_SETTINGS;
            const summary = summarise(lines, a.out.get(storeId)!);
            res.json({ success: true, store: { ...store, store_name: String(store.store_name ?? '').trim() }, settings, raised: a.extras.get(storeId) ?? null, summary, approval_label: APPROVAL_LABEL[summary.approval], lines });
        } catch (error) {
            console.error('[POSM history] store:', error);
            res.status(500).json({ success: false, error: 'Could not load the store' });
        }
    }

    /** A store's type and limits. */
    static async saveSettings(req: AuthRequest, res: Response) {
        try {
            const storeId = String(req.params.storeId);
            const [[store]]: any = await db.execute('SELECT id, store_name FROM vendor_details WHERE id = ?', [storeId]);
            if (!store) return res.status(404).json({ success: false, error: 'Store not found' });
            const type = req.body?.store_type === 'new' ? 'new' : 'old';
            const lim = (v: unknown, d: number) => { const n = Math.floor(Number(v)); return Number.isFinite(n) && n >= 0 && n <= 1000 ? n : d; };
            const frp = lim(req.body?.frp_limit, DEFAULT_LIMITS[type].frp_limit), jacket = lim(req.body?.jacket_limit, DEFAULT_LIMITS[type].jacket_limit);
            const [[before]]: any = await db.execute('SELECT * FROM posm_store_settings WHERE store_id = ?', [storeId]);
            await db.execute(
                `INSERT INTO posm_store_settings (store_id, store_type, type_assumed, frp_limit, jacket_limit, updated_by) VALUES (?, ?, 0, ?, ?, ?)
                 ON DUPLICATE KEY UPDATE store_type = VALUES(store_type), type_assumed = 0, frp_limit = VALUES(frp_limit), jacket_limit = VALUES(jacket_limit), updated_by = VALUES(updated_by)`,
                [storeId, type, frp, jacket, req.user?.id ?? null]);
            log(req, 'POSM_STORE_SETTINGS', { store_id: storeId, store: store.store_name, before: readSettings(before), after: { store_type: type, frp_limit: frp, jacket_limit: jacket } });
            res.json({ success: true });
        } catch (error) {
            console.error('[POSM history] settings:', error);
            res.status(500).json({ success: false, error: 'Could not save' });
        }
    }

    /** Lines with no store, grouped by the code or name the sheet gave. */
    static async unlinked(req: AuthRequest, res: Response) {
        try {
            const [rows]: any = await db.query(`SELECT ${LINE_COLS} FROM posm_dispatch_history WHERE store_id IS NULL AND deleted_at IS NULL ORDER BY sheet_store_name, item`);
            const groups = new Map<string, any>();
            for (const r of rows.map(readLine)) {
                const key = r.store_code ? `code:${r.store_code}` : `name:${r.sheet_store_name ?? ''}`;
                const g = groups.get(key) ?? { key, store_code: r.store_code, sheet_store_name: r.sheet_store_name, sources: new Set<string>(), distributor: r.distributor, city: r.city, state: r.state, sent_to_asm: false, lines: [] as any[] };
                g.sources.add(r.source); g.lines.push(r);
                if (r.flags.includes('sent_to_asm')) g.sent_to_asm = true;
                groups.set(key, g);
            }
            res.json({ success: true, groups: [...groups.values()].map(g => ({ ...g, sources: [...g.sources] })) });
        } catch (error) {
            console.error('[POSM history] unlinked:', error);
            res.status(500).json({ success: false, error: 'Could not load the lines' });
        }
    }

    /** Links lines to a store: a whole group (same code or same sheet name) or chosen lines. */
    static async link(req: AuthRequest, res: Response) {
        try {
            const storeId = String(req.body?.store_id ?? '');
            /* The admin store list gives the store's login id; accept that as well as the store id. */
            const [[store]]: any = await db.execute('SELECT id, store_code, store_name FROM vendor_details WHERE id = ? OR user_id = ? ORDER BY id = ? DESC LIMIT 1', [storeId, storeId, storeId]);
            if (!store) return res.status(400).json({ success: false, error: 'Pick the store' });
            const ids: string[] = Array.isArray(req.body?.line_ids) ? req.body.line_ids.map(String).slice(0, 2000) : [];
            const key = String(req.body?.group_key ?? '');
            let result: any;
            if (ids.length) {
                [result] = await db.query('UPDATE posm_dispatch_history SET store_id = ?, updated_by = ? WHERE id IN (?) AND store_id IS NULL AND deleted_at IS NULL', [store.id, req.user?.id ?? null, ids]);
            } else if (key.startsWith('code:')) {
                [result] = await db.execute('UPDATE posm_dispatch_history SET store_id = ?, updated_by = ? WHERE store_code = ? AND store_id IS NULL AND deleted_at IS NULL', [store.id, req.user?.id ?? null, key.slice(5)]);
            } else if (key.startsWith('name:')) {
                [result] = await db.execute('UPDATE posm_dispatch_history SET store_id = ?, updated_by = ? WHERE store_code IS NULL AND COALESCE(sheet_store_name, \'\') = ? AND store_id IS NULL AND deleted_at IS NULL', [store.id, req.user?.id ?? null, key.slice(5)]);
            } else return res.status(400).json({ success: false, error: 'Nothing to link' });
            log(req, 'POSM_HISTORY_LINKED', { store_id: store.id, store: store.store_name, group_key: key || null, lines: result?.affectedRows ?? 0 });
            res.json({ success: true, linked: result?.affectedRows ?? 0 });
        } catch (error) {
            console.error('[POSM history] link:', error);
            res.status(500).json({ success: false, error: 'Could not link the lines' });
        }
    }

    /** Corrects a line's quantity or status, or clears a flag once checked. */
    static async updateLine(req: AuthRequest, res: Response) {
        try {
            const [[line]]: any = await db.execute(`SELECT ${LINE_COLS} FROM posm_dispatch_history WHERE id = ? AND deleted_at IS NULL`, [req.params.id]);
            if (!line) return res.status(404).json({ success: false, error: 'Line not found' });
            const was = readLine(line);
            const qty = req.body?.qty === undefined ? was.qty : Math.floor(Number(req.body.qty));
            if (!Number.isFinite(qty) || qty < 1 || qty > 100000) return res.status(400).json({ success: false, error: 'Enter a quantity of 1 or more' });
            const status = req.body?.status === undefined ? was.status : readStatus(req.body.status);
            if (req.body?.status !== undefined && !POSM_STATUSES.includes(req.body.status)) return res.status(400).json({ success: false, error: 'Pick a status' });
            const clear: string[] = Array.isArray(req.body?.clear_flags) ? req.body.clear_flags.map(String) : [];
            let flags = was.flags.filter(f => !clear.includes(f));
            if (req.body?.qty !== undefined) flags = flags.filter(f => f !== 'qty_not_written');
            await db.execute(
                `UPDATE posm_dispatch_history SET qty = ?, status = ?, flags = ?, updated_by = ?${status !== was.status ? ', status_changed_on = CURDATE()' : ''} WHERE id = ?`,
                [qty, status, JSON.stringify(flags), req.user?.id ?? null, was.id]);
            log(req, 'POSM_HISTORY_LINE_EDITED', { line_id: was.id, store_id: was.store_id, item: was.item, before: { qty: was.qty, status: was.status, flags: was.flags }, after: { qty, status, flags } });
            await syncDispatchToRequest(was.id, { id: req.user?.id ?? null, name: (req.user as any)?.name ?? null }, 'admin').catch(e => console.error('[POSM sync] edit -> request:', e));
            res.json({ success: true });
        } catch (error) {
            console.error('[POSM history] update line:', error);
            res.status(500).json({ success: false, error: 'Could not save the line' });
        }
    }

    /** Removes a line (e.g. a duplicate). Kept in the table, out of every total; can be brought back. */
    static async removeLine(req: AuthRequest, res: Response) {
        try {
            const restore = req.query.restore === '1';
            const [[linked]]: any = await db.execute('SELECT h.request_id, pr.ticket_id FROM posm_dispatch_history h LEFT JOIN posm_requests pr ON pr.id = h.request_id WHERE h.id = ?', [req.params.id]);
            if (linked?.request_id && !restore) return res.status(400).json({ success: false, error: `This line comes from POSM request ${linked.ticket_id ?? linked.request_id}: reject the item there instead` });
            const [result]: any = await db.execute(
                `UPDATE posm_dispatch_history SET deleted_at = ${restore ? 'NULL' : 'NOW()'}, updated_by = ? WHERE id = ? AND deleted_at IS ${restore ? 'NOT NULL' : 'NULL'}`,
                [req.user?.id ?? null, req.params.id]);
            if (!result.affectedRows) return res.status(404).json({ success: false, error: 'Line not found' });
            log(req, restore ? 'POSM_HISTORY_LINE_RESTORED' : 'POSM_HISTORY_LINE_REMOVED', { line_id: req.params.id });
            res.json({ success: true });
        } catch (error) {
            console.error('[POSM history] remove line:', error);
            res.status(500).json({ success: false, error: 'Could not remove the line' });
        }
    }

    /* ---------- The plant: FRP and Sample Jackets from the depots ---------- */

    /** The plant's lines, oldest open first, with who last changed each and whether it needs a reason. */
    static async plantLines(req: AuthRequest, res: Response) {
        try {
            const [rows]: any = await db.query(
                `SELECT h.${LINE_COLS.split(',').map(c => c.trim()).join(', h.')}, vd.store_name AS portal_store_name, CASE WHEN vd.id IS NULL THEN NULL ELSE COALESCE(vd.allowed_brands, 'AF') END AS store_brands, p.name AS updated_by_name, pr.ticket_id, pr.urgent AS req_urgent, pr.urgent_by AS req_urgent_by,
                        pr.items AS req_items, pr.created_by_role AS req_role, pr.internal_notes AS req_notes
                   FROM posm_dispatch_history h
                   LEFT JOIN vendor_details vd ON vd.id = h.store_id
                   LEFT JOIN profiles p ON p.id = h.updated_by
                   LEFT JOIN posm_requests pr ON pr.id = h.request_id
                  WHERE h.deleted_at IS NULL AND h.source LIKE 'Plant%'
                  ORDER BY ((pr.urgent = 1 OR h.urgent = 1) AND ${OPEN_SQL}) DESC, COALESCE(h.request_date, h.dispatch_date) DESC, h.sheet_row`);
            const today = istToday();
            res.json({
                success: true, today,
                lines: rows.map((r: any) => {
                    const l = readLine(r);
                    return { ...l, address: r.address ?? null, portal_store_name: r.portal_store_name ? String(r.portal_store_name).trim() : null, store_brands: r.store_brands ?? null, ...(() => { const b = plantBrand(l.brand, r.store_brands); return { brand_label: b.brand, brand_from: b.from }; })(), updated_by_name: r.updated_by_name ?? null, needs_reason: needsReason(l, today),
                        /* Urgent on the line, else through its request; urgent_on says which, as only the line's own mark can be changed here. */
                        urgent: l.urgent || Boolean(r.req_urgent), urgent_by: l.urgent ? l.urgent_by : r.req_urgent_by ?? null,
                        urgent_on: l.urgent ? 'line' : r.req_urgent ? 'request' : null,
                        /* The "Remarks for the team" typed on the request this line came from, and who raised it (7 Dec). */
                        ...requestNote(r) };
                }),
            });
        } catch (error) {
            console.error('[POSM plant] lines:', error);
            res.status(500).json({ success: false, error: 'Could not load the plant lines' });
        }
    }

    /** The plant updates production and dispatch on a line: status, dates, docket, courier, reason, remarks. */
    static async plantUpdate(req: AuthRequest, res: Response) {
        try {
            const [[row]]: any = await db.execute(`SELECT ${LINE_COLS} FROM posm_dispatch_history WHERE id = ? AND deleted_at IS NULL AND source LIKE 'Plant%'`, [req.params.id]);
            if (!row) return res.status(404).json({ success: false, error: 'Line not found' });
            const was = readLine(row);
            const r = checkPlantEdit(was, req.body ?? {}, istToday());
            if (!r.ok) return res.status(400).json({ success: false, error: r.error });
            const fields = Object.keys(r.set) as (keyof typeof r.set)[];
            if (!fields.length) return res.json({ success: true });
            await db.execute(
                `UPDATE posm_dispatch_history SET ${fields.map(f => `${f} = ?`).join(', ')}, updated_by = ?${r.statusChanged ? ', status_changed_on = ?' : ''} WHERE id = ?`,
                [...fields.map(f => r.set[f] ?? null), req.user?.id ?? null, ...(r.statusChanged ? [istToday()] : []), was.id]);
            log(req, 'POSM_PLANT_LINE_UPDATED', { line_id: was.id, store_id: was.store_id, item: was.item, before: Object.fromEntries(fields.map(f => [f, (was as any)[f]])), after: r.set });
            await syncDispatchToRequest(was.id, { id: req.user?.id ?? null, name: (req.user as any)?.name ?? null }, 'plant').catch(e => console.error('[POSM sync] plant -> request:', e));
            res.json({ success: true });
        } catch (error) {
            console.error('[POSM plant] update:', error);
            res.status(500).json({ success: false, error: 'Could not save the line' });
        }
    }

    /** Head office changes the order on a plant line: design, colours, qty, branding, Old/New, dispatch to, address (15 Dec 2026). */
    static async plantOrderEdit(req: AuthRequest, res: Response) {
        try {
            const [[row]]: any = await db.execute(`SELECT ${LINE_COLS} FROM posm_dispatch_history WHERE id = ? AND deleted_at IS NULL AND source LIKE 'Plant%'`, [req.params.id]);
            if (!row) return res.status(404).json({ success: false, error: 'Line not found' });
            const was = readLine(row);
            const r = checkOrderEdit({ request_id: row.request_id ?? null, qty: Number(was.qty) }, req.body ?? {});
            if (!r.ok) return res.status(400).json({ success: false, error: r.error });
            const fields = (Object.keys(r.set) as (keyof typeof r.set)[]).filter(f => String(r.set[f] ?? '') !== String((row as any)[f] ?? ''));
            if (!fields.length) return res.json({ success: true });
            const flags = fields.includes('qty') ? JSON.stringify(was.flags.filter(f => f !== 'qty_not_written')) : null;
            await db.execute(
                `UPDATE posm_dispatch_history SET ${fields.map(f => `${f} = ?`).join(', ')}${flags ? ', flags = ?' : ''}, updated_by = ? WHERE id = ?`,
                [...fields.map(f => r.set[f] ?? null), ...(flags ? [flags] : []), req.user?.id ?? null, was.id]);
            log(req, 'POSM_PLANT_ORDER_EDITED', { line_id: was.id, store_id: was.store_id, item: was.item, before: Object.fromEntries(fields.map(f => [f, (row as any)[f] ?? null])), after: Object.fromEntries(fields.map(f => [f, r.set[f] ?? null])) });
            res.json({ success: true });
        } catch (error) {
            console.error('[POSM plant] order edit:', error);
            res.status(500).json({ success: false, error: 'Could not save the order' });
        }
    }

    /**
     * Head office moves a plant line to the other depot (15 Dec 2026). The line
     * and its request item change now; the next sheet sync removes the row from
     * the old depot's tab and adds it to the new one's (flag depot_moved).
     */
    static async plantDepot(req: AuthRequest, res: Response) {
        try {
            const [[row]]: any = await db.execute(`SELECT id, source, status, flags, store_id, item, request_id, request_line FROM posm_dispatch_history WHERE id = ? AND deleted_at IS NULL AND source LIKE 'Plant%'`, [req.params.id]);
            if (!row) return res.status(404).json({ success: false, error: 'Line not found' });
            const r = checkDepotChange(row, req.body?.depot);
            if (!r.ok) return res.status(400).json({ success: false, error: r.error });
            const flags = json<string[]>(row.flags, []).filter(f => f !== 'row_missing' && f !== 'put_back' && f !== 'depot_moved');
            const [u]: any = await db.execute(`UPDATE posm_dispatch_history SET source = ?, flags = ?, updated_by = ? WHERE id = ? AND source = ? AND status = 'Not updated'`,
                [r.source, JSON.stringify([...flags, 'depot_moved']), req.user?.id ?? null, row.id, row.source]);
            if (!u.affectedRows) return res.status(409).json({ success: false, error: 'The line changed meanwhile; reload and try again' });
            if (row.request_id != null && row.request_line != null)
                await db.execute(`UPDATE posm_requests SET items = JSON_SET(items, CONCAT('$[', ?, '].depot'), ?) WHERE id = ? AND JSON_EXTRACT(items, CONCAT('$[', ?, ']')) IS NOT NULL`,
                    [Number(row.request_line), r.depot, row.request_id, Number(row.request_line)]);
            log(req, 'POSM_PLANT_DEPOT_CHANGED', { line_id: row.id, store_id: row.store_id, item: row.item, before: row.source, after: r.source });
            res.json({ success: true });
        } catch (error) {
            console.error('[POSM plant] depot change:', error);
            res.status(500).json({ success: false, error: 'Could not change the depot' });
        }
    }

    /**
     * The Noida office places an FRP / Sample Jacket order with a depot: one
     * line per design. Past a store's limit it needs an approval note.
     */
    static async plantOrder(req: AuthRequest, res: Response) {
        try {
            const depot = String(req.body?.depot ?? '') as Depot;
            if (!DEPOTS[depot]) return res.status(400).json({ success: false, error: 'Pick the depot' });
            const store = await storeInfo(String(req.body?.store_id ?? ''));
            if (!store) return res.status(400).json({ success: false, error: 'Pick the store' });
            const items = (Array.isArray(req.body?.lines) ? req.body.lines : []).slice(0, 50).map((l: any) => ({
                item: l?.item === 'Sample Jacket' ? 'Sample Jacket' : 'FRP',
                design: txt(l?.design, 100), major_colour: txt(l?.major_colour, 50), minor_colour: txt(l?.minor_colour, 50),
                qty: Math.floor(Number(l?.qty)),
            }));
            if (!items.length) return res.status(400).json({ success: false, error: 'Add at least one line' });
            if (items.some((i: any) => !Number.isFinite(i.qty) || i.qty < 1 || i.qty > 1000)) return res.status(400).json({ success: false, error: 'Each line needs a quantity of 1 or more' });
            if (items.some((i: any) => i.item === 'FRP' && !i.design)) return res.status(400).json({ success: false, error: 'Each FRP line needs its design' });
            const [existing]: any = await db.execute(`SELECT item, qty, status FROM posm_dispatch_history WHERE store_id = ? AND deleted_at IS NULL`, [store.id]);
            const settings = (await allowanceFor([String(store.id)])).out.get(String(store.id))!;
            const approvalNeeded = orderNeedsApproval(existing.map((e: any) => ({ ...e, qty: Number(e.qty) })), settings, items);
            const brand = txt(req.body?.brand, 30) ?? (store.brand === 'AC' ? 'AUTOCRUZE' : 'AUTOFORM');
            const order: PlantOrderPayload = {
                depot, store_id: String(store.id), brand, address: txt(req.body?.address, 1000), remarks: txt(req.body?.remarks, 800),
                request_date: isDayStr(req.body?.request_date) ? String(req.body.request_date) : istToday(), items,
            };
            /*
             * Past the store's limit the order needs approval (7 Dec 2026): with
             * a reason it becomes an approval request and goes to the depot only
             * once approved; without one the office is asked for it.
             */
            /* A super admin can switch this approval off (Approvals › Settings): the order then goes straight to the depot. */
            if (approvalNeeded && await approvalOn('plant_order')) {
                const reason = txt(req.body?.approval_reason, 1000);
                if (!reason || reason.length < 3) return res.status(409).json({ success: false, needs_approval: true, error: approvalNeeded });
                const me = { id: req.user?.id ?? null, name: (req.user as any)?.name ?? (req.user as any)?.email ?? null };
                const scope = [...new Set(items.map((i: OrderItem) => i.item))] as string[];
                if (!(await approversOf('plant_order', scope)).some(a => a.id !== me.id)) {
                    return res.status(400).json({ success: false, error: 'Nobody else can approve plant orders yet. A super admin ticks an approver in Admin Access' });
                }
                const lines = existing.map((e: any) => ({ ...e, qty: Number(e.qty) }));
                const sum = summarise(lines, settings);
                const rows = (['FRP', 'Sample Jacket'] as const).map(item => {
                    const add = items.filter((i: OrderItem) => i.item === item).reduce((n: number, i: OrderItem) => n + i.qty, 0);
                    const v = item === 'FRP' ? sum.frp : sum.jacket;
                    const limit = item === 'FRP' ? settings.frp_limit : settings.jacket_limit;
                    const after = v.sent + v.pending + add;
                    return { item, limit, sent: v.sent, pending: v.pending, ask: add, after, over: limit === null ? 0 : Math.max(0, after - limit) };
                }).filter(x => x.ask > 0);
                const parts: ApprovalPart[] = orderParts(items);
                const request = await requestApproval({
                    type: 'plant_order', storeId: String(store.id),
                    title: `${store.store_name} · ${items.map((i: OrderItem) => `${lineLabel(i)} × ${i.qty}`).join(', ')}`,
                    summary: {
                        kind: 'order', store: { id: store.id, name: store.store_name, code: store.store_code, city: store.city, brand: store.brand, store_type: settings.store_type === 'new' ? 'New store' : 'Old store' },
                        depot: depotName(depot), rows, lines: items,
                    },
                    payload: order, parts, reason, by: me, scope,
                });
                log(req, 'POSM_PLANT_ORDER_APPROVAL_ASKED', { store_id: store.id, store: store.store_name, depot, lines: items, ref: request.ref });
                return res.json({ success: true, approval: { ref: request.ref, status: request.status }, added: 0 });
            }
            await placePlantOrder(order, null, req.user?.id ?? null);
            log(req, 'POSM_PLANT_ORDER', { store_id: store.id, store: store.store_name, depot, lines: items });
            res.json({ success: true, added: items.length });
        } catch (error) {
            console.error('[POSM plant] order:', error);
            res.status(500).json({ success: false, error: 'Could not place the order' });
        }
    }

    /* ---------- The Noida office: one dispatch, many items ---------- */

    /** The Noida office's dispatches, one row each like its sheet, with a quantity per item. */
    static async noidaDispatches(req: AuthRequest, res: Response) {
        try {
            const [rows]: any = await db.query(
                `SELECT h.${LINE_COLS.split(',').map(c => c.trim()).join(', h.')}, vd.store_name AS portal_store_name, CASE WHEN vd.id IS NULL THEN NULL ELSE COALESCE(vd.allowed_brands, 'AF') END AS store_brands, pr.ticket_id
                   FROM posm_dispatch_history h LEFT JOIN vendor_details vd ON vd.id = h.store_id LEFT JOIN posm_requests pr ON pr.id = h.request_id
                  WHERE h.deleted_at IS NULL AND h.source = ? ORDER BY (h.urgent = 1 AND ${OPEN_SQL}) DESC, COALESCE(h.dispatch_date, h.request_date) DESC, h.sheet_row`, [NOIDA_SOURCE]);
            const groups = new Map<string, any>();
            for (const r of rows) {
                const l = readLine(r);
                const key = noidaGroupKey(l);
                const g = groups.get(key) ?? {
                    key, line_ids: [] as string[], store_id: l.store_id, store_code: l.store_code, store_name: r.portal_store_name ? String(r.portal_store_name).trim() : l.sheet_store_name, store_brands: r.store_brands ?? null,
                    distributor: l.distributor, asm: l.asm, state: l.state, dispatch_date: l.dispatch_date, dispatched_by: l.dispatched_by, courier: l.courier, docket_no: l.docket_no,
                    delivery_date: l.delivery_date, status: l.status, remarks: l.remarks, items: {} as Record<string, number>, flags: [] as string[], tickets: [] as string[],
                    urgent: false, urgent_by: null as string | null,
                };
                if (l.urgent && !g.urgent) { g.urgent = true; g.urgent_by = l.urgent_by; }
                if ((l as any).ticket_id && !g.tickets.includes((l as any).ticket_id)) g.tickets.push((l as any).ticket_id);
                g.line_ids.push(l.id);
                g.items[l.item] = (g.items[l.item] ?? 0) + l.qty;
                if (!g.remarks && l.remarks) g.remarks = l.remarks;
                for (const f of l.flags) if (!g.flags.includes(f)) g.flags.push(f);
                groups.set(key, g);
            }
            res.json({ success: true, dispatches: [...groups.values()] });
        } catch (error) {
            console.error('[POSM noida] list:', error);
            res.status(500).json({ success: false, error: 'Could not load the dispatches' });
        }
    }

    /**
     * Saves a Noida office dispatch: new (no line_ids) or an existing one. The
     * shared details go on every line; each item's quantity updates its line,
     * adds one, or removes it at 0.
     */
    static async noidaSave(req: AuthRequest, res: Response) {
        try {
            const b = req.body ?? {};
            const ids: string[] = Array.isArray(b.line_ids) ? b.line_ids.map(String).slice(0, 100) : [];
            const status = String(b.status ?? 'Dispatched');
            if (!(POSM_STATUSES as readonly string[]).includes(status)) return res.status(400).json({ success: false, error: 'Pick a status' });
            for (const f of ['dispatch_date', 'delivery_date']) if (b[f] && !isDayStr(b[f])) return res.status(400).json({ success: false, error: 'Enter the date as a date' });
            if (b.dispatch_date && b.dispatch_date > istToday()) return res.status(400).json({ success: false, error: 'The dispatch date cannot be in the future' });
            const items: Record<string, number> = {};
            for (const [k, v] of Object.entries(b.items ?? {})) {
                const n = Math.floor(Number(v));
                if (!(POSM_ITEMS as readonly string[]).includes(k)) continue;
                if (!Number.isFinite(n) || n < 0 || n > 100000) return res.status(400).json({ success: false, error: `Enter a quantity for ${k}` });
                if (n > 0) items[k] = n;
            }
            if (!Object.keys(items).length) return res.status(400).json({ success: false, error: 'Enter at least one item' });
            const shared = {
                dispatch_date: b.dispatch_date || null, delivery_date: b.delivery_date || null, status,
                dispatched_by: txt(b.dispatched_by, 80), courier: txt(b.courier, 80), docket_no: txt(b.docket_no, 80), remarks: txt(b.remarks, 1000),
            };
            let existing: any[] = [];
            if (ids.length) {
                const [found]: any = await db.query(`SELECT ${LINE_COLS} FROM posm_dispatch_history WHERE id IN (?) AND deleted_at IS NULL AND source = ?`, [ids, NOIDA_SOURCE]);
                existing = found;
                if (!existing.length) return res.status(404).json({ success: false, error: 'Dispatch not found' });
            }
            const was = existing.map(readLine);
            /* A line from a POSM request is removed by rejecting the item on the request, not here. */
            const fromRequest = was.find((l: any) => l.request_id && !items[l.item]);
            if (fromRequest) return res.status(400).json({ success: false, error: `${fromRequest.item} comes from a POSM request: reject it on the request instead of setting it to 0` });
            const store = was[0]?.store_id ? await storeInfo(was[0].store_id) : await storeInfo(String(b.store_id ?? ''));
            if (!was.length && !store) return res.status(400).json({ success: false, error: 'Pick the store' });
            const first = was[0];
            const newGroup = uuidv4();
            const conn = await db.getConnection();
            try {
                await conn.beginTransaction();
                const byItem = new Map<string, any[]>();
                for (const l of was) byItem.set(l.item, [...(byItem.get(l.item) ?? []), l]);
                /* Each item keeps one line with the new quantity; any other line of it (or all, at 0) is removed. */
                for (const [item, ls] of byItem) {
                    const keep = items[item] ? ls[0] : null;
                    if (keep) {
                        await conn.execute(`UPDATE posm_dispatch_history SET qty = ?, status = ?, dispatch_date = ?, delivery_date = ?, dispatched_by = ?, courier = ?, docket_no = ?, remarks = ?, updated_by = ?${keep.status !== status ? ', status_changed_on = CURDATE()' : ''} WHERE id = ?`,
                            [items[item], shared.status, shared.dispatch_date, shared.delivery_date, shared.dispatched_by, shared.courier, shared.docket_no, shared.remarks, req.user?.id ?? null, keep.id]);
                    }
                    for (const x of ls) {
                        if (x === keep) continue;
                        await conn.execute('UPDATE posm_dispatch_history SET deleted_at = NOW(), updated_by = ? WHERE id = ?', [req.user?.id ?? null, x.id]);
                    }
                }
                for (const [item, qty] of Object.entries(items)) {
                    if (byItem.has(item)) continue;
                    await conn.execute(
                        `INSERT INTO posm_dispatch_history (id, source, store_id, store_code, sheet_store_name, city, state, distributor, asm, item, qty, status, dispatch_date, delivery_date, dispatched_by, courier, docket_no, remarks, flags, updated_by, dispatch_group)
                         VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, '[]', ?, ?)`,
                        [uuidv4(), NOIDA_SOURCE, store?.id ?? first?.store_id ?? null, store?.store_code ?? first?.store_code ?? null, store?.store_name ?? first?.sheet_store_name ?? null,
                            store?.city ?? first?.city ?? null, store?.state ?? first?.state ?? null, store?.distributor ?? first?.distributor ?? null, store?.asm ?? first?.asm ?? null,
                            item, qty, shared.status, shared.dispatch_date, shared.delivery_date, shared.dispatched_by, shared.courier, shared.docket_no, shared.remarks, req.user?.id ?? null,
                            /* One dispatch is one row in the Noida sheet. */ (first as any)?.dispatch_group ?? newGroup]);
                }
                await conn.commit();
            } catch (e) { await conn.rollback(); throw e; } finally { conn.release(); }
            log(req, ids.length ? 'POSM_NOIDA_DISPATCH_EDITED' : 'POSM_NOIDA_DISPATCH_ADDED', { store_id: store?.id ?? first?.store_id ?? null, line_ids: ids, items, ...shared });
            for (const id of ids) await syncDispatchToRequest(id, { id: req.user?.id ?? null, name: (req.user as any)?.name ?? null }, 'noida').catch(e => console.error('[POSM sync] noida -> request:', e));
            res.json({ success: true });
        } catch (error) {
            console.error('[POSM noida] save:', error);
            res.status(500).json({ success: false, error: 'Could not save the dispatch' });
        }
    }

    /* ---------- The plant and Noida sheets ---------- */

    /** The latest syncs with the plant's and Noida office's sheets. */
    static async sheetSyncStatus(req: AuthRequest, res: Response) {
        try {
            const [rows]: any = await db.query('SELECT id, started_at, finished_at, ok, report, error FROM posm_sheet_sync_runs ORDER BY id DESC LIMIT 10');
            res.json({ success: true, runs: rows.map((r: any) => ({ ...r, report: json(r.report, null) })), off: process.env.POSM_SHEET_SYNC === 'off' });
        } catch (error) {
            console.error('[POSM sheets] status:', error);
            res.status(500).json({ success: false, error: 'Could not load the sheet sync' });
        }
    }

    /** Syncs with the sheets now instead of waiting for the next 5 minutes; with `dryRun`, only reports what a sync would do. */
    static async sheetSyncNow(req: AuthRequest, res: Response) {
        try {
            const dryRun = req.query.dryRun === '1' || req.body?.dryRun === true;
            /* With the sync switched off, "Run now" is off too (4 Dec: the Ludhiana PORTAL IDs were out of line
               with their rows, and every manual run copied updates into the wrong lines). Previews still work. */
            if (!dryRun && process.env.POSM_SHEET_SYNC === 'off') {
                return res.status(423).json({ success: false, error: 'The sheet sync is switched off while the plant sheet is being checked. Preview still works.' });
            }
            const report = await runPosmSheetSync({ dryRun });
            if (!dryRun) log(req, 'POSM_SHEET_SYNC_RUN', { tabs: report.tabs.map(({ notes: _n, samples: _s, ...t }) => t) });
            res.json({ success: true, report });
        } catch (error: any) {
            res.status(error?.message?.includes('already running') ? 409 : 500).json({ success: false, error: error?.message || 'Could not sync with the sheets' });
        }
    }

    /**
     * Mark dispatch lines urgent, or not, so the plant or the Noida office sends them first (30 Nov).
     * Only ever by hand: nothing is marked urgent on its own.
     * PUT /api/posm/admin/history/urgent (head office, or the plant on its own lines) and /api/asm-portal/posm-lines/urgent (the store's ASM,
     * own stores' lines only) — { line_ids: string[], urgent: boolean }. Stores never see the mark.
     */
    static async setLinesUrgent(req: AuthRequest, res: Response) {
        /* Dispatch line ids are UUIDs (CHAR(36)). Until 5 Dec this checked for digits, so every line was dropped as "No lines picked". */
        const LINE_ID = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;
        try {
            const ids = [...new Set((Array.isArray(req.body?.line_ids) ? req.body.line_ids : []).map((x: unknown) => String(x)).filter((x: string) => LINE_ID.test(x)))].slice(0, 200);
            if (!ids.length) return res.status(400).json({ success: false, error: 'No lines picked' });
            const urgent = req.body?.urgent === true;
            const isAsm = req.user?.role === 'asm';
            let asmName: string | null = null;
            const [rows]: any = await db.query('SELECT h.id, h.store_id, h.item, h.source, vd.asm_id FROM posm_dispatch_history h LEFT JOIN vendor_details vd ON vd.id = h.store_id WHERE h.id IN (?) AND h.deleted_at IS NULL', [ids]);
            if (rows.length !== ids.length) return res.status(404).json({ success: false, error: 'Line not found' });
            if (isAsm) {
                const [[a]]: any = await db.execute('SELECT id, name FROM asms WHERE profile_id = ? LIMIT 1', [req.user!.id]);
                if (!a || rows.some((r: any) => String(r.asm_id ?? '') !== String(a.id))) return res.status(404).json({ success: false, error: 'Line not found' });
                asmName = a.name ?? null;
            }
            /* The plant switch alone (no POSM / Noida office edit): its own depot lines only, marked as the plant. */
            const perms = (req.user as any)?.permissions ?? {};
            const plantOnly = !isAsm && !(req.user as any)?.isSuperAdmin && !perms.posm?.write && !perms.posm_noida?.write;
            if (plantOnly && rows.some((r: any) => !/^Plant/i.test(String(r.source ?? '')))) return res.status(403).json({ success: false, error: 'The plant can mark its own lines only' });
            const name = (req.user as any)?.name;
            const by = !urgent ? null : plantOnly ? `Plant${name ? ` · ${name}` : ''}`.slice(0, 120) : urgentBy(req, isAsm ? 'asm' : 'admin', asmName);
            await db.query('UPDATE posm_dispatch_history SET urgent = ?, urgent_by = ?, urgent_at = ? WHERE id IN (?)', [urgent ? 1 : 0, by, urgent ? new Date() : null, ids]);
            await ActivityLogService.log({
                adminId: req.user!.id, adminName: (req.user as any)?.name, adminEmail: (req.user as any)?.email,
                actionType: urgent ? 'POSM_LINE_MARKED_URGENT' : 'POSM_LINE_URGENT_REMOVED', targetType: 'POSM_DISPATCH_LINE', targetId: ids.join(','),
                details: { by: isAsm ? 'asm' : plantOnly ? 'plant' : 'admin', lines: ids, items: rows.map((r: any) => r.item) }, ipAddress: req.ip || req.socket?.remoteAddress,
            }).catch(() => {});
            res.json({ success: true, urgent, urgent_by: by });
        } catch (error) {
            console.error('[POSM history] urgent:', error);
            res.status(500).json({ success: false, error: 'Could not change it' });
        }
    }

    /** A store's own view: what it has received and what is on the way. */
    static async mine(req: AuthRequest, res: Response) {
        try {
            const vendor = req.user?.id ? await vendorRepository.findByUserId(req.user.id) : null;
            if (!vendor) return res.status(404).json({ success: false, error: 'Store not found' });
            const storeId = String(vendor.id);
            const [rows]: any = await db.execute(
                `SELECT h.${LINE_COLS.split(',').map(c => c.trim()).join(', h.')}, pr.ticket_id AS req_ticket
                   FROM posm_dispatch_history h LEFT JOIN posm_requests pr ON pr.id = h.request_id
                  WHERE h.store_id = ? AND h.deleted_at IS NULL ORDER BY COALESCE(h.dispatch_date, h.request_date) DESC, h.item`, [storeId]);
            /*
             * The store sees what was sent, what is coming and which request it answers;
             * never head office's notes (reason, remarks, flags), the expected date or
             * the urgent mark (decided 27 Nov).
             */
            const lines = rows.map((r: any) => ({ ...readLine(r), ticket_id: r.req_ticket ?? null }))
                .map(({ id, source, item, design, major_colour, minor_colour, qty, status, request_date, dispatch_date, delivery_date, courier, docket_no, dispatch_group, ticket_id }: any) =>
                    ({ id, from: /^Plant/i.test(source) ? 'Plant' : 'Head office', item, design, major_colour, minor_colour, qty, status, request_date, dispatch_date, delivery_date, courier, docket_no, dispatch_group: dispatch_group ?? null, ticket_id }));
            const settings = (await allowanceFor([storeId])).out.get(storeId)!;
            const summary = summarise(lines, settings);
            res.json({ success: true, summary, store_type: settings.store_type, lines, approvals: await storeApprovals(storeId) });
        } catch (error) {
            console.error('[POSM history] mine:', error);
            res.status(500).json({ success: false, error: 'Could not load what you have received' });
        }
    }
}
