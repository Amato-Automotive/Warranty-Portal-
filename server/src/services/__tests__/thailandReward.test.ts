import { test } from 'node:test';
import assert from 'node:assert/strict';
import { thailandApprovalProblem, thailandClaimProblem, thailandStanding, type ThailandClaim } from '../thailandScheme.js';

const claim = (o: Partial<ThailandClaim> = {}): ThailandClaim => ({ status: 'requested', qualifications: 1, trips: 0, amaze: 3, ...o });

test('a store with 36 sets of any series qualifies once: 3 Amaze and one reward to choose', () => {
    const s = thailandStanding({ sportz: 0, any: 36 }, []);
    assert.deepEqual([s.option1, s.option2, s.qualifications, s.amaze, s.left, s.trips_left, s.amaze_left], [0, 1, 1, 3, 1, 1, 3]);
    assert.equal(thailandClaimProblem(s, 1, 1), null);
    assert.equal(thailandClaimProblem(s, 0, 1), null);
});

test('24 Sportz and 72 others: 1 + 2 qualifications, 8 Amaze, only one trip', () => {
    const s = thailandStanding({ sportz: 24, any: 72 }, []);
    assert.deepEqual([s.option1, s.option2, s.amaze, s.left, s.trips_left], [1, 2, 8, 3, 1]);
    assert.ok(thailandClaimProblem(s, 2, 3));
});

test('below both options a store cannot ask', () => {
    assert.match(thailandClaimProblem(thailandStanding({ sportz: 23, any: 12 }, []), 1, 0)!, /not qualified/);
});

test('a waiting or approved request takes its qualifications; a rejected one gives them back', () => {
    const sets = { sportz: 0, any: 40 };
    for (const status of ['requested', 'approved'] as const) {
        const s = thailandStanding(sets, [claim({ status })]);
        assert.deepEqual([s.left, s.trips_left, s.amaze_left], [0, 0, 0]);
        assert.match(thailandClaimProblem(s, 0, 0)!, /already chosen/);
    }
    assert.equal(thailandStanding(sets, [claim({ status: 'rejected', trips: 1 })]).trips_left, 1);
});

test('a second request after more invoices cannot take a second trip or the same Amaze again', () => {
    const s = thailandStanding({ sportz: 0, any: 72 }, [claim({ status: 'approved', trips: 1 })]);
    assert.deepEqual([s.left, s.trips_left, s.amaze_left], [1, 0, 3]);
    assert.match(thailandClaimProblem(s, 1, 1)!, /only once/);
});

test('a screen showing an old count is refused, and so is anything that is not a choice', () => {
    const s = thailandStanding({ sportz: 0, any: 72 }, []);
    assert.match(thailandClaimProblem(s, 1, 1)!, /Refresh/);
    for (const bad of [-1, 2, '1', null, undefined, true]) assert.ok(thailandClaimProblem(s, bad, 2));
});

test('head office cannot approve more than the approved invoices support', () => {
    const sets = { sportz: 0, any: 36 };
    assert.equal(thailandApprovalProblem(sets, [], claim()), null);
    assert.equal(thailandApprovalProblem(sets, [], claim({ amaze: 0 })), null);
    assert.match(thailandApprovalProblem(sets, [], claim({ amaze: 4 }))!, /at most 3/);
    assert.match(thailandApprovalProblem({ sportz: 0, any: 35 }, [], claim())!, /leave only 0/);
    assert.match(thailandApprovalProblem(sets, [claim({ status: 'approved' })], claim())!, /leave only 0/);
    assert.match(thailandApprovalProblem({ sportz: 0, any: 72 }, [claim({ status: 'approved', trips: 1 })], claim({ trips: 1 }))!, /already has/);
});

test('whatever is claimed one request at a time, the total never passes what the sets earn', () => {
    for (let sp = 0; sp <= 96; sp += 8) for (let any = 0; any <= 120; any += 9) {
        const claims: ThailandClaim[] = [];
        const full = thailandStanding({ sportz: sp, any }, []);
        for (let i = 0; i < 4; i++) {
            const s = thailandStanding({ sportz: sp, any }, claims);
            if (!s.left) break;
            claims.push({ status: 'approved', qualifications: s.left, trips: s.trips_left, amaze: s.amaze_left });
        }
        const t = (k: 'qualifications' | 'trips' | 'amaze') => claims.reduce((n, c) => n + c[k], 0);
        assert.deepEqual([t('qualifications'), t('amaze')], [full.qualifications, full.amaze]);
        assert.ok(t('trips') <= 1);
    }
});
