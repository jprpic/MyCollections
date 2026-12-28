import { describe, expect, it } from 'vitest';

import { BundleSummary, Collection } from '../models/library.model';
import {
    compareBundleMembers,
    memberCountLabel,
    mergeHomeItems,
    nextBundlePosition,
    orderBundleMembers,
} from './bundle.utils';

function collection(
    id: string,
    bundlePosition: number | null,
    createdAt = '2026-12-27T10:00:00.000Z',
): Collection {
    return {
        id,
        name: `Collection ${id}`,
        description: null,
        visibility: 'private',
        bundleId: bundlePosition === null && id.startsWith('standalone') ? null : 'bundle-1',
        bundlePosition,
        createdAt,
    };
}

function bundleSummary(
    id: string,
    createdAt: string,
    memberCount = 0,
): BundleSummary {
    return {
        bundle: {
            id,
            name: `Bundle ${id}`,
            description: null,
            visibility: 'private',
            createdAt,
        },
        memberCount,
    };
}

describe('bundle.utils', () => {
    describe('orderBundleMembers', () => {
        it('orders members by bundle position, then creation time, then id', () => {
            const members = [
                collection('b', 2, '2026-12-27T10:00:00.000Z'),
                collection('c', 1, '2026-12-27T11:00:00.000Z'),
                collection('a', 1, '2026-12-27T10:00:00.000Z'),
            ];

            expect(orderBundleMembers(members).map((member) => member.id))
                .toEqual(['a', 'c', 'b']);
        });

        it('keeps members without a position last and does not mutate the input', () => {
            const members = [
                collection('null-b', null, '2026-12-27T10:00:00.000Z'),
                collection('positioned', 3, '2026-12-27T10:00:00.000Z'),
                collection('null-a', null, '2026-12-27T09:00:00.000Z'),
            ];
            const original = members.map((member) => member.id);

            expect(orderBundleMembers(members).map((member) => member.id))
                .toEqual(['positioned', 'null-a', 'null-b']);
            expect(members.map((member) => member.id)).toEqual(original);
        });

        it('orders duplicate positions deterministically by creation time and id', () => {
            const members = [
                collection('later', 2, '2026-12-27T11:00:00.000Z'),
                collection('same-b', 2, '2026-12-27T10:00:00.000Z'),
                collection('same-a', 2, '2026-12-27T10:00:00.000Z'),
            ];

            expect(orderBundleMembers(members).map((member) => member.id))
                .toEqual(['same-a', 'same-b', 'later']);
        });

        it('compares a positioned member before a missing position and uses tiebreaks for both missing', () => {
            expect(compareBundleMembers(collection('a', 1), collection('b', null))).toBeLessThan(0);
            expect(compareBundleMembers(collection('a', null), collection('b', 1))).toBeGreaterThan(0);
            expect(compareBundleMembers(
                collection('a', null, '2026-12-27T09:00:00.000Z'),
                collection('b', null, '2026-12-27T10:00:00.000Z'),
            )).toBeLessThan(0);
        });
    });

    describe('nextBundlePosition', () => {
        it('returns 1 when there are no members', () => {
            expect(nextBundlePosition([])).toBe(1);
        });

        it('returns the highest position plus one', () => {
            expect(nextBundlePosition([
                collection('a', 1),
                collection('b', 4),
                collection('c', 2),
            ])).toBe(5);
        });

        it('returns 1 when no member has a finite position', () => {
            expect(nextBundlePosition([
                collection('a', null),
                collection('b', null),
            ])).toBe(1);
        });

        it('ignores a missing position when other members have positions', () => {
            expect(nextBundlePosition([
                collection('a', null),
                collection('b', 2),
            ])).toBe(3);
        });
    });

    describe('mergeHomeItems', () => {
        it('interleaves collections and bundles newest first with an id tiebreak', () => {
            const collections = [
                collection('standalone-old', null, '2026-12-27T09:00:00.000Z'),
                collection('standalone-mid', null, '2026-12-27T11:00:00.000Z'),
            ];
            const bundles = [
                bundleSummary('bundle-z', '2026-12-27T10:00:00.000Z', 2),
                bundleSummary('bundle-a', '2026-12-27T10:00:00.000Z', 1),
            ];

            const merged = mergeHomeItems(collections, bundles);

            expect(merged.map((item) =>
                item.kind === 'collection'
                    ? `collection:${item.collection.id}`
                    : `bundle:${item.bundle.bundle.id}`,
            )).toEqual([
                'collection:standalone-mid',
                'bundle:bundle-a',
                'bundle:bundle-z',
                'collection:standalone-old',
            ]);
        });

        it('breaks an identical creation time between a bundle and a collection by id then kind', () => {
            const sameIdTime = '2026-12-27T10:00:00.000Z';
            const collectionItem = collection('id-b', null, sameIdTime);
            const bundleItem = bundleSummary('id-a', sameIdTime);

            const merged = mergeHomeItems([collectionItem], [bundleItem]);
            expect(merged.map((item) => item.kind)).toEqual(['bundle', 'collection']);

            const tiedBundle = bundleSummary('id-b', sameIdTime);
            const tiedCollection = collection('id-b', null, sameIdTime);
            const tied = mergeHomeItems([tiedCollection], [tiedBundle]);
            expect(tied.map((item) => item.kind)).toEqual(['bundle', 'collection']);
        });
    });

    describe('memberCountLabel', () => {
        it('pluralizes the member count label', () => {
            expect(memberCountLabel(0)).toBe('0 collections');
            expect(memberCountLabel(1)).toBe('1 collection');
            expect(memberCountLabel(2)).toBe('2 collections');
        });
    });
});
