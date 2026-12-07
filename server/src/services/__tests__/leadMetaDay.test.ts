import test from 'node:test';
import assert from 'node:assert/strict';
import { metaDayBounds } from '../leadInstaRoute.js';

test('a Meta day runs 10:30 AM to 10:30 AM India time', () => {
    assert.deepEqual(metaDayBounds('2026-12-06', '2026-12-06'), { from: '2026-12-06 10:30:00', to: '2026-12-07 10:30:00' });
});

test('a range ends at 10:30 AM after its last day, across a month end', () => {
    assert.deepEqual(metaDayBounds('2026-11-30', '2026-12-31'), { from: '2026-11-30 10:30:00', to: '2027-01-01 10:30:00' });
});

test('a missing or malformed bound is left open', () => {
    assert.deepEqual(metaDayBounds(undefined, '2026-12-06'), { from: null, to: '2026-12-07 10:30:00' });
    assert.deepEqual(metaDayBounds('6 Dec', ''), { from: null, to: null });
});
