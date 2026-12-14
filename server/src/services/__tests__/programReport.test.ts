import { test } from 'node:test';
import assert from 'node:assert/strict';
import { buySold, foc, mergeSold, oldSplit, sellSold, thailandSold, valueSplit, stoodInText, setsShort, type SoldLine } from '../programReport.js';

const s = (velora: number, doble: number, signature: number, emporio: number, other = 0) => ({ velora, doble, signature, emporio, other });

test('the user\'s example: V0 D1 S1 E5 is one 7+1 under the new rule only', () => {
    const a = s(0, 1, 1, 5);
    assert.equal(oldSplit(a).free, 0);
    const n = valueSplit(a);
    assert.deepEqual([n.mixes, n.twelve], [1, 0]);
    assert.equal(stoodInText(n.stood_in), '4 Emporio as Velora');
});

test('Car Fashion: 45V 9D 1S 9E goes from 5 to 7 free sets', () => {
    const a = s(45, 9, 1, 9);
    const o = oldSplit(a), n = valueSplit(a);
    assert.deepEqual([o.mixes, o.twelve, setsShort(o.carry)], [1, 4, '1D 8E']);
    assert.deepEqual([n.mixes, n.twelve, setsShort(n.carry)], [5, 2, '1V 4D']);
    assert.equal(stoodInText(n.stood_in), '4 Emporio as Signature');
});

test('a cheaper set never fills a costlier place, and Other never fills a mix place', () => {
    assert.equal(valueSplit(s(20, 10, 10, 0)).mixes, 0);
    assert.equal(valueSplit(s(0, 0, 0, 1, 50)).mixes, 0);
    assert.equal(valueSplit(s(0, 0, 0, 1, 50)).twelve, 4);
});

test('the new rule never gives fewer free sets than the old', () => {
    for (let v = 0; v <= 12; v += 3) for (let d = 0; d <= 4; d++) for (let g = 0; g <= 4; g++) for (let e = 0; e <= 5; e++) for (const o of [0, 5]) {
        const a = s(v, d, g, e, o);
        assert.ok(valueSplit(a).free >= oldSplit(a).free, setsShort(a));
        const n = valueSplit(a);
        assert.equal(n.mixes * 7 + n.twelve * 12 + Object.values(n.carry).reduce((x, y) => x + y, 0), Object.values(a).reduce((x, y) => x + y, 0));
    }
});

const sum = (l: SoldLine[], k: 'sold' | 'used' | 'foc') => l.reduce((n, x) => n + x[k], 0);
const near = (a: number, b: number) => assert.ok(Math.abs(a - b) < 1e-9, `${a} is not ${b}`);

test('Buy More: each series takes its share of the free sets, and the shares add up', () => {
    const a = s(45, 9, 1, 9), n = valueSplit(a);
    const l = buySold(a, [], n);
    near(sum(l, 'foc'), 7); assert.equal(sum(l, 'sold'), 64); assert.equal(sum(l, 'used'), 5 * 7 + 2 * 12);
    const one = buySold(s(4, 1, 1, 1), [], valueSplit(s(4, 1, 1, 1)));
    near(one.find(x => x.series === 'Velora')!.foc, 4 / 7);
});

test('Buy More: sets already used by a given reward keep their free set and are not counted twice', () => {
    const left = s(1, 0, 0, 0);
    const l = buySold(s(13, 0, 0, 0), [{ sets: 1, used: s(12, 0, 0, 0) }], valueSplit(left));
    near(sum(l, 'foc'), 1); assert.equal(sum(l, 'used'), 12); assert.equal(sum(l, 'sold'), 13);
});

test('Thailand: 24 Sportz = 2 Amaze, 36 of any = 3, and a lowered Amaze number is followed', () => {
    const q = { sportz: 30, any: 32, option1: 1, option2: 1 };
    const l = thailandSold(q, 5);
    near(sum(l, 'foc'), 5); assert.equal(sum(l, 'used'), 60); assert.ok(l.every(x => x.used <= x.sold));
    near(sum(thailandSold(q, 3), 'foc'), 3);
    assert.equal(sum(thailandSold({ sportz: 10, any: 5, option1: 0, option2: 0 }, 0), 'foc'), 0);
});

test('Sell More: the month\'s sets are shared by points; no reward means nothing used', () => {
    const p = [{ series: 'Emporio', product: 'A', warranties: 4, points: 12 }, { series: 'Doble', product: 'B', warranties: 2, points: 4 }, { series: null, product: 'C', warranties: 5, points: 0 }];
    const l = sellSold(p, 2);
    near(sum(l, 'foc'), 2); near(l[0].foc, 1.5); assert.equal(l[2].used, 0);
    assert.equal(sum(sellSold(p, 0), 'used'), 0); assert.equal(sum(sellSold(p, 0), 'foc'), 0);
    const m = mergeSold([...l, ...sellSold(p, 0)]);
    assert.equal(m.length, 3); assert.equal(m[0].sold, 8); near(sum(m, 'foc'), 2);
});

test('FOC total is approved + waiting + ready', () => assert.deepEqual(foc(1, 2, 3), { approved: 1, waiting: 2, ready: 3, total: 6 }));
