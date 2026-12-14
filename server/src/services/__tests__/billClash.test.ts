import { test } from 'node:test';
import assert from 'node:assert/strict';
import { billClash } from '../schemeRules.js';

const planKaro = { scheme: 'Plan Karo Save Karo', numbers: ['2026/27-1149', null], hashes: ['aaa', undefined] };

test('One bill, one scheme: the same number is refused however it is written', () => {
    assert.match(String(billClash([planKaro], ['2026-27/1149'], [])), /already in Plan Karo Save Karo/);
    assert.match(String(billClash([planKaro], [' 2026/27-1149 '], [])), /one scheme only/);
});

test('One bill, one scheme: several numbers in one field are each checked', () => {
    assert.match(String(billClash([planKaro], ['A-1, 2026/27-1149'], [])), /Invoice 2026\/27-1149/);
    assert.match(String(billClash([{ ...planKaro, numbers: ['A-1; B-2'] }], ['b2'], [])), /already in/);
});

test('One bill, one scheme: the same file is refused without a number', () => {
    assert.match(String(billClash([planKaro], [], ['aaa'])), /This bill is already in/);
});

test('One bill, one scheme: other bills, and blanks, pass', () => {
    assert.equal(billClash([planKaro], ['2026/27-1150'], ['bbb']), null);
    assert.equal(billClash([planKaro], [null, '', undefined], [undefined]), null);
    assert.equal(billClash([], ['2026/27-1149'], ['aaa']), null);
});
