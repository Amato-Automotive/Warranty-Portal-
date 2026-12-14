import { test } from 'node:test';
import assert from 'node:assert/strict';
import { rewardSlab, setsForPoints, earned, eligibility, groupOf, inAudience, invoiceProblems, isSellMore, optionAllowed, readAudience, noSets, optionOf, rateFor, readSets, redeemProblem, SELL_MORE_ID, seriesInMonth, setsForOffer, setsTotal, offerCount, readCount, pickProblem, setsForPick, pickLimits, bestPick, subtractSets, tierIdForMonth, usedProblem, worthOf, mixCount, approvalProblem, overused, addSets } from '../sellMoreEarnMore.js';
import { valueSplit } from '../programReport.js';
import { periodsOf } from '../schemeTargets.js';

const rule = {
    series: [
        { id: 'a', name: 'Amaze', points: 0.5, products: ['AMAZE+'] },
        { id: 's', name: 'Signature', points: 1.25, products: ['D3 (Signature)'] },
    ],
    tiers: [{ id: 'r', name: 'Regular', times: 1 }, { id: 'b', name: 'Big Daddy', times: 2 }],
};
const months = periodsOf('2026-11-01', '2027-03-31', 'month').slice(0, 2);
const go = (rows: any[], tier: any = null) => earned(rows, worthOf(rule, tier), months, '2026-11-01', '2027-03-31');

test('points add up by day and by month, newest day first', () => {
    const e = go([
        { d: '2026-11-03', pn: 'amaze+', n: 2 },
        { d: '2026-11-05', pn: 'd3 (signature)', n: 1 },
        { d: '2026-11-03', pn: 'd3 (signature)', n: 1 },
        { d: '2026-12-01', pn: 'amaze+', n: 1 },
    ]);
    assert.equal(e.total, 4);
    assert.equal(e.warranties, 5);
    assert.deepEqual(e.months.map(m => m.points), [3.5, 0.5]);
    assert.deepEqual(e.months[0].days.map(d => [d.date, d.points, d.warranties]), [['2026-11-05', 1.25, 1], ['2026-11-03', 2.25, 3]]);
});

test('a store type multiplies, unless the admin set that series itself', () => {
    const rows = [{ d: '2026-11-03', pn: 'amaze+', n: 2 }, { d: '2026-11-03', pn: 'd3 (signature)', n: 2 }];
    assert.equal(go(rows).total, 3.5);
    assert.equal(go(rows, rule.tiers[1]).total, 7);
    const set = { ...rule.tiers[1], rates: { a: 3 } };
    assert.equal(rateFor(set, rule.series[0]), 3);
    assert.equal(rateFor(set, rule.series[1]), 2.5);
    assert.equal(go(rows, set).total, 11);
});

test('a product in no series earns nothing and is counted apart', () => {
    const e = go([{ d: '2026-11-03', pn: 'd3', n: 4 }, { d: '2026-11-03', pn: 'amaze+', n: 1 }]);
    assert.equal(e.total, 0.5);
    assert.equal(e.warranties, 1);
    assert.equal(e.no_series, 4);
    assert.equal(e.months[0].days[0].no_series, 4);
});

test('warranties outside the program or the months shown are left out', () => {
    const e = go([{ d: '2026-10-31', pn: 'amaze+', n: 9 }, { d: '2027-01-02', pn: 'amaze+', n: 9 }]);
    assert.equal(e.total, 0);
    assert.equal(e.warranties, 0);
});

test('a store with no warranties reads as zero for every month', () => {
    const e = go([]);
    assert.equal(e.total, 0);
    assert.deepEqual(e.months.map(m => m.key), ['2026-11', '2026-12']);
});

test('only an opted store is on the option', () => {
    assert.equal(optionOf(null), null);
    assert.equal(optionOf({ reward: 'test', target: 200 }), null);
    assert.equal(optionOf({ option: 'sell_more' }), 'sell_more');
    assert.equal(optionOf({ option: 'buy_more' }), 'buy_more');
    assert.equal(optionOf({ option: 'other' }), null);
});

test('a month is asked for once, after its target is reached, with points in it', () => {
    const open = { points: 10, can_request: true };
    assert.ok(redeemProblem(null, open, false));
    assert.ok(redeemProblem('sell_more', null, false));
    assert.ok(redeemProblem('sell_more', { points: 10, can_request: false }, false));
    assert.ok(redeemProblem('sell_more', { points: 0, can_request: true }, false));
    assert.ok(redeemProblem('sell_more', open, true));
    assert.equal(redeemProblem('sell_more', open, false), null);
});

test('a category carries on from the nearest earlier month', () => {
    const all = periodsOf('2026-11-01', '2027-03-31', 'month');
    assert.equal(tierIdForMonth({}, all, '2027-01', 'r'), 'r');
    assert.equal(tierIdForMonth({ '2026-11': 'b' }, all, '2027-01', 'r'), 'b');
    assert.equal(tierIdForMonth({ '2026-11': 'b', '2026-12': 'r' }, all, '2027-01', undefined), 'r');
    assert.equal(tierIdForMonth({ '2027-02': 'b' }, all, '2027-01', 'r'), 'r');
});

test('each series shows what it earned in the month', () => {
    const rows = [{ d: '2026-11-03', pn: 'amaze+', n: 2 }, { d: '2026-12-03', pn: 'amaze+', n: 9 }, { d: '2026-11-04', pn: 'd3', n: 5 }];
    assert.deepEqual(seriesInMonth(rows, rule, '2026-11', '2026-11-01', '2027-03-31'), [{ name: 'Amaze', warranties: 2, points: 1 }, { name: 'Signature', warranties: 0, points: 0 }]);
    assert.equal(seriesInMonth(rows, rule, '2026-11', '2026-11-01', '2027-03-31', rule.tiers[1])[0].points, 2);
});

const sets = (o: Partial<ReturnType<typeof noSets>>) => ({ ...noSets(), ...o });

test('Offer 1 is ready at any 12 sets and says how many more', () => {
    assert.deepEqual(eligibility(sets({ other: 11 })).offer1, { have: 11, more: 1, ready: false, count: 0, next_have: 11 });
    assert.deepEqual(eligibility(sets({ other: 7, velora: 5 })).offer1, { have: 12, more: 0, ready: true, count: 1, next_have: 0 });
    assert.deepEqual(eligibility(sets({ other: 30 })).offer1, { have: 12, more: 0, ready: true, count: 2, next_have: 6 });
});

test("Offer 1 counts every 12 sets: 39 sets make 3 free sets and 3 towards the next", () => {
    const e = eligibility(sets({ velora: 39 }));
    assert.equal(e.offer1.count, 3);
    assert.equal(e.offer1.next_have, 3);
    assert.equal(offerCount(e, "offer1"), 3);
});

test("a 7+1 counts mixes by value: a costlier set fills a cheaper place, never the other way", () => {
    const e = eligibility(sets({ velora: 9, doble: 3, signature: 2, emporio: 5 }));
    assert.equal(e.offer2_count, 2);
    assert.equal(offerCount(e, "offer2"), 2);
    /* 2 mixes take 8V 2D 2S 2E; 1V 1D 3E is left, and an Emporio fills the Signature place. */
    assert.deepEqual(e.offer2.map(r => [r.kind, r.next_have]), [["velora", 2], ["doble", 1], ["signature", 1], ["emporio", 1]]);
    assert.equal(eligibility(sets({ velora: 60 })).offer2_count, 0);
    assert.equal(eligibility(sets({ velora: 20, doble: 10, signature: 10 })).offer2_count, 0);
    assert.equal(eligibility(sets({ doble: 1, signature: 1, emporio: 5 })).offer2_count, 1);
    assert.equal(eligibility(sets({ emporio: 1, other: 50 })).offer2_count, 0);
});

test("several free sets in one request use that many times the sets", () => {
    assert.deepEqual(setsForOffer(sets({ velora: 20, doble: 2, signature: 2, emporio: 2 }), "offer2", 2), sets({ velora: 8, doble: 2, signature: 2, emporio: 2 }));
    const used = setsForOffer(sets({ other: 5, velora: 35, signature: 1 }), "offer1", 3);
    assert.equal(setsTotal(used), 36);
    assert.equal(used.other, 5);
    assert.equal(usedProblem(sets({ other: 12 }), sets({ other: 40 }), 24), "These free sets take at least 24 sets");
    assert.equal(readCount("3"), 3);
    assert.equal(readCount(-2), 0);
    assert.equal(readCount("x"), 0);
});

test("one request can take both offers: the mixes first, Offer 1 from the rest", () => {
    const have = sets({ velora: 20, doble: 2, signature: 2, emporio: 2, other: 10 });
    const p = { offer1: 1, offer2: 2 };
    assert.equal(pickProblem(have, p), null);
    const used = setsForPick(have, p);
    assert.equal(setsTotal(used), 26);
    assert.deepEqual(subtractSets(have, used), sets({ velora: 10 }));
    assert.deepEqual(pickLimits(have, p), { offer1: 1, offer2: 2 });
    assert.deepEqual(pickLimits(have, { offer1: 0, offer2: 0 }), { offer1: 3, offer2: 2 });
});

test("a pick the sets cannot cover says why", () => {
    const have = sets({ velora: 30, doble: 1, signature: 1, emporio: 1 });
    assert.equal(pickProblem(have, { offer1: 0, offer2: 0 }), "Choose at least one free set");
    assert.match(pickProblem(have, { offer1: 0, offer2: 2 })!, /make only 1 of the 7\+1/);
    assert.match(pickProblem(have, { offer1: 3, offer2: 0 })!, /needs 36 sets; you have 33/);
    assert.equal(pickProblem(have, { offer1: 2, offer2: 1 }), null);
});

test("the biggest pick takes mixes first, then Offer 1", () => {
    assert.deepEqual(bestPick(sets({ velora: 39 })), { offer1: 3, offer2: 0 });
    assert.deepEqual(bestPick(sets({ velora: 20, doble: 2, signature: 2, emporio: 2, other: 10 })), { offer1: 1, offer2: 2 });
});

test('a 7+1 is ready at the mix and says what is missing', () => {
    assert.equal(eligibility(sets({ velora: 4, doble: 1, signature: 1, emporio: 1 })).offer2_ready, true);
    const e = eligibility(sets({ velora: 3, doble: 1, emporio: 2 }));
    assert.equal(e.offer2_ready, false);
    /* The second Emporio fills the Signature place, so one set is missing: a Velora or anything costlier. */
    assert.deepEqual(e.offer2.map(r => [r.kind, r.have, r.more]), [['velora', 3, 1], ['doble', 1, 0], ['signature', 1, 0], ['emporio', 1, 0]]);
});

test('Offer 2 uses its mix and the rest carries forward', () => {
    const have = sets({ velora: 6, doble: 2, signature: 1, emporio: 1, other: 3 });
    const used = setsForOffer(have, 'offer2');
    assert.deepEqual(used, sets({ velora: 4, doble: 1, signature: 1, emporio: 1 }));
    assert.deepEqual(subtractSets(have, used), sets({ velora: 2, doble: 1, other: 3 }));
});

test('Offer 1 uses other sets first, then spare premium ones', () => {
    assert.deepEqual(setsForOffer(sets({ other: 15 }), 'offer1'), sets({ other: 12 }));
    const used = setsForOffer(sets({ other: 8, velora: 8, doble: 1, signature: 1, emporio: 1 }), 'offer1');
    assert.deepEqual(used, sets({ other: 8, velora: 4 }));
    assert.equal(setsTotal(used), 12);
});

test('a reward can only use sets the store has', () => {
    const have = sets({ other: 12 });
    assert.equal(usedProblem(sets({ other: 12 }), have), null);
    assert.ok(usedProblem(noSets(), have));
    assert.ok(usedProblem(sets({ velora: 1 }), have));
    assert.ok(usedProblem(sets({ other: 13 }), have));
});

test('sets as sent are cleaned', () => {
    assert.deepEqual(readSets('{"velora":"4","doble":-1,"signature":2.9,"emporio":9999,"junk":5}'), { velora: 4, doble: 0, signature: 2, emporio: 500, other: 0 });
    assert.deepEqual(readSets('not json'), noSets());
});

test('an invoice needs a file, its number, a date in the program and sets', () => {
    const ok = { invoice_no: 'A1', invoice_date: '2026-11-02', sets: sets({ other: 1 }), files: 1 };
    const run = (o = {}) => invoiceProblems({ ...ok, ...o }, '2026-11-01', '2027-03-31', '2026-11-03');
    assert.deepEqual(run(), []);
    assert.equal(run({ files: 0 }).length, 1);
    assert.equal(run({ invoice_no: ' ' }).length, 1);
    assert.equal(run({ invoice_date: '2026-10-31' }).length, 1);
    assert.equal(run({ invoice_date: '2026-11-04' }).length, 1);
    assert.equal(run({ sets: noSets() }).length, 1);
});

test('a store belongs to one group, and being a franchise comes first', () => {
    assert.equal(groupOf({ is_franchise: 1, allowed_brands: 'AC' }), 'AC');
    assert.equal(groupOf({ is_franchise: 1, allowed_brands: 'AFAC' }), 'AFAC');
    assert.equal(groupOf({ is_franchise: 1, allowed_brands: null }), 'AF');
    assert.equal(groupOf({ is_franchise: 0, allowed_brands: 'AF' }), 'distributors');
});

test('the audience: every group by default, then groups, then single stores', () => {
    const store = { id: 's1', is_franchise: 1, allowed_brands: 'AC' };
    assert.equal(inAudience(store, readAudience(undefined)), true);
    assert.equal(inAudience(store, readAudience({ groups: { AC: false } })), false);
    assert.equal(inAudience(store, readAudience({ groups: { AC: false }, include: ['s1'] })), true);
    assert.equal(inAudience(store, readAudience({ exclude: ['s1'] })), false);
    assert.deepEqual(readAudience({ include: ['s1', 's1', ''], exclude: ['s1'] }).include, []);
    assert.equal(inAudience({ id: 'd', is_franchise: 0 }, readAudience({ groups: { distributors: false } })), false);
});

test('distributors only get Buy More Get More', () => {
    assert.equal(optionAllowed('buy_more', { is_franchise: 0 }), true);
    assert.equal(optionAllowed('sell_more', { is_franchise: 0 }), false);
    assert.equal(optionAllowed('sell_more', { is_franchise: 1 }), true);
    assert.equal(optionAllowed('other', { is_franchise: 1 }), false);
});

test('only the one scheme runs this way', () => {
    assert.ok(isSellMore(SELL_MORE_ID));
    assert.ok(!isSellMore('8ecf2030-ff0b-437b-88a1-81ac354df46a'));
});

test('reward table: 12 points = 1 set, then 1 more set every 6 points', () => {
    const table: [number, number][] = [[11, 0], [12, 1], [17, 1], [18, 2], [24, 3], [30, 4], [36, 5], [42, 6], [48, 7], [54, 8], [60, 9], [72, 11], [84, 13], [96, 15]];
    for (const [p, sets] of table) assert.equal(setsForPoints(p), sets, `${p} points`);
});

test('the target decides whether there is a reward; the table decides how many sets', () => {
    assert.equal(rewardSlab(null, 10, 0), null);
    assert.equal(rewardSlab(0, 10, 0), null);
    const short = rewardSlab(54, 40, 0)!;
    assert.deepEqual([short.points, short.to_next, short.sets], [54, 14, 8]);
    assert.match(short.text, /On achieving 54 points: Get 8 sets/);
    const reached = rewardSlab(54, 54, 0)!;
    assert.deepEqual([reached.to_next, reached.sets, reached.total_sets], [0, 8, 8]);
    /* A low target reached with high points still pays by the points. */
    assert.equal(rewardSlab(12, 30, 0)!.sets, 4);
});

test('after a claim, more sets come due as points grow', () => {
    const claimed = rewardSlab(54, 57, 8, 1)!;
    assert.deepEqual([claimed.slab, claimed.points, claimed.to_next, claimed.sets], [2, 60, 3, 1]);
    const more = rewardSlab(54, 72, 8, 1)!;
    assert.deepEqual([more.to_next, more.sets, more.total_sets], [0, 3, 11]);
});

/* ─── The value rule, checked against a count made another way ───────────── */

/** Every combination of sets in a small range. */
function* combos(max: [number, number, number, number, number]) {
    for (let v = 0; v <= max[0]; v++) for (let d = 0; d <= max[1]; d++) for (let g = 0; g <= max[2]; g++) for (let e = 0; e <= max[3]; e++) for (let o = 0; o <= max[4]; o += 5)
        yield sets({ velora: v, doble: d, signature: g, emporio: e, other: o });
}
/** Most mixes by trying every way to make one mix, then the next. */
const memo = new Map<string, number>();
function bruteMixes(v: number, d: number, g: number, e: number): number {
    const key = `${v},${d},${g},${e}`;
    const known = memo.get(key);
    if (known !== undefined) return known;
    let best = 0;
    if (e > 0) for (const sig of ['g', 'e']) for (const dob of ['d', 'g', 'e']) for (let a = 0; a <= 4; a++) for (let b = 0; a + b <= 4; b++) for (let c = 0; a + b + c <= 4; c++) {
        const left = [v - a, d - b - (dob === 'd' ? 1 : 0), g - c - (sig === 'g' ? 1 : 0) - (dob === 'g' ? 1 : 0), e - 1 - (4 - a - b - c) - (sig === 'e' ? 1 : 0) - (dob === 'e' ? 1 : 0)];
        if (left.every(n => n >= 0)) best = Math.max(best, 1 + bruteMixes(left[0], left[1], left[2], left[3]));
    }
    memo.set(key, best);
    return best;
}

test('mixes match a brute-force count', () => {
    for (const a of combos([9, 5, 5, 8, 0])) assert.equal(mixCount(a), bruteMixes(a.velora, a.doble, a.signature, a.emporio), JSON.stringify(a));
});

test('the split counts no set twice, is the most free sets possible, and matches the admin report', () => {
    for (const a of combos([14, 4, 4, 7, 15])) {
        const { split } = eligibility(a);
        assert.equal(split.mixes * 7 + split.twelve * 12 + setsTotal(split.carry), setsTotal(a));
        const r = valueSplit(a);
        assert.deepEqual([split.mixes, split.twelve, split.carry], [r.mixes, r.twelve, r.carry]);
        for (let m = 0; m <= mixCount(a); m++) assert.ok(m + Math.floor((setsTotal(a) - m * 7) / 12) <= split.free);
    }
});

test('every pick within the limits uses exactly its sets and can be approved; one more cannot', () => {
    for (const a of combos([13, 3, 3, 5, 10])) for (let m = 0; m <= mixCount(a); m++) {
        const most = pickLimits(a, { offer1: 0, offer2: m }).offer1;
        for (let t = 0; t <= most; t++) {
            const p = { offer1: t, offer2: m };
            if (!m && !t) continue;
            assert.equal(pickProblem(a, p), null);
            const used = setsForPick(a, p);
            assert.equal(setsTotal(used), t * 12 + m * 7);
            assert.equal(approvalProblem(used, a, p), null);
            assert.equal(overused(a, used), null);
        }
        assert.ok(pickProblem(a, { offer1: most + 1, offer2: m }));
        assert.ok(pickProblem(a, { offer1: 0, offer2: mixCount(a) + 1 }));
    }
});

test('adding the sets a store is told it needs does make the next 7+1', () => {
    for (const a of combos([9, 3, 3, 4, 0])) {
        const e = eligibility(a);
        const add = noSets(); for (const r of e.offer2) add[r.kind] = r.need - r.next_have;
        assert.equal(mixCount(addSets(a, add)), e.offer2_count + 1, JSON.stringify(a));
    }
});

test('head office cannot approve a 7+1 with sets that do not make one, or with the wrong number of sets', () => {
    const have = sets({ velora: 20, doble: 2, signature: 2, emporio: 2 });
    assert.match(approvalProblem(sets({ velora: 7 }), have, { offer1: 0, offer2: 1 })!, /do not make 1 of the 7\+1/);
    assert.match(approvalProblem(sets({ velora: 13 }), have, { offer1: 1, offer2: 0 })!, /exactly 12/);
    assert.match(approvalProblem(sets({ velora: 11 }), have, { offer1: 1, offer2: 0 })!, /at least 12/);
    assert.equal(approvalProblem(sets({ velora: 4, doble: 1, emporio: 2 }), have, { offer1: 0, offer2: 1 }), null);
});

test('approved sets may not drop below what rewards used', () => {
    assert.equal(overused(sets({ velora: 12 }), sets({ velora: 12 })), null);
    assert.equal(overused(sets({ velora: 11, other: 9 }), sets({ velora: 12 })), 'velora');
});
