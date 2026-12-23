import { test } from 'node:test';
import assert from 'node:assert/strict';
import { carKey, ChainRuleError, legacyStage, nextStep, orderStatusFromLines, stockLabel, type LineState } from '../chainRules.js';

const normal = (over: Partial<LineState> = {}): LineState => ({ stage: 'with_distributor', holder: 'distributor', kind: 'normal', ...over });
const custom = (over: Partial<LineState> = {}): LineState => ({ ...normal(over), kind: 'customised', ...over });
const refused = (fn: () => unknown) => assert.throws(fn, ChainRuleError);

test('Normal line: the distributor approves from its own stock', () => {
    assert.deepEqual(nextStep(normal(), 'approve', 'distributor'), { stage: 'approved', holder: 'distributor', stockOut: 'distributor' });
});

test('Normal line: the distributor sends it to the depot; its hold goes, the depot holds', () => {
    assert.deepEqual(nextStep(normal(), 'send_up', 'distributor'), { stage: 'at_depot', holder: 'depot', releaseHold: true, holdAt: 'depot' });
});

test('Normal line: the depot approves from its stock or sends it to the plant', () => {
    const atDepot = normal({ stage: 'at_depot', holder: 'depot' });
    assert.equal(nextStep(atDepot, 'approve', 'depot').stockOut, 'depot');
    assert.equal(nextStep(atDepot, 'send_up', 'depot').stage, 'at_plant');
});

test('Normal line at the plant: Approve starts the making', () => {
    assert.equal(nextStep(normal({ stage: 'at_plant', holder: 'plant' }), 'approve', 'plant').stage, 'being_made');
    refused(() => nextStep(normal({ stage: 'at_plant', holder: 'plant' }), 'send_up', 'plant'));
});

test('Ready stock at the plant: Approve takes it off the ready list', () => {
    assert.deepEqual(nextStep(normal({ stage: 'at_plant', holder: 'plant', kind: 'ready' }), 'approve', 'plant'), { stage: 'approved', holder: 'plant', stockOut: 'plant' });
});

test('Customised line: approved in order, distributor → depot → plant, and no stock used', () => {
    const d = nextStep(custom(), 'approve', 'distributor');
    assert.deepEqual(d, { stage: 'at_depot', holder: 'depot' });
    const p = nextStep(custom({ stage: 'at_depot', holder: 'depot' }), 'approve', 'depot');
    assert.deepEqual(p, { stage: 'at_plant', holder: 'plant' });
    assert.deepEqual(nextStep(custom({ stage: 'at_plant', holder: 'plant' }), 'approve', 'plant'), { stage: 'being_made', holder: 'plant' });
});

test('Customised line: the depot cannot approve before the distributor, nor send it up', () => {
    refused(() => nextStep(custom(), 'approve', 'depot'));
    refused(() => nextStep(custom(), 'send_up', 'distributor'));
});

test('Only the level holding a line acts on it', () => {
    refused(() => nextStep(normal(), 'approve', 'depot'));
    refused(() => nextStep(normal(), 'reject', 'franchise'));
});

test('Reject needs a reason and releases the hold; a dispatched line cannot be rejected', () => {
    assert.deepEqual(nextStep(normal(), 'reject', 'distributor'), { stage: 'rejected', holder: 'distributor', releaseHold: true, needs: ['reason'] });
    refused(() => nextStep(normal({ stage: 'dispatched' }), 'reject', 'distributor'));
});

test('The franchise cancels only before the distributor acts', () => {
    assert.equal(nextStep(normal(), 'cancel', 'franchise').stage, 'cancelled');
    refused(() => nextStep(normal({ stage: 'approved' }), 'cancel', 'franchise'));
});

test('Dispatch needs an approved line and a docket', () => {
    refused(() => nextStep(normal(), 'dispatch', 'distributor'));
    assert.deepEqual(nextStep(normal({ stage: 'approved' }), 'dispatch', 'distributor').needs, ['docket']);
    assert.equal(nextStep(normal({ stage: 'being_made', holder: 'plant' }), 'dispatch', 'plant').stage, 'dispatched');
});

test('Receiving: the franchise closes the line; a distributor passes on what was sent to it', () => {
    const sent = normal({ stage: 'dispatched', holder: 'depot' });
    assert.equal(nextStep(sent, 'receive', 'franchise').stage, 'received');
    assert.deepEqual(nextStep(sent, 'receive', 'distributor'), { stage: 'approved', holder: 'distributor' });
    refused(() => nextStep(normal(), 'receive', 'franchise'));
});

test('A closed line takes no more buttons', () => {
    for (const stage of ['received', 'rejected', 'cancelled'] as const) refused(() => nextStep(normal({ stage }), 'approve', 'distributor'));
});

test('Lines from before the chain read their stage from the order status', () => {
    assert.equal(legacyStage('pending'), 'with_distributor');
    assert.equal(legacyStage('processing'), 'approved');
    assert.equal(legacyStage('shipped'), 'dispatched');
    assert.equal(legacyStage('delivered'), 'received');
});

test('The order status comes from its lines', () => {
    assert.equal(orderStatusFromLines(['with_distributor', 'with_distributor']), 'pending');
    assert.equal(orderStatusFromLines(['with_distributor', 'at_depot']), 'processing');
    assert.equal(orderStatusFromLines(['dispatched', 'received']), 'shipped');
    assert.equal(orderStatusFromLines(['received', 'rejected']), 'delivered');
    assert.equal(orderStatusFromLines(['rejected', 'cancelled']), 'cancelled');
});

test('The level below sees In stock / Low / Out, never the number', () => {
    assert.equal(stockLabel(0, 5), 'out');
    assert.equal(stockLabel(-2, null), 'out');
    assert.equal(stockLabel(3, 5), 'low');
    assert.equal(stockLabel(5, 5), 'low');
    assert.equal(stockLabel(6, 5), 'in_stock');
    assert.equal(stockLabel(1, null), 'in_stock');
});

test('A car is one key however it was typed', () => {
    assert.equal(carKey({ make: ' Hyundai ', model: 'Creta  ', year_from: 2024, year_to: 2024 }), carKey({ make: 'hyundai', model: 'creta', year_from: 2024, year_to: 2024 }));
    assert.equal(carKey(null), '');
    assert.notEqual(carKey({ make: 'Hyundai', model: 'Creta', year_from: 2020 }), carKey({ make: 'Hyundai', model: 'Creta', year_from: 2024 }));
});
