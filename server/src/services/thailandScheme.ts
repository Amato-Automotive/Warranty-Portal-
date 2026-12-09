/*
 * The Thailand scheme of 24 Nov 2026.
 *
 * It was never set up as a scheme of its own, so stores and distributors sent
 * those invoices (invoice date 24 Nov 2026) into Buy More Get More. Every
 * invoice stays in Buy More until the admin moves it, in the admin's Thailand
 * tab, which lists the 24 Nov invoices. `scheme_buy_invoices.track` says where
 * it counts:
 *
 *   'thailand'   moved by the admin to the Thailand scheme: out of the
 *                store's Buy More balance and out of every Buy More screen
 *   'buy_more'   Buy More Get More (also NULL: every invoice until moved)
 *
 * The admin moves invoice by invoice or store by store, and can move back.
 * Stores and distributors are not shown the Thailand scheme.
 */

export const THAILAND = {
    track: 'thailand',
    name: 'Thailand Scheme',
    /** The invoice date that puts an invoice in it. */
    invoice_date: '2026-11-24',
} as const;

export type Track = 'thailand' | 'buy_more';

/** SQL: a Buy More Get More invoice (not the Thailand scheme's). */
export const BUY_MORE_ONLY = "(track IS NULL OR track <> 'thailand')";

/*
 * What head office counts on each Thailand invoice (9 Dec 2026): sets of the
 * Sportz series and sets of any other series. The scheme's rules:
 *   Option 1: 24 sets of the Sportz series
 *   Option 2: 36 sets of any series (Sportz included)
 * A store qualifies as many times as its approved sets allow; Sportz sets used
 * for Option 1 are not counted again for Option 2.
 */
export interface ThailandSets { sportz: number; any: number }

/** Whole numbers from 0 to 2000, or null when nothing was entered. */
export function readThailandSets(raw: unknown): ThailandSets | null {
    let v: any = raw;
    if (typeof v === 'string') { try { v = JSON.parse(v); } catch { return null; } }
    if (!v || typeof v !== 'object') return null;
    const n = (x: unknown) => { const k = Math.floor(Number(x)); return Number.isFinite(k) && k > 0 ? Math.min(k, 2000) : 0; };
    return { sportz: n(v.sportz), any: n(v.any) };
}

export const OPTION1_SPORTZ = 24;
export const OPTION2_ANY = 36;

/** How many times the sets qualify: the most qualifications, and of equal counts the one with more Option 2. */
export function thailandQualifications(s: ThailandSets): { option1: number; option2: number; total: number } {
    const all = s.sportz + s.any;
    let best = { option1: 0, option2: Math.floor(all / OPTION2_ANY) };
    for (let a = 1; a * OPTION1_SPORTZ <= s.sportz; a++) {
        const b = Math.floor((all - a * OPTION1_SPORTZ) / OPTION2_ANY);
        if (a + b > best.option1 + best.option2) best = { option1: a, option2: b };
    }
    return { ...best, total: best.option1 + best.option2 };
}
