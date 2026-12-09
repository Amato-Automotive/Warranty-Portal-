import { test } from 'node:test';
import assert from 'node:assert/strict';
import { readThailandSets, thailandQualifications } from '../thailandScheme.js';

test('Thailand: reads entered quantities', () => {
    assert.deepEqual(readThailandSets({ sportz: '24', any: 12.7 }), { sportz: 24, any: 12 });
    assert.deepEqual(readThailandSets('{"sportz":-3,"any":"x"}'), { sportz: 0, any: 0 });
    assert.equal(readThailandSets(null), null);
});

test('Thailand: qualifications follow the scheme rules', () => {
    assert.deepEqual(thailandQualifications({ sportz: 0, any: 35 }), { option1: 0, option2: 0, total: 0 });
    assert.deepEqual(thailandQualifications({ sportz: 0, any: 36 }), { option1: 0, option2: 1, total: 1 });
    assert.deepEqual(thailandQualifications({ sportz: 24, any: 0 }), { option1: 1, option2: 0, total: 1 });
    // 24 Sportz + 36 other: one of each
    assert.deepEqual(thailandQualifications({ sportz: 24, any: 36 }), { option1: 1, option2: 1, total: 2 });
    // 36 Sportz alone: one qualification, Option 2 preferred (more free sets)
    assert.deepEqual(thailandQualifications({ sportz: 36, any: 0 }), { option1: 0, option2: 1, total: 1 });
    // 48 Sportz + 12 other = 60: two either way; Option 1 + Option 2 gives more free sets than Option 1 twice
    assert.deepEqual(thailandQualifications({ sportz: 48, any: 12 }), { option1: 1, option2: 1, total: 2 });
    // 24 Sportz + 30 other = 54: one qualification; Option 2 (36 of any) preferred over Option 1
    assert.deepEqual(thailandQualifications({ sportz: 24, any: 30 }), { option1: 0, option2: 1, total: 1 });
});

test('Thailand: Sportz used for Option 1 is not counted again', () => {
    // 24 Sportz + 40 other = 64: Option 1 (24 Sportz) + Option 2 (36 of the 40 other) = 2, never 3
    assert.deepEqual(thailandQualifications({ sportz: 24, any: 40 }), { option1: 1, option2: 1, total: 2 });
    // 72 Sportz: three Option 1, or two Option 2: three wins
    assert.deepEqual(thailandQualifications({ sportz: 72, any: 0 }), { option1: 3, option2: 0, total: 3 });
});
