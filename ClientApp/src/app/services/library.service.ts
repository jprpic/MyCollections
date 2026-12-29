import { Injectable, inject } from '@angular/core';

import {
    AddCollectionToBundleResult,
    Bundle,
    BundleDetails,
    BundleSummary,
    CellValues,
    Collection,
    CollectionDetails,
    CollectionVisibility,
    Column,
    ColumnCreateDataType,
    ColumnDataType,
    ColumnEnumValue,
    CreateBundleInput,
    CreateBundleResult,
    CreateCollectionInput,
    CreateCollectionResult,
    CreateColumnInput,
    CreateColumnResult,
    CreateEntryResult,
    DeleteBundleResult,
    DeleteCollectionResult,
    DeleteColumnResult,
    DeleteEntryResult,
    Entry,
    EntryRow,
    Profile,
    RemoveCollectionFromBundleResult,
    ReorderColumnResult,
    UpdateBundleInput,
    UpdateBundleResult,
    UpdateCollectionInput,
    UpdateCollectionResult,
    UpdateColumnInput,
    UpdateColumnResult,
    UpdateEntryResult,
    UpdateProfileInput,
    UpdateProfileResult,
} from '../models/library.model';
import { GUEST_OWNER_ID, SyncState } from '../models/sync.model';
import { nextBundlePosition, orderBundleMembers } from '../utils/bundle.utils';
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
import { LimitKey, LimitReachedDetails, checkLimit } from '../utils/limits.utils';
import { getCollectionPreset } from '../utils/presets.utils';
import { summarizeSyncState } from '../utils/sync-feedback.utils';
import {
    EntityPatch,
    EntityRecord,
    NewEntity,
    OutboxOperation,
    SyncRepository,
} from './sync-repository';
import { LimitsService } from './limits.service';
import { OwnerScopeService } from './owner-scope.service';
import { SyncWrites } from './sync-writes';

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

function mapBundle(record: EntityRecord): Bundle {
    return {
        id: record.id,
        name: asString(record.fields['name']),
        description: asNullableString(record.fields['description']),
        visibility: record.fields['visibility'] === 'public' ? 'public' : 'private',
        createdAt: asString(record.fields['createdAt']),
    };
}

function mapProfile(ownerId: string, record: EntityRecord): Profile {
    return {
        id: ownerId,
        displayName: asString(record.fields['displayName']),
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
    private readonly writes = inject(SyncWrites);
    private readonly limitsService = inject(LimitsService);

    async listCollections(): Promise<Collection[]> {
        const ownerId = await this.ownerScope.resolveOwnerId();
        const records = await this.repository.readLive(ownerId, 'collection');
        return records
            .map(mapCollection)
            .sort((left, right) =>
                compareStrings(right.createdAt, left.createdAt) || compareStrings(left.id, right.id),
            );
    }

    async getCollection(collectionId: string): Promise<CollectionDetails | null> {
        const ownerId = await this.ownerScope.resolveOwnerId();
        const collectionRecord = await this.repository.getLive(ownerId, 'collection', collectionId);
        if (!collectionRecord) return null;

        const columnRecords = await this.repository.readLive(ownerId, 'column');
        return {
            collection: mapCollection(collectionRecord),
            columns: mapColumns(columnRecords, collectionId),
        };
    }

    /**
     * Derives a collection's sync state from the active account's outbox: operations on
     * the collection itself and on its columns, entries, and cell values count toward it;
     * bundle and profile operations never do. Guests are always synced.
     */
    async getCollectionSyncState(collectionId: string): Promise<SyncState> {
        const ownerId = await this.ownerScope.resolveOwnerId();
        if (ownerId === GUEST_OWNER_ID) return 'synced';
        const operations = await this.repository.listOutbox(ownerId);
        const belonging: OutboxOperation[] = [];
        for (const operation of operations) {
            if (await this.belongsToCollection(ownerId, operation, collectionId)) {
                belonging.push(operation);
            }
        }
        return summarizeSyncState(belonging);
    }

    private async belongsToCollection(
        ownerId: string,
        operation: OutboxOperation,
        collectionId: string,
    ): Promise<boolean> {
        if (operation.entityType === 'collection') {
            return operation.entityId === collectionId;
        }
        if (operation.entityType === 'bundle' || operation.entityType === 'profile') {
            return false;
        }
        const record = await this.repository.getRecord(
            ownerId,
            operation.entityType,
            operation.entityId,
        );
        return record?.fields['collectionId'] === collectionId;
    }

    async listStandaloneCollections(): Promise<Collection[]> {
        const collections = await this.listCollections();
        return collections.filter((collection) => collection.bundleId === null);
    }

    async listBundles(): Promise<BundleSummary[]> {
        const ownerId = await this.ownerScope.resolveOwnerId();
        const [bundleRecords, collectionRecords] = await Promise.all([
            this.repository.readLive(ownerId, 'bundle'),
            this.repository.readLive(ownerId, 'collection'),
        ]);
        const memberCounts = new Map<string, number>();
        for (const collection of collectionRecords.map(mapCollection)) {
            if (!collection.bundleId) continue;
            memberCounts.set(
                collection.bundleId,
                (memberCounts.get(collection.bundleId) ?? 0) + 1,
            );
        }
        return bundleRecords
            .map(mapBundle)
            .sort((left, right) =>
                compareStrings(right.createdAt, left.createdAt)
                || compareStrings(left.id, right.id),
            )
            .map((bundle) => ({
                bundle,
                memberCount: memberCounts.get(bundle.id) ?? 0,
            }));
    }

    async getBundle(bundleId: string): Promise<BundleDetails | null> {
        const ownerId = await this.ownerScope.resolveOwnerId();
        const bundleRecord = await this.repository.getLive(ownerId, 'bundle', bundleId);
        if (!bundleRecord) return null;

        const collectionRecords = await this.repository.readLive(ownerId, 'collection');
        const collections = orderBundleMembers(
            collectionRecords
                .map(mapCollection)
                .filter((collection) => collection.bundleId === bundleId),
        );
        return { bundle: mapBundle(bundleRecord), collections };
    }

    async createBundle(input: CreateBundleInput): Promise<CreateBundleResult> {
        const ownerId = await this.ownerScope.resolveOwnerId();
        const name = input.name.trim();
        if (!name) return { status: 'invalid-name' };

        const blocked = await this.enforceLimit('max_bundles_per_user', async () => (
            await this.repository.readLive(ownerId, 'bundle')
        ).length);
        if (blocked) return { status: 'limit-reached', ...blocked };

        const description = (input.description ?? '').trim() || null;
        const createdAt = new Date().toISOString();
        const bundleId = crypto.randomUUID();
        const bundle: Bundle = {
            id: bundleId,
            name,
            description,
            visibility: 'private',
            createdAt,
        };
        const fields = { name, description, visibility: 'private', createdAt };
        await this.writes.create(ownerId, [
            { entityType: 'bundle', id: bundleId, fields },
        ]);
        return { status: 'created', bundle };
    }

    async updateBundle(bundleId: string, input: UpdateBundleInput): Promise<UpdateBundleResult> {
        const ownerId = await this.ownerScope.resolveOwnerId();
        const name = input.name.trim();
        if (!name) return { status: 'invalid-name' };

        const record = await this.repository.getLive(ownerId, 'bundle', bundleId);
        if (!record) return { status: 'not-found' };

        const description = (input.description ?? '').trim() || null;
        const currentName = asString(record.fields['name']);
        const currentDescription = asNullableString(record.fields['description']);
        const currentVisibility: CollectionVisibility =
            record.fields['visibility'] === 'public' ? 'public' : 'private';
        const updatedFields = { ...record.fields };
        const patches: EntityPatch[] = [];

        if (name !== currentName) {
            updatedFields['name'] = name;
            patches.push({ entityType: 'bundle', id: bundleId, field: 'name', value: name });
        }
        if (description !== currentDescription) {
            updatedFields['description'] = description;
            patches.push({
                entityType: 'bundle',
                id: bundleId,
                field: 'description',
                value: description,
            });
        }
        if (input.visibility !== undefined && input.visibility !== currentVisibility) {
            updatedFields['visibility'] = input.visibility;
            patches.push({
                entityType: 'bundle',
                id: bundleId,
                field: 'visibility',
                value: input.visibility,
            });
        }

        if (patches.length > 0) {
            await this.writes.apply(ownerId, { patches });
        }
        return {
            status: 'saved',
            bundle: mapBundle({ ...record, fields: updatedFields }),
        };
    }

    async deleteBundle(bundleId: string): Promise<DeleteBundleResult> {
        const ownerId = await this.ownerScope.resolveOwnerId();
        const bundleRecord = await this.repository.getLive(ownerId, 'bundle', bundleId);
        if (!bundleRecord) return { status: 'not-found' };

        const collectionRecords = await this.repository.readLive(ownerId, 'collection');
        const members = collectionRecords
            .map(mapCollection)
            .filter((collection) => collection.bundleId === bundleId);
        const patches: EntityPatch[] = [];
        for (const member of members) {
            patches.push({
                entityType: 'collection',
                id: member.id,
                field: 'bundleId',
                value: null,
            });
            if (member.bundlePosition !== null) {
                patches.push({
                    entityType: 'collection',
                    id: member.id,
                    field: 'bundlePosition',
                    value: null,
                });
            }
        }

        await this.writes.apply(ownerId, {
            patches,
            deletes: [{ entityType: 'bundle', id: bundleId }],
        });
        return { status: 'deleted' };
    }

    async addCollectionToBundle(
        bundleId: string,
        collectionId: string,
    ): Promise<AddCollectionToBundleResult> {
        const ownerId = await this.ownerScope.resolveOwnerId();
        const bundleRecord = await this.repository.getLive(ownerId, 'bundle', bundleId);
        if (!bundleRecord) return { status: 'bundle-not-found' };

        const collectionRecord = await this.repository.getLive(
            ownerId,
            'collection',
            collectionId,
        );
        if (!collectionRecord) return { status: 'collection-not-found' };

        const collection = mapCollection(collectionRecord);
        if (collection.bundleId !== null) return { status: 'already-in-bundle' };

        const collectionRecords = await this.repository.readLive(ownerId, 'collection');
        const members = collectionRecords
            .map(mapCollection)
            .filter((member) => member.bundleId === bundleId);
        const blocked = checkLimit(
            'max_collections_per_bundle',
            members.length,
            this.limitsService.limits(),
        );
        if (blocked) return { status: 'limit-reached', ...blocked };
        const bundlePosition = nextBundlePosition(members);

        await this.writes.apply(ownerId, {
            patches: [
                {
                    entityType: 'collection',
                    id: collectionId,
                    field: 'bundleId',
                    value: bundleId,
                },
                {
                    entityType: 'collection',
                    id: collectionId,
                    field: 'bundlePosition',
                    value: bundlePosition,
                },
            ],
        });
        return {
            status: 'added',
            collection: { ...collection, bundleId, bundlePosition },
        };
    }

    async removeCollectionFromBundle(
        bundleId: string,
        collectionId: string,
    ): Promise<RemoveCollectionFromBundleResult> {
        const ownerId = await this.ownerScope.resolveOwnerId();
        const bundleRecord = await this.repository.getLive(ownerId, 'bundle', bundleId);
        if (!bundleRecord) return { status: 'bundle-not-found' };

        const collectionRecord = await this.repository.getLive(
            ownerId,
            'collection',
            collectionId,
        );
        if (!collectionRecord) return { status: 'not-a-member' };

        const collection = mapCollection(collectionRecord);
        if (collection.bundleId !== bundleId) return { status: 'not-a-member' };

        const patches: EntityPatch[] = [{
            entityType: 'collection',
            id: collectionId,
            field: 'bundleId',
            value: null,
        }];
        if (collection.bundlePosition !== null) {
            patches.push({
                entityType: 'collection',
                id: collectionId,
                field: 'bundlePosition',
                value: null,
            });
        }

        await this.writes.apply(ownerId, { patches });
        return {
            status: 'removed',
            collection: { ...collection, bundleId: null, bundlePosition: null },
        };
    }

    async createCollection(input: CreateCollectionInput): Promise<CreateCollectionResult> {
        const ownerId = await this.ownerScope.resolveOwnerId();
        const name = input.name.trim();
        if (!name) return { status: 'invalid-name' };

        let bundleId: string | null = null;
        let bundlePosition: number | null = null;
        let bundleMemberCount = 0;
        if (input.bundleId !== undefined && input.bundleId !== null) {
            const bundleRecord = await this.repository.getLive(ownerId, 'bundle', input.bundleId);
            if (!bundleRecord) return { status: 'bundle-not-found' };
            bundleId = input.bundleId;
            const memberRecords = await this.repository.readLive(ownerId, 'collection');
            const members = memberRecords
                .map(mapCollection)
                .filter((member) => member.bundleId === bundleId);
            bundleMemberCount = members.length;
            bundlePosition = nextBundlePosition(members);
        }

        const description = (input.description ?? '').trim() || null;
        const preset = getCollectionPreset(input.preset);
        const limits = this.limitsService.limits();
        // A preset of P columns fits the cap when the Pth column is still below max.
        const presetBlocked = checkLimit(
            'max_columns_per_collection',
            preset.columns.length - 1,
            limits,
        );
        if (presetBlocked) return { status: 'limit-reached', ...presetBlocked };
        if (bundleId !== null) {
            const memberBlocked = checkLimit(
                'max_collections_per_bundle',
                bundleMemberCount,
                limits,
            );
            if (memberBlocked) return { status: 'limit-reached', ...memberBlocked };
        }
        const createdAt = new Date().toISOString();
        const collectionId = crypto.randomUUID();
        const collection: Collection = {
            id: collectionId,
            name,
            description,
            visibility: 'private',
            bundleId,
            bundlePosition,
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
                    bundleId,
                    bundlePosition,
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

        await this.writes.create(ownerId, creates);

        return { status: 'created', collection };
    }

    async listEntries(collectionId: string): Promise<EntryRow[]> {
        const ownerId = await this.ownerScope.resolveOwnerId();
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
        const ownerId = await this.ownerScope.resolveOwnerId();
        const collectionRecord = await this.repository.getLive(ownerId, 'collection', collectionId);
        if (!collectionRecord) return { status: 'collection-not-found' };

        const columnRecords = await this.repository.readLive(ownerId, 'column');
        const columns = mapColumns(columnRecords, collectionId);
        const normalized = this.normalizeValues(columns, values);
        if (Object.keys(normalized).length === 0) return { status: 'empty' };

        const blocked = await this.enforceLimit('max_entries_per_collection', async () => {
            const entryRecords = await this.repository.readLive(ownerId, 'entry');
            return entryRecords.filter((record) => record.fields['collectionId'] === collectionId)
                .length;
        });
        if (blocked) return { status: 'limit-reached', ...blocked };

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

        await this.writes.create(ownerId, creates);
        return { status: 'created', row: { entry, values: normalized } };
    }

    async updateEntry(entryId: string, values: CellValues): Promise<UpdateEntryResult> {
        const ownerId = await this.ownerScope.resolveOwnerId();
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
            await this.writes.apply(ownerId, { creates, patches });
        }
        return { status: 'saved', row: { entry, values: next } };
    }

    async deleteEntry(entryId: string): Promise<DeleteEntryResult> {
        const ownerId = await this.ownerScope.resolveOwnerId();
        const entryRecord = await this.repository.getLive(ownerId, 'entry', entryId);
        if (!entryRecord) return { status: 'not-found' };

        await this.writes.apply(ownerId, {
            deletes: [{ entityType: 'entry', id: entryId }],
        });
        return { status: 'deleted' };
    }

    async updateCollection(
        collectionId: string,
        input: UpdateCollectionInput,
    ): Promise<UpdateCollectionResult> {
        const ownerId = await this.ownerScope.resolveOwnerId();
        const name = input.name.trim();
        if (!name) return { status: 'invalid-name' };

        const record = await this.repository.getLive(ownerId, 'collection', collectionId);
        if (!record) return { status: 'not-found' };

        const description = (input.description ?? '').trim() || null;
        const currentName = asString(record.fields['name']);
        const currentDescription = asNullableString(record.fields['description']);
        const currentVisibility: CollectionVisibility =
            record.fields['visibility'] === 'public' ? 'public' : 'private';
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
        if (input.visibility !== undefined && input.visibility !== currentVisibility) {
            updatedFields['visibility'] = input.visibility;
            patches.push({
                entityType: 'collection',
                id: collectionId,
                field: 'visibility',
                value: input.visibility,
            });
        }

        if (patches.length > 0) {
            await this.writes.apply(ownerId, { patches });
        }
        return {
            status: 'saved',
            collection: mapCollection({ ...record, fields: updatedFields }),
        };
    }

    async deleteCollection(collectionId: string): Promise<DeleteCollectionResult> {
        const ownerId = await this.ownerScope.resolveOwnerId();
        const record = await this.repository.getLive(ownerId, 'collection', collectionId);
        if (!record) return { status: 'not-found' };

        await this.writes.apply(ownerId, {
            deletes: [{ entityType: 'collection', id: collectionId }],
        });
        return { status: 'deleted' };
    }

    async createColumn(
        collectionId: string,
        input: CreateColumnInput,
    ): Promise<CreateColumnResult> {
        const ownerId = await this.ownerScope.resolveOwnerId();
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

        const blocked = await this.enforceLimit('max_columns_per_collection', async () => {
            const columnRecords = await this.repository.readLive(ownerId, 'column');
            return mapColumns(columnRecords, collectionId).length;
        });
        if (blocked) return { status: 'limit-reached', ...blocked };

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

        await this.writes.create(ownerId, [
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
        const ownerId = await this.ownerScope.resolveOwnerId();
        const record = await this.repository.getLive(ownerId, 'column', columnId);
        if (!record) return { status: 'not-found' };

        const label = input.label.trim();
        if (!label) return { status: 'invalid-label' };

        const current = mapColumn(record);
        if (current.dataType !== 'enum') {
            if (label === current.label) {
                return { status: 'saved', column: current };
            }
            await this.writes.apply(ownerId, {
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
            await this.writes.apply(ownerId, { patches });
        }
        return { status: 'saved', column: { ...current, label, enumValues: nextValues } };
    }

    async deleteColumn(columnId: string): Promise<DeleteColumnResult> {
        const ownerId = await this.ownerScope.resolveOwnerId();
        const record = await this.repository.getLive(ownerId, 'column', columnId);
        if (!record) return { status: 'not-found' };

        const collectionId = asString(record.fields['collectionId']);
        const columnRecords = await this.repository.readLive(ownerId, 'column');
        const siblings = mapColumns(columnRecords, collectionId);
        if (!canDeleteColumn(siblings)) return { status: 'last-column' };

        await this.writes.apply(ownerId, {
            deletes: [{ entityType: 'column', id: columnId }],
        });
        return { status: 'deleted' };
    }

    async reorderColumn(
        columnId: string,
        direction: 'up' | 'down',
    ): Promise<ReorderColumnResult> {
        const ownerId = await this.ownerScope.resolveOwnerId();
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
        await this.writes.apply(ownerId, { patches });
        return { status: 'reordered', columns: outcome.columns };
    }

    async getProfile(): Promise<Profile | null> {
        const ownerId = await this.ownerScope.resolveOwnerId();
        if (ownerId === GUEST_OWNER_ID) return null;
        const record = await this.repository.getLive(ownerId, 'profile', ownerId);
        if (!record) return null;
        return mapProfile(ownerId, record);
    }

    async updateProfile(input: UpdateProfileInput): Promise<UpdateProfileResult> {
        const ownerId = await this.ownerScope.resolveOwnerId();
        if (ownerId === GUEST_OWNER_ID) return { status: 'not-signed-in' };

        const name = input.displayName.trim();
        if (!name) return { status: 'invalid-name' };

        const record = await this.repository.getLive(ownerId, 'profile', ownerId);
        if (!record) return { status: 'profile-unavailable' };

        const current = mapProfile(ownerId, record);
        if (current.displayName === name) {
            return { status: 'saved', profile: current };
        }

        await this.writes.apply(ownerId, {
            patches: [{ entityType: 'profile', id: ownerId, field: 'displayName', value: name }],
        });
        return { status: 'saved', profile: { id: ownerId, displayName: name } };
    }

    private async enforceLimit(
        limit: LimitKey,
        countLive: () => Promise<number>,
    ): Promise<LimitReachedDetails | null> {
        const limits = this.limitsService.limits();
        if (limits[limit] === undefined) return null;
        return checkLimit(limit, await countLive(), limits);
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
