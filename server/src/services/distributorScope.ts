import db from '../config/database.js';
import { Line, SEAT, lineKey, lineLabel, lineOfCatalogueType, lineOfProductType, linesOf, seatCategoryIdsOf } from './distributorLines.js';

/**
 * For each store mapped to a distributor (keyed by vendor_details.id), the
 * product lines it supplies there, from head office's mapping. See
 * distributorLines.ts for the rules.
 */

/** The other lines ticked on each link (EV / PPF, …), keyed "franchise_user_id|distributor_id". */
async function tickedLines(where: string, params: unknown[]): Promise<Map<string, string[]>> {
    const [rows]: any = await db.query(`SELECT franchise_user_id, distributor_id, line FROM franchise_distributor_lines WHERE ${where}`, params);
    const out = new Map<string, string[]>();
    for (const r of rows) { const k = `${r.franchise_user_id}|${r.distributor_id}`; out.set(k, [...(out.get(k) ?? []), String(r.line)]); }
    return out;
}

async function seatCategories(): Promise<Set<string>> {
    const [cats]: any = await db.execute('SELECT id, parent_id FROM store_categories');
    return seatCategoryIdsOf(cats.map((c: any) => ({ id: String(c.id), parent_id: c.parent_id ? String(c.parent_id) : null })));
}

export async function linesByStore(distributorId: string): Promise<Map<string, Set<Line>>> {
    const [rows]: any = await db.execute(
        `SELECT vd.id AS store_id, fd.franchise_user_id, fd.supplies_sam, fd.category_scope,
                (SELECT GROUP_CONCAT(fdc.category_id) FROM franchise_distributor_categories fdc
                  WHERE fdc.franchise_user_id = fd.franchise_user_id AND fdc.distributor_id = fd.distributor_id) AS selected
           FROM franchise_distributors fd
           JOIN vendor_details vd ON vd.user_id = fd.franchise_user_id
          WHERE fd.distributor_id = ?`,
        [distributorId]
    );
    if (!rows.length) return new Map();
    const [seat, ticked] = await Promise.all([seatCategories(), tickedLines('distributor_id = ?', [distributorId])]);
    const out = new Map<string, Set<Line>>();
    for (const r of rows) {
        const selected = r.selected ? String(r.selected).split(',').filter(Boolean) : [];
        const mine = linesOf({ supplies_sam: r.supplies_sam, category_scope: r.category_scope, selected, lines: ticked.get(`${r.franchise_user_id}|${distributorId}`) }, seat);
        const prev = out.get(String(r.store_id));
        out.set(String(r.store_id), prev ? new Set([...prev, ...mine]) : mine);
    }
    return out;
}

/** The ids (vendor_details.id) of a distributor's stores where it supplies one line. */
export async function storesSupplying(distributorId: string, line: Line): Promise<Set<string>> {
    const by = await linesByStore(distributorId);
    return new Set([...by].filter(([, l]) => l.has(line)).map(([id]) => id));
}

/** For one store: each of its distributors with the lines it supplies there and its category scope. */
export async function suppliersOfStore(storeUserId: string) {
    const [rows]: any = await db.query(
        `SELECT fd.distributor_id, fd.supplies_sam, fd.category_scope, TRIM(d.name) AS name, d.city, d.phone_number, d.profile_id,
                (SELECT GROUP_CONCAT(fdc.category_id) FROM franchise_distributor_categories fdc
                  WHERE fdc.franchise_user_id = fd.franchise_user_id AND fdc.distributor_id = fd.distributor_id) AS selected
           FROM franchise_distributors fd JOIN distributors d ON d.id = fd.distributor_id
          WHERE fd.franchise_user_id = ? AND (d.profile_id IS NULL OR d.profile_id <> ?)
          ORDER BY fd.supplies_sam DESC, d.name`,
        [storeUserId, storeUserId]
    );
    if (!rows.length) return [];
    const [seat, ticked] = await Promise.all([seatCategories(), tickedLines('franchise_user_id = ?', [storeUserId])]);
    const ids = rows.flatMap((r: any) => r.selected ? String(r.selected).split(',') : []);
    const [names]: any = ids.length ? await db.query('SELECT id, name FROM store_categories WHERE id IN (?)', [ids]) : [[]];
    const nameOf = new Map<string, string>(names.map((n: any) => [String(n.id), String(n.name)]));
    return rows.map((r: any) => {
        const selected = r.selected ? String(r.selected).split(',').filter(Boolean) : [];
        const lines = [...linesOf({ supplies_sam: r.supplies_sam, category_scope: r.category_scope, selected, lines: ticked.get(`${storeUserId}|${r.distributor_id}`) }, seat)];
        return {
            distributor_id: String(r.distributor_id), name: String(r.name ?? ''), city: r.city ?? null, phone: r.phone_number ? String(r.phone_number) : null,
            lines: lines.sort().map(l => ({ key: l, label: lineLabel(l) })),
            range: String(r.category_scope ?? 'all') === 'selected'
                ? { all: false, categories: [...new Set(selected.map(c => nameOf.get(c) ?? c))] }
                : { all: true, categories: [] as string[] },
        };
    });
}

/**
 * Every line head office can tick: seat covers, then each other warranty
 * product kind in the catalogue or on a warranty, then any already ticked.
 */
export async function lineCatalogue(): Promise<{ key: Line; label: string }[]> {
    const [[types], [kinds], [ticked]]: any = await Promise.all([
        db.query('SELECT DISTINCT product_type AS t FROM warranty_registrations'),
        db.query('SELECT DISTINCT type AS t FROM products'),
        db.query('SELECT DISTINCT line AS t FROM franchise_distributor_lines'),
    ]);
    const keys = new Set<Line>([SEAT]);
    for (const r of types) { const l = lineOfProductType(r.t); if (l) keys.add(l); }
    for (const r of kinds) { const l = lineOfCatalogueType(r.t); if (l) keys.add(l); }
    for (const r of ticked) { const l = lineKey(r.t); if (l) keys.add(l); }
    return [...keys].sort((a, b) => Number(b === SEAT) - Number(a === SEAT) || lineLabel(a).localeCompare(lineLabel(b))).map(key => ({ key, label: lineLabel(key) }));
}
