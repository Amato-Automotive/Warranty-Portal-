import { test, describe } from 'node:test';
import assert from 'node:assert/strict';
import { readApplication, readAssessment, readStatus } from '../franchiseApplication.js';
import { phoneForMessage, readManualLead, siteFields, tenDigits } from '../franchiseLeadFields.js';

const photos = ['https://x/front.jpg', 'https://x/inside.jpg', 'https://x/road.jpg'];
const base = { brand: 'AFAC', client_name: 'Rohit Yadav', store_name: 'Yadav Car Decor', address: 'Shop 12, Sector 14 Market', pincode: '122001', keep_store_images: photos };

describe('readApplication', () => {
    test('the needed answers and 3 store photos are enough', () => {
        const r = readApplication(base);
        assert.ok('value' in r);
        assert.equal(r.value.pincode, '122001');
        assert.equal(r.value.brand, 'AFAC');
        assert.deepEqual(r.value.store_images, photos);
        assert.equal(r.value.gst_number, null);
    });

    test('says what is missing', () => {
        const r = readApplication({ pincode: '12345' });
        assert.ok('errors' in r);
        assert.equal(r.errors.length, 6);
        assert.ok(r.errors[0].startsWith('Applying for brand'));
        assert.ok(r.errors.some(e => e.startsWith('Pincode')));
    });

    test('the brand is AF, AC or AFAC', () => {
        const ac = readApplication({ ...base, brand: 'ac' });
        assert.ok('value' in ac && ac.value.brand === 'AC');
        assert.ok('errors' in readApplication({ ...base, brand: 'Both' }));
    });

    test('choices match their list, any case', () => {
        const r = readApplication({ ...base, qualification: 'graduate', premises: 'OWNED', counter_person: 'Owner' });
        assert.ok('value' in r);
        assert.equal(r.value.qualification, 'Graduate');
        assert.equal(r.value.premises, 'Owned');
        const bad = readApplication({ ...base, premises: 'Leased' });
        assert.ok('errors' in bad && bad.errors[0].startsWith('Premises'));
    });

    test('numbers, GST and email are checked', () => {
        const r = readApplication({ ...base, shop_size_sqft: '1,200', annual_turnover_lakh: '60.5', gst_number: '06aaxxx1234x1z5', email: 'a@b.in' });
        assert.ok('value' in r);
        assert.equal(r.value.shop_size_sqft, 1200);
        assert.equal(r.value.annual_turnover_lakh, 60.5);
        assert.equal(r.value.gst_number, '06AAXXX1234X1Z5');
        const bad = readApplication({ ...base, shop_size_sqft: 'big', gst_number: '123', email: 'nope' });
        assert.ok('errors' in bad);
        assert.equal(bad.errors.length, 3);
    });

    test('fewer than 3 store photos is refused', () => {
        const none = readApplication({ ...base, keep_store_images: [] });
        assert.ok('errors' in none && none.errors[0].startsWith('Store images: add at least 3'));
        const two = readApplication({ ...base, keep_store_images: photos.slice(0, 2) });
        assert.ok('errors' in two);
        const kept2new1 = readApplication({ ...base, keep_store_images: photos.slice(0, 2) }, { store_images: ['https://x/new.jpg'] });
        assert.ok('value' in kept2new1 && kept2new1.value.store_images.length === 3);
    });

    test('store photos: kept and new together, at most 4', () => {
        const keep = ['https://x/1.jpg', 'https://x/2.jpg'];
        const ok = readApplication({ ...base, keep_store_images: keep }, { store_images: ['https://x/3.jpg', 'https://x/4.jpg'] });
        assert.ok('value' in ok);
        assert.equal(ok.value.store_images.length, 4);
        const tooMany = readApplication({ ...base, keep_store_images: keep }, { store_images: ['https://x/3.jpg', 'https://x/4.jpg', 'https://x/5.jpg'] });
        assert.ok('errors' in tooMany);
    });

    test('the view photo is kept only when the view is blocked', () => {
        const no = readApplication({ ...base, view_blocked: 'No' }, { view_photo: 'https://x/v.jpg' });
        assert.ok('value' in no && no.value.view_photo === null);
        const yes = readApplication({ ...base, view_blocked: 'Yes' }, { view_photo: 'https://x/v.jpg' });
        assert.ok('value' in yes && yes.value.view_photo === 'https://x/v.jpg');
    });
});

describe('readAssessment', () => {
    test('all optional; choices from their lists', () => {
        const r = readAssessment({ approach: 'direct', shop_category: 'SAM', nearest_dealer_km: '5' });
        assert.ok('value' in r);
        assert.equal(r.value.approach, 'Direct');
        assert.equal(r.value.nearest_dealer_km, 5);
        assert.equal(r.value.legal_agreement, null);
        assert.ok('errors' in readAssessment({ shop_category: 'Mega' }));
    });
});

describe('website lead fields', () => {
    test('mobile, pincode and dates are read cleanly', () => {
        const f = siteFields({
            id: 7, name: '  Rohit  Yadav ', mobile: '+91 98765 43210', email: null, pincode: '122001', location: 'Gurugram, Haryana',
            store_name: 'Yadav Car Decor', store_area_sqft: '650 sqft', category: '4-Wheeler', status: 'New',
            created_at: '2026-11-30T08:15:00.000Z', updated_at: null,
        });
        assert.equal(f.name, 'Rohit Yadav');
        assert.equal(f.mobile, '9876543210');
        assert.equal(f.pincode, '122001');
        assert.equal(f.store_area, '650 sqft');
        assert.equal(f.received_at?.toISOString(), '2026-11-30T08:15:00.000Z');
        assert.equal(f.site_updated_at, null);
    });

    test('an older lead has no pincode', () => {
        const f = siteFields({ id: 1, name: 'A', mobile: '98765', email: null, pincode: null, location: 'Jaipur', store_name: null, store_area_sqft: null, category: null, status: null, created_at: null, updated_at: null });
        assert.equal(f.pincode, null);
        assert.equal(tenDigits('98765'), '98765');
    });

    test('statuses', () => {
        assert.equal(readStatus('form_sent'), 'form_sent');
        assert.equal(readStatus('done'), null);
    });
});

describe('readManualLead', () => {
    const need = { name: 'Rohit Yadav', pincode: '122001' };

    test('name, WhatsApp number and pincode are enough (a screen from before December 2026)', () => {
        const r = readManualLead({ ...need, mobile: '98765 43210' });
        assert.ok('value' in r);
        assert.equal(r.value.mobile, '9876543210');
        assert.equal(r.value.email, null);
        assert.equal(r.value.store_area, null);
    });

    test('says the name, state and city are missing', () => {
        const r = readManualLead({ mobile: '9876543210' });
        assert.ok('errors' in r);
        assert.deepEqual(r.errors, ['Enter the name', 'Pick the state', 'Enter the city']);
    });

    test('takes +91 and a leading 0 off', () => {
        const a = readManualLead({ ...need, mobile: '+91 98765-43210' });
        const b = readManualLead({ ...need, mobile: '09876543210' });
        assert.ok('value' in a && 'value' in b);
        assert.equal(a.value.mobile, '9876543210');
        assert.equal(b.value.mobile, '9876543210');
    });

    test('refuses a bad number, pincode or email', () => {
        const r = readManualLead({ name: 'A', mobile: '12345', pincode: '1234', email: 'x@' });
        assert.ok('errors' in r);
        assert.equal(r.errors.length, 3);
    });

    test('keeps the optional fields, tidied', () => {
        const r = readManualLead({ mobile: '9876543210', name: '  Rohit   Yadav ', pincode: '122001', store_name: 'Yadav Car Decor', store_area: '400 sq ft', category: '2-Wheeler' });
        assert.ok('value' in r);
        assert.equal(r.value.name, 'Rohit Yadav');
        assert.equal(r.value.pincode, '122001');
        assert.equal(r.value.store_area, '400');
        assert.equal(r.value.category, '2-Wheeler');
    });

    test('an unknown type is dropped', () => {
        const r = readManualLead({ ...need, mobile: '9876543210', category: 'Truck' });
        assert.ok('value' in r);
        assert.equal(r.value.category, null);
    });
});

describe('phoneForMessage', () => {
    test('a 10-digit number, spaced for reading', () => {
        assert.equal(phoneForMessage('9876543210'), '+91 98765 43210');
        assert.equal(phoneForMessage('+91 98765-43210'), '+91 98765 43210');
        assert.equal(phoneForMessage('09876543210'), '+91 98765 43210');
    });
    test('nothing usable gives null', () => {
        assert.equal(phoneForMessage(null), null);
        assert.equal(phoneForMessage('12345'), null);
        assert.equal(phoneForMessage('1234567890'), null);
    });
});

describe('readAssessment: franchise fee and legal policies', () => {
    test('a part payment needs its amount', () => {
        const r = readAssessment({ fee_status: 'Partially received' });
        assert.ok('errors' in r);
        assert.deepEqual(r.errors, ['Enter the fee amount received so far']);
    });
    test('a part payment keeps the amount', () => {
        const r = readAssessment({ fee_status: 'partially received', fee_received_amount: '25,000' });
        assert.ok('value' in r);
        assert.equal(r.value.fee_status, 'Partially received');
        assert.equal(r.value.fee_received_amount, 25000);
    });
    test('the amount is dropped unless it is a part payment', () => {
        const r = readAssessment({ fee_status: 'Full fee received', fee_received_amount: '5000' });
        assert.ok('value' in r);
        assert.equal(r.value.fee_received_amount, null);
    });
    test('the old "Agreement" choice saves as not answered', () => {
        const r = readAssessment({ legal_agreement: 'Agreement' });
        assert.ok('value' in r);
        assert.equal(r.value.legal_agreement, null);
    });
    test('MoU and Not yet are the legal choices', () => {
        const r = readAssessment({ legal_agreement: 'mou' });
        assert.ok('value' in r);
        assert.equal(r.value.legal_agreement, 'MoU');
    });
});
