/**
 * What a distributor may see of a store (16 Dec 2026): only the activity of a
 * product line it supplies to that store, as head office has mapped it. A line
 * nobody has mapped is shown to no distributor: unknown means hidden, never
 * "everyone", so a new product, scheme or POSM kind stays private until the
 * admin maps who supplies it.
 *
 * A line is a warranty product kind. Seat covers are mapped by the link's seat
 * cover switch (supplies_sam); every other kind (EV / PPF today, whatever is
 * added later) by a tick on the link (franchise_distributor_lines), keyed by
 * the warranty's product type.
 *
 * Pure rules only; the database side is in distributorScope.ts.
 */

/** A product line: 'seat-cover', or another warranty product type such as 'ev-products'. */
export type Line = string;
export const SEAT: Line = 'seat-cover';

/** Warranty product types that are seat covers: today's type and the names from before it. */
const SEAT_COVER_TYPES = ['seat-cover', 'D3', 'U-BLADE (Signature)', 'U-FOCUS', 'U-Sports (Emporio)', 'U-Sports (Series)', 'U-Sports (Signature)'];
const SEAT_COVER_SET = new Set(SEAT_COVER_TYPES.map(t => t.toLowerCase()));

/** A line key as stored: trimmed, lower case, at most 64 characters; '' when there is none. */
export function lineKey(v: unknown): string {
    return String(v ?? '').trim().toLowerCase().slice(0, 64);
}

/** For SQL: the warranty product types of one line. */
export function productTypesOf(line: Line): string[] {
    const k = lineKey(line);
    if (!k) return [];
    return k === SEAT ? [...SEAT_COVER_TYPES] : [k];
}

/** The line of a warranty's product type, or null for a blank one. */
export function lineOfProductType(productType: unknown): Line | null {
    const t = lineKey(productType);
    if (!t) return null;
    return SEAT_COVER_SET.has(t) ? SEAT : t;
}

/** The line of a product in the warranty catalogue (products.type: seat_cover, ev_product, …). */
export function lineOfCatalogueType(type: unknown): Line | null {
    const t = lineKey(type);
    if (!t) return null;
    if (t === 'seat_cover' || t === 'seat-cover') return SEAT;
    if (t === 'ev_product' || t === 'ev-product' || t === 'ev-products') return 'ev-products';
    return lineOfProductType(t.replace(/_/g, '-'));
}

/** The name people read for a line. */
export function lineLabel(line: Line): string {
    const k = lineKey(line);
    if (k === SEAT) return 'Seat covers';
    if (k === 'ev-products') return 'EV / PPF';
    return k.replace(/[-_]+/g, ' ').replace(/\b\w/g, c => c.toUpperCase());
}

/** One distributor-store link as head office mapped it. */
export interface LinkMapping {
    /** The distributor supplies this store's seat covers (the seat cover switch). */
    supplies_sam: unknown;
    /** 'all' = the distributor's full range; 'selected' = only the listed categories, possibly none. */
    category_scope: unknown;
    /** The categories listed for a 'selected' link. */
    selected: string[];
    /** The other lines ticked on this link (EV / PPF, …). */
    lines?: string[];
}

/**
 * The lines a distributor supplies to one store. Seat covers need the seat
 * cover switch on; a link limited to chosen categories must also list a seat
 * cover category, so a link limited to nothing supplies no seat covers. Every
 * other line only when it is ticked on the link.
 */
export function linesOf(link: LinkMapping, seatCategoryIds: ReadonlySet<string>): Set<Line> {
    const lines = new Set<Line>();
    const seat = Number(link.supplies_sam) === 1;
    const limited = String(link.category_scope ?? 'all') === 'selected';
    if (seat && (!limited || link.selected.some(c => seatCategoryIds.has(c)))) lines.add(SEAT);
    for (const l of link.lines ?? []) {
        const k = lineKey(l);
        if (k && k !== SEAT) lines.add(k);
    }
    return lines;
}

/** seat-cover, seat-cover-ac and every category under them. */
export function seatCategoryIdsOf(categories: { id: string; parent_id: string | null }[]): Set<string> {
    const out = new Set<string>(['seat-cover', 'seat-cover-ac']);
    let grew = true;
    while (grew) {
        grew = false;
        for (const c of categories) {
            if (!out.has(c.id) && c.parent_id && out.has(c.parent_id)) { out.add(c.id); grew = true; }
        }
    }
    return out;
}

/**
 * The line a scheme is about, for its distributors. The Sell More programme
 * (Buy More, Sell More, Thailand) is seat covers; any other scheme is shown to
 * distributors only once head office sets settings.distributor_line.
 */
export function lineOfScheme(scheme: { settings?: any }, isSeatCoverProgramme: boolean): Line | null {
    const set = lineKey(scheme?.settings?.distributor_line);
    if (set) return set;
    return isSeatCoverProgramme ? SEAT : null;
}

/**
 * Whether a distributor sees one POSM request of a store: always the ones it
 * raised itself; otherwise only as the store's seat cover distributor (POSM
 * is the seat cover brand's material).
 */
export function seesPosmRequest(raisedByMe: boolean, lines: ReadonlySet<Line> | undefined): boolean {
    return raisedByMe || Boolean(lines?.has(SEAT));
}

/**
 * SQL that keeps only the rows of the lines each store is supplied with:
 * `(store in S1 AND type in T1) OR (store in S2 AND type in T2) …`, one group
 * per line. `storeMatch` writes the store test for a list of store ids.
 * Nothing supplied gives a condition that is never true.
 */
export function scopeSql(
    byStore: ReadonlyMap<string, ReadonlySet<Line>>,
    storeMatch: (stores: string[]) => { sql: string; params: unknown[] },
    typeTest: (types: string[], line: Line) => { sql: string; params: unknown[] },
): { sql: string; params: unknown[] } {
    const groups = new Map<Line, string[]>();
    for (const [store, lines] of byStore) for (const l of lines) groups.set(l, [...(groups.get(l) ?? []), store]);
    const parts: string[] = []; const params: unknown[] = [];
    for (const [line, stores] of [...groups].sort(([a], [b]) => a.localeCompare(b))) {
        const types = productTypesOf(line);
        if (!types.length || !stores.length) continue;
        const s = storeMatch(stores), t = typeTest(types, line);
        parts.push(`(${s.sql} AND ${t.sql})`);
        params.push(...s.params, ...t.params);
    }
    return parts.length ? { sql: `(${parts.join(' OR ')})`, params } : { sql: '1 = 0', params: [] };
}
