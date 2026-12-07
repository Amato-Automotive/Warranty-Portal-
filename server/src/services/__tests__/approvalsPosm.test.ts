import { test } from 'node:test';
import assert from 'node:assert/strict';
import { approvedRaise, raiseParts } from '../posmLimitRaise.js';
import { approvedOrder, orderParts, storeApprovalView, type OrderItem } from '../posmHistory.js';
import { readDecision } from '../approvalFlow.js';

const limits = { max_request: 20, max_month: null, max_year: 40 } as any;

test('limit raise: only ceilings above normal can be part-approved, down to normal', () => {
    assert.deepEqual(raiseParts(limits, { max_request: 30, max_month: null, max_year: 40 }), [
        { key: 'max_request', label: 'Per request', asked: 30, min: 20 },
    ]);
    assert.deepEqual(raiseParts(limits, { max_request: 30, max_year: 100 }).map(p => p.key), ['max_request', 'max_year']);
    /* A month ceiling on an item with no month limit is not a raise to approve in part. */
    assert.deepEqual(raiseParts(limits, { max_month: 50 }), []);
});

test('limit raise: what an approval saves', () => {
    const raise = { max_request: 30, max_month: null, max_year: 100, ends_on: '2027-01-31' };
    /* Approve all: as asked. */
    assert.deepEqual(approvedRaise(raise, { max_request: 30, max_year: 100 }, limits), raise);
    /* Part: lower numbers; one left at normal is no raise (null = the Item builder's). */
    assert.deepEqual(approvedRaise(raise, { max_request: 25, max_year: 40 }, limits), { ...raise, max_request: 25, max_year: null });
    /* Keys that are not ceilings are ignored; the end date is kept. */
    assert.deepEqual(approvedRaise(raise, { ends_on: 5 } as any, limits), raise);
});

test('limit raise end to end: request parts → part decision → saved raise', () => {
    const raise = { max_request: 30, max_month: null, max_year: 100, ends_on: null };
    const parts = raiseParts(limits, raise);
    const d = readDecision({ status: 'waiting', requested_by: 'noida', parts }, 'part', { note: 'Less per request', values: { max_request: 25 } }, 'gunjan', '2026-12-07');
    if ('error' in d) throw new Error(d.error);
    assert.deepEqual(approvedRaise(raise, d.values!, limits), { ...raise, max_request: 25, max_year: 100 });
    const r = readDecision({ status: 'waiting', requested_by: 'noida', parts }, 'reject', { note: 'Not needed' }, 'gunjan', '2026-12-07');
    if ('error' in r) throw new Error(r.error);
    /* Reject never applies, but its values are the normal limits: nothing raised. */
    assert.deepEqual(approvedRaise(raise, r.values!, limits), { ...raise, max_request: null, max_year: null });
});

const items: OrderItem[] = [
    { item: 'FRP', design: 'U FOCUS', major_colour: 'Black', minor_colour: 'Red', qty: 10 },
    { item: 'Sample Jacket', design: null, major_colour: null, minor_colour: null, qty: 100 },
];

test('plant order: one part per line; an approval sends the chosen quantities', () => {
    assert.deepEqual(orderParts(items), [
        { key: '0', label: 'FRP · U FOCUS', asked: 10, min: 0 },
        { key: '1', label: 'Sample Jacket', asked: 100, min: 0 },
    ]);
    assert.deepEqual(approvedOrder(items, { '0': 10, '1': 100 }).map(i => i.qty), [10, 100]);
    /* Part: jackets cut to 40, FRP dropped. */
    const part = approvedOrder(items, { '0': 0, '1': 40 });
    assert.equal(part.length, 1);
    assert.equal(part[0].item, 'Sample Jacket');
    assert.equal(part[0].qty, 40);
    /* No values: all of it. */
    assert.deepEqual(approvedOrder(items, {}).map(i => i.qty), [10, 100]);
});

test('plant order end to end: a part decision of 40 of 100 jackets', () => {
    const d = readDecision({ status: 'waiting', requested_by: 'noida', parts: orderParts(items) }, 'part', { note: 'Forty is enough', values: { '1': 40 } }, 'gunjan', '2026-12-07');
    if ('error' in d) throw new Error(d.error);
    assert.equal(d.event, 'Part approved: Sample Jacket 40 of 100');
    assert.deepEqual(approvedOrder(items, d.values!).map(i => [i.item, i.qty]), [['FRP', 10], ['Sample Jacket', 40]]);
});

test('what the store sees: waiting, approved, part, rejected; never the reason or names', () => {
    const base = { ref: 'APR-1', payload: { items, depot: 'ludhiana', reason: 'secret' }, created_at: '2026-12-07T10:00:00Z', updated_at: '2026-12-08T10:00:00Z' };
    for (const status of ['waiting', 'on_hold', 'asked']) {
        const v = storeApprovalView({ ...base, status, decision: null });
        assert.equal(v.state, 'waiting');
        assert.equal(v.note, null);
        assert.deepEqual(v.lines.map(l => l.approved), [null, null]);
        assert.equal(v.at, base.created_at);
    }
    const approved = storeApprovalView({ ...base, status: 'approved', decision: { values: { '0': 10, '1': 100 }, note: null, by_name: 'Gunjan' } });
    assert.deepEqual(approved.lines.map(l => l.approved), [10, 100]);
    const part = storeApprovalView({ ...base, status: 'part', decision: { values: { '0': 10, '1': 40 }, note: 'Forty is enough', by_name: 'Gunjan' } });
    assert.deepEqual(part.lines.map(l => [l.asked, l.approved]), [[10, 10], [100, 40]]);
    assert.equal(part.note, 'Forty is enough');
    const rejected = storeApprovalView({ ...base, status: 'rejected', decision: { values: { '0': 0, '1': 0 }, note: 'Already has enough', by_name: 'Gunjan' } });
    assert.deepEqual(rejected.lines.map(l => l.approved), [0, 0]);
    /* An old approval with no values saved: approved means all of it. */
    assert.deepEqual(storeApprovalView({ ...base, status: 'approved', decision: null }).lines.map(l => l.approved), [10, 100]);
    const text = JSON.stringify([approved, part, rejected]);
    for (const hidden of ['secret', 'ludhiana', 'Gunjan', 'depot', 'urgent']) assert.ok(!text.includes(hidden), hidden);
});
