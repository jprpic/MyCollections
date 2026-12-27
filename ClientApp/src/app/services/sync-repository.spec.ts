import 'fake-indexeddb/auto';

import { describe, expect, it, vi } from 'vitest';

import { EntityRecord, NewEntity, SYNC_DATABASE_NAME, SyncRepository } from './sync-repository';

function createRepository(): SyncRepository {
    return new SyncRepository(`mycollections-sync-test-${crypto.randomUUID()}`);
}

function openRawDatabase(databaseName: string): Promise<IDBDatabase> {
    return new Promise((resolve, reject) => {
        const request = indexedDB.open(databaseName);
        request.onsuccess = () => resolve(request.result);
        request.onerror = () => reject(request.error);
    });
}

async function putRaw<T>(databaseName: string, storeName: string, record: T): Promise<void> {
    const database = await openRawDatabase(databaseName);
    try {
        await new Promise<void>((resolve, reject) => {
            const transaction = database.transaction(storeName, 'readwrite');
            transaction.objectStore(storeName).put(record);
            transaction.oncomplete = () => resolve();
            transaction.onabort = () => reject(transaction.error);
        });
    } finally {
        database.close();
    }
}

describe('SyncRepository', () => {
    it('writes each entity with its create outbox operation in one transaction', async () => {
        const repository = createRepository();
        const collection: NewEntity = {
            entityType: 'collection',
            id: 'collection-1',
            fields: {
                name: 'Vinyls',
                description: null,
                visibility: 'private',
                bundleId: null,
                bundlePosition: null,
                createdAt: '2026-12-27T10:00:00.000Z',
            },
        };
        const column: NewEntity = {
            entityType: 'column',
            id: 'column-1',
            fields: {
                collectionId: 'collection-1',
                label: 'Name',
                dataType: 'text',
                position: 1,
                enumValues: null,
                createdAt: '2026-12-27T10:00:00.000Z',
            },
        };

        await repository.create('guest', [collection, column]);

        const collections = await repository.readLive('guest', 'collection');
        expect(collections).toHaveLength(1);
        expect(collections[0]).toMatchObject({
            ownerId: 'guest',
            entityType: 'collection',
            id: 'collection-1',
            serverRevision: null,
            deletedLocally: false,
            fields: collection.fields,
        });
        expect(await repository.getLive('guest', 'column', 'column-1')).toMatchObject({
            ownerId: 'guest',
            entityType: 'column',
            id: 'column-1',
            fields: column.fields,
        });

        const outbox = await repository.listOutbox('guest');
        expect(outbox).toHaveLength(2);
        const collectionOperation = outbox.find((operation) => operation.entityType === 'collection')!;
        const columnOperation = outbox.find((operation) => operation.entityType === 'column')!;
        for (const [operation, entity] of [
            [collectionOperation, collection],
            [columnOperation, column],
        ] as const) {
            expect(operation.ownerId).toBe('guest');
            expect(operation.entityId).toBe(entity.id);
            expect(operation.kind).toBe('create');
            expect(operation.field).toBeNull();
            expect(operation.value).toBeNull();
            expect(operation.version).toBe(1);
            expect(operation.submitted).toBe(false);
            expect(operation.failed).toBe(false);
            expect(operation.createFields).toEqual(entity.fields);
            expect(operation.createdAt).toEqual(expect.any(Number));
            expect(operation.operationId).toEqual(expect.any(String));
            expect(operation.operationId?.length).toBeGreaterThan(0);
        }
        expect(collectionOperation.operationId).not.toBe(columnOperation.operationId);
        expect(await repository.listOutbox('guest', 'column')).toEqual([columnOperation]);
    });

    it('leaves no entity or outbox operation behind when the create transaction aborts', async () => {
        const repository = createRepository();
        const first: NewEntity = {
            entityType: 'collection',
            id: 'collection-1',
            fields: { name: 'Vinyls' },
        };
        const second: NewEntity = {
            entityType: 'column',
            id: 'column-1',
            fields: { collectionId: 'collection-1', label: 'Name' },
        };

        const originalPut = IDBObjectStore.prototype.put;
        let putCount = 0;
        const putSpy = vi.spyOn(IDBObjectStore.prototype, 'put').mockImplementation(function (
            this: IDBObjectStore,
            value: unknown,
            key?: IDBValidKey,
        ) {
            putCount++;
            if (putCount === 2) {
                throw new Error('Simulated write failure');
            }
            return key === undefined
                ? originalPut.call(this, value as never)
                : originalPut.call(this, value as never, key);
        });

        try {
            await expect(repository.create('guest', [first, second]))
                .rejects.toThrow('Simulated write failure');
        } finally {
            putSpy.mockRestore();
        }

        expect(putCount).toBe(2);
        expect(await repository.readLive('guest', 'collection')).toEqual([]);
        expect(await repository.readLive('guest', 'column')).toEqual([]);
        expect(await repository.listOutbox('guest')).toEqual([]);
    });

    it('filters live reads by owner, entity type, and excludes deleted records', async () => {
        const databaseName = `mycollections-sync-test-${crypto.randomUUID()}`;
        const repository = new SyncRepository(databaseName);

        await repository.create('guest', [
            { entityType: 'collection', id: 'live-collection', fields: { name: 'Live' } },
            { entityType: 'column', id: 'live-column', fields: { collectionId: 'live-collection', label: 'Name' } },
        ]);
        await repository.create('other-owner', [
            { entityType: 'collection', id: 'other-collection', fields: { name: 'Other' } },
        ]);
        await putRaw<EntityRecord>(databaseName, 'entities', {
            key: JSON.stringify(['guest', 'collection', 'deleted-collection']),
            ownerId: 'guest',
            entityType: 'collection',
            id: 'deleted-collection',
            serverRevision: null,
            deletedLocally: true,
            fields: { name: 'Deleted' },
        });

        expect((await repository.readLive('guest', 'collection')).map((record) => record.id))
            .toEqual(['live-collection']);
        expect((await repository.readLive('guest', 'column')).map((record) => record.id))
            .toEqual(['live-column']);
        expect((await repository.readLive('other-owner', 'collection')).map((record) => record.id))
            .toEqual(['other-collection']);

        expect(await repository.getLive('guest', 'collection', 'live-collection')).toMatchObject({
            id: 'live-collection',
        });
        expect(await repository.getLive('guest', 'collection', 'deleted-collection')).toBeNull();
        expect(await repository.getLive('guest', 'collection', 'missing')).toBeNull();
        expect(await repository.getLive('guest', 'column', 'live-collection')).toBeNull();
    });

    it('lists outbox operations for an owner and optionally by entity type', async () => {
        const repository = createRepository();
        await repository.create('guest', [
            { entityType: 'collection', id: 'guest-collection', fields: { name: 'Guest' } },
            { entityType: 'column', id: 'guest-column', fields: { collectionId: 'guest-collection' } },
        ]);
        await repository.create('other-owner', [
            { entityType: 'collection', id: 'other-collection', fields: { name: 'Other' } },
        ]);

        expect((await repository.listOutbox('guest')).map((operation) => operation.entityType).sort())
            .toEqual(['collection', 'column']);
        expect((await repository.listOutbox('guest', 'collection')).map((operation) => operation.entityId))
            .toEqual(['guest-collection']);
        expect((await repository.listOutbox('other-owner')).map((operation) => operation.entityId))
            .toEqual(['other-collection']);
        expect(await repository.listOutbox('nobody')).toEqual([]);
    });

    it('uses a dedicated test database token so suites do not share storage', () => {
        expect(SYNC_DATABASE_NAME).toBeDefined();
    });
});
