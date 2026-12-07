import { test } from 'node:test';
import assert from 'node:assert/strict';
import { readDecision, readAnswer, mayCancel, type FlowRequest } from '../approvalFlow.js';

const TODAY = '2026-12-07';
const order = (p: Partial<FlowRequest> = {}): FlowRequest => ({
    status: 'waiting', requested_by: 'noida', parts: [{ key: '0', label: 'Sample Jacket', asked: 100, min: 0 }], ...p,
});
const ok = (r: ReturnType<typeof readDecision>) => { if ('error' in r) throw new Error(r.error); return r; };
const err = (r: ReturnType<typeof readDecision>) => ('error' in r ? r.error : 'no error');

test('approve all gives every part what was asked; the note is optional', () => {
    const r = ok(readDecision(order(), 'approve', {}, 'gunjan', TODAY));
    assert.equal(r.status, 'approved');
    assert.deepEqual(r.values, { '0': 100 });
});

test('nobody decides their own request, and a decided one is closed', () => {
    assert.match(err(readDecision(order(), 'approve', {}, 'noida', TODAY)), /own request/);
    assert.match(err(readDecision(order({ status: 'approved' }), 'reject', { note: 'No' }, 'gunjan', TODAY)), /already decided/);
});

test('reject, hold and ask need a note; hold takes a date from today on', () => {
    assert.match(err(readDecision(order(), 'reject', {}, 'gunjan', TODAY)), /reason/);
    assert.match(err(readDecision(order(), 'ask', { note: '' }, 'gunjan', TODAY)), /need to know/);
    assert.match(err(readDecision(order(), 'hold', { note: 'Check stock', hold_until: '2026-12-01' }, 'gunjan', TODAY)), /from today/);
    const h = ok(readDecision(order(), 'hold', { note: 'Check stock', hold_until: '2026-12-10' }, 'gunjan', TODAY));
    assert.equal(h.status, 'on_hold');
    assert.equal(h.hold_until, '2026-12-10');
    const r = ok(readDecision(order(), 'reject', { note: 'Already has enough' }, 'gunjan', TODAY));
    assert.deepEqual(r.values, { '0': 0 });
});

test('part approval: within min and asked, not all and not none', () => {
    assert.match(err(readDecision(order(), 'part', { note: 'Forty is enough', values: { '0': 120 } }, 'gunjan', TODAY)), /from 0 to 100/);
    assert.match(err(readDecision(order(), 'part', { note: 'All', values: { '0': 100 } }, 'gunjan', TODAY)), /Approve all/);
    assert.match(err(readDecision(order(), 'part', { note: 'None', values: { '0': 0 } }, 'gunjan', TODAY)), /Reject/);
    const r = ok(readDecision(order(), 'part', { note: 'Forty is enough', values: { '0': 40 } }, 'gunjan', TODAY));
    assert.equal(r.status, 'part');
    assert.deepEqual(r.values, { '0': 40 });
    assert.equal(r.event, 'Part approved: Sample Jacket 40 of 100');
    /* A limit raise: the normal limit is the floor. */
    const raise = order({ parts: [{ key: 'max_request', label: 'Per request', asked: 30, min: 20 }, { key: 'max_year', label: 'Per year', asked: 30, min: 20 }] });
    assert.match(err(readDecision(raise, 'part', { note: 'Less', values: { max_request: 10 } }, 'gunjan', TODAY)), /from 20 to 30/);
    const p = ok(readDecision(raise, 'part', { note: 'Twenty-five', values: { max_request: 25 } }, 'gunjan', TODAY));
    assert.deepEqual(p.values, { max_request: 25, max_year: 30 });
});

test('the requester answers a question or cancels; nobody else can', () => {
    const asked = order({ status: 'asked' });
    assert.match(String((readAnswer(asked, { note: 'Opening a new outlet' }, 'gunjan') as any).error), /Only whoever/);
    assert.deepEqual(readAnswer(asked, { note: 'Opening a new outlet' }, 'noida'), { note: 'Opening a new outlet' });
    assert.match(String((readAnswer(order(), { note: 'x' }, 'noida') as any).error), /Nothing was asked/);
    assert.equal(mayCancel(order(), 'noida'), null);
    assert.match(String(mayCancel(order(), 'gunjan')), /Only whoever/);
    assert.match(String(mayCancel(order({ status: 'rejected' }), 'noida')), /already decided/);
});

test('item approvers take the request; otherwise the kind\'s; none → super admins', async () => {
    const { approverIdsFor } = await import('../approvalFlow.js');
    const s = { approvers: ['gunjan'], item_approvers: { frp: ['ravi'], jacket: ['meena'] } };
    assert.deepEqual(approverIdsFor(s, ['frp']), ['ravi']);
    assert.deepEqual(approverIdsFor(s, ['frp', 'jacket']), ['ravi', 'meena']);
    assert.deepEqual(approverIdsFor(s, ['standee']), ['gunjan']);
    assert.deepEqual(approverIdsFor({ approvers: [], item_approvers: {} }, ['frp']), []);
});

/* ─── The whole life of a request, as the controller drives it ───────────── */

/** Applies a decision the way approvals.controller does: status follows the result. */
const step = (r: FlowRequest, action: string, input: Record<string, unknown>, by: string) => {
    const d = readDecision(r, action, input, by, TODAY);
    if ('error' in d) throw new Error(d.error);
    return { ...r, status: d.status };
};

test('waiting → ask → answer → hold → part: every step allowed, and closed after', () => {
    let r = order();
    r = step(r, 'ask', { note: 'Why so many?' }, 'gunjan');
    assert.equal(r.status, 'asked');
    assert.ok(!('error' in readAnswer(r, { note: 'Two new outlets' }, 'noida')));
    r = { ...r, status: 'waiting' };
    r = step(r, 'hold', { note: 'Checking stock' }, 'gunjan');
    assert.equal(r.status, 'on_hold');
    r = step(r, 'part', { note: 'Forty now', values: { '0': 40 } }, 'gunjan');
    assert.equal(r.status, 'part');
    for (const a of ['approve', 'part', 'reject', 'hold', 'ask']) assert.match(err(readDecision(r, a, { note: 'again', values: { '0': 10 } }, 'gunjan', TODAY)), /already decided/);
    assert.match(String(mayCancel(r, 'noida')), /already decided/);
    assert.match(String((readAnswer(r, { note: 'x y' }, 'noida') as any).error), /Nothing was asked/);
});

test('an asked request can still be decided without the answer; on hold can be approved', () => {
    assert.equal(step(order({ status: 'asked' }), 'approve', {}, 'gunjan').status, 'approved');
    assert.equal(step(order({ status: 'on_hold' }), 'reject', { note: 'Not now' }, 'gunjan').status, 'rejected');
    assert.equal(step(order({ status: 'on_hold' }), 'hold', { note: 'Still checking' }, 'gunjan').status, 'on_hold');
});

test('cancelled is final; a hold with no date is fine', () => {
    assert.match(err(readDecision(order({ status: 'cancelled' }), 'approve', {}, 'gunjan', TODAY)), /already decided/);
    const h = ok(readDecision(order(), 'hold', { note: 'Waiting on stock' }, 'gunjan', TODAY));
    assert.equal(h.hold_until, null);
    assert.equal(h.event, 'Put on hold');
    assert.match(err(readDecision(order(), 'hold', { note: 'Waiting', hold_until: '10/12/2026' }, 'gunjan', TODAY)), /from today/);
    assert.equal(ok(readDecision(order(), 'hold', { note: 'Today', hold_until: TODAY }, 'gunjan', TODAY)).hold_until, TODAY);
});

test('bad input: unknown action, junk numbers, a note too short', () => {
    assert.match(err(readDecision(order(), 'delete', {}, 'gunjan', TODAY)), /Choose a decision/);
    assert.match(err(readDecision(order(), undefined, {}, 'gunjan', TODAY)), /Choose a decision/);
    assert.match(err(readDecision(order(), 'part', { note: 'Some', values: { '0': 'abc' } }, 'gunjan', TODAY)), /from 0 to 100/);
    assert.match(err(readDecision(order(), 'part', { note: 'Some', values: { '0': -5 } }, 'gunjan', TODAY)), /from 0 to 100/);
    assert.match(err(readDecision(order(), 'reject', { note: 'no' }, 'gunjan', TODAY)), /reason/);
    assert.match(err(readDecision(order({ parts: [] }), 'part', { note: 'Some' }, 'gunjan', TODAY)), /cannot be approved in part/);
    /* A decimal is rounded down; a part not sent keeps what was asked. */
    const two = order({ parts: [{ key: '0', label: 'FRP · U FOCUS', asked: 10, min: 0 }, { key: '1', label: 'Sample Jacket', asked: 50, min: 0 }] });
    assert.deepEqual(ok(readDecision(two, 'part', { note: 'Fewer jackets', values: { '1': 20.9 } }, 'gunjan', TODAY)).values, { '0': 10, '1': 20 });
});

test('a request with no requester on record can be decided by anyone allowed', () => {
    assert.equal(step(order({ requested_by: null }), 'approve', {}, 'gunjan').status, 'approved');
});

test('approverIdsFor: item approvers win even over the kind\'s, and duplicates collapse', async () => {
    const { approverIdsFor } = await import('../approvalFlow.js');
    const s = { approvers: ['gunjan', 'ravi'], item_approvers: { FRP: ['ravi'], 'Sample Jacket': ['ravi', 'meena'] } };
    assert.deepEqual(approverIdsFor(s, ['FRP', 'Sample Jacket']), ['ravi', 'meena']);
    assert.deepEqual(approverIdsFor(s, []), ['gunjan', 'ravi']);
    assert.deepEqual(approverIdsFor({ approvers: [], item_approvers: { FRP: [] } }, ['FRP']), []);
});
