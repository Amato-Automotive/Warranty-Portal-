/**
 * Sell More Earn More, Nov 2026 to Mar 2027. Hardcoded on purpose: this one
 * scheme has its own rules and no builder in the admin. A franchise normally
 * opts for one option once; an admin assignment can override or release it.
 *
 * Option 1 (Sell More): points on every warranty the store registers, by the
 * series its product is in, counted live, rejected ones left out. No targets.
 * What each series is worth and which products are in it stay in the scheme's
 * settings. The admin puts a store in a category (Regular, Big Daddy…) and sets
 * that category's points series by series. The store sees both: its warranty
 * points and its category points, which its target is in. Points don't carry forward, so each
 * month is rewarded on its own: the store asks for that month, or the admin sends
 * without being asked, by hand. Kept free of any database import so it is tested directly.
 */
import { roundPoints, type Period, type PointsRule, type StoreTier } from './schemeTargets.js';

/* ─── Who the program is open to ──────────────────────────────────────────── */

export type AudienceGroup = 'AF' | 'AC' | 'AFAC' | 'distributors';
export const AUDIENCE_GROUPS: AudienceGroup[] = ['AF', 'AC', 'AFAC', 'distributors'];
export type AssignedOption = 'sell_more' | 'buy_more';
export interface Audience { groups: Record<AudienceGroup, boolean>; include: string[]; exclude: string[]; assignments: Record<string, AssignedOption> }

/** A store's group: distributor only, else a franchise by its brand. A store that is both counts as a franchise. */
export function groupOf(store: { is_franchise: unknown; allowed_brands?: unknown }): AudienceGroup {
    if (!store.is_franchise) return 'distributors';
    const b = String(store.allowed_brands ?? '').trim().toUpperCase();
    return b === 'AC' || b === 'AFAC' ? b : 'AF';
}

/** The audience as saved or sent: groups on unless switched off; a store can't be both always and never. */
export function readAudience(raw: any): Audience {
    const ids = (v: unknown) => [...new Set((Array.isArray(v) ? v : []).map(x => String(x ?? '').trim()).filter(Boolean))].slice(0, 2000);
    const exclude = ids(raw?.exclude);
    const assignments = Object.fromEntries(Object.entries(raw?.assignments ?? {}).filter(([id, option]) =>
        ids([id]).length > 0 && (option === 'sell_more' || option === 'buy_more'))
    ) as Record<string, AssignedOption>;
    return {
        groups: Object.fromEntries(AUDIENCE_GROUPS.map(g => [g, raw?.groups?.[g] !== false])) as Record<AudienceGroup, boolean>,
        include: ids(raw?.include).filter(id => !exclude.includes(id)),
        exclude,
        assignments,
    };
}

/** Whether a store can see the program: its own setting first, then its group's. */
export function inAudience(store: { id: string; is_franchise: unknown; allowed_brands?: unknown }, a: Audience): boolean {
    if (a.exclude.includes(store.id)) return false;
    if (a.include.includes(store.id)) return true;
    return a.groups[groupOf(store)];
}

/** Distributors only get Buy More Get More; franchises choose either. */
export const optionAllowed = (option: unknown, store: { is_franchise: unknown }) =>
    option === 'buy_more' || (option === 'sell_more' && Boolean(store.is_franchise));

/** The published scheme on the live portal. */
export const SELL_MORE_ID = '22dc9530-8c7e-4438-9230-4f7aa31d3e3d';
export const isSellMore = (id: string) => id === SELL_MORE_ID;
/** One program with two options: Sell More Earn More, and Buy More Get More. */
export const SELL_MORE_PROGRAM = 'Sell More Earn More Franchisee Benefit Program';

/** Option 1's private reward ladder. Stores only see the next rung, never the full table. */
export const SELL_MORE_REWARD_STEP_POINTS = 6;
export const SELL_MORE_REWARD_STEP_SETS = 1;
export const SELL_MORE_REWARD_LABEL = 'FOC – 2 Row Amaze Seat Covers';

/** Option 1's reward table: 12 points = 1 set, then 1 more set for every 6 points (54 = 8, 72 = 11, 96 = 15). */
export const SELL_MORE_REWARD_FIRST_POINTS = 12;
export function setsForPoints(points: number): number {
    const p = Number(points) || 0;
    if (p < SELL_MORE_REWARD_FIRST_POINTS) return 0;
    return Math.floor((p - SELL_MORE_REWARD_FIRST_POINTS) / SELL_MORE_REWARD_STEP_POINTS) + 1;
}
/** The fewest points that earn this many sets. */
const pointsForSets = (sets: number) => SELL_MORE_REWARD_FIRST_POINTS + (Math.max(1, sets) - 1) * SELL_MORE_REWARD_STEP_POINTS;

const setsText = (n: number) => `${n} set${n === 1 ? '' : 's'}`;

/**
 * Where a store stands on its month's reward. The target decides whether it
 * earns a reward at all; once reached, the sets come from the table for the
 * points achieved (target 54, achieved 54 = 8 sets), less what it has already
 * claimed. Selling on after a claim makes more sets claimable.
 *
 *  - to_next 0: `sets` can be requested now (reached at `points`).
 *  - to_next > 0: `sets` more become due at `points`.
 */
export function rewardSlab(target: number | null, achieved: number, claimedSets: number, claimedCount = claimedSets) {
    if (!target || target <= 0) return null;
    const got = Number(achieved) || 0;
    const claimed = Math.max(0, Number(claimedSets) || 0);
    const atTarget = Math.max(1, setsForPoints(target));
    const base = { slab: Math.max(0, Number(claimedCount) || 0) + 1, label: SELL_MORE_REWARD_LABEL };
    if (got < target) {
        const sets = Math.max(1, atTarget - claimed);
        return { ...base, points: roundPoints(target), to_next: roundPoints(target - got), sets, total_sets: atTarget, text: `On achieving ${roundPoints(target)} points: Get ${setsText(sets)} – 2 Row Amaze Seat Covers.` };
    }
    const earnedSets = Math.max(atTarget, setsForPoints(got));
    const due = earnedSets - claimed;
    if (due > 0) {
        const at = roundPoints(Math.max(target, pointsForSets(earnedSets)));
        return { ...base, points: at, to_next: 0, sets: due, total_sets: earnedSets, text: `${roundPoints(got)} points achieved: Get ${setsText(due)} – 2 Row Amaze Seat Covers.` };
    }
    /* Everything earned so far is claimed: the next set comes at the next step of the table. */
    const next = pointsForSets(earnedSets + 1);
    return { ...base, points: next, to_next: roundPoints(next - got), sets: 1, total_sets: earnedSets + 1, text: `On achieving ${next} points: Get 1 more set – 2 Row Amaze Seat Covers.` };
}

export type SellMoreOption = 'sell_more' | 'buy_more';

/** The option a store opted for, from its terms on the scheme. */
export function optionOf(terms: unknown): SellMoreOption | null {
    const o = (terms as any)?.option;
    return o === 'sell_more' || o === 'buy_more' ? o : null;
}

/** What one warranty of each series earns for a store type: what the admin set, else the series' points × its multiplier. */
export function rateFor(tier: StoreTier, series: { id: string; points: number }): number {
    return roundPoints(tier.rates?.[series.id] ?? series.points * tier.times);
}

/** Each product's points by its name in lower case: plain with no store type, else that type's. */
export function worthOf(rule: PointsRule, tier: StoreTier | null = null): Map<string, number> {
    const out = new Map<string, number>();
    for (const s of rule.series) for (const p of s.products) {
        const k = p.trim().toLowerCase();
        if (k && !out.has(k)) out.set(k, tier ? rateFor(tier, s) : s.points);
    }
    return out;
}

/** One row of warranties: a day, a product name in lower case, and how many (rejected ones already left out). */
export interface WarrantyRow { d: string; pn: string; n: number }
export interface EarnedDay { date: string; warranties: number; points: number; no_series: number }
export interface EarnedMonth { key: string; label: string; warranties: number; points: number; no_series: number; days: EarnedDay[] }
export interface Earned { total: number; warranties: number; no_series: number; months: EarnedMonth[] }

/**
 * What a store has earned, month by month and day by day, newest day first.
 * `worth` is what each product earns (see worthOf). A warranty whose product is
 * in no series earns nothing and is counted as `no_series`, so the admin sees it.
 */
export function earned(rows: WarrantyRow[], worth: Map<string, number>, months: Period[], from: string, to: string): Earned {
    const out: EarnedMonth[] = months.map(m => ({ key: m.key, label: m.label, warranties: 0, points: 0, no_series: 0, days: [] }));
    const byKey = new Map(out.map(m => [m.key, m]));
    const days = new Map<string, EarnedDay>();
    for (const r of rows) {
        if (!r.d || r.d < from || r.d > to) continue;
        const month = byKey.get(r.d.slice(0, 7));
        if (!month) continue;
        const n = Number(r.n) || 0;
        const each = worth.get(String(r.pn ?? '').trim().toLowerCase()) ?? 0;
        let day = days.get(r.d);
        if (!day) { day = { date: r.d, warranties: 0, points: 0, no_series: 0 }; days.set(r.d, day); month.days.push(day); }
        if (each > 0) {
            const got = each * n;
            day.warranties += n; day.points = roundPoints(day.points + got);
            month.warranties += n; month.points = roundPoints(month.points + got);
        } else {
            day.no_series += n; month.no_series += n;
        }
    }
    for (const m of out) m.days.sort((a, b) => b.date.localeCompare(a.date));
    return {
        total: roundPoints(out.reduce((s, m) => s + m.points, 0)),
        warranties: out.reduce((s, m) => s + m.warranties, 0),
        no_series: out.reduce((s, m) => s + m.no_series, 0),
        months: out,
    };
}

/**
 * A store's category for a month: what the admin set for it, else the nearest
 * earlier month's, else its first category. Saves typing it every month.
 */
export function tierIdForMonth(set: Record<string, string | null | undefined>, months: Period[], key: string, fallback: string | undefined): string | undefined {
    const at = months.findIndex(m => m.key === key);
    for (let i = at; i >= 0; i--) {
        const t = set[months[i].key];
        if (t) return t;
    }
    return fallback;
}

/** What each series earned in one month, for a store type or plain. */
export function seriesInMonth(rows: WarrantyRow[], rule: PointsRule, month: string, from: string, to: string, tier: StoreTier | null = null) {
    const seriesOf = new Map<string, string>();
    for (const s of rule.series) for (const p of s.products) {
        const k = p.trim().toLowerCase();
        if (k && !seriesOf.has(k)) seriesOf.set(k, s.id);
    }
    const n = new Map<string, number>();
    for (const r of rows) {
        if (!r.d || r.d < from || r.d > to || r.d.slice(0, 7) !== month) continue;
        const id = seriesOf.get(String(r.pn ?? '').trim().toLowerCase());
        if (id) n.set(id, (n.get(id) ?? 0) + (Number(r.n) || 0));
    }
    return rule.series.map(s => {
        const warranties = n.get(s.id) ?? 0;
        return { name: s.name, warranties, points: roundPoints(warranties * (tier ? rateFor(tier, s) : s.points)) };
    });
}

/** Why a store can't ask for one month's reward, or null when it can. It opens once the store reaches that month's target. */
export function redeemProblem(option: SellMoreOption | null, month: { points: number; can_request?: boolean } | null, alreadyAsked: boolean): string | null {
    if (option !== 'sell_more') return 'Choose this option first';
    if (!month) return 'That month is not open';
    if (!month.can_request) return "You aren't eligible for this month's reward yet";
    if (alreadyAsked) return "This month's reward has already been asked for";
    if (month.points <= 0) return 'You have no points in this month';
    return null;
}

/* ─── Option 2: Buy More Get More ─────────────────────────────────────────── */

export const SET_KINDS = ['velora', 'doble', 'signature', 'emporio', 'other'] as const;
export type SetKind = (typeof SET_KINDS)[number];
export type Sets = Record<SetKind, number>;
export const noSets = (): Sets => ({ velora: 0, doble: 0, signature: 0, emporio: 0, other: 0 });

/*
 * The two offers are stored as 'offer1' (any 12 + 1 free) and 'offer2' (premium
 * mix 7 + 1 free). Screens call them 12+1 and 7+1, never by number.
 */
/** The 7+1 mix; any 12 sets of any kind make a 12+1. */
export const PREMIUM_MIX: Record<Exclude<SetKind, 'other'>, number> = { velora: 4, doble: 1, signature: 1, emporio: 1 };
type Premium = keyof typeof PREMIUM_MIX;
/**
 * The value rule (approved 14 Dec 2026): a set of higher value can fill a place
 * of lower value in the mix, Emporio > Signature > Doble > Velora. Places are
 * filled in this order, each with the cheapest set allowed. "Other" never fills one.
 */
const PLACES: { place: Premium; from: Premium[] }[] = [
    { place: 'emporio', from: ['emporio'] },
    { place: 'signature', from: ['signature', 'emporio'] },
    { place: 'doble', from: ['doble', 'signature', 'emporio'] },
    { place: 'velora', from: ['velora', 'doble', 'signature', 'emporio'] },
];
/** Cheapest first: the order a 12+1 spends sets in, so costlier sets stay for the next mix. */
const CHEAP_FIRST: SetKind[] = ['other', 'velora', 'doble', 'signature', 'emporio'];
export const MIX_SIZE = 7;
export const ANY_SIZE = 12;

/** Sets as sent: whole numbers from 0 to 500 for each kind, anything else dropped. */
export function readSets(raw: unknown): Sets {
    let v: any = raw;
    if (typeof v === 'string') { try { v = JSON.parse(v); } catch { v = {}; } }
    const out = noSets();
    for (const k of SET_KINDS) {
        const n = Math.floor(Number(v?.[k]));
        out[k] = Number.isFinite(n) && n > 0 ? Math.min(n, 500) : 0;
    }
    return out;
}

export const addSets = (a: Sets, b: Sets): Sets => Object.fromEntries(SET_KINDS.map(k => [k, a[k] + b[k]])) as Sets;
export const setsTotal = (s: Sets) => SET_KINDS.reduce((n, k) => n + s[k], 0);

export type Offer = 'offer1' | 'offer2';
export const isOffer = (v: unknown): v is Offer => v === 'offer1' || v === 'offer2';

/** Sets a minus sets b, never below zero: the balance after what was used. */
export const subtractSets = (a: Sets, b: Sets): Sets => Object.fromEntries(SET_KINDS.map(k => [k, Math.max(0, a[k] - b[k])])) as Sets;

/** How many 7+1 mixes these sets make under the value rule. */
export function mixCount(a: Sets): number {
    const { velora: V, doble: D, signature: S, emporio: E } = a;
    return Math.min(E, Math.floor((E + S) / 2), Math.floor((E + S + D) / 3), Math.floor((E + S + D + V) / MIX_SIZE));
}

/** Fill the places of `n` mixes as far as the sets go: the sets used, and how many of each place got filled. */
function fillMixes(available: Sets, n: number): { used: Sets; filled: Record<Premium, number> } {
    const used = noSets(), left = { ...available };
    const filled = { velora: 0, doble: 0, signature: 0, emporio: 0 };
    for (const { place, from } of PLACES) {
        let need = PREMIUM_MIX[place] * n;
        for (const k of from) {
            const t = Math.min(left[k], need);
            left[k] -= t; used[k] += t; filled[place] += t; need -= t;
        }
    }
    return { used, filled };
}

/**
 * For the screens (16 Dec 2026): how the places of `n` mixes are filled, place
 * by place, and by which series, by the same rule as fillMixes. Read only.
 */
export function mixPlaces(available: Sets, n: number): { place: Premium; need: number; by: { kind: Premium; count: number }[] }[] {
    const left = { ...available };
    return PLACES.map(({ place, from }) => {
        let need = PREMIUM_MIX[place] * n;
        const by: { kind: Premium; count: number }[] = [];
        for (const k of from) {
            const t = Math.min(left[k], need);
            if (t) { by.push({ kind: k, count: t }); left[k] -= t; need -= t; }
        }
        return { place, need: PREMIUM_MIX[place] * n, by };
    }).reverse();
}

export interface Eligibility {
    total: number;
    /*
     * 12+1 on its own: `have`, `more` and `ready` are towards the first free set,
     * of 12. `count` is how many free sets the store's sets would make if all went
     * to 12+1, and `next_have` the sets towards the one after them (0 to 11).
     */
    offer1: { have: number; more: number; ready: boolean; count: number; next_have: number };
    /* Each place of the 7+1 mix, filled by the value rule; `next_have` towards the mix after the ones counted. */
    offer2: { kind: Exclude<SetKind, 'other'>; have: number; need: number; more: number; next_have: number }[];
    offer2_ready: boolean;
    /* How many whole mixes the store's sets make now. */
    offer2_count: number;
    /*
     * What the sets make together, with no set counted twice: the 7+1 first, then
     * 12+1 from what is left, and what then carries forward. Show this one as the
     * free sets ready; the counts above each assume the other offer takes nothing.
     */
    split: { mixes: number; twelve: number; free: number; left: number; carry: Sets };
}

/**
 * Where a store stands, from the sets it has available: approved, less what
 * rewards already used. Sets left over carry forward until the program ends.
 */
export function eligibility(available: Sets): Eligibility {
    const total = setsTotal(available);
    const offer2_count = mixCount(available);
    const first = fillMixes(available, 1).filled;
    const next = fillMixes(subtractSets(available, fillMixes(available, offer2_count).used), 1).filled;
    const offer2 = (Object.keys(PREMIUM_MIX) as Premium[]).map(kind => ({
        kind, have: first[kind], need: PREMIUM_MIX[kind], more: PREMIUM_MIX[kind] - first[kind], next_have: next[kind],
    }));
    const count = Math.floor(total / ANY_SIZE);
    const best = bestPick(available);
    return {
        total,
        offer1: { have: Math.min(total, ANY_SIZE), more: Math.max(0, ANY_SIZE - total), ready: total >= ANY_SIZE, count, next_have: total - count * ANY_SIZE },
        offer2, offer2_ready: offer2_count > 0, offer2_count,
        split: { mixes: best.offer2, twelve: best.offer1, free: pickTotal(best), left: total - best.offer2 * MIX_SIZE, carry: subtractSets(available, setsForPick(available, best)) },
    };
}

/** How many free sets of an offer the store can have now, taking that offer alone. */
export const offerCount = (e: Eligibility, offer: Offer) => (offer === 'offer1' ? e.offer1.count : e.offer2_count);

/**
 * What a store asks for in one request: how many free sets of each offer. A
 * store can take both in one go — 2 of 12+1 and 1 of 7+1 — and chooses
 * how to spend its sets, since the two offers draw on the same sets.
 */
export interface Pick { offer1: number; offer2: number }

/** A count of free sets: a whole number from 0 to 100; anything else is 0. */
export function readCount(raw: unknown): number {
    const n = Math.floor(Number(raw));
    return Number.isFinite(n) && n > 0 ? Math.min(n, 100) : 0;
}

export const readPick = (raw: any): Pick => ({ offer1: readCount(raw?.offer1), offer2: readCount(raw?.offer2) });
export const pickTotal = (p: Pick) => p.offer1 + p.offer2;
/** Sets a pick takes: 12 for each 12+1, 7 for each 7+1. */
export const pickSize = (p: Pick) => p.offer1 * ANY_SIZE + p.offer2 * MIX_SIZE;

/**
 * The sets `qty` free sets of an offer use up, never more than the store has. A
 * 7+1 fills its places by the value rule; a 12+1 takes the cheapest sets first.
 */
export function setsForOffer(available: Sets, offer: Offer, qty = 1): Sets {
    const times = readCount(qty);
    if (offer === 'offer2') return fillMixes(available, times).used;
    const used = noSets();
    let need = ANY_SIZE * times;
    for (const k of CHEAP_FIRST) { const t = Math.min(available[k], need); used[k] = t; need -= t; }
    return used;
}

/** The sets a pick uses: the 7+1 mixes first, since they need set kinds; the 12+1 from what is left. */
export function setsForPick(available: Sets, p: Pick): Sets {
    const mixes = setsForOffer(available, 'offer2', p.offer2);
    return addSets(mixes, setsForOffer(subtractSets(available, mixes), 'offer1', p.offer1));
}

/** The most of each offer a store can still add to a pick, given the rest of it. */
export function pickLimits(available: Sets, p: Pick): Pick {
    const total = setsTotal(available);
    const mixesFit = mixCount(available);
    return {
        offer1: Math.max(0, Math.floor((total - p.offer2 * MIX_SIZE) / ANY_SIZE)),
        offer2: Math.max(0, Math.min(mixesFit, Math.floor((total - p.offer1 * ANY_SIZE) / MIX_SIZE))),
    };
}

/** Why a store can't ask for this pick, in words, or null. */
export function pickProblem(available: Sets, p: Pick): string | null {
    if (pickTotal(p) < 1) return 'Choose at least one free set';
    const mixes = mixCount(available);
    if (p.offer2 > mixes) return mixes ? `These sets make only ${mixes} of the 7+1` : 'These sets do not make a 7+1 mix yet';
    if (setsTotal(available) < pickSize(p)) return `This needs ${pickSize(p)} sets; you have ${setsTotal(available)}`;
    return null;
}

/** The biggest pick: as many 7+1 mixes as fit, then 12+1 from the rest. */
export function bestPick(available: Sets): Pick {
    const offer2 = pickLimits(available, { offer1: 0, offer2: 0 }).offer2;
    return { offer2, offer1: pickLimits(available, { offer1: 0, offer2 }).offer1 };
}

/**
 * Why the admin can't use these sets, or null: some must be used, no more of a
 * kind than the store has, and at least `minTotal` — what the free sets being
 * given take (3 of 12+1 take 36).
 */
export function usedProblem(used: Sets, available: Sets, minTotal = 0): string | null {
    if (setsTotal(used) <= 0) return 'Enter the sets this reward uses';
    if (setsTotal(used) < minTotal) return `These free sets take at least ${minTotal} sets`;
    const over = SET_KINDS.find(k => used[k] > available[k]);
    return over ? `The store has only ${available[over]} ${over} available` : null;
}

/** Problems with an invoice a store is sending, in words. */
export function invoiceProblems(i: { invoice_no: string; invoice_date: string; sets: Sets; files: number }, from: string, to: string, today: string): string[] {
    const p: string[] = [];
    if (!i.files) p.push('Add the invoice file');
    if (!i.invoice_no.trim()) p.push('Enter the invoice number');
    if (!/^\d{4}-\d{2}-\d{2}$/.test(i.invoice_date)) p.push('Enter the invoice date');
    else if (i.invoice_date < from || i.invoice_date > to) p.push('The invoice date is outside the program period');
    else if (i.invoice_date > today) p.push("The invoice date can't be in the future");
    if (setsTotal(i.sets) <= 0) p.push('Enter the sets on this invoice');
    return p;
}

/**
 * Why the admin can't give this pick for these sets, or null: the sets used must
 * be the store's, exactly as many as the free sets take, and for a 7+1 they must
 * themselves make that many mixes by the value rule.
 */
export function approvalProblem(used: Sets, available: Sets, p: Pick): string | null {
    if (pickTotal(p) < 1) return 'Give at least one free set';
    const problem = usedProblem(used, available, pickSize(p));
    if (problem) return problem;
    if (setsTotal(used) !== pickSize(p)) return `These free sets take exactly ${pickSize(p)} sets`;
    return p.offer2 > mixCount(used) ? `The sets used do not make ${p.offer2} of the 7+1` : null;
}

/** The first kind where more sets were used for rewards than are approved, or null. */
export const overused = (approved: Sets, used: Sets): SetKind | null => SET_KINDS.find(k => used[k] > approved[k]) ?? null;
