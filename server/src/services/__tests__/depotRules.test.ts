import { test } from 'node:test';
import assert from 'node:assert/strict';
import { depotTasksFrom, monthName, rewardTaskOf } from '../depotRules.js';

const namita = { distributor_id: 'n', distributor: 'Namita Enterprises', seat_cover: true, depot_id: 'united', depot: 'United depot' };
const aashary = { distributor_id: 'a', distributor: 'AASHARY CORPORATION', seat_cover: false, depot_id: 'united', depot: 'United depot' };
const janakOther = { distributor_id: 'j', distributor: 'JANAK MOTORS', seat_cover: false, depot_id: 'janak', depot: 'Janak depot' };

test('Depot task: the seat cover distributor and its depot send the sets', () => {
    assert.equal(rewardTaskOf([aashary, namita])?.distributor, 'Namita Enterprises');
    assert.equal(rewardTaskOf([janakOther, namita])?.depot_id, 'united');
});

test('Depot task: a single distributor sends them even if not marked seat cover', () => {
    assert.equal(rewardTaskOf([janakOther])?.depot_id, 'janak');
});

test('Depot task: several distributors and no seat cover one means nobody is guessed', () => {
    assert.equal(rewardTaskOf([aashary, janakOther]), null);
    assert.equal(rewardTaskOf([]), null);
    assert.equal(rewardTaskOf([{ ...namita, distributor_id: null }]), null);
});

test('Depot tasks start on the go-live day unless moved', () => {
    assert.equal(depotTasksFrom({}), '2026-12-16');
    assert.equal(depotTasksFrom({ DEPOT_TASKS_FROM: '2027-01-01' }), '2027-01-01');
    assert.equal(depotTasksFrom({ DEPOT_TASKS_FROM: 'soon' }), '2026-12-16');
});

test('Months read plainly', () => {
    assert.equal(monthName('2026-11'), 'November 2026');
    assert.equal(monthName(null), '');
    assert.equal(monthName('Nov'), 'Nov');
});
