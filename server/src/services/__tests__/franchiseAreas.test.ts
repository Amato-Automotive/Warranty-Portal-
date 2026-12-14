import { test } from 'node:test';
import assert from 'node:assert/strict';
import { DELHI_SIDE_ASM, FRANCHISE_STATE_ASM, franchiseAsmIdFor, isFaridabad } from '../franchiseAreas.js';
import { canonicalState } from '../asmTerritory.js';
import { readManualLead, siteFields } from '../franchiseLeadFields.js';

const asm = (state: string, city = '') => franchiseAsmIdFor({ state, city });
const S = FRANCHISE_STATE_ASM;

test('the state decides, however it is spelt', () => {
    assert.equal(asm('PUNJAB', 'Ludhiana'), S['Punjab']);
    assert.equal(asm('Jammu and Kashmir', 'Jammu'), S['Jammu & Kashmir']);
    assert.equal(asm('Jammu & Kashmir', 'Srinagar'), S['Jammu & Kashmir']);
    assert.equal(asm('Delhi', 'New Delhi'), S['Uttar Pradesh'], 'Delhi is with Uttar Pradesh');
    for (const c of ['Rewari', 'Karnal', 'Panipat', 'Sonipat']) assert.equal(asm('Haryana', c), S['Punjab'], 'the rest of Haryana is with Punjab');
    assert.equal(asm('Orissa', 'Cuttack'), S['West Bengal']);
    assert.equal(asm('Tamilnadu', 'Chennai'), S['Tamil Nadu']);
});

test('Faridabad and Gurugram go with Delhi, in Haryana only', () => {
    for (const c of ['Faridabad', 'FARIDABAD', 'Old Faridabad', 'FBD', 'Ballabgarh', 'Ballabhgarh', 'Ballabgarh, Faridabad']) assert.equal(asm('Haryana', c), DELHI_SIDE_ASM, c);
    for (const c of ['Gurugram', 'Gurgaon', 'GURGAON Sector 14', 'Manesar', 'Sohna', 'Ggn']) assert.equal(asm('Haryana', c), DELHI_SIDE_ASM, c);
    assert.equal(DELHI_SIDE_ASM, S['Delhi']);
    assert.equal(isFaridabad('Fatehabad'), false);
    assert.equal(asm('Uttar Pradesh', 'Faridabad'), S['Uttar Pradesh']);
});

test('states with no ASM stay with head office', () => {
    for (const s of ['Andhra Pradesh', 'Telangana', 'Karnataka', 'Kerala', 'Goa', 'Andaman & Nicobar', 'Lakshadweep']) assert.equal(asm(s), null, s);
    assert.equal(asm(''), null);
});

test('the smaller places go with their neighbour', () => {
    assert.equal(asm('Ladakh', 'Leh'), S['Jammu & Kashmir']);
    assert.equal(asm('Puducherry'), S['Tamil Nadu']);
    assert.equal(asm('Dadra & Nagar Haveli and Daman & Diu', 'Silvassa'), S['Gujarat']);
    for (const s of ['Assam', 'Arunachal Pradesh', 'Manipur', 'Meghalaya', 'Mizoram', 'Nagaland', 'Sikkim', 'Tripura']) assert.equal(asm(s), S['West Bengal'], s);
});

test('every state on the list is one the portal knows', () => {
    for (const s of Object.keys(S)) assert.equal(canonicalState(s), s);
});

test('a website lead with state and city, and an old one with a pincode', () => {
    const lead = { id: 1, name: 'A', mobile: '9876543210', email: null, pincode: null, location: null, store_name: null, store_area_sqft: null, category: null, status: null, created_at: null, updated_at: null };
    const a = siteFields({ ...lead, state: 'haryana', city: ' Faridabad ' });
    assert.deepEqual([a.state, a.city, a.location, a.pincode], ['Haryana', 'Faridabad', 'Faridabad, Haryana', null]);
    const b = siteFields({ ...lead, pincode: '110053', location: 'Bhajan Pura, Delhi' });
    assert.deepEqual([b.state, b.city, b.location, b.pincode], [null, null, 'Bhajan Pura, Delhi', '110053']);
});

test('added by hand: state and city, or the pincode alone from an older screen', () => {
    const base = { name: 'A', mobile: '9876543210' };
    const ok = readManualLead({ ...base, state: 'Delhi', city: 'Rohini' }) as any;
    assert.deepEqual([ok.value.state, ok.value.city, ok.value.pincode, ok.value.location], ['Delhi', 'Rohini', null, 'Rohini, Delhi']);
    assert.ok('value' in readManualLead({ ...base, pincode: '110053' }));
    assert.match((readManualLead(base) as any).errors.join(), /Pick the state.*Enter the city/);
    assert.match((readManualLead({ ...base, state: 'Delhi' }) as any).errors.join(), /Enter the city/);
    assert.match((readManualLead({ ...base, state: 'Delhi', city: 'X', pincode: '12' }) as any).errors.join(), /6 digits/);
});
