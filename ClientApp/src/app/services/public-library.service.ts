import { Injectable, inject } from '@angular/core';

import {
    Bundle,
    CellValues,
    Collection,
    Column,
    ColumnDataType,
    ColumnEnumValue,
    EntryRow,
} from '../models/library.model';
import {
    PublicBundleDetails,
    PublicCollectionDetails,
    PublicProfileDetails,
    PublicProfileItem,
} from '../models/public-library.model';
import { orderBundleMembers } from '../utils/bundle.utils';
import { compareColumnOrder, compareStrings } from '../utils/column-editing.utils';
import { normalizeCellValue } from '../utils/entry-values.utils';
import { AuthService } from './auth.service';

const columnDataTypes: ColumnDataType[] = ['text', 'number', 'decimal', 'enum', 'date', 'bool'];

function toError(error: unknown): Error {
    if (error instanceof Error) return error;
    if (typeof error === 'object' && error !== null) {
        const message = (error as { message?: unknown }).message;
        if (typeof message === 'string') return new Error(message);
    }
    return new Error('Could not load the shared collection.');
}

function asString(value: unknown, fallback = ''): string {
    return typeof value === 'string' ? value : fallback;
}

function asNullableString(value: unknown): string | null {
    return typeof value === 'string' ? value : null;
}

function asPosition(value: unknown): number {
    return typeof value === 'number' && Number.isFinite(value) ? value : 0;
}

function asRecord(value: unknown): Record<string, unknown> | null {
    return typeof value === 'object' && value !== null
        ? value as Record<string, unknown>
        : null;
}

function rowsOf(value: unknown): Record<string, unknown>[] {
    if (!Array.isArray(value)) return [];
    return value.map(asRecord).filter((row): row is Record<string, unknown> => row !== null);
}

function mapEnumValues(value: unknown): ColumnEnumValue[] | null {
    if (!Array.isArray(value)) return null;
    return value
        .map(asRecord)
        .filter((entry): entry is Record<string, unknown> => entry !== null)
        .map((entry) => ({
            id: asString(entry['id']),
            label: asString(entry['label']),
        }));
}

function mapCollection(row: Record<string, unknown>): Collection {
    return {
        id: asString(row['id']),
        name: asString(row['name']),
        description: asNullableString(row['description']),
        visibility: 'public',
        bundleId: asNullableString(row['bundle_id']),
        bundlePosition: typeof row['bundle_position'] === 'number'
            ? row['bundle_position']
            : null,
        createdAt: asString(row['created_at']),
    };
}

function mapBundle(row: Record<string, unknown>): Bundle {
    return {
        id: asString(row['id']),
        name: asString(row['name']),
        description: asNullableString(row['description']),
        visibility: 'public',
        createdAt: asString(row['created_at']),
    };
}

function mapColumn(row: Record<string, unknown>): Column {
    const rawType = row['data_type'];
    const dataType = typeof rawType === 'string' && (columnDataTypes as string[]).includes(rawType)
        ? rawType as ColumnDataType
        : 'text';
    return {
        id: asString(row['id']),
        collectionId: asString(row['collection_id']),
        label: asString(row['label']),
        dataType,
        position: asPosition(row['position']),
        enumValues: mapEnumValues(row['enum_values']),
        createdAt: asString(row['created_at']),
    };
}

function hasId(row: Record<string, unknown>): boolean {
    return typeof row['id'] === 'string' && row['id'] !== '';
}

/**
 * Reads a public collection and its live children directly from Supabase under the
 * public-read row-level security policies. Nothing is read from or written to
 * IndexedDB, no outbox operation is created, and nothing is cached.
 */
@Injectable({ providedIn: 'root' })
export class PublicLibraryService {
    private readonly auth = inject(AuthService);

    async getPublicCollection(collectionId: string): Promise<PublicCollectionDetails | null> {
        const { data, error } = await this.auth.client
            .from('collections')
            .select('id, owner_id, name, description, bundle_id, bundle_position, created_at')
            .eq('id', collectionId)
            .eq('visibility', 'public')
            .is('deleted_at', null)
            .maybeSingle();
        if (error) throw toError(error);

        const collectionRow = asRecord(data);
        if (!collectionRow) return null;
        const ownerId = asString(collectionRow['owner_id']);

        const [columnData, entryData, valueData, ownerDisplayName] = await Promise.all([
            this.loadChildren(
                'columns',
                'id, collection_id, label, data_type, position, enum_values, created_at',
                collectionId,
            ),
            this.loadChildren('entries', 'id, collection_id, created_at', collectionId),
            this.loadChildren('entry_values', 'entry_id, column_id, value', collectionId),
            this.loadDisplayName(ownerId),
        ]);

        const columns = rowsOf(columnData)
            .filter(hasId)
            .map(mapColumn)
            .sort(compareColumnOrder);

        const entries = rowsOf(entryData)
            .filter(hasId)
            .map((row) => ({
                id: asString(row['id']),
                collectionId: asString(row['collection_id']),
                createdAt: asString(row['created_at']),
            }))
            .sort((left, right) =>
                compareStrings(left.createdAt, right.createdAt)
                || compareStrings(left.id, right.id),
            );

        const cellsByKey = new Map<string, unknown>();
        for (const row of rowsOf(valueData)) {
            const entryId = asString(row['entry_id']);
            const columnId = asString(row['column_id']);
            if (!entryId || !columnId) continue;
            cellsByKey.set(`${entryId}:${columnId}`, row['value']);
        }

        const entryRows: EntryRow[] = entries.map((entry) => {
            const values: CellValues = {};
            for (const column of columns) {
                const key = `${entry.id}:${column.id}`;
                if (!cellsByKey.has(key)) continue;
                const value = normalizeCellValue(column, cellsByKey.get(key));
                if (value !== undefined) values[column.id] = value;
            }
            return { entry, values };
        });

        return {
            collection: mapCollection(collectionRow),
            ownerId,
            ownerDisplayName,
            columns,
            entries: entryRows,
        };
    }

    private async loadChildren(
        table: 'columns' | 'entries' | 'entry_values',
        columns: string,
        collectionId: string,
    ): Promise<unknown> {
        const { data, error } = await this.auth.client
            .from(table)
            .select(columns)
            .eq('collection_id', collectionId)
            .is('deleted_at', null);
        if (error) throw toError(error);
        return data;
    }

    async getPublicBundle(bundleId: string): Promise<PublicBundleDetails | null> {
        const { data, error } = await this.auth.client
            .from('bundles')
            .select('id, owner_id, name, description, created_at')
            .eq('id', bundleId)
            .eq('visibility', 'public')
            .is('deleted_at', null)
            .maybeSingle();
        if (error) throw toError(error);

        const bundleRow = asRecord(data);
        if (!bundleRow) return null;
        const ownerId = asString(bundleRow['owner_id']);

        const [memberData, ownerDisplayName] = await Promise.all([
            this.loadPublicMembers(bundleId, ownerId),
            this.loadDisplayName(ownerId),
        ]);

        const collections = orderBundleMembers(
            rowsOf(memberData)
                .filter(hasId)
                .map(mapCollection),
        );

        return {
            bundle: mapBundle(bundleRow),
            ownerId,
            ownerDisplayName,
            collections,
        };
    }

    private async loadPublicMembers(bundleId: string, ownerId: string): Promise<unknown> {
        const { data, error } = await this.auth.client
            .from('collections')
            .select('id, owner_id, name, description, bundle_id, bundle_position, created_at')
            .eq('bundle_id', bundleId)
            .eq('owner_id', ownerId)
            .eq('visibility', 'public')
            .is('deleted_at', null);
        if (error) throw toError(error);
        return data;
    }

    async getPublicProfile(userId: string): Promise<PublicProfileDetails | null> {
        const { data, error } = await this.auth.client
            .from('profiles')
            .select('id, display_name')
            .eq('id', userId)
            .is('deleted_at', null)
            .maybeSingle();
        if (error) throw toError(error);

        const profileRow = asRecord(data);
        if (!profileRow) return null;

        const [collectionData, bundleData] = await this.loadPublicProfileItems(userId);

        const items: PublicProfileItem[] = [
            ...rowsOf(collectionData)
                .filter(hasId)
                .map((row): PublicProfileItem => ({
                    kind: 'collection',
                    collection: mapCollection(row),
                })),
            ...rowsOf(bundleData)
                .filter(hasId)
                .map((row): PublicProfileItem => ({
                    kind: 'bundle',
                    bundle: mapBundle(row),
                })),
        ];
        items.sort((left, right) => {
            const leftCreatedAt = left.kind === 'collection'
                ? left.collection.createdAt
                : left.bundle.createdAt;
            const rightCreatedAt = right.kind === 'collection'
                ? right.collection.createdAt
                : right.bundle.createdAt;
            const leftId = left.kind === 'collection' ? left.collection.id : left.bundle.id;
            const rightId = right.kind === 'collection' ? right.collection.id : right.bundle.id;
            return compareStrings(rightCreatedAt, leftCreatedAt)
                || compareStrings(leftId, rightId);
        });

        return {
            userId,
            displayName: asString(profileRow['display_name']),
            items,
        };
    }

    private loadPublicProfileItems(userId: string): Promise<[unknown, unknown]> {
        return Promise.all([this.loadPublicCollectionsOf(userId), this.loadPublicBundlesOf(userId)]);
    }

    private async loadPublicCollectionsOf(ownerId: string): Promise<unknown> {
        const { data, error } = await this.auth.client
            .from('collections')
            .select('id, owner_id, name, description, bundle_id, bundle_position, created_at')
            .eq('owner_id', ownerId)
            .eq('visibility', 'public')
            .is('deleted_at', null);
        if (error) throw toError(error);
        return data;
    }

    private async loadPublicBundlesOf(ownerId: string): Promise<unknown> {
        const { data, error } = await this.auth.client
            .from('bundles')
            .select('id, owner_id, name, description, created_at')
            .eq('owner_id', ownerId)
            .eq('visibility', 'public')
            .is('deleted_at', null);
        if (error) throw toError(error);
        return data;
    }

    private async loadDisplayName(ownerId: string): Promise<string> {
        const { data, error } = await this.auth.client
            .from('profiles')
            .select('display_name')
            .eq('id', ownerId)
            .maybeSingle();
        if (error) throw toError(error);
        const row = asRecord(data);
        return row ? asString(row['display_name']) : '';
    }
}
