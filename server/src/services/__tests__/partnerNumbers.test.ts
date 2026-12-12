import test from 'node:test';
import assert from 'node:assert/strict';
import { cleanMobile, distributorAccount, distributorNumberAfter, isMobile } from '../partnerNumbers.js';

const both = { isFranchise: true, accountNumber: '9000000001', current: '9000000002' };

test('changing the franchise number leaves the distributor number alone', () => {
    assert.equal(distributorNumberAfter({ ...both, sent: undefined }), '9000000002');
});
test('changing the distributor number takes only that', () => {
    assert.equal(distributorNumberAfter({ ...both, sent: '9000000003' }), '9000000003');
});
test('both sides may use the same number', () => {
    assert.equal(distributorNumberAfter({ ...both, sent: '9000000001' }), '9000000001');
});
test('a pure distributor has one number: the account\'s', () => {
    assert.equal(distributorNumberAfter({ ...both, isFranchise: false, sent: '9000000003' }), '9000000001');
});
test('typed numbers are stored as ten digits', () => {
    assert.equal(cleanMobile('+91 90000-00001'), '9000000001');
    assert.equal(cleanMobile('09000000001'), '9000000001');
    assert.ok(isMobile('9000000001'));
    assert.ok(!isMobile('1234567890'));
});
test('the distributor side gets its code on its own number', async () => {
    const run = async () => [[{ id: 'u1', name: 'X', phone_number: '9000000001', side_number: '9000000002' }]];
    assert.deepEqual(await distributorAccount(run, '9000000002'), { id: 'u1', name: 'X', phone_number: '9000000002' });
    assert.equal(await distributorAccount(async () => [[]], '9000000002'), null);
});
