import { Injectable, inject } from '@angular/core';

import {
    CellValues,
    Collection,
    CollectionDetails,
    Column,
    ColumnDataType,
    ColumnEnumValue,
    CreateCollectionInput,
    CreateCollectionResult,
    CreateEntryResult,
    DeleteEntryResult,
    Entry,
    EntryRow,
    UpdateEntryResult,
} from '../models/library.model';
import { cellValueId } from '../utils/cell-id.utils';
import { normalizeCellValue } from '../utils/entry-values.utils';
import { EntityPatch, EntityRecord, NewEntity, SyncRepository } from './sync-repository';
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

function mapColumns(records: EntityRecord[], collectionId: string): Column[] {
    return records
        .filter((record) => record.fields['collectionId'] === collectionId)
        .map(mapColumn)
        .sort((left, right) =>
            left.position - right.position
            || compareStrings(left.createdAt, right.createdAt)
            || compareStrings(left.id, right.id),
        );
}

function mapEntry(record: EntityRecord): Entry {
    return {
        id: record.id,
        collectionId: asString(record.fields['collectionId']),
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
        return {
            collection: mapCollection(collectionRecord),
            columns: mapColumns(columnRecords, collectionId),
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

    async listEntries(collectionId: string): Promise<EntryRow[]> {
        const ownerId = this.ownerScope.activeOwnerId();
        const collectionRecord = await this.repository.getLive(ownerId, 'collection', collectionId);
        if (!collectionRecord) return [];

        const [entryRecords, columnRecords, cellRecords] = await Promise.all([
            this.repository.readLive(ownerId, 'entry'),
            this.repository.readLive(ownerId, 'column'),
            this.repository.readLive(ownerId, 'entry_value'),
        ]);

        const columns = mapColumns(columnRecords, collectionId);
        const cellsByKey = new Map<string, EntityRecord>();
        for (const cell of cellRecords) {
            if (cell.fields['collectionId'] !== collectionId) continue;
            cellsByKey.set(
                `${asString(cell.fields['entryId'])}:${asString(cell.fields['columnId'])}`,
                cell,
            );
        }

        return entryRecords
            .filter((record) => record.fields['collectionId'] === collectionId)
            .map(mapEntry)
            .sort((left, right) =>
                compareStrings(left.createdAt, right.createdAt) || compareStrings(left.id, right.id),
            )
            .map((entry) => {
                const values: CellValues = {};
                for (const column of columns) {
                    const cell = cellsByKey.get(`${entry.id}:${column.id}`);
                    if (!cell) continue;
                    const value = normalizeCellValue(column, cell.fields['value']);
                    if (value !== undefined) values[column.id] = value;
                }
                return { entry, values };
            });
    }

    async createEntry(collectionId: string, values: CellValues): Promise<CreateEntryResult> {
        const ownerId = this.ownerScope.activeOwnerId();
        const collectionRecord = await this.repository.getLive(ownerId, 'collection', collectionId);
        if (!collectionRecord) return { status: 'collection-not-found' };

        const columnRecords = await this.repository.readLive(ownerId, 'column');
        const columns = mapColumns(columnRecords, collectionId);
        const normalized = this.normalizeValues(columns, values);
        if (Object.keys(normalized).length === 0) return { status: 'empty' };

        const createdAt = new Date().toISOString();
        const entryId = crypto.randomUUID();
        const entry: Entry = { id: entryId, collectionId, createdAt };
        const creates: NewEntity[] = [
            {
                entityType: 'entry',
                id: entryId,
                fields: { collectionId, createdAt },
            },
        ];
        for (const [columnId, value] of Object.entries(normalized)) {
            creates.push({
                entityType: 'entry_value',
                id: cellValueId(entryId, columnId),
                fields: { collectionId, entryId, columnId, value },
            });
        }

        await this.repository.create(ownerId, creates);
        return { status: 'created', row: { entry, values: normalized } };
    }

    async updateEntry(entryId: string, values: CellValues): Promise<UpdateEntryResult> {
        const ownerId = this.ownerScope.activeOwnerId();
        const entryRecord = await this.repository.getLive(ownerId, 'entry', entryId);
        if (!entryRecord) return { status: 'not-found' };

        const collectionId = asString(entryRecord.fields['collectionId']);
        const entry = mapEntry(entryRecord);
        const [columnRecords, cellRecords] = await Promise.all([
            this.repository.readLive(ownerId, 'column'),
            this.repository.readLive(ownerId, 'entry_value'),
        ]);

        const columns = mapColumns(columnRecords, collectionId);
        const existingCells = new Map<string, EntityRecord>();
        for (const cell of cellRecords) {
            if (asString(cell.fields['entryId']) === entryId) {
                existingCells.set(asString(cell.fields['columnId']), cell);
            }
        }

        const next = this.normalizeValues(columns, values);
        if (Object.keys(next).length === 0) return { status: 'empty' };

        const creates: NewEntity[] = [];
        const patches: EntityPatch[] = [];
        for (const column of columns) {
            const cell = existingCells.get(column.id);
            const previousValue = cell
                ? normalizeCellValue(column, cell.fields['value'])
                : undefined;
            const nextValue = next[column.id];
            if (previousValue === nextValue) continue;

            if (nextValue !== undefined) {
                if (!cell) {
                    creates.push({
                        entityType: 'entry_value',
                        id: cellValueId(entryId, column.id),
                        fields: { collectionId, entryId, columnId: column.id, value: nextValue },
                    });
                } else {
                    patches.push({
                        entityType: 'entry_value',
                        id: cell.id,
                        field: 'value',
                        value: nextValue,
                    });
                }
            } else if (cell && previousValue !== undefined) {
                patches.push({
                    entityType: 'entry_value',
                    id: cell.id,
                    field: 'value',
                    value: column.dataType === 'bool' ? false : null,
                });
            }
        }

        if (creates.length > 0 || patches.length > 0) {
            await this.repository.apply(ownerId, { creates, patches });
        }
        return { status: 'saved', row: { entry, values: next } };
    }

    async deleteEntry(entryId: string): Promise<DeleteEntryResult> {
        const ownerId = this.ownerScope.activeOwnerId();
        const entryRecord = await this.repository.getLive(ownerId, 'entry', entryId);
        if (!entryRecord) return { status: 'not-found' };

        const cellRecords = await this.repository.readLive(ownerId, 'entry_value');
        const children = cellRecords
            .filter((cell) => asString(cell.fields['entryId']) === entryId)
            .map((cell) => ({ entityType: 'entry_value' as const, id: cell.id }));

        await this.repository.apply(ownerId, {
            deletes: [{ entityType: 'entry', id: entryId, children }],
        });
        return { status: 'deleted' };
    }

    private normalizeValues(columns: Column[], values: CellValues): CellValues {
        const normalized: CellValues = {};
        for (const column of columns) {
            if (!Object.hasOwn(values, column.id)) continue;
            const value = normalizeCellValue(column, values[column.id]);
            if (value !== undefined) normalized[column.id] = value;
        }
        return normalized;
    }
}
