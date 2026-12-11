/**
 * The admin's detailed view of the Sell More Earn More program (11 Dec 2026):
 * Buy More Get More counted two ways, side by side, with the counting written
 * out so head office can check every store.
 *
 *  OLD rule (live): each place in the 7+1 mix must be its own series.
 *  NEW rule (draft, not live): a set of higher value can fill a place of lower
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
