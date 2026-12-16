/**
 * What a distributor may see of a store (16 Dec 2026): only the activity of a
 * product line it supplies to that store, as head office has mapped it. A line
 * nobody has mapped is shown to no distributor: unknown means hidden, never
 * "everyone", so a new product, scheme or POSM kind stays private until the
 * admin maps who supplies it.
 *
 * Pure rules only; the database side is in distributorScope.ts.
 */

/** The product lines a distributor can be shown. Only seat covers are mapped so far. */
export type Line = 'seat-cover';

/** Warranty product types that are seat covers: today's type and the names from before it. */
const SEAT_COVER_TYPES = ['seat-cover', 'D3', 'U-BLADE (Signature)', 'U-FOCUS', 'U-Sports (Emporio)', 'U-Sports (Series)', 'U-Sports (Signature)'];
const SEAT_COVER_SET = new Set(SEAT_COVER_TYPES.map(t => t.toLowerCase()));

/** For SQL: the product types of one line. */
export function productTypesOf(line: Line): string[] {
    return line === 'seat-cover' ? [...SEAT_COVER_TYPES] : [];
}

/** The line of a warranty's product type, or null when no line is mapped for it (e.g. EV products). */
export function lineOfProductType(productType: unknown): Line | null {
    const t = String(productType ?? '').trim().toLowerCase();
    return SEAT_COVER_SET.has(t) ? 'seat-cover' : null;
}

/** One distributor-store link as head office mapped it. */
export interface LinkMapping {
    /** The distributor supplies this store's seat covers (Sourcing map). */
    supplies_sam: unknown;
    /** 'all' = the distributor's full range; 'selected' = only the listed categories, possibly none. */
    category_scope: unknown;
    /** The categories listed for a 'selected' link. */
    selected: string[];
}

/**
 * The lines a distributor supplies to one store. Seat covers need the seat
 * cover switch on; a link limited to chosen categories must also list a seat
 * cover category, so a link limited to nothing supplies nothing.
 */
export function linesOf(link: LinkMapping, seatCategoryIds: ReadonlySet<string>): Set<Line> {
    const lines = new Set<Line>();
    const seat = Number(link.supplies_sam) === 1;
    const limited = String(link.category_scope ?? 'all') === 'selected';
    if (seat && (!limited || link.selected.some(c => seatCategoryIds.has(c)))) lines.add('seat-cover');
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
    const set = String(scheme?.settings?.distributor_line ?? '').trim();
    if (set === 'seat-cover') return 'seat-cover';
    if (set) return null;
    return isSeatCoverProgramme ? 'seat-cover' : null;
}

/**
 * Whether a distributor sees one POSM request of a store: always the ones it
 * raised itself; otherwise only as the store's seat cover distributor (POSM
 * is the seat cover brand's material).
 */
export function seesPosmRequest(raisedByMe: boolean, lines: ReadonlySet<Line> | undefined): boolean {
    return raisedByMe || Boolean(lines?.has('seat-cover'));
}
