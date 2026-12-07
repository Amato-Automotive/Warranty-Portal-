/**
 * Limit raiser: one store gets a higher limit on one POSM item.
 *
 * The Item builder's limits apply to every store. A raise is an exception for
 * one store and one item, kept as a row in posm_limit_raises with a reason,
 * like the warranty limit per mobile (customer_mobile_limits). Only the
 * ceilings can be raised (per request, per month, per year), never lowered:
 * lowering is done for everyone in the Item builder. A raise lasts until it is
 * removed, or until its end date if it has one.
 */
import type { PosmCatalog, PosmItem, PosmLimits } from './posmCatalog.js';

export const RAISABLE = ['max_request', 'max_month', 'max_year'] as const;
export type RaisableKey = typeof RAISABLE[number];

const LABEL: Record<RaisableKey, string> = { max_request: 'Per request', max_month: 'Per month', max_year: 'Per year' };
const MAX_LIMIT = 100000;

export interface PosmRaise {
    item_id: string;
    max_request: number | null;
    max_month: number | null;
    max_year: number | null;
    /** The last day it applies, YYYY-MM-DD (India time); null lasts until removed. */
    ends_on: string | null;
}

/** Today in India, YYYY-MM-DD: an end date counts to the end of that day there. */
export const todayIst = (now = new Date()) => new Date(now.getTime() + 5.5 * 3600_000).toISOString().slice(0, 10);

export const raiseActive = (r: Pick<PosmRaise, 'ends_on'>, today: string) => !r.ends_on || r.ends_on >= today;

/**
 * An item's limits for a store with a raise: each raised ceiling, unless the
 * Item builder's is as high or higher (then that wins). An item with no
 * ceiling in the Item builder stays without one.
 */
export function raisedLimits(limits: PosmLimits, raise: Partial<Record<RaisableKey, number | null>> | null | undefined): PosmLimits {
    if (!raise) return limits;
    const out: PosmLimits = { ...limits };
    for (const k of RAISABLE) {
        const base = limits[k], up = raise[k];
        if (base != null && up != null && up > base) out[k] = up;
    }
    return out;
}

/** The catalog as one store sees it: its raises in force applied to their items. */
export function applyRaises(catalog: PosmCatalog, raises: PosmRaise[], today: string): PosmCatalog {
    const by = new Map(raises.filter(r => raiseActive(r, today)).map(r => [r.item_id, r]));
    if (!by.size) return catalog;
    return { ...catalog, items: catalog.items.map(it => by.has(it.id) ? { ...it, limits: raisedLimits(it.limits, by.get(it.id)) } : it) };
}

/** True when the item has at least one ceiling a raise could lift. */
export const raisable = (item: Pick<PosmItem, 'limits'>) => RAISABLE.some(k => item.limits[k] != null);

/**
 * Checks what the admin sent for a raise on this item. Returns the raise to
 * save (a value equal to the Item builder's is saved as null: no change), or
 * the first problem in words.
 */
export function readRaise(item: Pick<PosmItem, 'name' | 'limits'>, body: any, today: string):
    { raise: Omit<PosmRaise, 'item_id'>; reason: string } | { error: string } {
    if (!raisable(item)) return { error: `${item.name} has no limit in the Item builder, so there is nothing to raise` };
    const raise: Omit<PosmRaise, 'item_id'> = { max_request: null, max_month: null, max_year: null, ends_on: null };
    for (const k of RAISABLE) {
        const v = body?.[k];
        if (v === undefined || v === null || v === '') continue;
        const n = Number(v);
        if (!Number.isInteger(n) || n < 1 || n > MAX_LIMIT) return { error: `${LABEL[k]}: enter a whole number from 1 to ${MAX_LIMIT.toLocaleString('en-IN')}` };
        const base = item.limits[k];
        if (base == null) return { error: `${LABEL[k]}: ${item.name} has no limit here in the Item builder` };
        if (n < base) return { error: `${LABEL[k]}: ${n} is lower than the normal ${base}. Lower limits are set in the Item builder` };
        if (n > base) raise[k] = n;
    }
    if (!RAISABLE.some(k => raise[k] != null)) return { error: 'Raise at least one limit above the normal value' };

    const merged = raisedLimits(item.limits, raise);
    if (merged.max_request != null && merged.max_month != null && merged.max_request > merged.max_month) return { error: "Per request can't be more than per month" };
    if (merged.max_month != null && merged.max_year != null && merged.max_month > merged.max_year) return { error: "Per month can't be more than per year" };
    if (merged.max_request != null && merged.max_year != null && merged.max_request > merged.max_year) return { error: "Per request can't be more than per year" };

    const reason = String(body?.reason ?? '').trim();
    if (reason.length < 10) return { error: 'Write a reason of at least 10 characters' };
    if (reason.length > 500) return { error: 'Keep the reason under 500 characters' };

    const ends = String(body?.ends_on ?? '').trim();
    if (ends) {
        if (!/^\d{4}-\d{2}-\d{2}$/.test(ends) || Number.isNaN(Date.parse(`${ends}T00:00:00Z`))) return { error: 'The end date is not a date' };
        if (ends < today) return { error: 'The end date has passed. Pick a later date or leave it blank' };
        raise.ends_on = ends;
    }
    return { raise, reason };
}

/** A removal needs its reason too. */
export function readRemoveReason(body: any): { reason: string } | { error: string } {
    const reason = String(body?.reason ?? '').trim();
    if (reason.length < 10) return { error: 'Write a reason of at least 10 characters' };
    if (reason.length > 500) return { error: 'Keep the reason under 500 characters' };
    return { reason };
}

/* ─── Approvals (7 Dec 2026): a raise is approved before it takes effect ─── */

const LIMIT_LABEL: Record<string, string> = { max_request: 'Per request', max_month: 'Per month', max_year: 'Per year' };

/**
 * What an approver can approve in part: each raised ceiling, from the Item
 * builder's normal limit (none of the raise) up to what was asked.
 */
export function raiseParts(limits: PosmLimits, raise: Partial<Record<string, number | null>>) {
    return RAISABLE
        .filter(k => raise[k] != null && limits[k] != null && Number(raise[k]) > Number(limits[k]))
        .map(k => ({ key: k, label: LIMIT_LABEL[k], asked: Number(raise[k]), min: Number(limits[k]) }));
}

/** The raise as approved: each ceiling the approver chose; one left at the normal limit is no raise. */
export function approvedRaise<T extends Record<string, any>>(raise: T, values: Record<string, number>, limits: PosmLimits): T {
    const out: Record<string, any> = { ...raise };
    for (const [k, v] of Object.entries(values)) {
        if (!(RAISABLE as readonly string[]).includes(k)) continue;
        out[k] = v > Number((limits as any)[k] ?? 0) ? v : null;
    }
    return out as T;
}
