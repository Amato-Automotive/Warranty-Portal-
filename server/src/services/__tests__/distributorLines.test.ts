import { test } from 'node:test';
import assert from 'node:assert/strict';
import { lineLabel, lineOfCatalogueType, lineOfProductType, lineOfScheme, linesOf, productTypesOf, scopeSql, seatCategoryIdsOf, seesPosmRequest } from '../distributorLines.js';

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

test('Warranty lines: seat covers and their old names are one line; every other product is its own line', () => {
    for (const t of ['seat-cover', 'D3', 'U-Sports (Series)', ' Seat-Cover ']) assert.equal(lineOfProductType(t), 'seat-cover');
    assert.equal(lineOfProductType('ev-products'), 'ev-products');
    assert.equal(lineOfProductType(' Helmets '), 'helmets', 'a product added later is a line of its own');
    for (const t of ['', null, undefined]) assert.equal(lineOfProductType(t), null);
    assert.ok(productTypesOf('seat-cover').includes('D3'));
    assert.deepEqual(productTypesOf('ev-products'), ['ev-products']);
    assert.deepEqual(productTypesOf(''), []);
});

test('Catalogue kinds map to the warranty lines', () => {
    assert.equal(lineOfCatalogueType('seat_cover'), 'seat-cover');
    assert.equal(lineOfCatalogueType('ev_product'), 'ev-products');
    assert.equal(lineOfCatalogueType('sun_film'), 'sun-film');
    assert.equal(lineLabel('seat-cover'), 'Seat covers');
    assert.equal(lineLabel('ev-products'), 'EV / PPF');
    assert.equal(lineLabel('sun-film'), 'Sun Film');
});

test('Lines: other products only when ticked on the link, never from the seat cover switch', () => {
    assert.deepEqual([...linesOf({ supplies_sam: 1, category_scope: 'all', selected: [] }, seat)], ['seat-cover'], 'the switch gives seat covers only, not PPF');
    assert.deepEqual([...linesOf({ supplies_sam: 0, category_scope: 'all', selected: [], lines: ['ev-products'] }, seat)], ['ev-products']);
    assert.deepEqual([...linesOf({ supplies_sam: 1, category_scope: 'all', selected: [], lines: ['EV-Products', 'seat-cover', ''] }, seat)].sort(), ['ev-products', 'seat-cover']);
    assert.equal(linesOf({ supplies_sam: 0, category_scope: 'all', selected: [], lines: ['seat-cover'] }, seat).size, 0, 'seat covers come only from the switch');
});

test('Scope SQL: one group per line, stores only see their own lines, nothing supplied matches nothing', () => {
    const by = new Map([['s1', new Set(['seat-cover'])], ['s2', new Set(['seat-cover', 'ev-products'])], ['s3', new Set<string>()]]);
    const r = scopeSql(by, ids => ({ sql: 'st IN (?)', params: [ids] }), types => ({ sql: 'ty IN (?)', params: [types] }));
    assert.equal(r.sql, '((st IN (?) AND ty IN (?)) OR (st IN (?) AND ty IN (?)))');
    assert.deepEqual(r.params[0], ['s2']);
    assert.deepEqual(r.params[1], ['ev-products']);
    assert.deepEqual(r.params[2], ['s1', 's2']);
    assert.ok((r.params[3] as string[]).includes('D3'));
    assert.deepEqual(scopeSql(new Map(), () => ({ sql: 'x', params: [] }), () => ({ sql: 'y', params: [] })), { sql: '1 = 0', params: [] });
});

test('Scheme lines: the seat cover programme is seat covers; any other scheme is hidden until head office sets one', () => {
    assert.equal(lineOfScheme({ settings: {} }, true), 'seat-cover');
    assert.equal(lineOfScheme({ settings: {} }, false), null);
    assert.equal(lineOfScheme({}, false), null);
    assert.equal(lineOfScheme({ settings: { distributor_line: 'seat-cover' } }, false), 'seat-cover');
    assert.equal(lineOfScheme({ settings: { distributor_line: 'ev-products' } }, true), 'ev-products', 'a scheme set to a line goes to that line\'s distributors');
});

test('POSM: own requests always; others only as the seat cover distributor', () => {
    assert.ok(seesPosmRequest(true, new Set()));
    assert.ok(seesPosmRequest(true, undefined));
    assert.ok(seesPosmRequest(false, new Set(['seat-cover'] as const)));
    assert.ok(!seesPosmRequest(false, new Set()));
    assert.ok(!seesPosmRequest(false, undefined));
});
