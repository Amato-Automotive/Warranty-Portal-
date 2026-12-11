import { test } from 'node:test';
import assert from 'node:assert/strict';
import { oldSplit, valueSplit, stoodInText, setsShort } from '../programReport.js';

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
