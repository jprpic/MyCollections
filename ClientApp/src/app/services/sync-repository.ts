import { Inject, Injectable, InjectionToken } from '@angular/core';

import { SYNC_ENTITY_GRAPH } from '../models/sync-entity-graph';
import type { SyncEntityType, SyncOperationKind } from '../models/sync.model';
import type { AppLimitRow } from '../utils/limits.utils';
import type { SyncCreateResult, SyncPatchResult, SyncRemoteEntity } from './sync-rpc';

export interface EntityRecord {
    key: string;
    ownerId: string;
    entityType: SyncEntityType;
    id: string;
    serverRevision: number | null;
    deletedLocally: boolean;
    fields: Record<string, unknown>;
}

export interface OutboxOperation {
    key: string;
    ownerId: string;
    entityType: SyncEntityType;
    entityId: string;
    kind: SyncOperationKind;
    field: string | null;
    value: unknown;
    version: number;
    operationId: string | null;
    submitted: boolean;
    createFields: Record<string, unknown> | null;
    failed: boolean;
    createdAt: number;
}

export interface NewEntity {
    entityType: SyncEntityType;
    id: string;
    fields: Record<string, unknown>;
}

export interface EntityPatch {
    entityType: SyncEntityType;
    id: string;
    field: string;
    value: unknown;
}

export interface EntityDelete {
    entityType: SyncEntityType;
    id: string;
}

export interface RepositoryChangeSet {
    creates?: NewEntity[];
    patches?: EntityPatch[];
    deletes?: EntityDelete[];
}

export interface GuestClaimResult {
    claimed: number;
}

export const SYNC_DATABASE_NAME = new InjectionToken<string>('SYNC_DATABASE_NAME', {
    providedIn: 'root',
    factory: () => 'mycollections-sync-db',
});

const entitiesStoreName = 'entities';
const outboxStoreName = 'outbox';
const cursorsStoreName = 'cursors';
const limitsStoreName = 'limits';

type SyncStoreName = 'entities' | 'outbox' | 'cursors' | 'limits';

interface AppLimitsRecord {
    key: string;
    rows: AppLimitRow[];
}

interface SyncStoreRecords {
    entities: EntityRecord;
    outbox: OutboxOperation;
    cursors: Record<string, unknown>;
    limits: AppLimitsRecord;
}

type SyncStoreRecord<S extends SyncStoreName> = SyncStoreRecords[S];

interface StoreLoadPlan {
    store: SyncStoreName;
    /** Omit to load every record in the store; otherwise load only these keys. */
    keys?: readonly string[];
}

interface SyncTransactionView {
    getAll<S extends SyncStoreName>(store: S): SyncStoreRecord<S>[];
    get<S extends SyncStoreName>(store: S, key: string): SyncStoreRecord<S> | undefined;
    put<S extends SyncStoreName>(store: S, record: SyncStoreRecord<S>): void;
    delete(store: SyncStoreName, key: string): void;
}

function entityKey(ownerId: string, entityType: SyncEntityType, id: string): string {
    return JSON.stringify([ownerId, entityType, id]);
}

function operationKey(
    ownerId: string,
    entityType: SyncEntityType,
    entityId: string,
    kind: SyncOperationKind,
    field?: string,
): string {
    return JSON.stringify([ownerId, entityType, entityId, kind, field ?? null]);
}

function cursorKey(ownerId: string, entityType: SyncEntityType): string {
    return JSON.stringify([ownerId, entityType]);
}

const claimableEntityTypes: SyncEntityType[] = Object.values(SYNC_ENTITY_GRAPH)
    .filter((descriptor) => descriptor.claimable)
    .sort((left, right) => left.order - right.order)
    .map((descriptor) => descriptor.entityType);

type CascadeChild = Pick<EntityDelete, 'entityType' | 'id'>;

/**
 * Collects the live descendants of a deleted entity by walking required parent
 * relations from the descriptor breadth-first over the transaction's entity view.
 */
function liveCascade(
    view: SyncTransactionView,
    ownerId: string,
    parentType: SyncEntityType,
    parentId: string,
): CascadeChild[] {
    const children: CascadeChild[] = [];
    const seen = new Set<string>([JSON.stringify([parentType, parentId])]);
    const queue: CascadeChild[] = [{ entityType: parentType, id: parentId }];
    while (queue.length > 0) {
        const current = queue.shift()!;
        for (const descriptor of Object.values(SYNC_ENTITY_GRAPH)) {
            const relations = descriptor.parents.filter((relation) =>
                relation.presence === 'required'
                && relation.entityType === current.entityType,
            );
            if (relations.length === 0) continue;
            for (const record of view.getAll('entities')) {
                if (record.ownerId !== ownerId
                    || record.entityType !== descriptor.entityType
                    || record.deletedLocally) continue;
                if (!relations.some((relation) =>
                    record.fields[relation.field] === current.id)) continue;
                const key = JSON.stringify([record.entityType, record.id]);
                if (seen.has(key)) continue;
                seen.add(key);
                const child: CascadeChild = {
                    entityType: record.entityType,
                    id: record.id,
                };
                children.push(child);
                queue.push(child);
            }
        }
    }
    return children;
}

function compareStrings(left: string, right: string): number {
    return left < right ? -1 : left > right ? 1 : 0;
}

function fieldCreatedAt(record: EntityRecord): string {
    const value = record.fields['createdAt'];
    return typeof value === 'string' ? value : '';
}

function cloneFields(fields: Record<string, unknown>): Record<string, unknown> {
    if (typeof structuredClone === 'function') return structuredClone(fields);
    return JSON.parse(JSON.stringify(fields)) as Record<string, unknown>;
}

function recordOwnerId(record: { ownerId?: unknown; key?: unknown }): string | null {
    if (typeof record.ownerId === 'string') return record.ownerId;
    if (typeof record.key === 'string') {
        try {
            const parsed: unknown = JSON.parse(record.key);
            if (Array.isArray(parsed) && typeof parsed[0] === 'string') return parsed[0];
        } catch {
            // Not a JSON-array key, so no owner can be derived from it.
        }
    }
    return null;
}

/**
 * The single owner of the IndexedDB sync database: entities, outbox operations, and
 * cursors. Writes commit an entity's local state and its outbox operation in one
 * transaction, before any read can observe the change.
 */
@Injectable({ providedIn: 'root' })
export class SyncRepository {
    private databasePromise: Promise<IDBDatabase> | null = null;

    constructor(@Inject(SYNC_DATABASE_NAME) private readonly databaseName: string) { }

    async create(ownerId: string, entities: NewEntity[]): Promise<void> {
        if (entities.length === 0) return;

        const now = Date.now();
        const operations: OutboxOperation[] = entities.map((entity) => ({
            key: operationKey(ownerId, entity.entityType, entity.id, 'create'),
            ownerId,
            entityType: entity.entityType,
            entityId: entity.id,
            kind: 'create',
            field: null,
            value: null,
            version: 1,
            operationId: crypto.randomUUID(),
            submitted: false,
            createFields: { ...entity.fields },
            failed: false,
            createdAt: now,
        }));
        const records: EntityRecord[] = entities.map((entity) => ({
            key: entityKey(ownerId, entity.entityType, entity.id),
            ownerId,
            entityType: entity.entityType,
            id: entity.id,
            serverRevision: null,
            deletedLocally: false,
            fields: entity.fields,
        }));

        await this.runTransaction(
            'readwrite',
            [
                { store: 'entities', keys: [] },
                { store: 'outbox', keys: [] },
            ],
            (view) => {
                for (const operation of operations) view.put('outbox', operation);
                for (const record of records) view.put('entities', record);
            },
        );
    }

    /**
     * Applies creates, per-field patches, and deletes for one owner in a single
     * readwrite transaction, so either every change commits or none does.
     */
    async apply(ownerId: string, changeSet: RepositoryChangeSet): Promise<void> {
        const creates = changeSet.creates ?? [];
        const patches = changeSet.patches ?? [];
        const deletes = changeSet.deletes ?? [];
        if (creates.length === 0 && patches.length === 0 && deletes.length === 0) return;

        await this.runTransaction(
            'readwrite',
            [{ store: 'entities' }, { store: 'outbox' }],
            (view) => {
                const now = Date.now();
                const removeOutboxFor = (
                    entityType: SyncEntityType,
                    entityId: string,
                    keep?: (operation: OutboxOperation) => boolean,
                ): void => {
                    for (const operation of view.getAll('outbox')) {
                        if (operation.ownerId === ownerId
                            && operation.entityType === entityType
                            && operation.entityId === entityId
                            && !(keep?.(operation) ?? false)) {
                            view.delete('outbox', operation.key);
                        }
                    }
                };

                for (const entity of creates) {
                    view.put('entities', {
                        key: entityKey(ownerId, entity.entityType, entity.id),
                        ownerId,
                        entityType: entity.entityType,
                        id: entity.id,
                        serverRevision: null,
                        deletedLocally: false,
                        fields: entity.fields,
                    });
                    view.put('outbox', {
                        key: operationKey(ownerId, entity.entityType, entity.id, 'create'),
                        ownerId,
                        entityType: entity.entityType,
                        entityId: entity.id,
                        kind: 'create',
                        field: null,
                        value: null,
                        version: 1,
                        operationId: crypto.randomUUID(),
                        submitted: false,
                        createFields: { ...entity.fields },
                        failed: false,
                        createdAt: now,
                    });
                }

                for (const patch of patches) {
                    const key = entityKey(ownerId, patch.entityType, patch.id);
                    const record = view.get('entities', key);
                    if (!record || record.deletedLocally) continue;
                    view.put('entities', { ...record, fields: { ...record.fields, [patch.field]: patch.value } });
                    const patchKey = operationKey(ownerId, patch.entityType, patch.id, 'patch', patch.field);
                    const previous = view.get('outbox', patchKey);
                    view.put('outbox', {
                        key: patchKey,
                        ownerId,
                        entityType: patch.entityType,
                        entityId: patch.id,
                        kind: 'patch',
                        field: patch.field,
                        value: patch.value,
                        version: previous ? previous.version + 1 : 1,
                        operationId: crypto.randomUUID(),
                        submitted: false,
                        createFields: null,
                        failed: false,
                        createdAt: previous ? previous.createdAt : now,
                    });
                }

                for (const deletion of deletes) {
                    const key = entityKey(ownerId, deletion.entityType, deletion.id);
                    const record = view.get('entities', key);
                    const children = liveCascade(
                        view,
                        ownerId,
                        deletion.entityType,
                        deletion.id,
                    );
                    const createOperation = view.get(
                        'outbox',
                        operationKey(ownerId, deletion.entityType, deletion.id, 'create'),
                    );

                    if (createOperation && !createOperation.submitted) {
                        view.delete('entities', key);
                        removeOutboxFor(deletion.entityType, deletion.id);
                        for (const child of children) {
                            view.delete('entities', entityKey(ownerId, child.entityType, child.id));
                            removeOutboxFor(child.entityType, child.id);
                        }
                        continue;
                    }

                    if (!record) continue;
                    view.put('entities', { ...record, deletedLocally: true });
                    const deleteKey = operationKey(
                        ownerId,
                        deletion.entityType,
                        deletion.id,
                        'delete',
                    );
                    const existingDelete = view.get('outbox', deleteKey);
                    removeOutboxFor(deletion.entityType, deletion.id,
                        (operation) => operation.kind === 'create'
                            || (existingDelete !== undefined && operation.kind === 'delete'));
                    if (!existingDelete) {
                        view.put('outbox', {
                            key: deleteKey,
                            ownerId,
                            entityType: deletion.entityType,
                            entityId: deletion.id,
                            kind: 'delete',
                            field: null,
                            value: null,
                            version: 1,
                            operationId: crypto.randomUUID(),
                            submitted: false,
                            createFields: null,
                            failed: false,
                            createdAt: now,
                        });
                    }
                    for (const child of children) {
                        view.delete('entities', entityKey(ownerId, child.entityType, child.id));
                        removeOutboxFor(child.entityType, child.id);
                    }
                }
            },
        );
    }

    /**
     * Moves every live guest entity into the account scope as fresh creates in
     * dependency order, merging with existing account records, then clears the guest
     * scope. The whole claim runs in one transaction, so a failure leaves guest data
     * intact and account data untouched.
     */
    async claimScope(guestOwnerId: string, accountOwnerId: string): Promise<GuestClaimResult> {
        return this.runTransaction(
            'readwrite',
            [
                { store: 'entities' },
                { store: 'outbox' },
                { store: 'cursors' },
            ],
            (view) => {
                const now = Date.now();
                const allEntities = view.getAll('entities');
                const allOutbox = view.getAll('outbox');
                const allCursors = view.getAll('cursors');
                const typeOrder = new Map(
                    claimableEntityTypes.map((type, index) => [type, index]),
                );
                const accountKeys = new Set(
                    allEntities
                        .filter((record) => record.ownerId === accountOwnerId)
                        .map((record) =>
                            entityKey(accountOwnerId, record.entityType, record.id),
                        ),
                );
                const claimable = allEntities
                    .filter((record) =>
                        record.ownerId === guestOwnerId
                        && !record.deletedLocally
                        && typeOrder.has(record.entityType),
                    )
                    .sort((left, right) =>
                        (typeOrder.get(left.entityType) ?? 0)
                            - (typeOrder.get(right.entityType) ?? 0)
                        || compareStrings(fieldCreatedAt(left), fieldCreatedAt(right))
                        || compareStrings(left.id, right.id),
                    );

                let claimed = 0;
                for (const record of claimable) {
                    const key = entityKey(accountOwnerId, record.entityType, record.id);
                    if (accountKeys.has(key)) continue;

                    view.put('entities', {
                        key,
                        ownerId: accountOwnerId,
                        entityType: record.entityType,
                        id: record.id,
                        serverRevision: null,
                        deletedLocally: false,
                        fields: cloneFields(record.fields),
                    });
                    view.put('outbox', {
                        key: operationKey(
                            accountOwnerId,
                            record.entityType,
                            record.id,
                            'create',
                        ),
                        ownerId: accountOwnerId,
                        entityType: record.entityType,
                        entityId: record.id,
                        kind: 'create',
                        field: null,
                        value: null,
                        version: 1,
                        operationId: crypto.randomUUID(),
                        submitted: false,
                        createFields: cloneFields(record.fields),
                        failed: false,
                        createdAt: now,
                    });
                    claimed++;
                }

                for (const record of allEntities) {
                    if (recordOwnerId(record) === guestOwnerId) view.delete('entities', record.key);
                }
                for (const operation of allOutbox) {
                    if (recordOwnerId(operation) === guestOwnerId) view.delete('outbox', operation.key);
                }
                for (const cursor of allCursors) {
                    if (typeof cursor['key'] !== 'string') continue;
                    if (recordOwnerId(cursor) === guestOwnerId) view.delete('cursors', cursor['key']);
                }
                return { claimed };
            },
        );
    }

    /**
     * Merges pulled remote entities for one owner stream and advances the stream's
     * cursor in one transaction. Remote tombstones remove the local entity and every
     * pending operation; remote fields never overwrite a field with a pending local
     * patch; a snapshot reconciliation removes acknowledged local records the snapshot
     * omitted.
     */
    async applyPull(
        ownerId: string,
        entityType: SyncEntityType,
        entities: readonly SyncRemoteEntity[],
        highWaterRevision: number,
        replaceSnapshot: boolean,
    ): Promise<void> {
        await this.runTransaction(
            'readwrite',
            [
                { store: 'entities' },
                { store: 'outbox' },
                { store: 'cursors' },
            ],
            (view) => {
                const outboxByEntity = new Map<string, OutboxOperation[]>();
                const pendingPatchFields = new Map<string, Set<string>>();
                const indexOperation = (operation: OutboxOperation): void => {
                    if (operation.ownerId !== ownerId || operation.entityType !== entityType) {
                        return;
                    }
                    const list = outboxByEntity.get(operation.entityId);
                    if (list) list.push(operation);
                    else outboxByEntity.set(operation.entityId, [operation]);
                    if (operation.kind === 'patch' && operation.field !== null) {
                        const fields = pendingPatchFields.get(operation.entityId);
                        if (fields) fields.add(operation.field);
                        else pendingPatchFields.set(operation.entityId, new Set([operation.field]));
                    }
                };
                for (const operation of view.getAll('outbox')) indexOperation(operation);

                const removeEntity = (recordKey: string, entityId: string): void => {
                    view.delete('entities', recordKey);
                    for (const operation of outboxByEntity.get(entityId) ?? []) {
                        view.delete('outbox', operation.key);
                    }
                };

                if (replaceSnapshot) {
                    const liveRemoteIds = new Set(
                        entities
                            .filter((entity) => entity.deletedAt === null)
                            .map((entity) => entity.entityId),
                    );
                    for (const record of view.getAll('entities')) {
                        if (record.ownerId !== ownerId || record.entityType !== entityType) {
                            continue;
                        }
                        if (record.serverRevision !== null
                            && !record.deletedLocally
                            && !liveRemoteIds.has(record.id)) {
                            removeEntity(record.key, record.id);
                        }
                    }
                }

                for (const remote of entities) {
                    const recordKey = entityKey(ownerId, entityType, remote.entityId);
                    const local = view.get('entities', recordKey);

                    if (remote.deletedAt !== null) {
                        if (local) removeEntity(recordKey, remote.entityId);
                        continue;
                    }
                    if (local && local.deletedLocally) continue;
                    if (local
                        && local.serverRevision !== null
                        && local.serverRevision > remote.serverRevision) {
                        continue;
                    }

                    const pending = pendingPatchFields.get(remote.entityId);
                    const fields = local ? cloneFields(local.fields) : {};
                    for (const [field, value] of Object.entries(remote.fields ?? {})) {
                        if (pending?.has(field)) continue;
                        fields[field] = value;
                    }
                    view.put('entities', {
                        key: recordKey,
                        ownerId,
                        entityType,
                        id: remote.entityId,
                        serverRevision: Math.max(
                            local?.serverRevision ?? 0,
                            remote.serverRevision,
                        ),
                        deletedLocally: false,
                        fields,
                    });
                }

                view.put('cursors', {
                    key: cursorKey(ownerId, entityType),
                    ownerId,
                    entityType,
                    revision: highWaterRevision,
                });
            },
        );
    }

    async readLive(ownerId: string, entityType: SyncEntityType): Promise<EntityRecord[]> {
        return this.runTransaction('readonly', [{ store: 'entities' }], (view) =>
            view.getAll('entities').filter((record) =>
                record.ownerId === ownerId
                && record.entityType === entityType
                && !record.deletedLocally,
            ),
        );
    }

    async getLive(ownerId: string, entityType: SyncEntityType, id: string): Promise<EntityRecord | null> {
        const key = entityKey(ownerId, entityType, id);
        return this.runTransaction('readonly', [{ store: 'entities', keys: [key] }], (view) => {
            const record = view.get('entities', key);
            if (!record
                || record.ownerId !== ownerId
                || record.entityType !== entityType
                || record.deletedLocally) {
                return null;
            }
            return record;
        });
    }

    /** Returns the record whether it is live or tombstoned locally. */
    async getRecord(ownerId: string, entityType: SyncEntityType, id: string): Promise<EntityRecord | null> {
        const key = entityKey(ownerId, entityType, id);
        return this.runTransaction('readonly', [{ store: 'entities', keys: [key] }], (view) => {
            const record = view.get('entities', key);
            if (!record
                || record.ownerId !== ownerId
                || record.entityType !== entityType) {
                return null;
            }
            return record;
        });
    }

    /** Returns the stored pull cursor for an owner stream, or 0 when none exists. */
    async getCursor(ownerId: string, entityType: SyncEntityType): Promise<number> {
        const key = cursorKey(ownerId, entityType);
        return this.runTransaction('readonly', [{ store: 'cursors', keys: [key] }], (view) => {
            const record = view.get('cursors', key);
            if (!record
                || record['ownerId'] !== ownerId
                || record['entityType'] !== entityType) {
                return 0;
            }
            const revision = record['revision'];
            return typeof revision === 'number' ? revision : 0;
        });
    }

    /** Returns the cached app_limits rows, or null when no read has been cached yet. */
    async readAppLimits(): Promise<AppLimitRow[] | null> {
        const key = 'app_limits';
        return this.runTransaction('readonly', [{ store: 'limits', keys: [key] }], (view) => {
            const record = view.get('limits', key);
            if (!record || !Array.isArray(record.rows)) return null;
            return record.rows;
        });
    }

    /** Replaces the cached app_limits rows in one transaction. */
    async saveAppLimits(rows: readonly AppLimitRow[]): Promise<void> {
        await this.runTransaction('readwrite', [{ store: 'limits', keys: [] }], (view) => {
            view.put('limits', {
                key: 'app_limits',
                rows: rows.map((row) => ({ ...row })),
            });
        });
    }

    async listOutbox(ownerId: string, entityType?: SyncEntityType): Promise<OutboxOperation[]> {
        return this.runTransaction('readonly', [{ store: 'outbox' }], (view) =>
            view.getAll('outbox')
                .filter((operation) =>
                    operation.ownerId === ownerId
                    && (!entityType || operation.entityType === entityType),
                )
                .sort((left, right) =>
                    left.createdAt - right.createdAt || left.key.localeCompare(right.key),
                ),
        );
    }

    /**
     * Marks an operation as submitted and clears any prior failure in one transaction,
     * returning the updated operation, or null when it no longer exists.
     */
    async markOperationSubmitted(ownerId: string, operationKey: string): Promise<OutboxOperation | null> {
        return this.runTransaction(
            'readwrite',
            [{ store: 'outbox', keys: [operationKey] }],
            (view) => {
                const operation = view.get('outbox', operationKey);
                if (!operation || operation.ownerId !== ownerId) return null;
                const updated: OutboxOperation = {
                    ...operation,
                    submitted: true,
                    failed: false,
                };
                view.put('outbox', updated);
                return updated;
            },
        );
    }

    /** Removes one outbox operation, leaving the entity and other operations alone. */
    async retireOperation(ownerId: string, operationKey: string): Promise<void> {
        await this.runTransaction(
            'readwrite',
            [{ store: 'outbox', keys: [operationKey] }],
            (view) => {
                const operation = view.get('outbox', operationKey);
                if (!operation || operation.ownerId !== ownerId) return;
                view.delete('outbox', operationKey);
            },
        );
    }

    /** Marks an existing operation as failed while retaining it for retry. */
    async markOperationFailed(ownerId: string, operationKey: string): Promise<void> {
        await this.runTransaction(
            'readwrite',
            [{ store: 'outbox', keys: [operationKey] }],
            (view) => {
                const operation = view.get('outbox', operationKey);
                if (!operation || operation.ownerId !== ownerId) return;
                view.put('outbox', { ...operation, failed: true });
            },
        );
    }

    /**
     * Applies the server's answer for a create in one transaction over entities and
     * outbox. An accepted create records the revision and merges canonical fields
     * without overwriting fields that have a pending patch; a dropped create removes
     * the entity and all of its outbox operations.
     */
    async acknowledgeCreate(
        ownerId: string,
        entityType: SyncEntityType,
        entityId: string,
        result: SyncCreateResult,
    ): Promise<void> {
        const recordKey = entityKey(ownerId, entityType, entityId);
        const createOperationKey = operationKey(ownerId, entityType, entityId, 'create');
        await this.runTransaction(
            'readwrite',
            [
                { store: 'entities', keys: [recordKey] },
                { store: 'outbox' },
            ],
            (view) => {
                const ownsEntity = (operation: OutboxOperation): boolean =>
                    operation.ownerId === ownerId
                    && operation.entityType === entityType
                    && operation.entityId === entityId;

                if (result.status === 'dropped') {
                    view.delete('entities', recordKey);
                    for (const operation of view.getAll('outbox')) {
                        if (ownsEntity(operation)) view.delete('outbox', operation.key);
                    }
                    return;
                }

                view.delete('outbox', createOperationKey);
                const entity = view.get('entities', recordKey);
                if (!entity) return;

                const pendingPatchFields = new Set<string>();
                for (const operation of view.getAll('outbox')) {
                    if (ownsEntity(operation)
                        && operation.kind === 'patch'
                        && operation.field !== null) {
                        pendingPatchFields.add(operation.field);
                    }
                }

                const mergedFields: Record<string, unknown> = { ...entity.fields };
                for (const [field, value] of Object.entries(result.fields ?? {})) {
                    if (pendingPatchFields.has(field)) continue;
                    mergedFields[field] = value;
                }
                view.put('entities', {
                    ...entity,
                    serverRevision: Math.max(
                        entity.serverRevision ?? 0,
                        result.serverRevision ?? 0,
                    ),
                    fields: mergedFields,
                });
            },
        );
    }

    /**
     * Applies the server's answer for a patch in one transaction over the entity and
     * outbox. The matching patch version is removed; a newer coalesced version stays
     * queued, and canonical fields merge except those with a remaining pending patch.
     */
    async acknowledgePatch(
        ownerId: string,
        entityType: SyncEntityType,
        entityId: string,
        field: string,
        version: number,
        result: SyncPatchResult,
    ): Promise<void> {
        const recordKey = entityKey(ownerId, entityType, entityId);
        const patchKey = operationKey(ownerId, entityType, entityId, 'patch', field);
        await this.runTransaction(
            'readwrite',
            [
                { store: 'entities', keys: [recordKey] },
                { store: 'outbox' },
            ],
            (view) => {
                const ownsEntity = (operation: OutboxOperation): boolean =>
                    operation.ownerId === ownerId
                    && operation.entityType === entityType
                    && operation.entityId === entityId;

                const currentPatch = view.get('outbox', patchKey);
                if (currentPatch
                    && currentPatch.ownerId === ownerId
                    && currentPatch.kind === 'patch'
                    && currentPatch.field === field
                    && currentPatch.version === version) {
                    view.delete('outbox', patchKey);
                }

                const entity = view.get('entities', recordKey);
                if (!entity || entity.deletedLocally) return;

                const pendingPatchFields = new Set<string>();
                for (const operation of view.getAll('outbox')) {
                    if (ownsEntity(operation)
                        && operation.kind === 'patch'
                        && operation.field !== null) {
                        pendingPatchFields.add(operation.field);
                    }
                }

                const mergedFields: Record<string, unknown> = { ...entity.fields };
                for (const [fieldName, value] of Object.entries(result.fields ?? {})) {
                    if (pendingPatchFields.has(fieldName)) continue;
                    mergedFields[fieldName] = value;
                }
                view.put('entities', {
                    ...entity,
                    serverRevision: Math.max(
                        entity.serverRevision ?? 0,
                        result.serverRevision ?? 0,
                    ),
                    fields: mergedFields,
                });
            },
        );
    }

    /** Removes an entity record and every outbox operation for it in one transaction. */
    async retireEntity(
        ownerId: string,
        entityType: SyncEntityType,
        entityId: string,
    ): Promise<void> {
        const recordKey = entityKey(ownerId, entityType, entityId);
        await this.runTransaction(
            'readwrite',
            [
                { store: 'entities', keys: [recordKey] },
                { store: 'outbox' },
            ],
            (view) => {
                view.delete('entities', recordKey);
                for (const operation of view.getAll('outbox')) {
                    if (operation.ownerId === ownerId
                        && operation.entityType === entityType
                        && operation.entityId === entityId) {
                        view.delete('outbox', operation.key);
                    }
                }
            },
        );
    }

    /**
     * The one place that opens an IndexedDB transaction, loads planned records, runs
     * a synchronous work callback over a map-backed view, and settles only once the
     * transaction completes. A thrown error aborts the transaction and rejects.
     */
    private async runTransaction<T>(
        mode: IDBTransactionMode,
        loads: readonly StoreLoadPlan[],
        work: (view: SyncTransactionView) => T,
    ): Promise<T> {
        const database = await this.openDatabase();
        const storeNames = Array.from(new Set(loads.map((load) => load.store)));
        return new Promise<T>((resolve, reject) => {
            const transaction = database.transaction(storeNames, mode);
            const loaded = new Map<SyncStoreName, Map<string, unknown>>();
            const stores = new Map<SyncStoreName, IDBObjectStore>();
            for (const storeName of storeNames) {
                loaded.set(storeName, new Map());
                stores.set(storeName, transaction.objectStore(storeName));
            }

            let finished = false;
            let workResult!: T;
            let pendingReads = 0;
            for (const load of loads) {
                pendingReads += load.keys === undefined ? 1 : load.keys.length;
            }

            const fail = (error: unknown): void => {
                if (finished) return;
                finished = true;
                reject(error);
            };
            const abort = (error: unknown): void => {
                fail(error);
                try {
                    transaction.abort();
                } catch {
                    // The transaction is already aborted.
                }
            };
            const view: SyncTransactionView = {
                getAll: <S extends SyncStoreName>(store: S) =>
                    Array.from(loaded.get(store)!.values()) as SyncStoreRecord<S>[],
                get: <S extends SyncStoreName>(store: S, key: string) =>
                    loaded.get(store)!.get(key) as SyncStoreRecord<S> | undefined,
                put: <S extends SyncStoreName>(store: S, record: SyncStoreRecord<S>) => {
                    const key = (record as { key: string }).key;
                    loaded.get(store)!.set(key, record);
                    stores.get(store)!.put(record);
                },
                delete: (store, key) => {
                    loaded.get(store)!.delete(key);
                    stores.get(store)!.delete(key);
                },
            };
            const runWork = (): void => {
                try {
                    workResult = work(view);
                } catch (error) {
                    abort(error);
                }
            };

            transaction.oncomplete = () => {
                if (finished) return;
                finished = true;
                resolve(workResult);
            };
            transaction.onabort = () => fail(
                transaction.error ?? new Error(
                    mode === 'readonly'
                        ? 'IndexedDB read transaction failed.'
                        : 'IndexedDB write transaction failed.',
                ),
            );

            try {
                if (pendingReads === 0) {
                    runWork();
                } else {
                    for (const load of loads) {
                        const objectStore = stores.get(load.store)!;
                        const storeMap = loaded.get(load.store)!;
                        if (load.keys === undefined) {
                            const request = objectStore.getAll();
                            request.onsuccess = () => {
                                for (const record of request.result as unknown[]) {
                                    storeMap.set((record as { key: string }).key, record);
                                }
                                pendingReads--;
                                if (pendingReads === 0) runWork();
                            };
                        } else {
                            for (const key of load.keys) {
                                const request = objectStore.get(key);
                                request.onsuccess = () => {
                                    if (request.result !== undefined) {
                                        storeMap.set(key, request.result);
                                    }
                                    pendingReads--;
                                    if (pendingReads === 0) runWork();
                                };
                            }
                        }
                    }
                }
            } catch (error) {
                abort(error);
            }
        });
    }

    private openDatabase(): Promise<IDBDatabase> {
        if (this.databasePromise) return this.databasePromise;
        this.databasePromise = new Promise<IDBDatabase>((resolve, reject) => {
            if (typeof indexedDB === 'undefined') {
                reject(new Error('IndexedDB is required for MyCollections storage.'));
                return;
            }
            const request = indexedDB.open(this.databaseName, 2);
            request.onupgradeneeded = () => {
                const database = request.result;
                if (!database.objectStoreNames.contains(entitiesStoreName)) {
                    database.createObjectStore(entitiesStoreName, { keyPath: 'key' });
                }
                if (!database.objectStoreNames.contains(outboxStoreName)) {
                    database.createObjectStore(outboxStoreName, { keyPath: 'key' });
                }
                if (!database.objectStoreNames.contains(cursorsStoreName)) {
                    database.createObjectStore(cursorsStoreName, { keyPath: 'key' });
                }
                if (!database.objectStoreNames.contains(limitsStoreName)) {
                    database.createObjectStore(limitsStoreName, { keyPath: 'key' });
                }
            };
            request.onsuccess = () => resolve(request.result);
            request.onerror = () => {
                this.databasePromise = null;
                reject(request.error ?? new Error('Could not open MyCollections storage.'));
            };
        });
        return this.databasePromise;
    }
}
