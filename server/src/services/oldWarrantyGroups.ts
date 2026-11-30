/**
 * Old (pre-portal) warranties come in groups: every row written with the same
 * store name and store email in the old portal. A group is placed on one
 * portal store (its rows get that store_id), marked as having no store in the
 * portal, or left open. Placing or moving a group moves all its rows.
 *
 * Two old portals (30 Nov): Autoform's (brand AF) grouped by name + email as
 * written; Autocruze's (brand AC), whose export has no store email, grouped by
 * a tidied name, each row carrying its group's id.
 */

export type OldBrand = 'AF' | 'AC';
export const BRAND_NAME: Record<OldBrand, string> = { AF: 'Autoform', AC: 'Autocruze' };
/** A brand from a query string: AC, AF, or null for both. */
export const readBrand = (v: unknown): OldBrand | null => (v === 'AC' ? 'AC' : v === 'AF' ? 'AF' : null);

/** The rows of an Autoform group: the name as written, and the email (no email = blank or missing). */
export const GROUP_MATCH = `TRIM(store_name) <=> ? AND (LOWER(TRIM(store_email)) <=> ? OR (? IS NULL AND (store_email IS NULL OR TRIM(store_email) = '')))`;
export const groupArgs = (g: { store_name: string | null; store_email: string | null }) =>
    [g.store_name, g.store_email ? g.store_email.toLowerCase() : null, g.store_email || null];

/** Every row of a group, whichever portal it came from: by its group id (Autocruze), else by name and email (Autoform). */
export const rowsOfGroup = (g: { id: string; store_name: string | null; store_email: string | null }) => ({
    where: `(group_id = ? OR (group_id IS NULL AND brand = 'AF' AND ${GROUP_MATCH}))`,
    args: [g.id, ...groupArgs(g)],
});

export type GroupState = 'placed' | 'no_store' | 'open';

/** "Apr 2023 – Mar 2026" from YYYY-MM keys. */
export function periodText(first: string | null, last: string | null): string {
    const M = ['Jan', 'Feb', 'Mar', 'Apr', 'May', 'Jun', 'Jul', 'Aug', 'Sep', 'Oct', 'Nov', 'Dec'];
    const mon = (k: string | null) => (k && /^\d{4}-\d{2}/.test(k) ? `${M.at(Number(k.slice(5, 7)) - 1)} ${k.slice(0, 4)}` : '');
    if (!first && !last) return '';
    return first === last || !last ? mon(first) : `${mon(first)} – ${mon(last)}`;
}

/**
 * A store name tidied for grouping and matching: case, punctuation, a city
 * written after it and the usual trade words (car, accessories, decor…)
 * dropped, so "Gayatri Car Accessories" and "gayatri_car_accessories" meet.
 */
export function tidyStoreName(s: string): string {
    return String(s ?? '').toLowerCase()
        .replace(/&/g, ' and ')
        .replace(/[^a-z0-9@.]+/g, ' ')
        .replace(/\b(the|car|cars|accessories|accessory|accesories|accessoriss|accessorie|auto|autos|decor|decors|decoration|pvt|ltd|private|limited|and|store|studio|services|service|enterprises|enterprise|world|zone|point|shop|shoppee|india)\b/g, ' ')
        .replace(/\s+/g, ' ').trim();
}

/** A store "name" that is really an email address, lower-cased; else null. */
export const emailIn = (s: string): string | null => {
    const m = String(s ?? '').replace(/\s+/g, '').toLowerCase().match(/^[a-z0-9._%+-]+@[a-z0-9.-]+\.[a-z]{2,}$/);
    return m ? m[0] : null;
};
