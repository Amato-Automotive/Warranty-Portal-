import { test } from 'node:test';
import assert from 'node:assert/strict';
import { lineOfProductType, lineOfScheme, linesOf, productTypesOf, seatCategoryIdsOf, seesPosmRequest } from '../distributorLines.js';

const seat = seatCategoryIdsOf([
    { id: 'seat-cover', parent_id: null }, { id: '4-wheeler-seat-cover', parent_id: 'seat-cover' },
    { id: 'u-sportzb', parent_id: '4-wheeler-seat-cover' }, { id: 'mat', parent_id: null }, { id: 'pu-pvc', parent_id: 'mat' },
]);

test('Seat cover categories: the top ones and everything under them, not mats', () => {
    assert.ok(seat.has('seat-cover-ac') && seat.has('4-wheeler-seat-cover') && seat.has('u-sportzb'));
    assert.ok(!seat.has('mat') && !seat.has('pu-pvc'));
});

test('Lines: the seat cover distributor of a store supplies seat covers', () => {
    assert.deepEqual([...linesOf({ supplies_sam: 1, category_scope: 'all', selected: [] }, seat)], ['seat-cover']);
});

test('Lines: an other-items distributor (Aashary on a shared store) supplies no seat covers', () => {
    assert.equal(linesOf({ supplies_sam: 0, category_scope: 'all', selected: [] }, seat).size, 0);
});

test('Lines: a link limited to chosen categories needs a seat cover one', () => {
    assert.equal(linesOf({ supplies_sam: 1, category_scope: 'selected', selected: [] }, seat).size, 0);
    assert.equal(linesOf({ supplies_sam: 1, category_scope: 'selected', selected: ['pu-pvc'] }, seat).size, 0);
    assert.ok(linesOf({ supplies_sam: 1, category_scope: 'selected', selected: ['u-sportzb'] }, seat).has('seat-cover'));
});

test('Warranty lines: seat covers and their old names; EV and unknown are nobody\'s', () => {
    for (const t of ['seat-cover', 'D3', 'U-Sports (Series)', ' Seat-Cover ']) assert.equal(lineOfProductType(t), 'seat-cover');
    for (const t of ['ev-products', '', null, 'ppf']) assert.equal(lineOfProductType(t), null);
    assert.ok(productTypesOf('seat-cover').includes('seat-cover'));
});

test('Scheme lines: the seat cover programme is seat covers; any other scheme is hidden until head office sets one', () => {
    assert.equal(lineOfScheme({ settings: {} }, true), 'seat-cover');
    assert.equal(lineOfScheme({ settings: {} }, false), null);
    assert.equal(lineOfScheme({}, false), null);
    assert.equal(lineOfScheme({ settings: { distributor_line: 'seat-cover' } }, false), 'seat-cover');
    assert.equal(lineOfScheme({ settings: { distributor_line: 'mats' } }, true), null, 'a line nobody maps yet hides it');
});

test('POSM: own requests always; others only as the seat cover distributor', () => {
    assert.ok(seesPosmRequest(true, new Set()));
    assert.ok(seesPosmRequest(true, undefined));
    assert.ok(seesPosmRequest(false, new Set(['seat-cover'] as const)));
    assert.ok(!seesPosmRequest(false, new Set()));
    assert.ok(!seesPosmRequest(false, undefined));
});
