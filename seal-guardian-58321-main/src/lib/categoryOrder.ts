/**
 * Seat cover materials in their own order, lowest to highest (30 Dec 2026):
 * Vellora (id lucenzo), Doble, Signature, Emporio; Reviera, no longer made,
 * last. A design can be made in its own material and any above it. Every
 * other category keeps A–Z. The Autocruze tree's ids end in -ac.
 */
export const MATERIAL_ORDER = ['lucenzo', 'doble', 'signature', 'emporio', 'riviera'];

const rank = (id: string) => {
    const i = MATERIAL_ORDER.indexOf(String(id ?? '').replace(/-ac$/, ''));
    return i < 0 ? MATERIAL_ORDER.length : i;
};

export const byCategoryOrder = (a: { id: string; name: string }, b: { id: string; name: string }) =>
    rank(a.id) - rank(b.id) || String(a.name ?? '').localeCompare(String(b.name ?? ''));

/** Materials not offered (30 Dec 2026): Reviera for both brands, and Emporio for
 *  Autocruze, which makes only Vellora and Signature. Hidden from stores' shop;
 *  admin still lists them. */
export const RETIRED_CATEGORIES = ['riviera', 'riviera-ac', 'emporio-ac'];
export const shopCategories = <T extends { id: string }>(cats: T[]): T[] => cats.filter(c => !RETIRED_CATEGORIES.includes(c.id));
