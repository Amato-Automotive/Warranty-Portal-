import test from 'node:test';
import assert from 'node:assert/strict';
import { istStamp, portalNote } from '../posmSheetMap.js';

test('times are written in India time', () => {
    assert.equal(istStamp(new Date('2026-12-06T17:17:44Z')), '6 Dec 2026, 10:47 PM');
    assert.equal(istStamp(new Date('2026-12-06T18:40:00Z')), '7 Dec 2026, 12:10 AM');
    assert.equal(istStamp(null), '');
});

test('a store request with its note', () => {
    assert.equal(
        portalNote([{ role: 'franchise', by: 'Ravi', at: new Date('2026-12-06T17:17:44Z'), notes: ['FULL OLIVE GREEN &  YELLOW PIPING', null] }], null),
        'Requested by the store, 6 Dec 2026, 10:47 PM | Note: FULL OLIVE GREEN & YELLOW PIPING');
});

test('head office on the store\'s behalf, marked urgent', () => {
    assert.equal(
        portalNote([{ role: 'admin', by: 'Gunjan Singh', at: new Date('2026-12-07T04:52:55Z'), notes: [] }], { by: 'Head office · Gunjan Singh', at: new Date('2026-12-07T05:00:00Z') }),
        'Requested by Head office · Gunjan Singh, 7 Dec 2026, 10:22 AM | URGENT · Head office · Gunjan Singh · 7 Dec 2026, 10:30 AM');
});

test('one Noida row with two lines of the same request says it once', () => {
    const r = { role: 'franchise', by: null, at: new Date('2026-12-04T12:06:44Z'), notes: [] };
    assert.equal(portalNote([r, r], null), 'Requested by the store, 4 Dec 2026, 5:36 PM');
});

test('a line with no request and no urgent mark has no note', () => {
    assert.equal(portalNote([], null), '');
});
