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
 * A store with Thailand invoices sees them, what it qualifies for and its reward
 * choice; its distributors see the same, read only (14 Dec 2026).
 *
 * Stores and distributors send these invoices themselves too, apart from Buy
 * More Get More (14 Dec 2026): the Thailand form takes only the offer date, Buy
 * More refuses it, and head office approves each one.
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

/** Why a store or distributor can't send an invoice with this date to this scheme, or null. Head office can add any date. */
export function offerDateProblem(track: Track, invoice_date: string): string | null {
    const offer = invoice_date === THAILAND.invoice_date;
    if (track === 'thailand') return offer ? null : 'The Thailand scheme takes only invoices dated 24 Nov 2026';
    return offer ? 'Invoices dated 24 Nov 2026 go in the Thailand scheme, not in Buy More Get More' : null;
}

/* ─── The reward for each qualification (14 Dec 2026) ─────────────────────── */

/** 2 Row Amaze sets that come with each qualification, whatever reward is chosen. */
export const AMAZE_FREE = { option1: 2, option2: 3 } as const;
/** Unstitch steering covers for each qualification not taken as the trip. */
export const COVERS_PER_QUALIFICATION = 180;
/** Trips a store can take, however often it qualifies. */
export const MAX_TRIPS = 1;

export type ThailandClaimStatus = 'requested' | 'approved' | 'rejected';
/** One request: the qualifications it covers, how many are taken as the trip, and the Amaze sets with them. */
export interface ThailandClaim { status: ThailandClaimStatus; qualifications: number; trips: number; amaze: number }

export const amazeFor = (q: { option1: number; option2: number }) => q.option1 * AMAZE_FREE.option1 + q.option2 * AMAZE_FREE.option2;

/** What the store qualifies for, what its requests (waiting or approved) took, and what it can still choose. */
export function thailandStanding(sets: ThailandSets, claims: ThailandClaim[]) {
    const q = thailandQualifications(sets);
    const live = claims.filter(c => c.status !== 'rejected');
    const sum = (k: 'qualifications' | 'trips' | 'amaze') => live.reduce((n, c) => n + c[k], 0);
    const amaze = amazeFor(q);
    const left = Math.max(0, q.total - sum('qualifications'));
    return {
        sportz: sets.sportz, any: sets.any, option1: q.option1, option2: q.option2, qualifications: q.total, amaze,
        left, trips_left: Math.min(left, Math.max(0, MAX_TRIPS - sum('trips'))), amaze_left: left ? Math.max(0, amaze - sum('amaze')) : 0,
    };
}

/** Why a store can't send this choice, or null. `expected` is the number of qualifications its screen showed. */
export function thailandClaimProblem(s: ReturnType<typeof thailandStanding>, trips: unknown, expected: unknown): string | null {
    if (s.left < 1) return s.qualifications ? 'You have already chosen your rewards' : 'You have not qualified yet';
    if (Number(expected) !== s.left) return 'Your qualifications have changed. Refresh the page and choose again';
    if (trips !== 0 && trips !== 1) return 'Choose your reward';
    return trips > s.trips_left ? 'A store can take the Thailand trip only once' : null;
}

/** Why head office can't approve (or put back) this request beside the store's other ones, or null. */
export function thailandApprovalProblem(sets: ThailandSets, others: ThailandClaim[], claim: ThailandClaim): string | null {
    const s = thailandStanding(sets, others);
    if (claim.qualifications > s.left) return `The store's approved invoices leave only ${s.left} qualification${s.left === 1 ? '' : 's'} for this request`;
    if (claim.trips > s.trips_left) return 'This store already has a Thailand trip';
    return claim.amaze > s.amaze_left ? `This can have at most ${s.amaze_left} Amaze sets` : null;
}
