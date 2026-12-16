import db from '../config/database.js';
import { Line, SEAT, scopeSql } from './distributorLines.js';
import { linesByStore } from './distributorScope.js';

/**
 * A distributor's view of the stores mapped to it: their warranties and claims,
 * read only (9 Dec 2026). A store that is also the distributor (both) is left
 * out: its own franchise data shows on its franchise side, never here. No
 * customer name, phone or address is returned: store, UID, product, dates and
 * status only.
 *
 * 16 Dec 2026: only the lines the distributor supplies each store (seat covers
 * by the seat cover switch, EV / PPF and any later kind by a tick in Network),
 * and only those lines' warranties and claims (distributorLines.ts).
 */

export interface MappedStore { store_id: string; user_id: string; store_name: string; store_code: string | null; city: string | null }

/** The stores mapped to a distributor record, without the distributor's own store. */
export async function mappedStores(distributorId: string): Promise<MappedStore[]> {
    const [rows]: any = await db.execute(
        `SELECT vd.id AS store_id, vd.user_id, vd.store_name, vd.store_code, vd.city
           FROM franchise_distributors fd
           JOIN vendor_details vd ON vd.user_id = fd.franchise_user_id
           JOIN distributors d ON d.id = fd.distributor_id
          WHERE fd.distributor_id = ? AND (d.profile_id IS NULL OR vd.user_id <> d.profile_id)
          ORDER BY vd.store_name`,
        [distributorId]
    );
    return rows.map((r: any) => ({ store_id: String(r.store_id), user_id: String(r.user_id), store_name: String(r.store_name ?? '').trim(), store_code: r.store_code ?? null, city: r.city ?? null }));
}

/** The mapped stores this distributor supplies any line to, with those lines. */
export async function suppliedStores(distributorId: string): Promise<{ stores: MappedStore[]; lines: Map<string, Set<Line>> }> {
    const [all, lines] = await Promise.all([mappedStores(distributorId), linesByStore(distributorId)]);
    const stores = all.filter(s => (lines.get(s.store_id)?.size ?? 0) > 0);
    return { stores, lines: new Map(stores.map(s => [s.store_id, lines.get(s.store_id)!])) };
}

/** Only the stores asked for (one, or all). */
const only = (lines: Map<string, Set<Line>>, storeId?: string) => storeId && lines.has(storeId) ? new Map([[storeId, lines.get(storeId)!]]) : lines;

/** A warranty belongs to a store by its store id, or (before it had one) by who submitted it. */
export function warrantyScope(stores: MappedStore[], lines: Map<string, Set<Line>>) {
    const userOf = new Map(stores.map(s => [s.store_id, s.user_id]));
    return scopeSql(lines,
        ids => ({ sql: '(w.vendor_details_id IN (?) OR (w.vendor_details_id IS NULL AND w.user_id IN (?)))', params: [ids, ids.map(i => userOf.get(i) ?? '')] }),
        types => ({ sql: 'w.product_type IN (?)', params: [types] }));
}

/** A claim is a line's by its warranty; a claim with no warranty on the portal counts as seat covers. */
export function claimScope(lines: Map<string, Set<Line>>) {
    return scopeSql(lines,
        ids => ({ sql: 'c.store_id IN (?)', params: [ids] }),
        (types, line) => line === SEAT
            ? { sql: 'NOT EXISTS (SELECT 1 FROM warranty_registrations wx WHERE wx.uid = c.warranty_uid AND wx.product_type NOT IN (?))', params: [types] }
            : { sql: 'EXISTS (SELECT 1 FROM warranty_registrations wx WHERE wx.uid = c.warranty_uid AND wx.product_type IN (?))', params: [types] });
}

/** The distributor record of a signed-in user, if they are one. */
export async function distributorOfUser(userId: string): Promise<string | null> {
    const [[d]]: any = await db.execute('SELECT id FROM distributors WHERE profile_id = ? LIMIT 1', [userId]);
    return d ? String(d.id) : null;
}

const PAGE = 50;
const page = (v: unknown) => Math.max(1, Math.floor(Number(v) || 1));

/** Store warranties with each store's counts. Filters: store, status, UID search, page. */
export async function storeWarranties(distributorId: string, q: { store_id?: string; status?: string; search?: string; page?: unknown }) {
    const { stores, lines } = await suppliedStores(distributorId);
    const empty = { stores: stores.map(s => ({ ...s, total: 0, validated: 0, pending: 0, rejected: 0 })), rows: [], total: 0, page: 1, pages: 1 };
    if (!stores.length) return empty;
    const all = warrantyScope(stores, lines), mine = warrantyScope(stores, only(lines, q.store_id));

    const [counts]: any = await db.query(
        `SELECT COALESCE(w.vendor_details_id, vd.id) AS store_id, COUNT(*) AS total,
                SUM(w.status = 'validated') AS validated, SUM(w.status IN ('pending', 'pending_vendor')) AS pending, SUM(w.status = 'rejected') AS rejected
           FROM warranty_registrations w LEFT JOIN vendor_details vd ON w.vendor_details_id IS NULL AND vd.user_id = w.user_id
          WHERE ${all.sql}
          GROUP BY COALESCE(w.vendor_details_id, vd.id)`,
        all.params
    );
    const byStore = new Map<string, any>(counts.map((c: any) => [String(c.store_id), c]));

    const where = [mine.sql]; const params: unknown[] = [...mine.params];
    const status = String(q.status ?? '');
    if (status === 'pending') where.push(`w.status IN ('pending', 'pending_vendor')`);
    else if (status === 'validated' || status === 'rejected') { where.push('w.status = ?'); params.push(status); }
    const search = String(q.search ?? '').trim();
    if (search) { where.push('w.uid LIKE ?'); params.push(`%${search.replace(/[%_]/g, '')}%`); }

    const [[{ n }]]: any = await db.query(`SELECT COUNT(*) AS n FROM warranty_registrations w WHERE ${where.join(' AND ')}`, params);
    const pages = Math.max(1, Math.ceil(Number(n) / PAGE)); const p = Math.min(page(q.page), pages);
    const [rows]: any = await db.query(
        `SELECT w.uid, w.product_type, JSON_UNQUOTE(JSON_EXTRACT(w.product_details, '$.productName')) AS product_name,
                w.purchase_date, w.created_at, w.status, COALESCE(w.vendor_details_id, vd.id) AS store_id
           FROM warranty_registrations w LEFT JOIN vendor_details vd ON w.vendor_details_id IS NULL AND vd.user_id = w.user_id
          WHERE ${where.join(' AND ')} ORDER BY w.created_at DESC LIMIT ${PAGE} OFFSET ${(p - 1) * PAGE}`,
        params
    );
    const name = new Map(stores.map(s => [s.store_id, s.store_name]));
    return {
        stores: stores.map(s => { const c = byStore.get(s.store_id); return { ...s, total: Number(c?.total ?? 0), validated: Number(c?.validated ?? 0), pending: Number(c?.pending ?? 0), rejected: Number(c?.rejected ?? 0) }; }),
        rows: rows.map((r: any) => ({
            uid: r.uid, store_id: r.store_id ? String(r.store_id) : null, store_name: name.get(String(r.store_id)) ?? '',
            product: r.product_name || r.product_type || null, purchase_date: r.purchase_date, created_at: r.created_at,
            status: r.status === 'pending_vendor' ? 'pending' : r.status,
        })),
        total: Number(n), page: p, pages,
    };
}

/** Claims on the mapped stores, with each store's counts. Filters: store, open/closed, UID or claim no search, page. */
export async function storeClaims(distributorId: string, q: { store_id?: string; state?: string; search?: string; page?: unknown }) {
    const { stores, lines } = await suppliedStores(distributorId);
    if (!stores.length) return { stores: [], rows: [], total: 0, page: 1, pages: 1 };
    const all = claimScope(lines), mine = claimScope(only(lines, q.store_id));

    const [counts]: any = await db.query(
        `SELECT c.store_id, COUNT(*) AS total, SUM(c.status NOT IN ('closed', 'rejected')) AS open FROM warranty_claims c WHERE ${all.sql} GROUP BY c.store_id`,
        all.params
    );
    const byStore = new Map<string, any>(counts.map((c: any) => [String(c.store_id), c]));

    const where = [mine.sql]; const params: unknown[] = [...mine.params];
    if (q.state === 'open') where.push(`c.status NOT IN ('closed', 'rejected')`);
    else if (q.state === 'closed') where.push(`c.status IN ('closed', 'rejected')`);
    const search = String(q.search ?? '').trim().replace(/[%_]/g, '');
    if (search) { where.push('(c.warranty_uid LIKE ? OR c.claim_no LIKE ?)'); params.push(`%${search}%`, `%${search}%`); }

    const [[{ n }]]: any = await db.query(`SELECT COUNT(*) AS n FROM warranty_claims c WHERE ${where.join(' AND ')}`, params);
    const pages = Math.max(1, Math.ceil(Number(n) / PAGE)); const p = Math.min(page(q.page), pages);
    const [rows]: any = await db.query(
        `SELECT c.claim_no, c.warranty_uid, c.kind, c.request_type, c.problem, c.status, c.created_at, c.updated_at, c.store_id,
                JSON_UNQUOTE(JSON_EXTRACT(c.snapshot, '$.product_name')) AS product_name
           FROM warranty_claims c WHERE ${where.join(' AND ')} ORDER BY c.created_at DESC LIMIT ${PAGE} OFFSET ${(p - 1) * PAGE}`,
        params
    );
    const name = new Map(stores.map(s => [s.store_id, s.store_name]));
    return {
        stores: stores.map(s => { const c = byStore.get(s.store_id); return { ...s, total: Number(c?.total ?? 0), open: Number(c?.open ?? 0) }; }),
        rows: rows.map((r: any) => ({
            claim_no: r.claim_no, uid: r.warranty_uid, store_id: String(r.store_id), store_name: name.get(String(r.store_id)) ?? '',
            kind: r.kind, request_type: r.request_type, problem: r.problem, product: r.product_name || null,
            status: r.status, created_at: r.created_at, updated_at: r.updated_at,
        })),
        total: Number(n), page: p, pages,
    };
}
