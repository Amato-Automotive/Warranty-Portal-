/**
 * Finding a store by what someone types, forgiving spelling: store names in
 * the portal are not always spelled the way an invoice or a person spells them
 * ("GAYTRI" for Gayatri, "PITHOUSE" for Pit House). Besides plain "contains",
 * a store matches when its name without vowels, spaces and punctuation
 * contains the typed text reduced the same way.
 */

/* No vowels, no doubled letters: "Gayatri" and "GAYTRI" are both "gytr", "Himmatnagar" and "HIMATNAGAR" both "hmtngr". */
const skeleton = (s: string) => s.toLowerCase().replace(/[^a-z0-9]/g, "").replace(/[aeiou]/g, "").replace(/(.)\1+/g, "$1");
const compact = (s: string) => s.toLowerCase().replace(/[^a-z0-9]/g, "");

type Fields = (string | null | undefined)[];

/**
 * How well `fields` match `typed`, best first: 1 as typed (spaces and dots aside);
 * spelled loosely, 2 every word sounds like a whole word of the store's ("Sahu"
 * for SHAHU, "Gaytri" for Gayatri), 3 every word starts one, 4 every word is
 * somewhere in them; 0 not at all.
 */
function matchLevel(term: string, fields: Fields): number {
    const values = fields.filter(Boolean).map(v => String(v));
    if (values.some(v => v.toLowerCase().includes(term))) return 1;
    const c = compact(term);
    if (c.length >= 3 && values.some(v => compact(v).includes(c))) return 1;
    const words = term.split(/\s+/).map(skeleton).filter(w => w.length >= 2);
    if (!words.length) return 0;
    const theirs = values.flatMap(v => v.split(/[\s,./()&-]+/)).map(skeleton).filter(Boolean);
    if (words.every(w => theirs.includes(w))) return 2;
    if (words.every(w => theirs.some(t => t.startsWith(w)))) return 3;
    const hay = values.map(skeleton).join(" ");
    return words.every(w => hay.includes(w)) ? 4 : 0;
}

/** Whether any of `fields` matches `typed`, loosely spelled included. Empty `typed` matches everything. */
export function storeMatches(typed: string, fields: Fields): boolean {
    const term = typed.trim().toLowerCase();
    return !term || matchLevel(term, fields) > 0;
}

/**
 * The items of `list` that match `typed`, the best kind of match only: when some
 * match as typed, only those; the loose spellings only when nothing does.
 * Otherwise a short name such as "Shahu" (loosely "sh") also brings every store
 * in Maharashtra or with "Shiv" in its name, and the store itself falls off a
 * short list (29 Dec 2026).
 */
export function filterStores<T>(list: T[], typed: string, fields: (item: T) => Fields): T[] {
    const term = typed.trim().toLowerCase();
    if (!term) return list;
    const levels = list.map(x => matchLevel(term, fields(x)));
    const best = Math.min(...levels.filter(l => l > 0));
    return list.filter((_, i) => levels[i] === best);
}
