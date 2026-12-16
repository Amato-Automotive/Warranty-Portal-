import db from '../config/database.js';
import { Line, lineLabel, seesPosmRequest } from './distributorLines.js';
import { linesByStore, suppliersOfStore } from './distributorScope.js';
import { claimScope, mappedStores, warrantyScope } from './distributorStores.service.js';

/**
 * "My Stores" for a distributor (16 Dec 2026): every store mapped to it, each
 * with its activity in one place. The same privacy rule as the rest of the
 * distributor side (distributorLines.ts):
 *  - warranties and claims of a store only for the lines this distributor
 *    supplies it (seat covers, EV / PPF, …, as head office mapped them);
 *  - POSM only as its seat cover distributor (its own requests always show);
 *  - orders only the ones the store placed with this distributor.
 * No customer name, phone or address is ever returned.
 */

const POSM_DONE = ['delivered', 'closed', 'rejected'];
const ORDER_OPEN = ['pending', 'processing', 'shipped'];

const iso = (v: unknown) => (v ? new Date(v as string).toISOString() : null);
const latest = (...v: (string | null)[]) => v.filter(Boolean).sort().at(-1) ?? null;

async function distributorUser(distributorId: string): Promise<string | null> {
    const [[d]]: any = await db.execute('SELECT profile_id FROM distributors WHERE id = ? LIMIT 1', [distributorId]);
    return d?.profile_id ? String(d.profile_id) : null;
}

/** The POSM requests of these stores this distributor may see (its own, or of stores whose seat covers it supplies). */
async function visiblePosm(distributorId: string, storeIds: string[], lines: Map<string, Set<Line>>) {
    if (!storeIds.length) return [];
    const me = await distributorUser(distributorId);
    const [rows]: any = await db.query(
        `SELECT r.id, r.ticket_id, r.status, r.created_by, r.created_at, r.updated_at, r.franchise_id AS store_id
           FROM posm_requests r WHERE r.franchise_id IN (?) ORDER BY r.created_at DESC`,
        [storeIds]
    );
    return rows.filter((r: any) => seesPosmRequest(Boolean(me) && String(r.created_by ?? '') === me, lines.get(String(r.store_id))));
}

export async function myStoresOverview(distributorId: string) {
    const stores = await mappedStores(distributorId);
    if (!stores.length) return { stores: [] };
    const lines = await linesByStore(distributorId);
    const ids = stores.map(s => s.store_id);
    const supplied = new Map<string, Set<Line>>(stores.filter(s => (lines.get(s.store_id)?.size ?? 0) > 0).map(s => [s.store_id, lines.get(s.store_id)!]));

    const [brands]: any = await db.query('SELECT id, COALESCE(allowed_brands, \'AF\') AS brands FROM vendor_details WHERE id IN (?)', [ids]);
    const brandOf = new Map<string, string>(brands.map((b: any) => [String(b.id), String(b.brands)]));

    const w = new Map<string, any>(); const c = new Map<string, any>();
    if (supplied.size) {
        const ws = warrantyScope(stores, supplied);
        const [wr]: any = await db.query(
            `SELECT COALESCE(w.vendor_details_id, vd.id) AS store_id, COUNT(*) AS total,
                    SUM(w.created_at >= DATE_FORMAT(CURDATE(), '%Y-%m-01')) AS month,
                    SUM(w.status IN ('pending', 'pending_vendor')) AS pending, MAX(w.created_at) AS last_at
               FROM warranty_registrations w LEFT JOIN vendor_details vd ON w.vendor_details_id IS NULL AND vd.user_id = w.user_id
              WHERE ${ws.sql}
              GROUP BY COALESCE(w.vendor_details_id, vd.id)`,
            ws.params
        );
        wr.forEach((r: any) => w.set(String(r.store_id), r));
        const cs = claimScope(supplied);
        const [cr]: any = await db.query(
            `SELECT c.store_id, COUNT(*) AS total, SUM(c.status NOT IN ('closed', 'rejected')) AS open, MAX(c.created_at) AS last_at
               FROM warranty_claims c WHERE ${cs.sql} GROUP BY c.store_id`,
            cs.params
        );
        cr.forEach((r: any) => c.set(String(r.store_id), r));
    }

    const p = new Map<string, { total: number; open: number; last_at: string | null }>();
    for (const r of await visiblePosm(distributorId, ids, lines)) {
        const k = String(r.store_id); const cur = p.get(k) ?? { total: 0, open: 0, last_at: null };
        cur.total++; if (!POSM_DONE.includes(r.status)) cur.open++; cur.last_at = latest(cur.last_at, iso(r.created_at));
        p.set(k, cur);
    }

    const [or]: any = await db.query(
        `SELECT vendor_id, COUNT(*) AS total, SUM(status IN (?)) AS open, MAX(created_at) AS last_at
           FROM store_orders WHERE distributor_id = ? AND vendor_id IN (?) GROUP BY vendor_id`,
        [ORDER_OPEN, distributorId, stores.map(s => s.user_id)]
    );
    const o = new Map<string, any>(or.map((r: any) => [String(r.vendor_id), r]));

    return {
        stores: stores.map(s => {
            const mine = [...(supplied.get(s.store_id) ?? [])].sort();
            const has = mine.length > 0;
            const ws = w.get(s.store_id), cs = c.get(s.store_id), ps = p.get(s.store_id), os = o.get(s.user_id);
            return {
                store_id: s.store_id, store_name: s.store_name, store_code: s.store_code, city: s.city,
                brands: brandOf.get(s.store_id) ?? 'AF', seat_covers: mine.includes('seat-cover'),
                lines: mine.map(l => ({ key: l, label: lineLabel(l) })),
                warranties: has ? { total: Number(ws?.total ?? 0), month: Number(ws?.month ?? 0), pending: Number(ws?.pending ?? 0) } : null,
                claims: has ? { total: Number(cs?.total ?? 0), open: Number(cs?.open ?? 0) } : null,
                posm: { total: ps?.total ?? 0, open: ps?.open ?? 0 },
                orders: { total: Number(os?.total ?? 0), open: Number(os?.open ?? 0) },
                last_activity: latest(iso(ws?.last_at), iso(cs?.last_at), ps?.last_at ?? null, iso(os?.last_at)),
            };
        }),
    };
}

export type ActivityKind = 'warranty' | 'claim' | 'posm' | 'order';
export interface Activity { kind: ActivityKind; at: string; ref: string | null; title: string | null; status: string }

/** One store's latest activity, newest first, at most `limit` (default 40). Null when the store is not this distributor's. */
export async function myStoreActivity(distributorId: string, storeId: string, limit = 40): Promise<{ store_id: string; seat_covers: boolean; lines: { key: Line; label: string }[]; items: Activity[] } | null> {
    const store = (await mappedStores(distributorId)).find(s => s.store_id === storeId);
    if (!store) return null;
    const lines = await linesByStore(distributorId);
    const mine = lines.get(storeId) ?? new Set<Line>();
    const seat = mine.has('seat-cover');
    const items: Activity[] = [];

    if (mine.size) {
        const one = new Map([[storeId, mine]]);
        const ws = warrantyScope([store], one), cs = claimScope(one);
        const [wr]: any = await db.query(
            `SELECT w.uid, w.product_type, JSON_UNQUOTE(JSON_EXTRACT(w.product_details, '$.productName')) AS product_name, w.status, w.created_at
               FROM warranty_registrations w
              WHERE ${ws.sql}
              ORDER BY w.created_at DESC LIMIT ?`,
            [...ws.params, limit]
        );
        wr.forEach((r: any) => items.push({ kind: 'warranty', at: iso(r.created_at)!, ref: r.uid ?? null, title: r.product_name || r.product_type || null, status: r.status === 'pending_vendor' ? 'pending' : r.status }));
        const [cr]: any = await db.query(
            `SELECT c.claim_no, c.warranty_uid, c.problem, c.status, c.created_at FROM warranty_claims c
              WHERE ${cs.sql}
              ORDER BY c.created_at DESC LIMIT ?`,
            [...cs.params, limit]
        );
        cr.forEach((r: any) => items.push({ kind: 'claim', at: iso(r.created_at)!, ref: r.claim_no ?? null, title: r.problem ?? null, status: r.status }));
    }

    (await visiblePosm(distributorId, [storeId], lines)).slice(0, limit)
        .forEach((r: any) => items.push({ kind: 'posm', at: iso(r.created_at)!, ref: r.ticket_id ?? null, title: null, status: r.status }));

    const [or]: any = await db.query(
        `SELECT id, total_amount, status, created_at FROM store_orders WHERE distributor_id = ? AND vendor_id = ? ORDER BY created_at DESC LIMIT ?`,
        [distributorId, store.user_id, limit]
    );
    or.forEach((r: any) => items.push({ kind: 'order', at: iso(r.created_at)!, ref: String(r.id).slice(0, 8).toUpperCase(), title: r.total_amount != null ? String(r.total_amount) : null, status: r.status }));

    items.sort((a, b) => b.at.localeCompare(a.at));
    return { store_id: storeId, seat_covers: seat, lines: [...mine].sort().map(l => ({ key: l, label: lineLabel(l) })), items: items.slice(0, limit) };
}

/**
 * The store's side of the same mapping (16 Dec 2026): who supplies it what,
 * and what it has bought from each on the portal, so both ends can be checked
 * against each other. Seat cover bills on Buy More are the store's own record
 * of seat cover purchases; they are not tied to a distributor here.
 */
export async function storeSuppliers(storeUserId: string) {
    const [[store]]: any = await db.query('SELECT id FROM vendor_details WHERE user_id = ? LIMIT 1', [storeUserId]);
    if (!store) return null;
    const suppliers = await suppliersOfStore(storeUserId);
    const ids = suppliers.map((s: { distributor_id: string }) => s.distributor_id);
    const [orders]: any = ids.length ? await db.query(
        `SELECT distributor_id, COUNT(*) AS total, SUM(status IN (?)) AS open, SUM(CASE WHEN status <> 'cancelled' THEN total_amount ELSE 0 END) AS value, MAX(created_at) AS last_at
           FROM store_orders WHERE vendor_id = ? AND distributor_id IN (?) GROUP BY distributor_id`,
        [ORDER_OPEN, storeUserId, ids]
    ) : [[]];
    const byDist = new Map<string, any>(orders.map((o: any) => [String(o.distributor_id), o]));
    const [bills]: any = await db.query(
        `SELECT sets, invoice_date FROM scheme_buy_invoices WHERE store_id = ? AND status = 'approved'`, [String(store.id)]);
    const setsOf = (v: unknown) => { const o = typeof v === 'string' ? (() => { try { return JSON.parse(v); } catch { return {}; } })() : (v ?? {}); return Object.values(o as Record<string, unknown>).reduce<number>((a, n) => a + (Number(n) || 0), 0); };
    return {
        suppliers: suppliers.map((s: any) => {
            const o = byDist.get(s.distributor_id);
            return { ...s, orders: { total: Number(o?.total ?? 0), open: Number(o?.open ?? 0), value: Number(o?.value ?? 0), last_at: iso(o?.last_at) } };
        }),
        seat_cover_bills: {
            count: bills.length,
            sets: bills.reduce((a: number, b: any) => a + setsOf(b.sets), 0),
            last_at: bills.map((b: any) => iso(b.invoice_date)).filter(Boolean).sort().at(-1) ?? null,
        },
    };
}
