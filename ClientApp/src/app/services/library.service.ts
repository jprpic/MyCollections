import { Injectable, inject } from '@angular/core';

import {
    Collection,
    CollectionDetails,
    Column,
    ColumnDataType,
    ColumnEnumValue,
    CreateCollectionInput,
    CreateCollectionResult,
} from '../models/library.model';
import { EntityRecord, SyncRepository } from './sync-repository';
import { OwnerScopeService } from './owner-scope.service';

const columnDataTypes: ColumnDataType[] = ['text', 'number', 'decimal', 'enum', 'date', 'bool'];

function compareStrings(left: string, right: string): number {
    return left < right ? -1 : left > right ? 1 : 0;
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

function mapEnumValues(value: unknown): ColumnEnumValue[] | null {
    if (!Array.isArray(value)) return null;
    return value
        .filter((entry): entry is Record<string, unknown> => typeof entry === 'object' && entry !== null)
        .map((entry) => ({
            id: asString(entry['id']),
            label: asString(entry['label']),
        }));
}

function mapCollection(record: EntityRecord): Collection {
    return {
        id: record.id,
        name: asString(record.fields['name']),
        description: asNullableString(record.fields['description']),
        visibility: record.fields['visibility'] === 'public' ? 'public' : 'private',
        bundleId: asNullableString(record.fields['bundleId']),
        bundlePosition: typeof record.fields['bundlePosition'] === 'number'
            ? record.fields['bundlePosition']
            : null,
        createdAt: asString(record.fields['createdAt']),
    };
}

function mapColumn(record: EntityRecord): Column {
    const rawType = record.fields['dataType'];
    const dataType = typeof rawType === 'string' && (columnDataTypes as string[]).includes(rawType)
        ? rawType as ColumnDataType
        : 'text';
    return {
        id: record.id,
        collectionId: asString(record.fields['collectionId']),
        label: asString(record.fields['label']),
        dataType,
        position: asPosition(record.fields['position']),
        enumValues: mapEnumValues(record.fields['enumValues']),
        createdAt: asString(record.fields['createdAt']),
    };
}

/**
 * The single local-first API screens call. Every write goes through the repository's
 * outbox-first path and every read is served from committed IndexedDB records.
 */
@Injectable({ providedIn: 'root' })
export class LibraryService {
    private readonly ownerScope = inject(OwnerScopeService);
    private readonly repository = inject(SyncRepository);

    async listCollections(): Promise<Collection[]> {
        const ownerId = this.ownerScope.activeOwnerId();
        const records = await this.repository.readLive(ownerId, 'collection');
        return records
            .map(mapCollection)
            .sort((left, right) =>
                compareStrings(right.createdAt, left.createdAt) || compareStrings(left.id, right.id),
            );
    }

    async getCollection(collectionId: string): Promise<CollectionDetails | null> {
        const ownerId = this.ownerScope.activeOwnerId();
        const collectionRecord = await this.repository.getLive(ownerId, 'collection', collectionId);
        if (!collectionRecord) return null;

        const columnRecords = await this.repository.readLive(ownerId, 'column');
        const columns = columnRecords
            .filter((record) => record.fields['collectionId'] === collectionId)
            .map(mapColumn)
            .sort((left, right) =>
                left.position - right.position
                || compareStrings(left.createdAt, right.createdAt)
                || compareStrings(left.id, right.id),
            );
        return {
            collection: mapCollection(collectionRecord),
            columns,
        };
    }

    async createCollection(input: CreateCollectionInput): Promise<CreateCollectionResult> {
        const ownerId = this.ownerScope.activeOwnerId();
        const name = input.name.trim();
        if (!name) return { status: 'invalid-name' };

        const description = (input.description ?? '').trim() || null;
        const createdAt = new Date().toISOString();
        const collectionId = crypto.randomUUID();
        const columnId = crypto.randomUUID();
        const collection: Collection = {
            id: collectionId,
            name,
            description,
            visibility: 'private',
            bundleId: null,
            bundlePosition: null,
            createdAt,
        };

        await this.repository.create(ownerId, [
            {
                entityType: 'collection',
                id: collectionId,
                fields: {
                    name,
                    description,
                    visibility: 'private',
                    bundleId: null,
                    bundlePosition: null,
                    createdAt,
                },
            },
            {
                entityType: 'column',
                id: columnId,
                fields: {
                    collectionId,
                    label: 'Name',
                    dataType: 'text',
                    position: 1,
                    enumValues: null,
                    createdAt,
                },
            },
        ]);

        return { status: 'created', collection };
    }
}
