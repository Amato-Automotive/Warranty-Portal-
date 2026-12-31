import { v4 as uuidv4 } from 'uuid';
import db from '../config/database.js';
import { cleanAsmName, normalizeAsmEmail, normalizeAsmMobile } from './asmAccount.service.js';
import { activityDays, depotTasksFrom, monthName, rewardTaskOf, type TaskSource } from './depotRules.js';
import { SEAT, lineKey } from './distributorLines.js';
import { lineCatalogue } from './distributorScope.js';

/**
 * The depot level (16 Dec 2026): depot → distributor → store.
 *
 * A depot (Janak at Jaipur, United at Ludhiana) sits above distributors; each
 * distributor has one depot, set by the admin in Network. A depot login sees
 * every store linked to any of its distributors, with all their activity, and
 * orders only through its own distributors. It acts only on supply: once head
 * office approves a scheme reward or Buy More free sets, the depot of the
 * store's seat cover distributor gets a task to send the sets to that
 * distributor, and marks it sent. Distributor and franchise screens are not
 * touched.
 */

type Run = { query: (sql: string, params?: unknown[]) => Promise<any> };

export async function ensureDepotTables(pool: Run) {
    await pool.query(`CREATE TABLE IF NOT EXISTS depots (
        id VARCHAR(20) NOT NULL PRIMARY KEY,
        name VARCHAR(80) NOT NULL,
        city VARCHAR(80) NULL,
        created_at TIMESTAMP NOT NULL DEFAULT CURRENT_TIMESTAMP
      ) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4 COLLATE=utf8mb4_unicode_ci`);
    await pool.query(`INSERT IGNORE INTO depots (id, name, city) VALUES ('janak', 'Janak depot', 'Jaipur'), ('united', 'United depot', 'Ludhiana')`);
    const [col]: any = await pool.query("SHOW COLUMNS FROM distributors LIKE 'depot_id'");
    if (!col.length) await pool.query('ALTER TABLE distributors ADD COLUMN depot_id VARCHAR(20) NULL, ADD KEY idx_dist_depot (depot_id)');
    /* The people who sign in for a depot; the profile carries the login (role 'depot'). */
    await pool.query(`CREATE TABLE IF NOT EXISTS depot_users (
        id CHAR(36) NOT NULL PRIMARY KEY,
        depot_id VARCHAR(20) NOT NULL,
        profile_id CHAR(36) NOT NULL,
        name VARCHAR(80) NOT NULL,
        phone VARCHAR(15) NOT NULL,
        email VARCHAR(190) NOT NULL,
        is_active TINYINT(1) NOT NULL DEFAULT 1,
        created_at TIMESTAMP NOT NULL DEFAULT CURRENT_TIMESTAMP,
        UNIQUE KEY uq_depot_user_profile (profile_id),
        KEY idx_depot_user_depot (depot_id)
      ) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4 COLLATE=utf8mb4_unicode_ci`);
    /* A depot's "sent" mark on a task; the task itself comes from the approved reward or free sets. */
    await pool.query(`CREATE TABLE IF NOT EXISTS depot_task_marks (
        kind VARCHAR(20) NOT NULL,
        ref_id VARCHAR(36) NOT NULL,
        depot_id VARCHAR(20) NOT NULL,
        note VARCHAR(300) NULL,
        done_by CHAR(36) NULL,
        done_by_name VARCHAR(120) NULL,
        done_at TIMESTAMP NOT NULL DEFAULT CURRENT_TIMESTAMP,
        PRIMARY KEY (kind, ref_id)
      ) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4 COLLATE=utf8mb4_unicode_ci`);
}

export class DepotError extends Error {}

const txt = (v: unknown) => String(v ?? '').trim();
const n = (v: unknown) => Number(v) || 0;

export interface Activity { warranties: number; claims: number; posm: number; buy_more: number; scheme_entries: number; orders: number }
const EMPTY: Activity = { warranties: 0, claims: 0, posm: 0, buy_more: 0, scheme_entries: 0, orders: 0 };

/**
 * Each store's activity over the last `days`, keyed by vendor_details.id.
 * Orders are counted only through the given distributors when `orderDistributors`
 * is set: a depot sees the orders its own distributors take.
 */
export async function storeActivity(storeIds: string[], userIds: string[], days: number, orderDistributors?: string[]): Promise<Map<string, Activity>> {
    const out = new Map<string, Activity>();
    if (!storeIds.length) return out;
    const get = (id: string) => { let a = out.get(id); if (!a) { a = { ...EMPTY }; out.set(id, a); } return a; };
    const since = `NOW() - INTERVAL ${Math.round(days)} DAY`;
    const add = (rows: any[], key: keyof Activity) => { for (const r of rows) get(String(r.s))[key] += n(r.n); };
    const [w]: any = await db.query(`SELECT vendor_details_id s, COUNT(*) n FROM warranty_registrations WHERE vendor_details_id IN (?) AND created_at >= ${since} GROUP BY 1`, [storeIds]);
    add(w, 'warranties');
    const [c]: any = await db.query(`SELECT store_id s, COUNT(*) n FROM warranty_claims WHERE store_id IN (?) AND created_at >= ${since} GROUP BY 1`, [storeIds]);
    add(c, 'claims');
    const [p]: any = await db.query(`SELECT franchise_id s, COUNT(*) n FROM posm_requests WHERE franchise_id IN (?) AND created_at >= ${since} GROUP BY 1`, [storeIds]);
    add(p, 'posm');
    const [b]: any = await db.query(`SELECT store_id s, COUNT(*) n FROM scheme_buy_invoices WHERE store_id IN (?) AND created_at >= ${since} GROUP BY 1`, [storeIds]);
    add(b, 'buy_more');
    const [e]: any = await db.query(`SELECT store_id s, COUNT(*) n FROM scheme_entries WHERE store_id IN (?) AND created_at >= ${since} GROUP BY 1`, [storeIds]);
    add(e, 'scheme_entries');
    if (userIds.length && (!orderDistributors || orderDistributors.length)) {
        const [o]: any = await db.query(
            `SELECT vd.id s, COUNT(*) n FROM store_orders so JOIN vendor_details vd ON vd.user_id = so.vendor_id
              WHERE so.vendor_id IN (?) AND so.created_at >= ${since}${orderDistributors ? ' AND so.distributor_id IN (?)' : ''} GROUP BY 1`,
            orderDistributors ? [userIds, orderDistributors] : [userIds]
        );
        add(o, 'orders');
    }
    return out;
}

/**
 * Each store's warranties (30 Dec 2026), all of them: by status, this month and
 * the last `days`. The same counting as the admin home page (every registration,
 * by the store it carries), so the depots add up to the home page's total.
 */
export interface WarrantyCounts { total: number; approved: number; pending: number; pending_store: number; rejected: number; this_month: number; recent: number }
export const NO_WARRANTIES: WarrantyCounts = { total: 0, approved: 0, pending: 0, pending_store: 0, rejected: 0, this_month: 0, recent: 0 };
export async function storeWarranties(storeIds: string[], days: number): Promise<Map<string, WarrantyCounts>> {
    const out = new Map<string, WarrantyCounts>();
    if (!storeIds.length) return out;
    const [rows]: any = await db.query(
        `SELECT vendor_details_id s, COUNT(*) total, SUM(status = 'validated') approved, SUM(status = 'pending') pending,
                SUM(status = 'pending_vendor') pending_store, SUM(status = 'rejected') rejected,
                SUM(created_at >= DATE_FORMAT(CURDATE(), '%Y-%m-01')) this_month, SUM(created_at >= NOW() - INTERVAL ${Math.round(days)} DAY) recent
           FROM warranty_registrations WHERE vendor_details_id IN (?) GROUP BY 1`, [storeIds]);
    for (const r of rows) out.set(String(r.s), { total: n(r.total), approved: n(r.approved), pending: n(r.pending), pending_store: n(r.pending_store), rejected: n(r.rejected), this_month: n(r.this_month), recent: n(r.recent) });
    return out;
}

export interface NetStore {
    store_id: string; user_id: string; code: string | null; name: string; city: string | null; state: string | null;
    brands: string | null; asm_id: string | null; asm: string | null; active: boolean;
    own: boolean; seat_cover: boolean; scope: string; also: string[]; activity: Activity; /** Head office only. */ warranty?: WarrantyCounts;
    /** The other lines ticked on this link (EV / PPF, …). */
    lines: string[];
}
export interface NetDistributor {
    id: string; name: string; city: string | null; state: string | null; brands: string | null; login: boolean;
    phone: string | null; depot_id: string | null; stores: NetStore[];
}

async function depots() {
    const [rows]: any = await db.query('SELECT id, name, city FROM depots ORDER BY name');
    return rows.map((r: any) => ({ id: String(r.id), name: String(r.name), city: r.city ?? null }));
}

/** Every distributor (optionally one depot's) with its linked stores and their activity. */
async function distributorsWithStores(opts: { depotId?: string; days: number }): Promise<NetDistributor[]> {
    const [ds]: any = await db.query(
        `SELECT d.id, TRIM(d.name) name, d.city, d.state, d.allowed_brands, d.profile_id, d.phone_number, d.depot_id AS depot_id FROM distributors d
          WHERE TRIM(d.name) <> 'Distributor_TEST'${opts.depotId ? ' AND d.depot_id = ?' : ''} ORDER BY d.name`,
        opts.depotId ? [opts.depotId] : []
    );
    if (!ds.length) return [];
    const ids = ds.map((d: any) => String(d.id));
    const [links]: any = await db.query(
        `SELECT fd.distributor_id, fd.category_scope, fd.supplies_sam, vd.id store_id, vd.user_id, vd.store_code, TRIM(vd.store_name) store_name,
                TRIM(vd.city) city, TRIM(vd.state) state, vd.allowed_brands, vd.asm_id, a.name asm, vv.is_active
           FROM franchise_distributors fd
           JOIN vendor_details vd ON vd.user_id = fd.franchise_user_id
           LEFT JOIN asms a ON a.id = vd.asm_id
           LEFT JOIN vendor_verification vv ON vv.user_id = vd.user_id
          WHERE fd.distributor_id IN (?)`,
        [ids]
    );
    /* Every distributor a store has, for "also under". */
    const userIds = [...new Set<string>(links.map((l: any) => String(l.user_id)))];
    const [all]: any = userIds.length ? await db.query(
        `SELECT fd.franchise_user_id u, TRIM(d.name) name FROM franchise_distributors fd JOIN distributors d ON d.id = fd.distributor_id WHERE fd.franchise_user_id IN (?)`, [userIds]) : [[]];
    const names = new Map<string, string[]>();
    for (const r of all) names.set(String(r.u), [...(names.get(String(r.u)) ?? []), String(r.name)]);
    const [ticks]: any = await db.query('SELECT franchise_user_id u, distributor_id d, line FROM franchise_distributor_lines WHERE distributor_id IN (?)', [ids]);
    const ticked = new Map<string, string[]>();
    for (const t of ticks) { const k = `${t.u}|${t.d}`; ticked.set(k, [...(ticked.get(k) ?? []), String(t.line)]); }
    const storeIds = [...new Set<string>(links.map((l: any) => String(l.store_id)))];
    const [act, wc] = await Promise.all([storeActivity(storeIds, userIds, opts.days, opts.depotId ? ids : undefined), opts.depotId ? null : storeWarranties(storeIds, opts.days)]);
    return ds.map((d: any) => ({
        id: String(d.id), name: String(d.name), city: d.city ?? null, state: d.state ?? null, brands: d.allowed_brands ?? null,
        login: Boolean(d.profile_id), phone: d.phone_number ? String(d.phone_number) : null, depot_id: d.depot_id ?? null,
        stores: links.filter((l: any) => String(l.distributor_id) === String(d.id)).map((l: any) => ({
            store_id: String(l.store_id), user_id: String(l.user_id), code: l.store_code ?? null, name: String(l.store_name ?? ''),
            city: l.city ?? null, state: l.state ?? null, brands: l.allowed_brands ?? null, asm_id: l.asm_id ?? null, asm: l.asm ?? null,
            active: !(l.is_active === 0 || l.is_active === false || l.is_active === '0'),
            own: Boolean(d.profile_id) && String(d.profile_id) === String(l.user_id),
            seat_cover: Number(l.supplies_sam) !== 0, scope: String(l.category_scope ?? 'all'),
            lines: (ticked.get(`${l.user_id}|${d.id}`) ?? []).sort(),
            also: (names.get(String(l.user_id)) ?? []).filter(x => x !== String(d.name)),
            activity: act.get(String(l.store_id)) ?? { ...EMPTY },
            ...(wc ? { warranty: wc.get(String(l.store_id)) ?? { ...NO_WARRANTIES } } : {}),
        })).sort((a: NetStore, b: NetStore) => Number(b.own) - Number(a.own) || a.name.localeCompare(b.name)),
    }));
}

/** Admin › Network: the whole tree, the stores with no distributor, depots and their logins. */
export async function adminNetwork(days = activityDays()) {
    const [list, distributors, users, asms, lines] = await Promise.all([
        depots(),
        distributorsWithStores({ days }),
        db.query('SELECT id, depot_id, name, phone, email, is_active, created_at FROM depot_users ORDER BY name').then((r: any) => r[0]),
        db.query("SELECT id, name FROM asms WHERE is_active = 1 AND name NOT LIKE '%TEST%' ORDER BY name").then((r: any) => r[0]),
        lineCatalogue(),
    ]);
    const [loose]: any = await db.query(
        `SELECT vd.id store_id, vd.user_id, vd.store_code, TRIM(vd.store_name) store_name, TRIM(vd.city) city, TRIM(vd.state) state, vd.pincode,
                vd.allowed_brands, vd.asm_id, a.name asm, vd.store_email, p.phone_number, vv.is_active
           FROM vendor_details vd
           LEFT JOIN asms a ON a.id = vd.asm_id
           LEFT JOIN profiles p ON p.id = vd.user_id
           LEFT JOIN vendor_verification vv ON vv.user_id = vd.user_id
          WHERE vd.is_franchise = 1
            AND NOT EXISTS (SELECT 1 FROM franchise_distributors fd WHERE fd.franchise_user_id = vd.user_id)
            AND NOT EXISTS (SELECT 1 FROM distributors d WHERE d.profile_id = vd.user_id)
          ORDER BY vd.store_name`
    );
    const looseIds = loose.map((r: any) => String(r.store_id));
    const [act, wc] = await Promise.all([storeActivity(looseIds, loose.map((r: any) => String(r.user_id)), days), storeWarranties(looseIds, days)]);
    return {
        days,
        depots: list.map((d: any) => ({ ...d, logins: users.filter((u: any) => u.depot_id === d.id).map((u: any) => ({ id: u.id, name: u.name, phone: u.phone, email: u.email, active: Boolean(u.is_active) })) })),
        distributors,
        needs_details: loose.map((r: any) => ({
            store_id: String(r.store_id), code: r.store_code || null, name: String(r.store_name ?? ''), city: r.city ?? null, state: r.state ?? null,
            pincode: r.pincode ?? null, brands: r.allowed_brands ?? null, asm_id: r.asm_id ?? null, asm: r.asm ?? null,
            email: r.store_email || null, phone: r.phone_number || null,
            active: !(r.is_active === 0 || r.is_active === false || r.is_active === '0'),
            activity: act.get(String(r.store_id)) ?? { ...EMPTY },
            warranty: wc.get(String(r.store_id)) ?? { ...NO_WARRANTIES },
        })),
        asms: asms.map((a: any) => ({ id: String(a.id), name: String(a.name) })),
        lines,
    };
}

export async function setDistributorDepot(distributorId: string, depotId: string | null) {
    if (depotId) {
        const [[d]]: any = await db.query('SELECT id FROM depots WHERE id = ?', [depotId]);
        if (!d) throw new DepotError('Pick a depot');
    }
    const [r]: any = await db.query('UPDATE distributors SET depot_id = ? WHERE id = ?', [depotId, distributorId]);
    if (!r.affectedRows) throw new DepotError('Distributor not found');
}

/**
 * Fill in what a store is missing: its code, its ASM, and distributors to add.
 * Links are only ever added here, never removed. A store keeps one seat cover
 * distributor; another one added beside it supplies other items.
 */
export async function saveStoreDetails(storeId: string, body: { code?: unknown; asm_id?: unknown; seat_cover_distributor_id?: unknown; other_distributor_id?: unknown }) {
    const [[s]]: any = await db.query('SELECT id, user_id, store_code FROM vendor_details WHERE id = ?', [storeId]);
    if (!s) throw new DepotError('Store not found');
    const conn = await db.getConnection();
    try {
        await conn.beginTransaction();
        const changed: Record<string, unknown> = {};
        const code = txt(body.code).toUpperCase();
        if (code && code !== (s.store_code ?? '')) {
            if (!/^[A-Z0-9]{3,12}$/.test(code)) throw new DepotError('A store code is 3 to 12 letters and numbers');
            const [[taken]]: any = await conn.query('SELECT store_name FROM vendor_details WHERE store_code = ? AND id <> ?', [code, storeId]);
            if (taken) throw new DepotError(`${code} is already used by ${String(taken.store_name).trim()}`);
            await conn.query('UPDATE vendor_details SET store_code = ? WHERE id = ?', [code, storeId]);
            changed.code = code;
        }
        const asm = txt(body.asm_id);
        if (asm) {
            const [[a]]: any = await conn.query('SELECT id FROM asms WHERE id = ?', [asm]);
            if (!a) throw new DepotError('Pick an ASM');
            await conn.query('UPDATE vendor_details SET asm_id = ? WHERE id = ?', [asm, storeId]);
            changed.asm_id = asm;
        }
        const add = async (distId: string, seatCover: boolean) => {
            const [[d]]: any = await conn.query('SELECT id, profile_id FROM distributors WHERE id = ?', [distId]);
            if (!d) throw new DepotError('Pick a distributor');
            const [[has]]: any = await conn.query('SELECT id FROM franchise_distributors WHERE franchise_user_id = ? AND distributor_id = ?', [s.user_id, distId]);
            if (has) return;
            await conn.query("INSERT INTO franchise_distributors (id, franchise_user_id, distributor_id, category_scope, supplies_sam) VALUES (?, ?, ?, 'all', ?)", [uuidv4(), s.user_id, distId, seatCover ? 1 : 0]);
        };
        const seat = txt(body.seat_cover_distributor_id), other = txt(body.other_distributor_id);
        if (seat && other && seat === other) throw new DepotError('Pick two different distributors');
        if (seat) {
            const [[cur]]: any = await conn.query('SELECT COUNT(*) n FROM franchise_distributors WHERE franchise_user_id = ? AND supplies_sam = 1 AND distributor_id <> ?', [s.user_id, seat]);
            if (n(cur?.n)) throw new DepotError('This store already has a seat cover distributor');
            await add(seat, true); changed.seat_cover_distributor_id = seat;
        }
        if (other) { await add(other, false); changed.other_distributor_id = other; }
        await conn.commit();
        return changed;
    } catch (e) {
        await conn.rollback();
        throw e;
    } finally {
        conn.release();
    }
}

/**
 * Turn one line on or off for one store-distributor link (16 Dec 2026). Seat
 * covers are the link's seat cover switch, and a store keeps one seat cover
 * distributor: switching it on where another already has it is refused, never
 * taken from the other. Every other line is a tick of its own.
 */
export async function setLinkLine(distributorId: string, storeId: string, lineIn: unknown, on: boolean, by: string | null) {
    const line = lineKey(lineIn);
    if (!line) throw new DepotError('Pick a line');
    if (!(await lineCatalogue()).some(l => l.key === line)) throw new DepotError('Unknown line');
    const [[link]]: any = await db.query(
        `SELECT fd.franchise_user_id u, fd.supplies_sam FROM franchise_distributors fd JOIN vendor_details vd ON vd.user_id = fd.franchise_user_id
          WHERE fd.distributor_id = ? AND vd.id = ?`, [distributorId, storeId]);
    if (!link) throw new DepotError('This store is not linked to this distributor');
    if (line === SEAT) {
        if (on) {
            const [[other]]: any = await db.query(
                `SELECT TRIM(d.name) name FROM franchise_distributors fd JOIN distributors d ON d.id = fd.distributor_id
                  WHERE fd.franchise_user_id = ? AND fd.supplies_sam = 1 AND fd.distributor_id <> ? LIMIT 1`, [link.u, distributorId]);
            if (other) throw new DepotError(`${other.name} already supplies this store's seat covers`);
        }
        await db.query('UPDATE franchise_distributors SET supplies_sam = ? WHERE franchise_user_id = ? AND distributor_id = ?', [on ? 1 : 0, link.u, distributorId]);
        return { line, on };
    }
    if (on) await db.query('INSERT IGNORE INTO franchise_distributor_lines (franchise_user_id, distributor_id, line, created_by) VALUES (?, ?, ?, ?)', [link.u, distributorId, line, by]);
    else await db.query('DELETE FROM franchise_distributor_lines WHERE franchise_user_id = ? AND distributor_id = ? AND line = ?', [link.u, distributorId, line]);
    return { line, on };
}

/* ---------------- depot logins ---------------- */

export async function addDepotLogin(depotId: string, body: { name?: unknown; phone?: unknown; email?: unknown }) {
    const name = cleanAsmName(body.name), phone = normalizeAsmMobile(body.phone), email = normalizeAsmEmail(body.email);
    if (!name) throw new DepotError('Enter a name');
    if (!phone) throw new DepotError('Enter a 10-digit mobile number');
    if (!email) throw new DepotError('Enter an email');
    const [[d]]: any = await db.query('SELECT id FROM depots WHERE id = ?', [depotId]);
    if (!d) throw new DepotError('Depot not found');
    const conn = await db.getConnection();
    try {
        await conn.beginTransaction();
        const [clash]: any = await conn.query('SELECT phone_number FROM profiles WHERE phone_number = ? OR email = ? LIMIT 1', [phone, email]);
        if (clash.length) throw new DepotError(`That ${clash[0].phone_number === phone ? 'mobile number' : 'email'} already has a login on the portal. A depot login needs its own.`);
        const profileId = uuidv4();
        await conn.query('INSERT INTO profiles (id, name, email, phone_number) VALUES (?, ?, ?, ?)', [profileId, name, email, phone]);
        await conn.query("INSERT INTO user_roles (id, user_id, role) VALUES (?, ?, 'depot')", [uuidv4(), profileId]);
        const id = uuidv4();
        await conn.query('INSERT INTO depot_users (id, depot_id, profile_id, name, phone, email) VALUES (?, ?, ?, ?, ?, ?)', [id, depotId, profileId, name, phone, email]);
        await conn.commit();
        return { id, profileId };
    } catch (e) {
        await conn.rollback();
        throw e;
    } finally {
        conn.release();
    }
}

export async function setDepotLoginActive(id: string, active: boolean) {
    const [[u]]: any = await db.query('SELECT profile_id FROM depot_users WHERE id = ?', [id]);
    if (!u) throw new DepotError('Login not found');
    await db.query('UPDATE depot_users SET is_active = ? WHERE id = ?', [active ? 1 : 0, id]);
    return String(u.profile_id);
}

export async function depotOfUser(profileId: string) {
    const [[u]]: any = await db.query(
        'SELECT du.depot_id, du.name user_name, d.name, d.city FROM depot_users du JOIN depots d ON d.id = du.depot_id WHERE du.profile_id = ? AND du.is_active = 1',
        [profileId]
    );
    return u ? { id: String(u.depot_id), name: String(u.name), city: u.city ?? null, user_name: String(u.user_name) } : null;
}

/* ---------------- tasks ---------------- */

export interface DepotTask {
    kind: 'sell_more' | 'buy_more'; ref_id: string; depot_id: string | null; depot: string | null;
    store_id: string; store: string; store_code: string | null; city: string | null;
    distributor_id: string | null; distributor: string | null;
    sets: number; what: string; approved_at: string | null;
    done: boolean; done_at: string | null; done_by: string | null; note: string | null;
}

/**
 * Approved rewards and free sets from `depotTasksFrom()` on, each with the
 * depot that sends them: the depot of the store's seat cover distributor.
 */
export async function depotTasks(opts: { depotId?: string } = {}): Promise<DepotTask[]> {
    const from = depotTasksFrom();
    const [rewards]: any = await db.query(
        `SELECT r.id, r.store_id, r.sets, r.month, r.slab_no, r.sent_at approved_at, s.title FROM scheme_reward_requests r JOIN schemes s ON s.id = r.scheme_id
          WHERE r.status = 'sent' AND r.sent_at >= ?`, [from]);
    const [free]: any = await db.query(
        `SELECT f.id, f.store_id, f.offer1_qty, f.offer2_qty, f.sent_at approved_at, s.title FROM scheme_free_sets f JOIN schemes s ON s.id = f.scheme_id
          WHERE f.status = 'approved' AND f.sent_at >= ?`, [from]);
    const src: TaskSource[] = [
        ...rewards.map((r: any) => ({ kind: 'sell_more' as const, ref_id: String(r.id), store_id: String(r.store_id), sets: n(r.sets), what: [r.title, monthName(r.month), `slab ${r.slab_no}`].filter(Boolean).join(' · '), approved_at: r.approved_at })),
        ...free.map((f: any) => ({ kind: 'buy_more' as const, ref_id: String(f.id), store_id: String(f.store_id), sets: n(f.offer1_qty) + n(f.offer2_qty), what: `${f.title} · Buy More free sets`, approved_at: f.approved_at })),
    ];
    if (!src.length) return [];
    const storeIds = [...new Set(src.map(s => s.store_id))];
    const [links]: any = await db.query(
        `SELECT vd.id store_id, vd.store_code, TRIM(vd.store_name) store, TRIM(vd.city) city, d.id distributor_id, TRIM(d.name) distributor, fd.supplies_sam, d.depot_id AS depot_id, dp.name depot
           FROM vendor_details vd
           LEFT JOIN franchise_distributors fd ON fd.franchise_user_id = vd.user_id
           LEFT JOIN distributors d ON d.id = fd.distributor_id
           LEFT JOIN depots dp ON dp.id = d.depot_id
          WHERE vd.id IN (?)`, [storeIds]);
    const [marks]: any = await db.query('SELECT kind, ref_id, note, done_by_name, done_at FROM depot_task_marks WHERE ref_id IN (?)', [src.map(s => s.ref_id)]);
    const mark = new Map<string, any>(marks.map((m: any) => [`${m.kind}:${m.ref_id}`, m]));
    const out: DepotTask[] = [];
    for (const t of src) {
        const mine = links.filter((l: any) => String(l.store_id) === t.store_id);
        const to = rewardTaskOf(mine.map((l: any) => ({ distributor_id: l.distributor_id ? String(l.distributor_id) : null, distributor: l.distributor ?? null, seat_cover: Number(l.supplies_sam) !== 0, depot_id: l.depot_id ?? null, depot: l.depot ?? null })));
        if (opts.depotId && to?.depot_id !== opts.depotId) continue;
        const m = mark.get(`${t.kind}:${t.ref_id}`);
        out.push({
            kind: t.kind, ref_id: t.ref_id, depot_id: to?.depot_id ?? null, depot: to?.depot ?? null,
            store_id: t.store_id, store: mine[0]?.store ?? '', store_code: mine[0]?.store_code ?? null, city: mine[0]?.city ?? null,
            distributor_id: to?.distributor_id ?? null, distributor: to?.distributor ?? null,
            sets: t.sets, what: t.what, approved_at: t.approved_at ? new Date(t.approved_at).toISOString() : null,
            done: Boolean(m), done_at: m?.done_at ? new Date(m.done_at).toISOString() : null, done_by: m?.done_by_name ?? null, note: m?.note ?? null,
        });
    }
    return out.sort((a, b) => Number(a.done) - Number(b.done) || String(b.approved_at).localeCompare(String(a.approved_at)));
}

export async function markDepotTask(depotId: string, kind: string, refId: string, done: boolean, by: { id: string; name: string }, note?: unknown) {
    if (kind !== 'sell_more' && kind !== 'buy_more') throw new DepotError('Unknown task');
    const task = (await depotTasks({ depotId })).find(t => t.kind === kind && t.ref_id === refId);
    if (!task) throw new DepotError('This task is not for your depot');
    if (done) {
        await db.query(
            'INSERT INTO depot_task_marks (kind, ref_id, depot_id, note, done_by, done_by_name) VALUES (?, ?, ?, ?, ?, ?) ON DUPLICATE KEY UPDATE note = VALUES(note), done_by = VALUES(done_by), done_by_name = VALUES(done_by_name), done_at = NOW()',
            [kind, refId, depotId, txt(note).slice(0, 300) || null, by.id, by.name]
        );
    } else {
        await db.query('DELETE FROM depot_task_marks WHERE kind = ? AND ref_id = ? AND depot_id = ?', [kind, refId, depotId]);
    }
}

/** Sets a depot's stores have asked for that head office has not approved yet: what will come to the depot next. */
export async function depotWaiting(storeIds: string[]) {
    if (!storeIds.length) return [];
    const [r]: any = await db.query(
        `SELECT 'Sell More reward' kind, r.requested_at at, r.store_id, TRIM(vd.store_name) store, r.sets, r.month, s.title what
           FROM scheme_reward_requests r JOIN vendor_details vd ON vd.id = r.store_id JOIN schemes s ON s.id = r.scheme_id
          WHERE r.status = 'requested' AND r.store_id IN (?)`, [storeIds]);
    const [f]: any = await db.query(
        `SELECT 'Buy More free sets' kind, f.requested_at at, f.store_id, TRIM(vd.store_name) store, f.offer1_qty + f.offer2_qty sets, NULL month, s.title what
           FROM scheme_free_sets f JOIN vendor_details vd ON vd.id = f.store_id JOIN schemes s ON s.id = f.scheme_id
          WHERE f.status = 'requested' AND f.store_id IN (?)`, [storeIds]);
    return [...r, ...f].map((x: any) => ({ kind: String(x.kind), store_id: String(x.store_id), store: String(x.store), sets: Number(x.sets) || 0, month: monthName(x.month) || null, title: String(x.what), at: x.at ? new Date(x.at).toISOString() : null }))
        .sort((x, y) => String(y.at).localeCompare(String(x.at)));
}

/** The depot's own view: its distributors and their stores, tasks and what is waiting. */
export async function depotHome(depotId: string, days = activityDays()) {
    const distributors = await distributorsWithStores({ depotId, days });
    const storeIds = [...new Set(distributors.flatMap(d => d.stores.map(s => s.store_id)))];
    const [tasks, waiting] = await Promise.all([depotTasks({ depotId }), depotWaiting(storeIds)]);
    return { days, distributors, tasks, waiting };
}
