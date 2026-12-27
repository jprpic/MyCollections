import { Inject, Injectable, InjectionToken } from '@angular/core';

import type { SyncEntityType, SyncOperationKind } from '../models/sync.model';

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
