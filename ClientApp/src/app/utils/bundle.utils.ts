import { BundleSummary, Collection, HomeItem } from '../models/library.model';
import { compareStrings } from './column-editing.utils';

/** Orders members by bundle position (missing last), creation time, then id. */
export function compareBundleMembers(left: Collection, right: Collection): number {
    const leftPosition = left.bundlePosition;
    const rightPosition = right.bundlePosition;
    if (leftPosition === null && rightPosition !== null) return 1;
    if (leftPosition !== null && rightPosition === null) return -1;
    if (leftPosition !== null && rightPosition !== null && leftPosition !== rightPosition) {
        return leftPosition - rightPosition;
    }
    return compareStrings(left.createdAt, right.createdAt)
        || compareStrings(left.id, right.id);
}

/** Returns a sorted copy of the members in tab order without mutating the input. */
export function orderBundleMembers(collections: Collection[]): Collection[] {
    return [...collections].sort(compareBundleMembers);
}

/** The next tab position: highest finite position plus one, or 1 when none has one. */
export function nextBundlePosition(members: Collection[]): number {
    const positions = members
        .map((member) => member.bundlePosition)
        .filter((position): position is number =>
            typeof position === 'number' && Number.isFinite(position),
        );
    if (positions.length === 0) return 1;
    return Math.max(...positions) + 1;
}

function homeItemCreatedAt(item: HomeItem): string {
    return item.kind === 'collection' ? item.collection.createdAt : item.bundle.bundle.createdAt;
}

function homeItemId(item: HomeItem): string {
    return item.kind === 'collection' ? item.collection.id : item.bundle.bundle.id;
}

function homeItemKindOrder(item: HomeItem): number {
    return item.kind === 'bundle' ? 0 : 1;
}

/** Interleaves live collections and bundles newest first, tiebroken by id then kind. */
export function mergeHomeItems(
    collections: Collection[],
    bundles: BundleSummary[],
): HomeItem[] {
    const items: HomeItem[] = [
        ...collections.map((collection): HomeItem => ({ kind: 'collection', collection })),
        ...bundles.map((bundle): HomeItem => ({ kind: 'bundle', bundle })),
    ];
    return items.sort((left, right) =>
        compareStrings(homeItemCreatedAt(right), homeItemCreatedAt(left))
        || compareStrings(homeItemId(left), homeItemId(right))
        || homeItemKindOrder(left) - homeItemKindOrder(right),
    );
}

export function memberCountLabel(count: number): string {
    return `${count} collection${count === 1 ? '' : 's'}`;
}
