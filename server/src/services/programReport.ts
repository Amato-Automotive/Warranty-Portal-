/**
 * The admin's detailed view of the Sell More Earn More program (11 Dec 2026):
 * Buy More Get More counted two ways, side by side, with the counting written
 * out so head office can check every store.
 *
 *  OLD rule (until Dec 2026): each place in the 7+1 mix must be its own series.
 *  NEW rule (live, as sellMoreEarnMore.ts counts): a set of higher value can fill a place of lower
 *  value. By 2 Row dealer price: Velora < Doble < Signature < Emporio (OE
 *  Riviera is counted as Emporio). "Other" never fills a mix place.
 *
 * Both take the 7+1 first, then 12+1 from what is left (cheapest sets first),
 * and the rest carries forward. Pure, so it is tested directly.
 */
import { noSets, setsTotal, type Sets, type SetKind } from './sellMoreEarnMore.js';

type Premium = Exclude<SetKind, 'other'>;
const NAME: Record<SetKind, string> = { velora: 'Velora', doble: 'Doble', signature: 'Signature', emporio: 'Emporio', other: 'Other' };
const SHORT: Record<SetKind, string> = { velora: 'V', doble: 'D', signature: 'S', emporio: 'E', other: 'O' };
const KINDS: SetKind[] = ['velora', 'doble', 'signature', 'emporio', 'other'];
/** Cheapest first: the order 12+1 spends sets in, so costlier sets stay for the next mix. */
const CHEAP_FIRST: SetKind[] = ['other', 'velora', 'doble', 'signature', 'emporio'];

/** "45V 9D 1S 9E", or "0". */
export const setsShort = (s: Sets) => KINDS.filter(k => s[k]).map(k => `${s[k]}${SHORT[k]}`).join(' ') || '0';

export interface Split {
    /** 7+1 free sets. */
    mixes: number;
    /** 12+1 free sets. */
    twelve: number;
    free: number;
    mix_used: Sets;
    twelve_used: Sets;
    carry: Sets;
    /** Under the NEW rule: sets that filled a place of a cheaper series, e.g. 4 Emporio in Signature places. */
    stood_in: { set: Premium; place: Premium; n: number }[];
    /** The counting in words, one line each for 7+1, 12+1 and what carries forward. */
    how: string[];
}

/** 12+1 from what is left, cheapest sets first. */
function twelveFrom(left: Sets) {
    const n = Math.floor(setsTotal(left) / 12);
    let need = n * 12;
    const used = noSets(), rest = { ...left };
    for (const k of CHEAP_FIRST) { const t = Math.min(rest[k], need); used[k] += t; rest[k] -= t; need -= t; }
    return { n, used, rest };
}

function finish(a: Sets, mixes: number, mixUsed: Sets, stood: Split['stood_in'], first: string): Split {
    const left = Object.fromEntries(KINDS.map(k => [k, a[k] - mixUsed[k]])) as Sets;
    const t = twelveFrom(left);
    return {
        mixes, twelve: t.n, free: mixes + t.n, mix_used: mixUsed, twelve_used: t.used, carry: t.rest, stood_in: stood,
        how: [
            first,
            `12+1: ${setsTotal(left)} sets left (${setsShort(left)}) ÷ 12 = ${t.n}${t.n ? `, uses ${setsShort(t.used)}` : ''}.`,
            `Carry forward: ${setsTotal(t.rest)}${setsTotal(t.rest) ? ` (${setsShort(t.rest)})` : ''}.`,
        ],
    };
}

/** OLD rule: mixes = the smallest of Velora ÷ 4, Doble, Signature, Emporio. */
export function oldSplit(a: Sets): Split {
    const lim: [string, number][] = [['Velora', Math.floor(a.velora / 4)], ['Doble', a.doble], ['Signature', a.signature], ['Emporio', a.emporio]];
    const mixes = Math.min(...lim.map(l => l[1]));
    const used = { ...noSets(), velora: 4 * mixes, doble: mixes, signature: mixes, emporio: mixes };
    const held = lim.filter(l => l[1] === mixes).map(l => l[0]);
    const first = `7+1: Velora ${a.velora} ÷ 4 = ${lim[0][1]}, Doble ${a.doble}, Signature ${a.signature}, Emporio ${a.emporio} → ${mixes}`
        + (mixes < Math.max(...lim.map(l => l[1])) ? ` (held back by ${held.join(', ')})` : '') + (mixes ? `. Uses ${setsShort(used)}.` : '.');
    return finish(a, mixes, used, [], first);
}

/**
 * NEW rule: mixes = the smallest of Emporio; (Emporio + Signature) ÷ 2;
 * (Emporio + Signature + Doble) ÷ 3; (all four) ÷ 7. Each place takes the
 * cheapest set allowed: its own series first, then the next costlier one.
 */
export function valueSplit(a: Sets): Split {
    const { velora: V, doble: D, signature: S, emporio: E } = a;
    const caps: [string, number][] = [
        [`Emporio (${E}, 1 a mix)`, E],
        [`Emporio + Signature (${E + S}, 2 a mix)`, Math.floor((E + S) / 2)],
        [`Emporio + Signature + Doble (${E + S + D}, 3 a mix)`, Math.floor((E + S + D) / 3)],
        [`the four series (${E + S + D + V}, 7 a mix)`, Math.floor((E + S + D + V) / 7)],
    ];
    const mixes = Math.min(...caps.map(c => c[1]));
    const rest = { ...a }, used = noSets(), stood: Split['stood_in'] = [], fills: string[] = [];
    const place = (p: Premium, n: number, order: Premium[]) => {
        const got: string[] = [];
        for (const k of order) {
            const t = Math.min(rest[k], n);
            if (!t) continue;
            rest[k] -= t; used[k] += t; n -= t; got.push(`${t} ${NAME[k]}`);
            if (k !== p) stood.push({ set: k, place: p, n: t });
        }
        fills.push(`${NAME[p]} places: ${got.join(' + ')}`);
    };
    if (mixes) {
        place('emporio', mixes, ['emporio']);
        place('signature', mixes, ['signature', 'emporio']);
        place('doble', mixes, ['doble', 'signature', 'emporio']);
        place('velora', 4 * mixes, ['velora', 'doble', 'signature', 'emporio']);
    }
    const held = caps.filter(c => c[1] === mixes).map(c => c[0]);
    const first = `7+1: ${mixes} (limited by ${held.join(' and ')})` + (mixes ? `. ${fills.join('; ')}.` : '.');
    return finish(a, mixes, used, stood, first);
}

/** "4 Emporio as Signature, 1 Signature as Doble". */
export const stoodInText = (s: Split['stood_in']) => s.map(x => `${x.n} ${NAME[x.set]} as ${NAME[x.place]}`).join(', ');

/* ─── Sold against FOC (14 Dec 2026) ──────────────────────────────────────── */

/** FOC 2 Row Amaze sets by where they stand: approved or given, asked and waiting, earned but not asked for yet. */
export interface Foc { approved: number; waiting: number; ready: number; total: number }
export const foc = (approved: number, waiting: number, ready: number): Foc => ({ approved, waiting, ready, total: approved + waiting + ready });

/**
 * One store's sets of one product in one scheme: sold, the part that earned
 * FOC sets, and the FOC sets they earned. A free set is earned by several
 * products together, so each takes its share (4 Velora of a 7+1 = 4/7 of the
 * set); the shares of a scheme always add up to its whole FOC sets.
 */
export interface SoldLine { scheme: 'sell_more' | 'buy_more' | 'thailand'; series: string; product: string | null; sold: number; used: number; foc: number }

/** Approved Buy More sets: those given rewards used, and those the live rule counts now. */
export function buySold(approved: Sets, given: { sets: number; used: Sets }[], now: Split): SoldLine[] {
    const used = noSets(), share = noSets();
    for (const g of given) {
        const n = setsTotal(g.used);
        if (!n) { share.other += g.sets; continue; }
        for (const k of KINDS) { used[k] += g.used[k]; share[k] += g.sets * g.used[k] / n; }
    }
    for (const k of KINDS) {
        used[k] += now.mix_used[k] + now.twelve_used[k];
        share[k] += now.mix_used[k] / 7 + now.twelve_used[k] / 12;
    }
    return KINDS.filter(k => approved[k] || share[k]).map(k => ({ scheme: 'buy_more', series: NAME[k], product: null, sold: approved[k], used: used[k], foc: share[k] }));
}

/**
 * Approved Thailand sets. Option 1 takes 24 Sportz; Option 2 takes the other
 * series first and then Sportz. `amaze` is what the store really gets, which
 * head office may have lowered below the rule's number.
 */
export function thailandSold(s: { sportz: number; any: number; option1: number; option2: number }, amaze: number): SoldLine[] {
    const need = s.option2 * 36;
    const any = Math.min(s.any, need);
    const sportz2 = need - any, sportz1 = s.option1 * 24;
    const rule = s.option1 * 2 + s.option2 * 3;
    const scale = rule ? amaze / rule : 0;
    return ([
        { scheme: 'thailand', series: 'Sportz', product: null, sold: s.sportz, used: sportz1 + sportz2, foc: (sportz1 * 2 / 24 + sportz2 * 3 / 36) * scale },
        { scheme: 'thailand', series: 'Any other series', product: null, sold: s.any, used: any, foc: any * 3 / 36 * scale },
    ] as SoldLine[]).filter(l => l.sold);
}

/** One Sell More month: the month's reward sets shared by the category points each product earned. */
export function sellSold(products: { series: string | null; product: string; warranties: number; points: number }[], sets: number): SoldLine[] {
    const all = products.reduce((n, p) => n + p.points, 0);
    return products.map(p => ({
        scheme: 'sell_more', series: p.series ?? 'No series', product: p.product, sold: p.warranties,
        used: sets && p.points ? p.warranties : 0, foc: all ? sets * p.points / all : 0,
    }));
}

/** Lines of the same product put together. */
export function mergeSold(lines: SoldLine[]): SoldLine[] {
    const by = new Map<string, SoldLine>();
    for (const l of lines) {
        const k = [l.scheme, l.series, l.product].join('|'), at = by.get(k);
        if (at) { at.sold += l.sold; at.used += l.used; at.foc += l.foc; } else by.set(k, { ...l });
    }
    return [...by.values()];
}
