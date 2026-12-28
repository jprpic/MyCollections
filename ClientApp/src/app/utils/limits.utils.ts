export type LimitKey =
    | 'max_entries_per_collection'
    | 'max_columns_per_collection'
    | 'max_collections_per_bundle'
    | 'max_bundles_per_user';

export const LIMIT_KEYS: readonly LimitKey[] = [
    'max_entries_per_collection',
    'max_columns_per_collection',
    'max_collections_per_bundle',
    'max_bundles_per_user',
];

/** Cached values; a missing key is not enforced (fail-open). */
export type AppLimits = Partial<Record<LimitKey, number>>;

export interface AppLimitRow {
    key: string;
    value: unknown;
}

export interface LimitReachedDetails {
    limit: LimitKey;
    max: number;
}

function isLimitKey(key: string): key is LimitKey {
    return (LIMIT_KEYS as readonly string[]).includes(key);
}

/** Keeps known keys with positive safe-integer values; ignores unknown/malformed rows. */
export function parseAppLimits(rows: readonly AppLimitRow[]): AppLimits {
    const limits: AppLimits = {};
    for (const row of rows) {
        if (!row || typeof row !== 'object') continue;
        if (typeof row.key !== 'string' || !isLimitKey(row.key)) continue;
        const value = row.value;
        if (typeof value !== 'number' || !Number.isSafeInteger(value) || value <= 0) continue;
        limits[row.key] = value;
    }
    return limits;
}

/** Returns details when currentCount >= max; null when there is room or the key is not cached. */
export function checkLimit(
    limit: LimitKey,
    currentCount: number,
    limits: AppLimits,
): LimitReachedDetails | null {
    const max = limits[limit];
    if (max === undefined) return null;
    if (currentCount < max) return null;
    return { limit, max };
}

/** Message naming the limit and interpolating the configured maximum. */
export function limitReachedMessage(limit: LimitKey, max: number): string {
    switch (limit) {
        case 'max_entries_per_collection':
            return `A collection can have at most ${max} entries.`;
        case 'max_columns_per_collection':
            return `A collection can have at most ${max} columns.`;
        case 'max_collections_per_bundle':
            return `A bundle can have at most ${max} collections.`;
        case 'max_bundles_per_user':
            return `You can have at most ${max} bundles.`;
    }
}
