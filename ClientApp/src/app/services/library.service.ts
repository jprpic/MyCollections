import { Injectable, inject } from '@angular/core';

import {
    CellValues,
    Collection,
    CollectionDetails,
    Column,
    ColumnCreateDataType,
    ColumnDataType,
    ColumnEnumValue,
    CreateCollectionInput,
    CreateCollectionResult,
    CreateColumnInput,
    CreateColumnResult,
    CreateEntryResult,
    DeleteCollectionResult,
    DeleteColumnResult,
    DeleteEntryResult,
    Entry,
    EntryRow,
    ReorderColumnResult,
    UpdateCollectionInput,
    UpdateCollectionResult,
    UpdateColumnInput,
    UpdateColumnResult,
    UpdateEntryResult,
} from '../models/library.model';
import { cellValueId } from '../utils/cell-id.utils';
import {
    COLUMN_CREATE_TYPES,
    canDeleteColumn,
    compareColumnOrder,
    enumValuesEqual,
    nextColumnPosition,
    normalizeEnumValues,
    reorderColumns,
} from '../utils/column-editing.utils';
import { normalizeCellValue } from '../utils/entry-values.utils';
import { getCollectionPreset } from '../utils/presets.utils';
import { EntityChild, EntityPatch, EntityRecord, NewEntity, SyncRepository } from './sync-repository';
import { OwnerScopeService } from './owner-scope.service';

const columnDataTypes: ColumnDataType[] = ['text', 'number', 'decimal', 'enum', 'date', 'bool'];
const columnCreateTypes: ColumnCreateDataType[] = COLUMN_CREATE_TYPES.map((type) => type.dataType);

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
        .sort(compareColumnOrder);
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
        const preset = getCollectionPreset(input.preset);
        const createdAt = new Date().toISOString();
        const collectionId = crypto.randomUUID();
        const collection: Collection = {
            id: collectionId,
            name,
            description,
            visibility: 'private',
            bundleId: null,
            bundlePosition: null,
            createdAt,
        };

        const creates: NewEntity[] = [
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
        ];
        for (const [index, definition] of preset.columns.entries()) {
            creates.push({
                entityType: 'column',
                id: crypto.randomUUID(),
                fields: {
                    collectionId,
                    label: definition.label,
                    dataType: definition.dataType,
                    position: index + 1,
                    enumValues: definition.enumValues
                        ? definition.enumValues.map((value) => ({ ...value }))
                        : null,
                    createdAt,
                },
            });
        }

        await this.repository.create(ownerId, creates);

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

    async updateCollection(
        collectionId: string,
        input: UpdateCollectionInput,
    ): Promise<UpdateCollectionResult> {
        const ownerId = this.ownerScope.activeOwnerId();
        const name = input.name.trim();
        if (!name) return { status: 'invalid-name' };

        const record = await this.repository.getLive(ownerId, 'collection', collectionId);
        if (!record) return { status: 'not-found' };

        const description = (input.description ?? '').trim() || null;
        const currentName = asString(record.fields['name']);
        const currentDescription = asNullableString(record.fields['description']);
        const updatedFields = { ...record.fields };
        const patches: EntityPatch[] = [];

        if (name !== currentName) {
            updatedFields['name'] = name;
            patches.push({ entityType: 'collection', id: collectionId, field: 'name', value: name });
        }
        if (description !== currentDescription) {
            updatedFields['description'] = description;
            patches.push({
                entityType: 'collection',
                id: collectionId,
                field: 'description',
                value: description,
            });
        }

        if (patches.length > 0) {
            await this.repository.apply(ownerId, { patches });
        }
        return {
            status: 'saved',
            collection: mapCollection({ ...record, fields: updatedFields }),
        };
    }

    async deleteCollection(collectionId: string): Promise<DeleteCollectionResult> {
        const ownerId = this.ownerScope.activeOwnerId();
        const record = await this.repository.getLive(ownerId, 'collection', collectionId);
        if (!record) return { status: 'not-found' };

        const [columnRecords, entryRecords, cellRecords] = await Promise.all([
            this.repository.readLive(ownerId, 'column'),
            this.repository.readLive(ownerId, 'entry'),
            this.repository.readLive(ownerId, 'entry_value'),
        ]);
        const columns = columnRecords.filter((column) =>
            asString(column.fields['collectionId']) === collectionId,
        );
        const entries = entryRecords.filter((entry) =>
            asString(entry.fields['collectionId']) === collectionId,
        );
        const entryIds = new Set(entries.map((entry) => entry.id));
        const cells = cellRecords.filter((cell) =>
            asString(cell.fields['collectionId']) === collectionId
            || entryIds.has(asString(cell.fields['entryId'])),
        );

        const children: EntityChild[] = [
            ...columns.map((column) => ({ entityType: 'column' as const, id: column.id })),
            ...entries.map((entry) => ({ entityType: 'entry' as const, id: entry.id })),
            ...cells.map((cell) => ({ entityType: 'entry_value' as const, id: cell.id })),
        ];

        await this.repository.apply(ownerId, {
            deletes: [{ entityType: 'collection', id: collectionId, children }],
        });
        return { status: 'deleted' };
    }

    async createColumn(
        collectionId: string,
        input: CreateColumnInput,
    ): Promise<CreateColumnResult> {
        const ownerId = this.ownerScope.activeOwnerId();
        const collectionRecord = await this.repository.getLive(ownerId, 'collection', collectionId);
        if (!collectionRecord) return { status: 'collection-not-found' };

        const label = input.label.trim();
        if (!label) return { status: 'invalid-label' };
        if (!columnCreateTypes.includes(input.dataType)) return { status: 'invalid-type' };

        let enumValues: ColumnEnumValue[] | null = null;
        if (input.dataType === 'enum') {
            enumValues = normalizeEnumValues(input.enumValues ?? []);
            if (enumValues === null) return { status: 'invalid-enum-values' };
        }

        const columnRecords = await this.repository.readLive(ownerId, 'column');
        const siblings = mapColumns(columnRecords, collectionId);
        const position = nextColumnPosition(siblings);
        const createdAt = new Date().toISOString();
        const columnId = crypto.randomUUID();
        const column: Column = {
            id: columnId,
            collectionId,
            label,
            dataType: input.dataType,
            position,
            enumValues,
            createdAt,
        };

        await this.repository.create(ownerId, [
            {
                entityType: 'column',
                id: columnId,
                fields: {
                    collectionId,
                    label,
                    dataType: input.dataType,
                    position,
                    enumValues,
                    createdAt,
                },
            },
        ]);
        return { status: 'created', column };
    }

    async updateColumn(columnId: string, input: UpdateColumnInput): Promise<UpdateColumnResult> {
        const ownerId = this.ownerScope.activeOwnerId();
        const record = await this.repository.getLive(ownerId, 'column', columnId);
        if (!record) return { status: 'not-found' };

        const label = input.label.trim();
        if (!label) return { status: 'invalid-label' };

        const current = mapColumn(record);
        if (current.dataType !== 'enum') {
            if (label === current.label) {
                return { status: 'saved', column: current };
            }
            await this.repository.apply(ownerId, {
                patches: [{ entityType: 'column', id: columnId, field: 'label', value: label }],
            });
            return { status: 'saved', column: { ...current, label } };
        }

        const currentValues = current.enumValues ?? [];
        let nextValues = currentValues;
        if (input.enumValues !== undefined) {
            const normalized = normalizeEnumValues(input.enumValues);
            if (normalized === null) return { status: 'invalid-enum-values' };
            nextValues = normalized;
        }

        const patches: EntityPatch[] = [];
        if (label !== current.label) {
            patches.push({ entityType: 'column', id: columnId, field: 'label', value: label });
        }
        const valuesChanged = !enumValuesEqual(currentValues, nextValues);
        if (valuesChanged) {
            patches.push({
                entityType: 'column',
                id: columnId,
                field: 'enumValues',
                value: nextValues,
            });
            const nextIds = new Set(nextValues.map((value) => value.id));
            const removedIds = new Set(
                currentValues.map((value) => value.id).filter((id) => !nextIds.has(id)),
            );
            if (removedIds.size > 0) {
                const cellRecords = await this.repository.readLive(ownerId, 'entry_value');
                for (const cell of cellRecords) {
                    if (asString(cell.fields['columnId']) !== columnId) continue;
                    const value = cell.fields['value'];
                    if (typeof value !== 'string' || !removedIds.has(value)) continue;
                    patches.push({
                        entityType: 'entry_value',
                        id: cell.id,
                        field: 'value',
                        value: null,
                    });
                }
            }
        }

        if (patches.length > 0) {
            await this.repository.apply(ownerId, { patches });
        }
        return { status: 'saved', column: { ...current, label, enumValues: nextValues } };
    }

    async deleteColumn(columnId: string): Promise<DeleteColumnResult> {
        const ownerId = this.ownerScope.activeOwnerId();
        const record = await this.repository.getLive(ownerId, 'column', columnId);
        if (!record) return { status: 'not-found' };

        const collectionId = asString(record.fields['collectionId']);
        const columnRecords = await this.repository.readLive(ownerId, 'column');
        const siblings = mapColumns(columnRecords, collectionId);
        if (!canDeleteColumn(siblings)) return { status: 'last-column' };

        const cellRecords = await this.repository.readLive(ownerId, 'entry_value');
        const children: EntityChild[] = cellRecords
            .filter((cell) => asString(cell.fields['columnId']) === columnId)
            .map((cell) => ({ entityType: 'entry_value' as const, id: cell.id }));

        await this.repository.apply(ownerId, {
            deletes: [{ entityType: 'column', id: columnId, children }],
        });
        return { status: 'deleted' };
    }

    async reorderColumn(
        columnId: string,
        direction: 'up' | 'down',
    ): Promise<ReorderColumnResult> {
        const ownerId = this.ownerScope.activeOwnerId();
        const record = await this.repository.getLive(ownerId, 'column', columnId);
        if (!record) return { status: 'not-found' };

        const collectionId = asString(record.fields['collectionId']);
        const columnRecords = await this.repository.readLive(ownerId, 'column');
        const siblings = mapColumns(columnRecords, collectionId);
        const outcome = reorderColumns(siblings, columnId, direction);
        if (!outcome) return { status: 'not-found' };
        if (outcome.changes.length === 0) {
            return { status: 'unchanged', columns: outcome.columns };
        }

        const patches: EntityPatch[] = outcome.changes.map((change) => ({
            entityType: 'column',
            id: change.columnId,
            field: 'position',
            value: change.position,
        }));
        await this.repository.apply(ownerId, { patches });
        return { status: 'reordered', columns: outcome.columns };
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
