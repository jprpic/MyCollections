import { Inject, Injectable, InjectionToken } from '@angular/core';

import type { SyncEntityType, SyncOperationKind } from '../models/sync.model';
import type { SyncCreateResult } from './sync-rpc';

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

export interface EntityChild {
    entityType: SyncEntityType;
    id: string;
}

export interface EntityDelete {
    entityType: SyncEntityType;
    id: string;
    children?: EntityChild[];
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

const claimableEntityTypes: SyncEntityType[] = [
    'bundle',
    'collection',
    'column',
    'entry',
    'entry_value',
];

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

        await this.write([entitiesStoreName, outboxStoreName], (transaction) => {
            const outbox = transaction.objectStore(outboxStoreName);
            for (const operation of operations) outbox.put(operation);
            const entityStore = transaction.objectStore(entitiesStoreName);
            for (const record of records) entityStore.put(record);
        });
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

        const database = await this.openDatabase();
        return new Promise<void>((resolve, reject) => {
            const transaction = database.transaction([entitiesStoreName, outboxStoreName], 'readwrite');
            let finished = false;
            const fail = (error: unknown): void => {
                if (finished) return;
                finished = true;
                reject(error);
            };
            transaction.oncomplete = () => {
                if (finished) return;
                finished = true;
                resolve();
            };
            transaction.onabort = () => fail(
                transaction.error ?? new Error('IndexedDB write transaction failed.'),
            );

            const entityStore = transaction.objectStore(entitiesStoreName);
            const outboxStore = transaction.objectStore(outboxStoreName);

            let pendingReads = 2;
            let loadedEntities: EntityRecord[] = [];
            let loadedOutbox: OutboxOperation[] = [];

            const run = (): void => {
                try {
                    const entities = new Map(loadedEntities.map((record) => [record.key, record]));
                    const outbox = new Map(loadedOutbox.map((operation) => [operation.key, operation]));
                    const now = Date.now();

                    const putEntity = (record: EntityRecord): void => {
                        entities.set(record.key, record);
                        entityStore.put(record);
                    };
                    const removeEntity = (key: string): void => {
                        entities.delete(key);
                        entityStore.delete(key);
                    };
                    const putOutbox = (operation: OutboxOperation): void => {
                        outbox.set(operation.key, operation);
                        outboxStore.put(operation);
                    };
                    const removeOutbox = (key: string): void => {
                        outbox.delete(key);
                        outboxStore.delete(key);
                    };
                    const removeOutboxFor = (
                        entityType: SyncEntityType,
                        entityId: string,
                        keep?: (operation: OutboxOperation) => boolean,
                    ): void => {
                        for (const [key, operation] of Array.from(outbox.entries())) {
                            if (operation.ownerId === ownerId
                                && operation.entityType === entityType
                                && operation.entityId === entityId
                                && !(keep?.(operation) ?? false)) {
                                removeOutbox(key);
                            }
                        }
                    };

                    for (const entity of creates) {
                        putEntity({
                            key: entityKey(ownerId, entity.entityType, entity.id),
                            ownerId,
                            entityType: entity.entityType,
                            id: entity.id,
                            serverRevision: null,
                            deletedLocally: false,
                            fields: entity.fields,
                        });
                        putOutbox({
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
                        const record = entities.get(key);
                        if (!record || record.deletedLocally) continue;
                        putEntity({ ...record, fields: { ...record.fields, [patch.field]: patch.value } });
                        const patchKey = operationKey(ownerId, patch.entityType, patch.id, 'patch', patch.field);
                        const previous = outbox.get(patchKey);
                        putOutbox({
                            key: patchKey,
                            ownerId,
                            entityType: patch.entityType,
                            entityId: patch.id,
                            kind: 'patch',
                            field: patch.field,
                            value: patch.value,
                            version: previous ? previous.version + 1 : 1,
                            operationId: null,
                            submitted: false,
                            createFields: null,
                            failed: false,
                            createdAt: previous ? previous.createdAt : now,
                        });
                    }

                    for (const deletion of deletes) {
                        const key = entityKey(ownerId, deletion.entityType, deletion.id);
                        const record = entities.get(key);
                        const children = deletion.children ?? [];
                        const createOperation = outbox.get(
                            operationKey(ownerId, deletion.entityType, deletion.id, 'create'),
                        );

                        if (createOperation && !createOperation.submitted) {
                            removeEntity(key);
                            removeOutboxFor(deletion.entityType, deletion.id);
                            for (const child of children) {
                                removeEntity(entityKey(ownerId, child.entityType, child.id));
                                removeOutboxFor(child.entityType, child.id);
                            }
                            continue;
                        }

                        if (!record) continue;
                        putEntity({ ...record, deletedLocally: true });
                        removeOutboxFor(deletion.entityType, deletion.id,
                            (operation) => operation.kind === 'create');
                        putOutbox({
                            key: operationKey(ownerId, deletion.entityType, deletion.id, 'delete'),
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
                        for (const child of children) {
                            removeEntity(entityKey(ownerId, child.entityType, child.id));
                            removeOutboxFor(child.entityType, child.id);
                        }
                    }
                } catch (error) {
                    fail(error);
                    try {
                        transaction.abort();
                    } catch {
                        // The transaction is already aborted.
                    }
                }
            };

            const entityRequest = entityStore.getAll();
            entityRequest.onsuccess = () => {
                loadedEntities = entityRequest.result as EntityRecord[];
                if (--pendingReads === 0) run();
            };
            const outboxRequest = outboxStore.getAll();
            outboxRequest.onsuccess = () => {
                loadedOutbox = outboxRequest.result as OutboxOperation[];
                if (--pendingReads === 0) run();
            };
        });
    }

    /**
     * Moves every live guest entity into the account scope as fresh creates in
     * dependency order, merging with existing account records, then clears the guest
     * scope. The whole claim runs in one transaction, so a failure leaves guest data
     * intact and account data untouched.
     */
    async claimScope(guestOwnerId: string, accountOwnerId: string): Promise<GuestClaimResult> {
        const database = await this.openDatabase();
        return new Promise<GuestClaimResult>((resolve, reject) => {
            const transaction = database.transaction(
                [entitiesStoreName, outboxStoreName, cursorsStoreName],
                'readwrite',
            );
            let finished = false;
            let outcome: GuestClaimResult = { claimed: 0 };
            const fail = (error: unknown): void => {
                if (finished) return;
                finished = true;
                reject(error);
            };
            transaction.oncomplete = () => {
                if (finished) return;
                finished = true;
                resolve(outcome);
            };
            transaction.onabort = () => fail(
                transaction.error ?? new Error('IndexedDB claim transaction failed.'),
            );

            const entityStore = transaction.objectStore(entitiesStoreName);
            const outboxStore = transaction.objectStore(outboxStoreName);
            const cursorStore = transaction.objectStore(cursorsStoreName);

            let pendingReads = 3;
            let allEntities: EntityRecord[] = [];
            let allOutbox: OutboxOperation[] = [];
            let allCursors: Array<Record<string, unknown>> = [];

            const run = (): void => {
                try {
                    const now = Date.now();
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

                        entityStore.put({
                            key,
                            ownerId: accountOwnerId,
                            entityType: record.entityType,
                            id: record.id,
                            serverRevision: null,
                            deletedLocally: false,
                            fields: cloneFields(record.fields),
                        });
                        outboxStore.put({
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
                        if (recordOwnerId(record) === guestOwnerId) entityStore.delete(record.key);
                    }
                    for (const operation of allOutbox) {
                        if (recordOwnerId(operation) === guestOwnerId) outboxStore.delete(operation.key);
                    }
                    for (const cursor of allCursors) {
                        if (typeof cursor['key'] !== 'string') continue;
                        if (recordOwnerId(cursor) === guestOwnerId) cursorStore.delete(cursor['key']);
                    }
                    outcome = { claimed };
                } catch (error) {
                    fail(error);
                    try {
                        transaction.abort();
                    } catch {
                        // The transaction is already aborted.
                    }
                }
            };

            const entityRequest = entityStore.getAll();
            entityRequest.onsuccess = () => {
                allEntities = entityRequest.result as EntityRecord[];
                if (--pendingReads === 0) run();
            };
            const outboxRequest = outboxStore.getAll();
            outboxRequest.onsuccess = () => {
                allOutbox = outboxRequest.result as OutboxOperation[];
                if (--pendingReads === 0) run();
            };
            const cursorRequest = cursorStore.getAll();
            cursorRequest.onsuccess = () => {
                allCursors = cursorRequest.result as Array<Record<string, unknown>>;
                if (--pendingReads === 0) run();
            };
        });
    }

    async readLive(ownerId: string, entityType: SyncEntityType): Promise<EntityRecord[]> {
        const records = await this.readAll<EntityRecord>(entitiesStoreName);
        return records.filter((record) =>
            record.ownerId === ownerId
            && record.entityType === entityType
            && !record.deletedLocally,
        );
    }

    async getLive(ownerId: string, entityType: SyncEntityType, id: string): Promise<EntityRecord | null> {
        const record = await this.readOne<EntityRecord>(entitiesStoreName, entityKey(ownerId, entityType, id));
        if (!record
            || record.ownerId !== ownerId
            || record.entityType !== entityType
            || record.deletedLocally) {
            return null;
        }
        return record;
    }

    async listOutbox(ownerId: string, entityType?: SyncEntityType): Promise<OutboxOperation[]> {
        const operations = await this.readAll<OutboxOperation>(outboxStoreName);
        return operations
            .filter((operation) =>
                operation.ownerId === ownerId
                && (!entityType || operation.entityType === entityType),
            )
            .sort((left, right) =>
                left.createdAt - right.createdAt || left.key.localeCompare(right.key),
            );
    }

    /**
     * Marks a create operation as submitted and clears any prior failure in one
     * transaction, returning false when the operation no longer exists.
     */
    async markCreateSubmitted(ownerId: string, operationKey: string): Promise<boolean> {
        const database = await this.openDatabase();
        return new Promise<boolean>((resolve, reject) => {
            const transaction = database.transaction(outboxStoreName, 'readwrite');
            let found = false;
            let failure: unknown;
            transaction.oncomplete = () => resolve(found);
            transaction.onabort = () => reject(
                failure ?? transaction.error ?? new Error('IndexedDB write transaction failed.'),
            );
            try {
                const outbox = transaction.objectStore(outboxStoreName);
                const request = outbox.get(operationKey);
                request.onsuccess = () => {
                    const operation = request.result as OutboxOperation | undefined;
                    if (!operation || operation.ownerId !== ownerId) return;
                    found = true;
                    outbox.put({ ...operation, submitted: true, failed: false });
                };
            } catch (error) {
                failure = error;
                try {
                    transaction.abort();
                } catch {
                    reject(error);
                }
            }
        });
    }

    /** Marks an existing operation as failed while retaining it for retry. */
    async markOperationFailed(ownerId: string, operationKey: string): Promise<void> {
        const database = await this.openDatabase();
        return new Promise<void>((resolve, reject) => {
            const transaction = database.transaction(outboxStoreName, 'readwrite');
            let failure: unknown;
            transaction.oncomplete = () => resolve();
            transaction.onabort = () => reject(
                failure ?? transaction.error ?? new Error('IndexedDB write transaction failed.'),
            );
            try {
                const outbox = transaction.objectStore(outboxStoreName);
                const request = outbox.get(operationKey);
                request.onsuccess = () => {
                    const operation = request.result as OutboxOperation | undefined;
                    if (!operation || operation.ownerId !== ownerId) return;
                    outbox.put({ ...operation, failed: true });
                };
            } catch (error) {
                failure = error;
                try {
                    transaction.abort();
                } catch {
                    reject(error);
                }
            }
        });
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
        await this.reconcileEntity(ownerId, entityType, entityId,
            (entity, outbox, putEntity, removeEntity, removeOutbox) => {
                const ownsEntity = (operation: OutboxOperation): boolean =>
                    operation.ownerId === ownerId
                    && operation.entityType === entityType
                    && operation.entityId === entityId;

                if (result.status === 'dropped') {
                    removeEntity(recordKey);
                    for (const [key, operation] of Array.from(outbox.entries())) {
                        if (ownsEntity(operation)) removeOutbox(key);
                    }
                    return;
                }

                removeOutbox(createOperationKey);
                if (!entity) return;

                const pendingPatchFields = new Set<string>();
                for (const operation of outbox.values()) {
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
                putEntity({
                    ...entity,
                    serverRevision: Math.max(
                        entity.serverRevision ?? 0,
                        result.serverRevision ?? 0,
                    ),
                    fields: mergedFields,
                });
            });
    }

    /** Removes an entity record and every outbox operation for it in one transaction. */
    async retireEntity(
        ownerId: string,
        entityType: SyncEntityType,
        entityId: string,
    ): Promise<void> {
        await this.reconcileEntity(ownerId, entityType, entityId,
            (_entity, outbox, _putEntity, removeEntity, removeOutbox) => {
                removeEntity(entityKey(ownerId, entityType, entityId));
                for (const [key, operation] of Array.from(outbox.entries())) {
                    if (operation.ownerId === ownerId
                        && operation.entityType === entityType
                        && operation.entityId === entityId) {
                        removeOutbox(key);
                    }
                }
            });
    }

    private async reconcileEntity(
        ownerId: string,
        entityType: SyncEntityType,
        entityId: string,
        reconcile: (
            entity: EntityRecord | undefined,
            outbox: Map<string, OutboxOperation>,
            putEntity: (record: EntityRecord) => void,
            removeEntity: (key: string) => void,
            removeOutbox: (key: string) => void,
        ) => void,
    ): Promise<void> {
        const database = await this.openDatabase();
        const recordKey = entityKey(ownerId, entityType, entityId);
        return new Promise<void>((resolve, reject) => {
            const transaction = database.transaction(
                [entitiesStoreName, outboxStoreName],
                'readwrite',
            );
            let finished = false;
            const fail = (error: unknown): void => {
                if (finished) return;
                finished = true;
                reject(error);
            };
            transaction.oncomplete = () => {
                if (finished) return;
                finished = true;
                resolve();
            };
            transaction.onabort = () => fail(
                transaction.error ?? new Error('IndexedDB write transaction failed.'),
            );

            const entityStore = transaction.objectStore(entitiesStoreName);
            const outboxStore = transaction.objectStore(outboxStoreName);
            let pendingReads = 2;
            let loadedEntity: EntityRecord | undefined;
            let loadedOutbox: OutboxOperation[] = [];

            const run = (): void => {
                try {
                    const entity = loadedEntity && loadedEntity.key === recordKey
                        ? loadedEntity
                        : undefined;
                    const outbox = new Map(
                        loadedOutbox.map((operation) => [operation.key, operation]),
                    );
                    const removeOutbox = (key: string): void => {
                        outbox.delete(key);
                        outboxStore.delete(key);
                    };
                    reconcile(
                        entity,
                        outbox,
                        (record) => entityStore.put(record),
                        (key) => entityStore.delete(key),
                        removeOutbox,
                    );
                } catch (error) {
                    fail(error);
                    try {
                        transaction.abort();
                    } catch {
                        // The transaction is already aborted.
                    }
                }
            };

            const entityRequest = entityStore.get(recordKey);
            entityRequest.onsuccess = () => {
                loadedEntity = entityRequest.result as EntityRecord | undefined;
                if (--pendingReads === 0) run();
            };
            const outboxRequest = outboxStore.getAll();
            outboxRequest.onsuccess = () => {
                loadedOutbox = outboxRequest.result as OutboxOperation[];
                if (--pendingReads === 0) run();
            };
        });
    }

    private async readOne<T>(storeName: string, key: string): Promise<T | undefined> {
        const database = await this.openDatabase();
        return new Promise<T | undefined>((resolve, reject) => {
            const transaction = database.transaction(storeName, 'readonly');
            const request = transaction.objectStore(storeName).get(key);
            let result: T | undefined;
            request.onsuccess = () => { result = request.result as T | undefined; };
            transaction.oncomplete = () => resolve(result);
            transaction.onabort = () => reject(transaction.error ?? new Error('IndexedDB read transaction failed.'));
        });
    }

    private async readAll<T>(storeName: string): Promise<T[]> {
        const database = await this.openDatabase();
        return new Promise<T[]>((resolve, reject) => {
            const transaction = database.transaction(storeName, 'readonly');
            const request = transaction.objectStore(storeName).getAll();
            let result: T[] = [];
            request.onsuccess = () => { result = request.result as T[]; };
            transaction.oncomplete = () => resolve(result);
            transaction.onabort = () => reject(transaction.error ?? new Error('IndexedDB read transaction failed.'));
        });
    }

    private async write(
        storeNames: string[],
        action: (transaction: IDBTransaction) => void,
    ): Promise<void> {
        const database = await this.openDatabase();
        return new Promise<void>((resolve, reject) => {
            const transaction = database.transaction(storeNames, 'readwrite');
            let failure: unknown;
            transaction.oncomplete = () => resolve();
            transaction.onabort = () => reject(
                failure ?? transaction.error ?? new Error('IndexedDB write transaction failed.'),
            );
            try {
                action(transaction);
            } catch (error) {
                failure = error;
                try {
                    transaction.abort();
                } catch {
                    reject(error);
                }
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
            const request = indexedDB.open(this.databaseName, 1);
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
