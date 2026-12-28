import { describe, expect, it } from 'vitest';

import {
    LIMIT_KEYS,
    LimitKey,
    checkLimit,
    limitReachedMessage,
    parseAppLimits,
} from './limits.utils';

const validRows = [
    { key: 'max_entries_per_collection', value: 10000 },
    { key: 'max_columns_per_collection', value: 10 },
    { key: 'max_collections_per_bundle', value: 10 },
    { key: 'max_bundles_per_user', value: 10 },
];

describe('limits.utils', () => {
    it('exposes the four known limit keys', () => {
        expect(LIMIT_KEYS).toEqual([
            'max_entries_per_collection',
            'max_columns_per_collection',
            'max_collections_per_bundle',
            'max_bundles_per_user',
        ]);
    });

    it('parses the four known keys with positive integers', () => {
        expect(parseAppLimits(validRows)).toEqual({
            max_entries_per_collection: 10000,
            max_columns_per_collection: 10,
            max_collections_per_bundle: 10,
            max_bundles_per_user: 10,
        });
    });

    it('ignores unknown, malformed, empty, and non-positive rows individually', () => {
        expect(parseAppLimits([
            { key: 'unknown_limit', value: 5 },
            { key: 'max_entries_per_collection', value: '100' },
            { key: 'max_columns_per_collection', value: 1.5 },
            { key: 'max_collections_per_bundle', value: 0 },
            { key: 'max_bundles_per_user', value: -3 },
            { key: 'max_entries_per_collection', value: 4 },
            { key: '', value: 8 },
        ])).toEqual({
            max_entries_per_collection: 4,
        });
    });

    it('ignores a completely malformed row list without throwing', () => {
        expect(parseAppLimits([
            null as unknown as { key: string; value: unknown },
            { key: 'max_bundles_per_user', value: Number.NaN },
            { key: 'max_bundles_per_user', value: Number.POSITIVE_INFINITY },
        ])).toEqual({});
    });

    it('returns null below the cap and when the key is not cached', () => {
        const limits = parseAppLimits(validRows);
        expect(checkLimit('max_columns_per_collection', 9, limits)).toBeNull();
        expect(checkLimit('max_columns_per_collection', 0, {})).toBeNull();
    });

    it('returns details at and above the cap', () => {
        const limits = parseAppLimits(validRows);
        expect(checkLimit('max_columns_per_collection', 10, limits)).toEqual({
            limit: 'max_columns_per_collection',
            max: 10,
        });
        expect(checkLimit('max_entries_per_collection', 10001, limits)).toEqual({
            limit: 'max_entries_per_collection',
            max: 10000,
        });
    });

    it('builds a message per key that interpolates the configured maximum', () => {
        const keys: readonly LimitKey[] = LIMIT_KEYS;
        for (const key of keys) {
            const first = limitReachedMessage(key, 2);
            const second = limitReachedMessage(key, 37);
            expect(first).toContain('2');
            expect(first).not.toContain('37');
            expect(second).toContain('37');
            expect(second).not.toContain('2');
            expect(first).not.toBe(second);
        }
        expect(limitReachedMessage('max_entries_per_collection', 2))
            .toBe('A collection can have at most 2 entries.');
        expect(limitReachedMessage('max_columns_per_collection', 3))
            .toBe('A collection can have at most 3 columns.');
        expect(limitReachedMessage('max_collections_per_bundle', 4))
            .toBe('A bundle can have at most 4 collections.');
        expect(limitReachedMessage('max_bundles_per_user', 5))
            .toBe('You can have at most 5 bundles.');
    });
});
