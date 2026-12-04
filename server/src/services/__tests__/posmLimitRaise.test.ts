import { test } from 'node:test';
import assert from 'node:assert/strict';
import { applyRaises, raisedLimits, readRaise, readRemoveReason, todayIst, type PosmRaise } from '../posmLimitRaise.js';
import type { PosmCatalog, PosmItem } from '../posmCatalog.js';

const item = (id: string, limits: PosmItem['limits']): PosmItem => ({ id, name: id, enabled: true, qty_mode: 'number', limits, fields: [] });
const jacket = item('jacket', { min: 1, max_request: 10, max_month: 20, max_year: 30 });
const kit = item('kit', { min: 1 });
const catalog: PosmCatalog = { items: [jacket, kit] };
const raise = (r: Partial<PosmRaise>): PosmRaise => ({ item_id: 'jacket', max_request: null, max_month: null, max_year: null, ends_on: null, ...r });
const reason = 'Second display wall in December';

test('a raise lifts only the ceilings it names', () => {
    assert.deepEqual(raisedLimits(jacket.limits, { max_month: 40 }), { min: 1, max_request: 10, max_month: 40, max_year: 30 });
});

test('the Item builder wins when it is as high or higher', () => {
    assert.equal(raisedLimits({ max_month: 50 }, { max_month: 40 }).max_month, 50);
});

test('no ceiling in the Item builder stays no ceiling', () => {
    assert.equal(raisedLimits({ max_month: null }, { max_month: 40 }).max_month, null);
});

test('applyRaises touches only the raised item, and only while in force', () => {
    const out = applyRaises(catalog, [raise({ max_month: 40, max_year: 60, ends_on: '2026-12-31' })], '2026-12-04');
    assert.equal(out.items[0].limits.max_month, 40);
    assert.equal(out.items[0].limits.max_year, 60);
    assert.equal(out.items[1], kit);
    const after = applyRaises(catalog, [raise({ max_month: 40, ends_on: '2026-12-31' })], '2027-01-01');
    assert.equal(after.items[0].limits.max_month, 20);
});

test('the end date counts to the end of that day', () => {
    assert.equal(applyRaises(catalog, [raise({ max_month: 40, ends_on: '2026-12-04' })], '2026-12-04').items[0].limits.max_month, 40);
});

test('today is the India date', () => {
    assert.equal(todayIst(new Date('2026-12-04T20:00:00Z')), '2026-12-05');
});

test('readRaise accepts a raise and keeps unchanged values as null', () => {
    const r = readRaise(jacket, { max_request: 10, max_month: 40, max_year: 60, reason }, '2026-12-04');
    assert.ok('raise' in r);
    assert.deepEqual(r.raise, { max_request: null, max_month: 40, max_year: 60, ends_on: null });
});

test('readRaise refuses lowering, no change, bad order and a short reason', () => {
    const err = (b: any) => { const r = readRaise(jacket, { reason, ...b }, '2026-12-04'); return 'error' in r ? r.error : ''; };
    assert.match(err({ max_month: 15 }), /lower than the normal 20/);
    assert.match(err({ max_month: 20 }), /at least one limit/);
    assert.match(err({ max_request: 25 }), /Per request can't be more than per month/);
    assert.match(err({ max_month: 40 }), /Per month can't be more than per year/);
    assert.match(err({ max_month: 1.5 }), /whole number/);
    assert.match(err({ max_month: 25, reason: 'short' }), /10 characters/);
});

test('readRaise checks the end date', () => {
    const r = readRaise(jacket, { max_month: 25, reason, ends_on: '2026-12-03' }, '2026-12-04');
    assert.ok('error' in r && /passed/.test(r.error));
    const ok = readRaise(jacket, { max_month: 25, reason, ends_on: '2026-12-31' }, '2026-12-04');
    assert.ok('raise' in ok && ok.raise.ends_on === '2026-12-31');
});

test('an item with no ceiling cannot be raised', () => {
    const r = readRaise(kit, { max_month: 5, reason }, '2026-12-04');
    assert.ok('error' in r && /nothing to raise/.test(r.error));
});

test('removing needs a reason', () => {
    assert.ok('error' in readRemoveReason({ reason: 'no' }));
    assert.ok('reason' in readRemoveReason({ reason: 'Display wall cancelled' }));
});
