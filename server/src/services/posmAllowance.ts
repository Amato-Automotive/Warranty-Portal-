/*
 * A Limit raiser raise on FRP or Sample jackets, carried into the store's
 * dispatch allowance (posm_store_settings: frp_limit, jacket_limit).
 *
 * The two limits count differently: a raise lifts the Item builder's yearly
 * ceiling (what the store may order), the allowance counts everything ever
 * sent (POSM Dispatch, the store's Received tab, analytics, the ASM dashboard).
 * So the allowance gets the raise's extra on top: FRP raised from 2 to 5 a year
 * is 3 more, and a store allowed 2 FRP is shown 5 while the raise is in force.
 *
 * Only shown limits change: the store's saved allowance stays as the admin set
 * it, so the store settings form never saves a raised number as the normal one.
 * When the raise ends or is removed, the extra goes with it.
 */
import db from '../config/database.js';
import { readCatalog } from './posmCatalog.js';
import { raiseActive, todayIst } from './posmLimitRaise.js';
import type { StoreSettings } from './posmHistory.js';

/** Catalog item → allowance field. */
const FIELD = { frp: 'frp_limit', jacket: 'jacket_limit' } as const;
export type AllowanceExtra = { frp_limit: number; jacket_limit: number };

/** The extra allowance each store has from its raises in force; stores without one are left out. All stores when no ids are given. */
export async function allowanceExtras(storeIds?: string[]): Promise<Map<string, AllowanceExtra>> {
    const out = new Map<string, AllowanceExtra>();
    if (storeIds && !storeIds.length) return out;
    const [rows]: any = await db.query(
        `SELECT store_id, item_id, max_year, DATE_FORMAT(ends_on, '%Y-%m-%d') AS ends_on FROM posm_limit_raises
          WHERE item_id IN ('frp', 'jacket') AND max_year IS NOT NULL${storeIds ? ' AND store_id IN (?)' : ''}`,
        storeIds ? [storeIds] : []).catch(() => [[]]);
    if (!rows.length) return out;
    const [[set]]: any = await db.execute('SELECT catalog FROM posm_settings WHERE id = 1');
    const raw = set?.catalog;
    const catalog = readCatalog(typeof raw === 'string' ? JSON.parse(raw) : raw);
    const today = todayIst();
    for (const r of rows) {
        if (!raiseActive(r, today)) continue;
        const normal = catalog.items.find(i => i.id === r.item_id)?.limits.max_year;
        const extra = normal == null ? 0 : Number(r.max_year) - normal;
        if (extra <= 0) continue;
        const e = out.get(String(r.store_id)) ?? { frp_limit: 0, jacket_limit: 0 };
        e[FIELD[r.item_id as keyof typeof FIELD]] += extra;
        out.set(String(r.store_id), e);
    }
    return out;
}

/** A store's settings with its raise extras added: for counting and showing, never for saving. */
export const withExtra = (s: StoreSettings, e?: AllowanceExtra): StoreSettings =>
    e ? { ...s, frp_limit: s.frp_limit + e.frp_limit, jacket_limit: s.jacket_limit + e.jacket_limit } : s;
