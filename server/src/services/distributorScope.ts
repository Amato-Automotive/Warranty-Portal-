import db from '../config/database.js';
import { Line, linesOf, seatCategoryIdsOf } from './distributorLines.js';

/**
 * For each store mapped to a distributor (keyed by vendor_details.id), the
 * product lines it supplies there, from head office's Sourcing map. See
 * distributorLines.ts for the rules.
 */
export async function linesByStore(distributorId: string): Promise<Map<string, Set<Line>>> {
    const [rows]: any = await db.execute(
        `SELECT vd.id AS store_id, fd.supplies_sam, fd.category_scope,
                (SELECT GROUP_CONCAT(fdc.category_id) FROM franchise_distributor_categories fdc
                  WHERE fdc.franchise_user_id = fd.franchise_user_id AND fdc.distributor_id = fd.distributor_id) AS selected
           FROM franchise_distributors fd
           JOIN vendor_details vd ON vd.user_id = fd.franchise_user_id
          WHERE fd.distributor_id = ?`,
        [distributorId]
    );
    if (!rows.length) return new Map();
    const [cats]: any = await db.execute('SELECT id, parent_id FROM store_categories');
    const seat = seatCategoryIdsOf(cats.map((c: any) => ({ id: String(c.id), parent_id: c.parent_id ? String(c.parent_id) : null })));
    const out = new Map<string, Set<Line>>();
    for (const r of rows) {
        const selected = r.selected ? String(r.selected).split(',').filter(Boolean) : [];
        const mine = linesOf({ supplies_sam: r.supplies_sam, category_scope: r.category_scope, selected }, seat);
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
