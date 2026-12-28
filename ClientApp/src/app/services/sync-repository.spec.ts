import 'fake-indexeddb/auto';

import { describe, expect, it, vi } from 'vitest';

import type { SyncRemoteEntity } from './sync-rpc';
import { EntityRecord, NewEntity, OutboxOperation, SYNC_DATABASE_NAME, SyncRepository } from './sync-repository';

const createdAt = '2026-12-27T10:00:00.000Z';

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

async function getRaw<T>(databaseName: string, storeName: string, key: string): Promise<T | undefined> {
    const database = await openRawDatabase(databaseName);
    try {
        return await new Promise<T | undefined>((resolve, reject) => {
            const transaction = database.transaction(storeName, 'readonly');
            const request = transaction.objectStore(storeName).get(key);
            let result: T | undefined;
            request.onsuccess = () => { result = request.result as T | undefined; };
            transaction.oncomplete = () => resolve(result);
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

    it('applies creates and patches in one transaction without touching the create snapshot', async () => {
        const databaseName = `mycollections-sync-test-${crypto.randomUUID()}`;
        const repository = new SyncRepository(databaseName);
        const cellFields = {
            collectionId: 'collection-1',
            entryId: 'entry-1',
            columnId: 'column-1',
            value: 'Old',
        };

        await repository.apply('guest', {
            creates: [
                {
                    entityType: 'entry',
                    id: 'entry-1',
                    fields: { collectionId: 'collection-1', createdAt: '2026-12-27T10:00:00.000Z' },
                },
                { entityType: 'entry_value', id: 'cell-1', fields: cellFields },
            ],
            patches: [
                { entityType: 'entry_value', id: 'cell-1', field: 'value', value: 'New' },
            ],
        });

        const cell = await repository.getLive('guest', 'entry_value', 'cell-1');
        expect(cell?.fields).toEqual({ ...cellFields, value: 'New' });

        const outbox = await repository.listOutbox('guest');
        const createOperation = outbox.find((operation) =>
            operation.entityType === 'entry_value' && operation.kind === 'create',
        )!;
        expect(createOperation.createFields).toEqual(cellFields);
        expect(createOperation.value).toBeNull();
        const patchOperation = outbox.find((operation) =>
            operation.entityType === 'entry_value' && operation.kind === 'patch',
        )!;
        expect(patchOperation).toMatchObject({
            ownerId: 'guest',
            entityType: 'entry_value',
            entityId: 'cell-1',
            field: 'value',
            value: 'New',
            version: 1,
            operationId: expect.any(String),
            submitted: false,
            failed: false,
            createFields: null,
        });
        expect(patchOperation.operationId?.length).toBeGreaterThan(0);
        expect(patchOperation.createdAt).toEqual(expect.any(Number));
    });

    it('coalesces patches per field, bumping the version and preserving createdAt', async () => {
        const repository = createRepository();
        await repository.create('guest', [
            {
                entityType: 'collection',
                id: 'collection-1',
                fields: { name: 'Vinyls', description: 'Old' },
            },
        ]);

        await repository.apply('guest', {
            patches: [
                { entityType: 'collection', id: 'collection-1', field: 'name', value: 'Records' },
            ],
        });
        const firstPatch = (await repository.listOutbox('guest', 'collection'))
            .find((operation) => operation.kind === 'patch')!;

        await repository.apply('guest', {
            patches: [
                { entityType: 'collection', id: 'collection-1', field: 'name', value: 'LPs' },
                { entityType: 'collection', id: 'collection-1', field: 'description', value: 'New' },
            ],
        });

        const outbox = await repository.listOutbox('guest', 'collection');
        const patchOperations = outbox.filter((operation) => operation.kind === 'patch');
        expect(patchOperations).toHaveLength(2);
        const namePatch = patchOperations.find((operation) => operation.field === 'name')!;
        expect(namePatch.value).toBe('LPs');
        expect(namePatch.version).toBe(2);
        expect(namePatch.createdAt).toBe(firstPatch.createdAt);
        const descriptionPatch = patchOperations.find((operation) => operation.field === 'description')!;
        expect(descriptionPatch).toMatchObject({ value: 'New', version: 1 });

        const record = await repository.getLive('guest', 'collection', 'collection-1');
        expect(record?.fields).toEqual({ name: 'LPs', description: 'New' });
        const createOperation = outbox.find((operation) => operation.kind === 'create')!;
        expect(createOperation.createFields).toEqual({ name: 'Vinyls', description: 'Old' });
    });

    it('skips patches for missing or locally deleted entities', async () => {
        const databaseName = `mycollections-sync-test-${crypto.randomUUID()}`;
        const repository = new SyncRepository(databaseName);
        await repository.create('guest', [
            { entityType: 'entry', id: 'live', fields: { value: 'a' } },
        ]);
        await putRaw<EntityRecord>(databaseName, 'entities', {
            key: JSON.stringify(['guest', 'entry', 'deleted']),
            ownerId: 'guest',
            entityType: 'entry',
            id: 'deleted',
            serverRevision: null,
            deletedLocally: true,
            fields: { value: 'a' },
        });
        const outboxBefore = await repository.listOutbox('guest');

        await repository.apply('guest', {
            patches: [
                { entityType: 'entry', id: 'missing', field: 'value', value: 'x' },
                { entityType: 'entry', id: 'deleted', field: 'value', value: 'x' },
            ],
        });

        expect(await repository.listOutbox('guest')).toEqual(outboxBefore);
        const deleted = await getRaw<EntityRecord>(
            databaseName, 'entities', JSON.stringify(['guest', 'entry', 'deleted']),
        );
        expect(deleted?.fields['value']).toBe('a');
        expect((await repository.getLive('guest', 'entry', 'live'))?.fields['value']).toBe('a');
    });

    it('cancels an unsubmitted create by removing the entity, children, and all outbox ops', async () => {
        const databaseName = `mycollections-sync-test-${crypto.randomUUID()}`;
        const repository = new SyncRepository(databaseName);
        await repository.create('guest', [
            {
                entityType: 'entry',
                id: 'entry-1',
                fields: { collectionId: 'collection-1', createdAt: '2026-12-27T10:00:00.000Z' },
            },
            {
                entityType: 'entry_value',
                id: 'cell-1',
                fields: {
                    collectionId: 'collection-1',
                    entryId: 'entry-1',
                    columnId: 'column-1',
                    value: 'x',
                },
            },
        ]);

        await repository.apply('guest', {
            deletes: [{ entityType: 'entry', id: 'entry-1' }],
        });

        expect(await repository.readLive('guest', 'entry')).toEqual([]);
        expect(await repository.readLive('guest', 'entry_value')).toEqual([]);
        expect(await repository.listOutbox('guest')).toEqual([]);
        expect(await getRaw(
            databaseName, 'entities', JSON.stringify(['guest', 'entry', 'entry-1']),
        )).toBeUndefined();
        expect(await getRaw(
            databaseName, 'entities', JSON.stringify(['guest', 'entry_value', 'cell-1']),
        )).toBeUndefined();
    });

    it('tombstones an acknowledged entity, queues a delete op, and purges children and patch ops', async () => {
        const databaseName = `mycollections-sync-test-${crypto.randomUUID()}`;
        const repository = new SyncRepository(databaseName);
        await repository.create('guest', [
            {
                entityType: 'entry',
                id: 'entry-1',
                fields: { collectionId: 'collection-1', createdAt: '2026-12-27T10:00:00.000Z', note: 'a' },
            },
            {
                entityType: 'entry_value',
                id: 'cell-1',
                fields: {
                    collectionId: 'collection-1',
                    entryId: 'entry-1',
                    columnId: 'column-1',
                    value: 'x',
                },
            },
        ]);
        const entryCreate = (await repository.listOutbox('guest', 'entry'))
            .find((operation) => operation.kind === 'create')!;
        await putRaw<OutboxOperation>(databaseName, 'outbox', {
            ...entryCreate,
            submitted: true,
            operationId: 'acknowledged-op',
            createdAt: 123,
        });
        await repository.apply('guest', {
            patches: [{ entityType: 'entry', id: 'entry-1', field: 'note', value: 'b' }],
        });

        await repository.apply('guest', {
            deletes: [{ entityType: 'entry', id: 'entry-1' }],
        });

        const rawEntry = await getRaw<EntityRecord>(
            databaseName, 'entities', JSON.stringify(['guest', 'entry', 'entry-1']),
        );
        expect(rawEntry?.deletedLocally).toBe(true);
        expect(await getRaw(
            databaseName, 'entities', JSON.stringify(['guest', 'entry_value', 'cell-1']),
        )).toBeUndefined();

        const outbox = await repository.listOutbox('guest');
        const entryOperations = outbox.filter((operation) => operation.entityType === 'entry');
        expect(entryOperations.map((operation) => operation.kind).sort())
            .toEqual(['create', 'delete']);
        const createOperation = entryOperations.find((operation) => operation.kind === 'create')!;
        expect(createOperation).toMatchObject({
            submitted: true,
            operationId: 'acknowledged-op',
            createdAt: 123,
        });
        const deleteOperation = entryOperations.find((operation) => operation.kind === 'delete')!;
        expect(deleteOperation).toMatchObject({
            ownerId: 'guest',
            entityType: 'entry',
            entityId: 'entry-1',
            field: null,
            value: null,
            submitted: false,
            failed: false,
            createFields: null,
        });
        expect(deleteOperation.operationId).toEqual(expect.any(String));
        expect(deleteOperation.operationId?.length).toBeGreaterThan(0);
        expect(outbox.filter((operation) => operation.kind === 'patch')).toEqual([]);
        expect(outbox.filter((operation) => operation.entityType === 'entry_value')).toEqual([]);
    });

    it('deleting a collection purges its live columns, entries, and cells with their outbox ops', async () => {
        const databaseName = `mycollections-sync-test-${crypto.randomUUID()}`;
        const repository = new SyncRepository(databaseName);
        await repository.create('guest', [
            { entityType: 'collection', id: 'collection-1', fields: { name: 'Vinyls' } },
            { entityType: 'collection', id: 'other-collection', fields: { name: 'Other' } },
            {
                entityType: 'column',
                id: 'column-1',
                fields: { collectionId: 'collection-1', label: 'Name', position: 1 },
            },
            {
                entityType: 'column',
                id: 'other-column',
                fields: { collectionId: 'other-collection', label: 'Name', position: 1 },
            },
            {
                entityType: 'entry',
                id: 'entry-1',
                fields: { collectionId: 'collection-1', createdAt: createdAt },
            },
            {
                entityType: 'entry_value',
                id: 'cell-1',
                fields: {
                    collectionId: 'collection-1',
                    entryId: 'entry-1',
                    columnId: 'column-1',
                    value: 'Hello',
                },
            },
        ]);

        await repository.apply('guest', {
            deletes: [{ entityType: 'collection', id: 'collection-1' }],
        });

        for (const [entityType, id] of [
            ['collection', 'collection-1'],
            ['column', 'column-1'],
            ['entry', 'entry-1'],
            ['entry_value', 'cell-1'],
        ] as const) {
            expect(await getRaw(
                databaseName,
                'entities',
                JSON.stringify(['guest', entityType, id]),
            )).toBeUndefined();
        }
        expect((await repository.listOutbox('guest')).map((operation) => operation.entityId).sort())
            .toEqual(['other-collection', 'other-column']);
        expect(await repository.getLive('guest', 'column', 'other-column')).not.toBeNull();
    });

    it('deleting an entry or a column cascades to its live cells only', async () => {
        const databaseName = `mycollections-sync-test-${crypto.randomUUID()}`;
        const repository = new SyncRepository(databaseName);
        await repository.create('guest', [
            { entityType: 'collection', id: 'collection-1', fields: { name: 'Vinyls' } },
            {
                entityType: 'column',
                id: 'column-1',
                fields: { collectionId: 'collection-1', label: 'Name', position: 1 },
            },
            {
                entityType: 'column',
                id: 'column-2',
                fields: { collectionId: 'collection-1', label: 'Year', position: 2 },
            },
            {
                entityType: 'entry',
                id: 'entry-1',
                fields: { collectionId: 'collection-1', createdAt: createdAt },
            },
            {
                entityType: 'entry',
                id: 'entry-2',
                fields: { collectionId: 'collection-1', createdAt: createdAt },
            },
            {
                entityType: 'entry_value',
                id: 'cell-11',
                fields: {
                    collectionId: 'collection-1',
                    entryId: 'entry-1',
                    columnId: 'column-1',
                    value: 'a',
                },
            },
            {
                entityType: 'entry_value',
                id: 'cell-12',
                fields: {
                    collectionId: 'collection-1',
                    entryId: 'entry-1',
                    columnId: 'column-2',
                    value: 1973,
                },
            },
            {
                entityType: 'entry_value',
                id: 'cell-21',
                fields: {
                    collectionId: 'collection-1',
                    entryId: 'entry-2',
                    columnId: 'column-1',
                    value: 'b',
                },
            },
        ]);

        await repository.apply('guest', {
            deletes: [{ entityType: 'entry', id: 'entry-1' }],
        });

        expect(await repository.getLive('guest', 'entry_value', 'cell-11')).toBeNull();
        expect(await repository.getLive('guest', 'entry_value', 'cell-12')).toBeNull();
        expect(await repository.getLive('guest', 'entry_value', 'cell-21')).not.toBeNull();
        expect(await repository.getLive('guest', 'entry', 'entry-2')).not.toBeNull();
        expect(await repository.getLive('guest', 'column', 'column-1')).not.toBeNull();

        await repository.apply('guest', {
            deletes: [{ entityType: 'column', id: 'column-1' }],
        });

        expect(await repository.getLive('guest', 'entry_value', 'cell-21')).toBeNull();
        expect(await repository.getLive('guest', 'entry', 'entry-2')).not.toBeNull();
        expect(await repository.getLive('guest', 'column', 'column-2')).not.toBeNull();
        expect((await repository.listOutbox('guest')).map((operation) => operation.entityId).sort())
            .toEqual(['collection-1', 'column-2', 'entry-2']);
    });

    it('skips children already marked deleted locally during a cascade', async () => {
        const databaseName = `mycollections-sync-test-${crypto.randomUUID()}`;
        const repository = new SyncRepository(databaseName);
        await repository.create('guest', [
            { entityType: 'collection', id: 'collection-1', fields: { name: 'Vinyls' } },
            {
                entityType: 'column',
                id: 'column-1',
                fields: { collectionId: 'collection-1', label: 'Name', position: 1 },
            },
            {
                entityType: 'entry',
                id: 'entry-1',
                fields: { collectionId: 'collection-1', createdAt: createdAt },
            },
        ]);
        await putRaw<EntityRecord>(databaseName, 'entities', {
            key: JSON.stringify(['guest', 'entry', 'entry-1']),
            ownerId: 'guest',
            entityType: 'entry',
            id: 'entry-1',
            serverRevision: 1,
            deletedLocally: true,
            fields: { collectionId: 'collection-1', createdAt: createdAt },
        });

        await repository.apply('guest', {
            deletes: [{ entityType: 'collection', id: 'collection-1' }],
        });

        expect(await getRaw(
            databaseName,
            'entities',
            JSON.stringify(['guest', 'column', 'column-1']),
        )).toBeUndefined();
        expect(await getRaw(
            databaseName,
            'entities',
            JSON.stringify(['guest', 'entry', 'entry-1']),
        )).toMatchObject({ deletedLocally: true });
        expect((await repository.listOutbox('guest')).map((operation) => operation.entityId))
            .toEqual(['entry-1']);
    });

    it('leaves no entity or outbox operation behind when the apply transaction aborts', async () => {
        const repository = createRepository();
        const originalPut = IDBObjectStore.prototype.put;
        let putCount = 0;
        const putSpy = vi.spyOn(IDBObjectStore.prototype, 'put').mockImplementation(function (
            this: IDBObjectStore,
            value: unknown,
            key?: IDBValidKey,
        ) {
            putCount++;
            if (putCount === 2) {
                throw new Error('Simulated apply failure');
            }
            return key === undefined
                ? originalPut.call(this, value as never)
                : originalPut.call(this, value as never, key);
        });

        try {
            await expect(repository.apply('guest', {
                creates: [
                    { entityType: 'collection', id: 'collection-1', fields: { name: 'Vinyls' } },
                    { entityType: 'column', id: 'column-1', fields: { collectionId: 'collection-1' } },
                ],
            })).rejects.toThrow('Simulated apply failure');
        } finally {
            putSpy.mockRestore();
        }

        expect(putCount).toBe(2);
        expect(await repository.readLive('guest', 'collection')).toEqual([]);
        expect(await repository.readLive('guest', 'column')).toEqual([]);
        expect(await repository.listOutbox('guest')).toEqual([]);
    });

    it('uses a dedicated test database token so suites do not share storage', () => {
        expect(SYNC_DATABASE_NAME).toBeDefined();
    });

    it('claims live guest entities in dependency order as creates and clears the guest scope', async () => {
        const databaseName = `mycollections-sync-test-${crypto.randomUUID()}`;
        const repository = new SyncRepository(databaseName);
        const guestFields = {
            collectionId: 'collection-a',
            label: 'Condition',
            dataType: 'enum',
            position: 1,
            enumValues: [{ id: 'm', label: 'M' }],
            createdAt: '2026-12-27T10:00:00.000Z',
        };

        await repository.create('guest', [
            {
                entityType: 'bundle',
                id: 'bundle-1',
                fields: { name: 'Records', createdAt: '2026-12-27T10:00:00.000Z' },
            },
            {
                entityType: 'collection',
                id: 'collection-b',
                fields: { name: 'Wishlist', createdAt: '2026-12-27T10:01:00.000Z' },
            },
            {
                entityType: 'collection',
                id: 'collection-a',
                fields: { name: 'Vinyls', createdAt: '2026-12-27T10:00:00.000Z' },
            },
            {
                entityType: 'collection',
                id: 'collection-existing',
                fields: { name: 'Guest collision', createdAt: '2026-12-27T10:09:00.000Z' },
            },
            {
                entityType: 'collection',
                id: 'collection-tomb-acct',
                fields: { name: 'Account tombstone collision', createdAt: '2026-12-27T10:08:00.000Z' },
            },
            {
                entityType: 'column',
                id: 'column-1',
                fields: guestFields,
            },
            {
                entityType: 'entry',
                id: 'entry-b',
                fields: { collectionId: 'collection-a', createdAt: '2026-12-27T10:02:00.000Z' },
            },
            {
                entityType: 'entry',
                id: 'entry-a',
                fields: { collectionId: 'collection-a', createdAt: '2026-12-27T10:01:00.000Z' },
            },
            {
                entityType: 'entry_value',
                id: 'cell-1',
                fields: {
                    collectionId: 'collection-a',
                    entryId: 'entry-a',
                    columnId: 'column-1',
                    value: 'm',
                },
            },
            {
                entityType: 'profile',
                id: 'profile-guest',
                fields: { displayName: 'Guest' },
            },
        ]);
        await putRaw<EntityRecord>(databaseName, 'entities', {
            key: JSON.stringify(['guest', 'collection', 'collection-deleted']),
            ownerId: 'guest',
            entityType: 'collection',
            id: 'collection-deleted',
            serverRevision: null,
            deletedLocally: true,
            fields: { name: 'Deleted guest collection' },
        });
        await putRaw(databaseName, 'cursors', {
            key: 'guest-cursor',
            ownerId: 'guest',
            entityType: 'collection',
            revision: 5,
        });

        await repository.create('account-1', [{
            entityType: 'collection',
            id: 'collection-existing',
            fields: { name: 'Existing account collection', createdAt: '2026-12-27T09:00:00.000Z' },
        }]);
        await putRaw<EntityRecord>(databaseName, 'entities', {
            key: JSON.stringify(['account-1', 'collection', 'collection-tomb-acct']),
            ownerId: 'account-1',
            entityType: 'collection',
            id: 'collection-tomb-acct',
            serverRevision: null,
            deletedLocally: true,
            fields: { name: 'Account tombstone' },
        });
        await putRaw(databaseName, 'cursors', {
            key: 'account-cursor',
            ownerId: 'account-1',
            entityType: 'collection',
            revision: 2,
        });
        const existingOperation = (await repository.listOutbox('account-1'))[0];
        const guestOperationIds = new Set(
            (await repository.listOutbox('guest')).map((operation) => operation.operationId),
        );

        const putCalls: Array<Record<string, unknown>> = [];
        const originalPut = IDBObjectStore.prototype.put;
        const putSpy = vi.spyOn(IDBObjectStore.prototype, 'put').mockImplementation(function (
            this: IDBObjectStore,
            value: unknown,
            key?: IDBValidKey,
        ) {
            putCalls.push(value as Record<string, unknown>);
            return key === undefined
                ? originalPut.call(this, value as never)
                : originalPut.call(this, value as never, key);
        });
        let result;
        try {
            result = await repository.claimScope('guest', 'account-1');
        } finally {
            putSpy.mockRestore();
        }

        expect(result).toEqual({ claimed: 7 });
        const claimedCreateCalls = putCalls.filter((call) =>
            call['ownerId'] === 'account-1' && call['kind'] === 'create',
        );
        expect(claimedCreateCalls.map((call) => call['entityType'])).toEqual([
            'bundle',
            'collection',
            'collection',
            'column',
            'entry',
            'entry',
            'entry_value',
        ]);
        expect(claimedCreateCalls.map((call) => call['entityId'])).toEqual([
            'bundle-1',
            'collection-a',
            'collection-b',
            'column-1',
            'entry-a',
            'entry-b',
            'cell-1',
        ]);
        const claimedOperationIds = claimedCreateCalls
            .map((call) => call['operationId'])
            .filter((id): id is string => typeof id === 'string');
        expect(new Set(claimedOperationIds).size).toBe(7);
        expect(claimedOperationIds.every((id) => !guestOperationIds.has(id))).toBe(true);
        expect(claimedOperationIds).not.toContain(existingOperation.operationId);
        expect(claimedCreateCalls.every((call) =>
            call['version'] === 1
            && call['submitted'] === false
            && call['failed'] === false
            && call['field'] === null
            && typeof call['createdAt'] === 'number',
        )).toBe(true);

        const claimedBundle = await repository.getLive('account-1', 'bundle', 'bundle-1');
        expect(claimedBundle).toMatchObject({
            ownerId: 'account-1',
            serverRevision: null,
            deletedLocally: false,
            fields: { name: 'Records', createdAt: '2026-12-27T10:00:00.000Z' },
        });
        expect((await repository.getLive('account-1', 'column', 'column-1'))?.fields)
            .toEqual(guestFields);
        const bundleOperation = claimedCreateCalls.find((call) => call['entityId'] === 'bundle-1')!;
        expect(bundleOperation['createFields']).toEqual(claimedBundle?.fields);

        expect(await repository.getLive('account-1', 'collection', 'collection-existing'))
            .toMatchObject({ fields: { name: 'Existing account collection' } });
        const accountOutbox = await repository.listOutbox('account-1');
        expect(accountOutbox.find((operation) => operation.entityId === 'collection-existing'))
            .toEqual(existingOperation);
        expect(accountOutbox).toHaveLength(8);
        expect(await repository.getLive('account-1', 'collection', 'collection-tomb-acct')).toBeNull();
        expect(await getRaw<EntityRecord>(
            databaseName,
            'entities',
            JSON.stringify(['account-1', 'collection', 'collection-tomb-acct']),
        )).toMatchObject({ deletedLocally: true, fields: { name: 'Account tombstone' } });

        expect(await repository.readLive('guest', 'collection')).toEqual([]);
        expect(await repository.readLive('guest', 'column')).toEqual([]);
        expect(await repository.readLive('guest', 'entry')).toEqual([]);
        expect(await repository.readLive('guest', 'entry_value')).toEqual([]);
        expect(await repository.readLive('guest', 'profile')).toEqual([]);
        expect(await repository.listOutbox('guest')).toEqual([]);
        expect(await getRaw(
            databaseName,
            'entities',
            JSON.stringify(['guest', 'collection', 'collection-deleted']),
        )).toBeUndefined();
        expect(await getRaw(
            databaseName,
            'entities',
            JSON.stringify(['guest', 'profile', 'profile-guest']),
        )).toBeUndefined();
        expect(await getRaw(databaseName, 'cursors', 'guest-cursor')).toBeUndefined();
        expect(await getRaw(databaseName, 'cursors', 'account-cursor')).toEqual({
            key: 'account-cursor',
            ownerId: 'account-1',
            entityType: 'collection',
            revision: 2,
        });
        expect(await repository.readLive('account-1', 'profile')).toEqual([]);
    });

    it('claims nothing from an empty guest scope', async () => {
        const repository = createRepository();

        expect(await repository.claimScope('guest', 'account-1')).toEqual({ claimed: 0 });
        expect(await repository.listOutbox('account-1')).toEqual([]);
        expect(await repository.readLive('account-1', 'collection')).toEqual([]);
        expect(await repository.listOutbox('guest')).toEqual([]);
    });

    it('leaves guest data intact and account data unchanged when the claim transaction aborts', async () => {
        const databaseName = `mycollections-sync-test-${crypto.randomUUID()}`;
        const repository = new SyncRepository(databaseName);
        await repository.create('guest', [
            {
                entityType: 'collection',
                id: 'collection-1',
                fields: { name: 'Vinyls', createdAt: '2026-12-27T10:00:00.000Z' },
            },
            {
                entityType: 'column',
                id: 'column-1',
                fields: {
                    collectionId: 'collection-1',
                    label: 'Name',
                    createdAt: '2026-12-27T10:00:00.000Z',
                },
            },
        ]);
        await putRaw(databaseName, 'cursors', {
            key: 'guest-cursor',
            ownerId: 'guest',
            revision: 3,
        });
        const guestOutboxBefore = await repository.listOutbox('guest');

        const originalPut = IDBObjectStore.prototype.put;
        let putCount = 0;
        const putSpy = vi.spyOn(IDBObjectStore.prototype, 'put').mockImplementation(function (
            this: IDBObjectStore,
            value: unknown,
            key?: IDBValidKey,
        ) {
            putCount++;
            if (putCount === 2) throw new Error('Simulated claim failure');
            return key === undefined
                ? originalPut.call(this, value as never)
                : originalPut.call(this, value as never, key);
        });
        try {
            await expect(repository.claimScope('guest', 'account-1'))
                .rejects.toThrow('Simulated claim failure');
        } finally {
            putSpy.mockRestore();
        }

        expect(putCount).toBe(2);
        expect(await repository.getLive('guest', 'collection', 'collection-1')).toMatchObject({
            fields: { name: 'Vinyls' },
        });
        expect(await repository.getLive('guest', 'column', 'column-1')).not.toBeNull();
        expect(await repository.listOutbox('guest')).toEqual(guestOutboxBefore);
        expect(await getRaw(databaseName, 'cursors', 'guest-cursor')).toEqual({
            key: 'guest-cursor',
            ownerId: 'guest',
            revision: 3,
        });
        expect(await repository.readLive('account-1', 'collection')).toEqual([]);
        expect(await repository.readLive('account-1', 'column')).toEqual([]);
        expect(await repository.listOutbox('account-1')).toEqual([]);
    });

    it('marks an operation submitted, clears a prior failure, and reports absent operations', async () => {
        const repository = createRepository();
        await repository.create('account-1', [
            { entityType: 'collection', id: 'collection-1', fields: { name: 'Vinyls' } },
        ]);
        const [operation] = await repository.listOutbox('account-1');

        await repository.markOperationFailed('account-1', operation.key);
        expect((await repository.listOutbox('account-1'))[0]).toMatchObject({
            submitted: false,
            failed: true,
        });

        const submitted = await repository.markOperationSubmitted('account-1', operation.key);
        expect(submitted).toMatchObject({
            ...operation,
            submitted: true,
            failed: false,
        });
        expect((await repository.listOutbox('account-1'))[0]).toMatchObject({
            submitted: true,
            failed: false,
        });
        expect(await repository.markOperationSubmitted('account-1', 'missing-key')).toBeNull();
        expect(await repository.markOperationSubmitted('other-owner', operation.key)).toBeNull();
    });

    it('marks an operation failed while retaining its operation id and create snapshot', async () => {
        const repository = createRepository();
        await repository.create('account-1', [
            { entityType: 'bundle', id: 'bundle-1', fields: { name: 'Records' } },
        ]);
        const [operation] = await repository.listOutbox('account-1');
        await repository.markOperationSubmitted('account-1', operation.key);
        await repository.markOperationFailed('account-1', operation.key);

        const [failed] = await repository.listOutbox('account-1');
        expect(failed).toMatchObject({
            key: operation.key,
            submitted: true,
            failed: true,
            operationId: operation.operationId,
            createFields: { name: 'Records' },
        });
    });

    it('acknowledges a create by recording the revision, merging fields, and preserving pending patch fields', async () => {
        const repository = createRepository();
        await repository.create('account-1', [
            {
                entityType: 'collection',
                id: 'collection-1',
                fields: { name: 'Local', description: 'Local desc' },
            },
        ]);
        await repository.apply('account-1', {
            patches: [{
                entityType: 'collection',
                id: 'collection-1',
                field: 'name',
                value: 'Edited locally',
            }],
        });

        await repository.acknowledgeCreate('account-1', 'collection', 'collection-1', {
            status: 'created',
            entityType: 'collection',
            entityId: 'collection-1',
            serverRevision: 4,
            fields: { name: 'Server', description: 'Server desc', visibility: 'private' },
        });

        const record = await repository.getLive('account-1', 'collection', 'collection-1');
        expect(record?.serverRevision).toBe(4);
        expect(record?.fields).toEqual({
            name: 'Edited locally',
            description: 'Server desc',
            visibility: 'private',
        });
        const outbox = await repository.listOutbox('account-1');
        expect(outbox.some((operation) => operation.kind === 'create')).toBe(false);
        expect(outbox.some((operation) => operation.kind === 'patch' && operation.field === 'name'))
            .toBe(true);
    });

    it('keeps the higher local revision when acknowledging with a lower revision', async () => {
        const repository = createRepository();
        await repository.create('account-1', [
            { entityType: 'bundle', id: 'bundle-1', fields: { name: 'Local' } },
        ]);
        await repository.acknowledgeCreate('account-1', 'bundle', 'bundle-1', {
            status: 'created',
            entityType: 'bundle',
            entityId: 'bundle-1',
            serverRevision: 5,
            fields: { name: 'Server' },
        });
        await repository.acknowledgeCreate('account-1', 'bundle', 'bundle-1', {
            status: 'idempotent',
            entityType: 'bundle',
            entityId: 'bundle-1',
            serverRevision: 2,
            fields: { name: 'Server' },
        });

        const record = await repository.getLive('account-1', 'bundle', 'bundle-1');
        expect(record?.serverRevision).toBe(5);
    });

    it('removes the entity and every outbox operation when a create is dropped', async () => {
        const repository = createRepository();
        await repository.create('account-1', [
            {
                entityType: 'entry',
                id: 'entry-1',
                fields: { collectionId: 'collection-1', createdAt: '2026-12-27T10:00:00.000Z' },
            },
        ]);
        await repository.apply('account-1', {
            patches: [{ entityType: 'entry', id: 'entry-1', field: 'note', value: 'x' }],
        });

        await repository.acknowledgeCreate('account-1', 'entry', 'entry-1', {
            status: 'dropped',
            entityType: 'entry',
            entityId: 'entry-1',
            serverRevision: null,
            fields: null,
        });

        expect(await repository.getLive('account-1', 'entry', 'entry-1')).toBeNull();
        expect(await repository.listOutbox('account-1')).toEqual([]);
    });

    it('retires an entity and all its outbox operations atomically', async () => {
        const repository = createRepository();
        await repository.create('account-1', [
            { entityType: 'column', id: 'column-1', fields: { collectionId: 'collection-1', label: 'Name' } },
            { entityType: 'column', id: 'column-2', fields: { collectionId: 'collection-1', label: 'Year' } },
        ]);
        await repository.apply('account-1', {
            patches: [{ entityType: 'column', id: 'column-1', field: 'label', value: 'Title' }],
        });
        await repository.retireEntity('account-1', 'column', 'column-1');

        expect(await repository.getLive('account-1', 'column', 'column-1')).toBeNull();
        expect(await repository.getLive('account-1', 'column', 'column-2')).not.toBeNull();
        const outbox = await repository.listOutbox('account-1');
        expect(outbox.map((operation) => operation.entityId)).toEqual(['column-2']);
    });

    it('aborts a retirement without partial changes when the transaction fails', async () => {
        const repository = createRepository();
        await repository.create('account-1', [
            { entityType: 'column', id: 'column-1', fields: { collectionId: 'collection-1', label: 'Name' } },
        ]);
        await repository.apply('account-1', {
            patches: [{ entityType: 'column', id: 'column-1', field: 'label', value: 'Title' }],
        });
        const outboxBefore = await repository.listOutbox('account-1');

        const originalDelete = IDBObjectStore.prototype.delete;
        let deleteCount = 0;
        const deleteSpy = vi.spyOn(IDBObjectStore.prototype, 'delete').mockImplementation(function (
            this: IDBObjectStore,
            key: IDBValidKey | IDBKeyRange,
        ) {
            deleteCount++;
            if (deleteCount === 2) throw new Error('Simulated retire failure');
            return originalDelete.call(this, key);
        });

        try {
            await expect(repository.retireEntity('account-1', 'column', 'column-1'))
                .rejects.toThrow('Simulated retire failure');
        } finally {
            deleteSpy.mockRestore();
        }

        expect(deleteCount).toBe(2);
        expect(await repository.getLive('account-1', 'column', 'column-1')).not.toBeNull();
        expect(await repository.listOutbox('account-1')).toEqual(outboxBefore);
    });

    it('aborts a markOperationSubmitted without changing the operation when the write fails', async () => {
        const repository = createRepository();
        await repository.create('account-1', [
            { entityType: 'collection', id: 'collection-1', fields: { name: 'Vinyls' } },
        ]);
        const [operation] = await repository.listOutbox('account-1');
        await repository.markOperationFailed('account-1', operation.key);
        const before = (await repository.listOutbox('account-1'))[0];

        const putSpy = vi.spyOn(IDBObjectStore.prototype, 'put').mockImplementation(() => {
            throw new Error('Simulated mark failure');
        });
        try {
            await expect(repository.markOperationSubmitted('account-1', operation.key))
                .rejects.toThrow('Simulated mark failure');
        } finally {
            putSpy.mockRestore();
        }

        const [after] = await repository.listOutbox('account-1');
        expect(after).toEqual(before);
        expect(after).toMatchObject({ submitted: false, failed: true });
    });

    it('aborts a markOperationFailed without changing the operation when the write fails', async () => {
        const repository = createRepository();
        await repository.create('account-1', [
            { entityType: 'collection', id: 'collection-1', fields: { name: 'Vinyls' } },
        ]);
        const [operation] = await repository.listOutbox('account-1');
        await repository.markOperationSubmitted('account-1', operation.key);
        const before = (await repository.listOutbox('account-1'))[0];

        const putSpy = vi.spyOn(IDBObjectStore.prototype, 'put').mockImplementation(() => {
            throw new Error('Simulated mark failure');
        });
        try {
            await expect(repository.markOperationFailed('account-1', operation.key))
                .rejects.toThrow('Simulated mark failure');
        } finally {
            putSpy.mockRestore();
        }

        const [after] = await repository.listOutbox('account-1');
        expect(after).toEqual(before);
        expect(after).toMatchObject({ submitted: true, failed: false });
    });

    it('aborts a create acknowledgment without partial changes when the write fails', async () => {
        const repository = createRepository();
        await repository.create('account-1', [
            { entityType: 'collection', id: 'collection-1', fields: { name: 'Local' } },
        ]);
        await repository.apply('account-1', {
            patches: [{
                entityType: 'collection',
                id: 'collection-1',
                field: 'description',
                value: 'Local desc',
            }],
        });
        const outboxBefore = await repository.listOutbox('account-1');

        const putSpy = vi.spyOn(IDBObjectStore.prototype, 'put').mockImplementation(() => {
            throw new Error('Simulated acknowledge failure');
        });
        try {
            await expect(repository.acknowledgeCreate('account-1', 'collection', 'collection-1', {
                status: 'created',
                entityType: 'collection',
                entityId: 'collection-1',
                serverRevision: 3,
                fields: { name: 'Server', description: 'Server desc' },
            })).rejects.toThrow('Simulated acknowledge failure');
        } finally {
            putSpy.mockRestore();
        }

        const record = await repository.getLive('account-1', 'collection', 'collection-1');
        expect(record).toMatchObject({
            serverRevision: null,
            fields: { name: 'Local', description: 'Local desc' },
        });
        expect(await repository.listOutbox('account-1')).toEqual(outboxBefore);
    });

    it('resolves an empty apply without opening a transaction', async () => {
        const repository = createRepository();
        const transactionSpy = vi.spyOn(IDBDatabase.prototype, 'transaction');

        try {
            await expect(repository.apply('guest', {})).resolves.toBeUndefined();
            await expect(repository.apply('guest', {
                creates: [],
                patches: [],
                deletes: [],
            })).resolves.toBeUndefined();
        } finally {
            transactionSpy.mockRestore();
        }

        expect(transactionSpy).not.toHaveBeenCalled();
    });

    it('rejects and leaves the operation unchanged when the transaction aborts asynchronously', async () => {
        const repository = createRepository();
        await repository.create('account-1', [
            { entityType: 'collection', id: 'collection-1', fields: { name: 'Vinyls' } },
        ]);
        const [operation] = await repository.listOutbox('account-1');

        const putSpy = vi.spyOn(IDBObjectStore.prototype, 'put').mockImplementation(function (
            this: IDBObjectStore,
        ) {
            this.transaction?.abort();
            return undefined as unknown as IDBRequest<IDBValidKey>;
        });
        try {
            await expect(repository.markOperationFailed('account-1', operation.key))
                .rejects.toThrow();
        } finally {
            putSpy.mockRestore();
        }

        const [after] = await repository.listOutbox('account-1');
        expect(after).toMatchObject({ submitted: false, failed: false });
    });

    it('assigns a fresh operation id when a patch is queued and whenever it coalesces', async () => {
        const repository = createRepository();
        await repository.create('account-1', [
            { entityType: 'collection', id: 'collection-1', fields: { name: 'Vinyls' } },
        ]);

        await repository.apply('account-1', {
            patches: [{ entityType: 'collection', id: 'collection-1', field: 'name', value: 'A' }],
        });
        const first = (await repository.listOutbox('account-1'))
            .find((operation) => operation.kind === 'patch')!;
        expect(first.operationId).toEqual(expect.any(String));

        await repository.apply('account-1', {
            patches: [{ entityType: 'collection', id: 'collection-1', field: 'name', value: 'B' }],
        });
        const second = (await repository.listOutbox('account-1'))
            .find((operation) => operation.kind === 'patch')!;
        expect(second.version).toBe(2);
        expect(second.operationId).toEqual(expect.any(String));
        expect(second.operationId).not.toBe(first.operationId);
    });

    it('preserves the existing delete operation when a delete is queued again', async () => {
        const databaseName = `mycollections-sync-test-${crypto.randomUUID()}`;
        const repository = new SyncRepository(databaseName);
        await repository.create('account-1', [
            {
                entityType: 'entry',
                id: 'entry-1',
                fields: { collectionId: 'collection-1', createdAt },
            },
        ]);
        const createOperation = (await repository.listOutbox('account-1'))[0];
        await putRaw(databaseName, 'outbox', { ...createOperation, submitted: true });

        await repository.apply('account-1', {
            deletes: [{ entityType: 'entry', id: 'entry-1' }],
        });
        const firstDelete = (await repository.listOutbox('account-1'))
            .find((operation) => operation.kind === 'delete')!;
        await putRaw(databaseName, 'outbox', {
            ...firstDelete,
            submitted: true,
            failed: true,
            createdAt: 123,
        });

        await repository.apply('account-1', {
            deletes: [{ entityType: 'entry', id: 'entry-1' }],
        });

        const deleteOperations = (await repository.listOutbox('account-1'))
            .filter((operation) => operation.kind === 'delete');
        expect(deleteOperations).toHaveLength(1);
        expect(deleteOperations[0]).toMatchObject({
            operationId: firstDelete.operationId,
            submitted: true,
            failed: true,
            createdAt: 123,
            version: 1,
        });
    });

    it('returns tombstoned records from getRecord while getLive stays live-only', async () => {
        const databaseName = `mycollections-sync-test-${crypto.randomUUID()}`;
        const repository = new SyncRepository(databaseName);
        await repository.listOutbox('account-1');
        await putRaw<EntityRecord>(databaseName, 'entities', {
            key: JSON.stringify(['account-1', 'collection', 'collection-1']),
            ownerId: 'account-1',
            entityType: 'collection',
            id: 'collection-1',
            serverRevision: 3,
            deletedLocally: true,
            fields: { name: 'Gone' },
        });

        expect(await repository.getLive('account-1', 'collection', 'collection-1')).toBeNull();
        expect(await repository.getRecord('account-1', 'collection', 'collection-1'))
            .toMatchObject({ id: 'collection-1', deletedLocally: true, serverRevision: 3 });
        expect(await repository.getRecord('account-1', 'collection', 'missing')).toBeNull();
        expect(await repository.getRecord('other-owner', 'collection', 'collection-1')).toBeNull();
    });

    it('retires one outbox operation without touching the entity or other operations', async () => {
        const repository = createRepository();
        await repository.create('account-1', [
            { entityType: 'collection', id: 'collection-1', fields: { name: 'Vinyls' } },
        ]);
        await repository.apply('account-1', {
            patches: [
                { entityType: 'collection', id: 'collection-1', field: 'name', value: 'Records' },
                { entityType: 'collection', id: 'collection-1', field: 'description', value: 'Desc' },
            ],
        });
        const patch = (await repository.listOutbox('account-1'))
            .find((operation) => operation.kind === 'patch' && operation.field === 'name')!;

        await repository.retireOperation('other-owner', patch.key);
        expect((await repository.listOutbox('account-1')).some((operation) => operation.key === patch.key))
            .toBe(true);

        await repository.retireOperation('account-1', patch.key);

        const outbox = await repository.listOutbox('account-1');
        expect(outbox.some((operation) => operation.key === patch.key)).toBe(false);
        expect(outbox.map((operation) => operation.field ?? operation.kind).sort())
            .toEqual(['create', 'description']);
        expect(await repository.getLive('account-1', 'collection', 'collection-1')).not.toBeNull();
    });

    it('acknowledges a patch, removes its version, merges fields, and preserves pending patch fields', async () => {
        const repository = createRepository();
        await repository.create('account-1', [
            {
                entityType: 'collection',
                id: 'collection-1',
                fields: { name: 'Local', description: 'Local desc', visibility: 'private' },
            },
        ]);
        await repository.apply('account-1', {
            patches: [
                { entityType: 'collection', id: 'collection-1', field: 'name', value: 'Edited name' },
                { entityType: 'collection', id: 'collection-1', field: 'description', value: 'Edited desc' },
            ],
        });
        const namePatch = (await repository.listOutbox('account-1'))
            .find((operation) => operation.field === 'name')!;
        await repository.acknowledgeCreate('account-1', 'collection', 'collection-1', {
            status: 'created',
            entityType: 'collection',
            entityId: 'collection-1',
            serverRevision: 2,
            fields: { name: 'Local', description: 'Local desc', visibility: 'private' },
        });

        await repository.acknowledgePatch(
            'account-1',
            'collection',
            'collection-1',
            'name',
            namePatch.version,
            {
                status: 'patched',
                entityType: 'collection',
                entityId: 'collection-1',
                serverRevision: 5,
                fields: {
                    name: 'Server name',
                    description: 'Server desc',
                    visibility: 'public',
                },
            },
        );

        const updated = await repository.getLive('account-1', 'collection', 'collection-1');
        expect(updated?.serverRevision).toBe(5);
        expect(updated?.fields).toEqual({
            name: 'Server name',
            description: 'Edited desc',
            visibility: 'public',
        });
        const outbox = await repository.listOutbox('account-1');
        expect(outbox.some((operation) => operation.field === 'name')).toBe(false);
        expect(outbox.some((operation) => operation.field === 'description')).toBe(true);
    });

    it('keeps a newer coalesced patch version when an older acknowledgement arrives', async () => {
        const repository = createRepository();
        await repository.create('account-1', [
            { entityType: 'collection', id: 'collection-1', fields: { name: 'Local' } },
        ]);
        await repository.apply('account-1', {
            patches: [{ entityType: 'collection', id: 'collection-1', field: 'name', value: 'V1' }],
        });
        await repository.acknowledgeCreate('account-1', 'collection', 'collection-1', {
            status: 'created',
            entityType: 'collection',
            entityId: 'collection-1',
            serverRevision: 1,
            fields: { name: 'Local' },
        });
        await repository.apply('account-1', {
            patches: [{ entityType: 'collection', id: 'collection-1', field: 'name', value: 'V2' }],
        });

        await repository.acknowledgePatch('account-1', 'collection', 'collection-1', 'name', 1, {
            status: 'patched',
            entityType: 'collection',
            entityId: 'collection-1',
            serverRevision: 2,
            fields: { name: 'Server V1' },
        });

        const outbox = await repository.listOutbox('account-1');
        const patch = outbox.find((operation) => operation.kind === 'patch')!;
        expect(patch).toMatchObject({ field: 'name', value: 'V2', version: 2 });
        const record = await repository.getLive('account-1', 'collection', 'collection-1');
        expect(record?.serverRevision).toBe(2);
        expect(record?.fields['name']).toBe('V2');
    });

    it('aborts a patch acknowledgment without partial changes when the write fails', async () => {
        const repository = createRepository();
        await repository.create('account-1', [
            { entityType: 'collection', id: 'collection-1', fields: { name: 'Local' } },
        ]);
        await repository.apply('account-1', {
            patches: [{ entityType: 'collection', id: 'collection-1', field: 'name', value: 'Edited' }],
        });
        const outboxBefore = await repository.listOutbox('account-1');

        const putSpy = vi.spyOn(IDBObjectStore.prototype, 'put').mockImplementation(() => {
            throw new Error('Simulated patch acknowledge failure');
        });
        try {
            await expect(repository.acknowledgePatch(
                'account-1',
                'collection',
                'collection-1',
                'name',
                1,
                {
                    status: 'patched',
                    entityType: 'collection',
                    entityId: 'collection-1',
                    serverRevision: 4,
                    fields: { name: 'Server' },
                },
            )).rejects.toThrow('Simulated patch acknowledge failure');
        } finally {
            putSpy.mockRestore();
        }

        expect(await repository.listOutbox('account-1')).toEqual(outboxBefore);
        const record = await repository.getLive('account-1', 'collection', 'collection-1');
        expect(record).toMatchObject({
            serverRevision: null,
            fields: { name: 'Edited' },
        });
    });

    it('aborts a retireOperation without removing the operation when the write fails', async () => {
        const repository = createRepository();
        await repository.create('account-1', [
            { entityType: 'collection', id: 'collection-1', fields: { name: 'Vinyls' } },
        ]);
        await repository.apply('account-1', {
            patches: [{ entityType: 'collection', id: 'collection-1', field: 'name', value: 'X' }],
        });
        const patch = (await repository.listOutbox('account-1'))
            .find((operation) => operation.kind === 'patch')!;
        const outboxBefore = await repository.listOutbox('account-1');

        const deleteSpy = vi.spyOn(IDBObjectStore.prototype, 'delete').mockImplementation(() => {
            throw new Error('Simulated retire operation failure');
        });
        try {
            await expect(repository.retireOperation('account-1', patch.key))
                .rejects.toThrow('Simulated retire operation failure');
        } finally {
            deleteSpy.mockRestore();
        }

        expect(await repository.listOutbox('account-1')).toEqual(outboxBefore);
    });
});

describe('SyncRepository pull merge', () => {
    function createRepository(): SyncRepository {
        return new SyncRepository(`mycollections-sync-test-${crypto.randomUUID()}`);
    }

    function remoteEntity(
        entityType: SyncRemoteEntity['entityType'],
        entityId: string,
        fields: Record<string, unknown> | null,
        serverRevision: number,
        deletedAt: string | null = null,
    ): SyncRemoteEntity {
        return { entityType, entityId, serverRevision, deletedAt, fields };
    }

    it('defaults the cursor to 0 and round-trips it per owner and stream', async () => {
        const repository = createRepository();
        expect(await repository.getCursor('account-1', 'bundle')).toBe(0);

        await repository.applyPull('account-1', 'bundle', [], 7, false);
        expect(await repository.getCursor('account-1', 'bundle')).toBe(7);
        expect(await repository.getCursor('account-1', 'collection')).toBe(0);
        expect(await repository.getCursor('account-2', 'bundle')).toBe(0);

        await repository.applyPull('account-1', 'bundle', [], 9, false);
        expect(await repository.getCursor('account-1', 'bundle')).toBe(9);
    });

    it('creates local records for remote entities absent locally and advances the cursor', async () => {
        const repository = createRepository();
        const fields = {
            name: 'Vinyls',
            description: null,
            visibility: 'private',
            bundleId: null,
            bundlePosition: null,
            createdAt,
        };

        await repository.applyPull(
            'account-1',
            'collection',
            [remoteEntity('collection', 'collection-1', fields, 4)],
            6,
            false,
        );

        expect(await repository.getLive('account-1', 'collection', 'collection-1'))
            .toMatchObject({
                ownerId: 'account-1',
                entityType: 'collection',
                id: 'collection-1',
                serverRevision: 4,
                deletedLocally: false,
                fields,
            });
        expect(await repository.getCursor('account-1', 'collection')).toBe(6);
        expect(await repository.listOutbox('account-1')).toEqual([]);
    });

    it('merges remote fields without overwriting a pending patch field', async () => {
        const repository = createRepository();
        await repository.create('account-1', [{
            entityType: 'collection',
            id: 'collection-1',
            fields: {
                name: 'Local',
                description: 'Local desc',
                visibility: 'private',
                bundleId: null,
                bundlePosition: null,
                createdAt,
            },
        }]);
        await repository.apply('account-1', {
            patches: [{
                entityType: 'collection',
                id: 'collection-1',
                field: 'name',
                value: 'Local edit',
            }],
        });
        const outboxBefore = await repository.listOutbox('account-1');

        await repository.applyPull('account-1', 'collection', [remoteEntity(
            'collection',
            'collection-1',
            {
                name: 'Remote',
                description: 'Remote desc',
                visibility: 'public',
                bundleId: null,
                bundlePosition: null,
                createdAt,
            },
            3,
        )], 5, false);

        const record = await repository.getLive('account-1', 'collection', 'collection-1');
        expect(record?.fields).toEqual({
            name: 'Local edit',
            description: 'Remote desc',
            visibility: 'public',
            bundleId: null,
            bundlePosition: null,
            createdAt,
        });
        expect(record?.serverRevision).toBe(3);
        expect(await repository.listOutbox('account-1')).toEqual(outboxBefore);
        expect(await repository.getCursor('account-1', 'collection')).toBe(5);
    });

    it('keeps a local record whose revision is newer than the remote row', async () => {
        const repository = createRepository();
        await repository.applyPull(
            'account-1',
            'bundle',
            [remoteEntity('bundle', 'bundle-1', { name: 'Newer' }, 6)],
            6,
            false,
        );

        await repository.applyPull(
            'account-1',
            'bundle',
            [remoteEntity('bundle', 'bundle-1', { name: 'Older' }, 4)],
            8,
            false,
        );

        expect(await repository.getLive('account-1', 'bundle', 'bundle-1'))
            .toMatchObject({ serverRevision: 6, fields: { name: 'Newer' } });
        expect(await repository.getCursor('account-1', 'bundle')).toBe(8);
    });

    it('does not resurrect a local pending delete when a remote live row arrives', async () => {
        const repository = createRepository();
        await repository.create('account-1', [
            { entityType: 'bundle', id: 'bundle-1', fields: { name: 'Local' } },
        ]);
        await repository.acknowledgeCreate('account-1', 'bundle', 'bundle-1', {
            status: 'created',
            entityType: 'bundle',
            entityId: 'bundle-1',
            serverRevision: 1,
            fields: { name: 'Local' },
        });
        await repository.apply('account-1', {
            deletes: [{ entityType: 'bundle', id: 'bundle-1' }],
        });

        await repository.applyPull(
            'account-1',
            'bundle',
            [remoteEntity('bundle', 'bundle-1', { name: 'Remote' }, 2)],
            2,
            false,
        );

        expect(await repository.getLive('account-1', 'bundle', 'bundle-1')).toBeNull();
        expect(await repository.getRecord('account-1', 'bundle', 'bundle-1')).toMatchObject({
            deletedLocally: true,
            serverRevision: 1,
            fields: { name: 'Local' },
        });
        const outbox = await repository.listOutbox('account-1');
        expect(outbox.map((operation) => operation.kind)).toEqual(['delete']);
    });

    it('removes a local entity and every pending operation when a remote tombstone arrives', async () => {
        const repository = createRepository();
        await repository.create('account-1', [{
            entityType: 'collection',
            id: 'collection-1',
            fields: { name: 'Local', description: 'D' },
        }]);
        await repository.apply('account-1', {
            patches: [
                { entityType: 'collection', id: 'collection-1', field: 'name', value: 'Edited' },
                {
                    entityType: 'collection',
                    id: 'collection-1',
                    field: 'description',
                    value: 'Edited D',
                },
            ],
        });

        await repository.applyPull(
            'account-1',
            'collection',
            [remoteEntity(
                'collection',
                'collection-1',
                null,
                5,
                '2026-12-28T10:00:00.000Z',
            )],
            5,
            false,
        );

        expect(await repository.getRecord('account-1', 'collection', 'collection-1')).toBeNull();
        expect(await repository.listOutbox('account-1')).toEqual([]);
        expect(await repository.getCursor('account-1', 'collection')).toBe(5);

        await repository.applyPull(
            'account-1',
            'collection',
            [remoteEntity(
                'collection',
                'unknown-collection',
                null,
                6,
                '2026-12-28T10:00:00.000Z',
            )],
            6,
            false,
        );
        expect(await repository.getCursor('account-1', 'collection')).toBe(6);
    });

    it('reconciles a snapshot by removing absent acknowledged records while keeping pending writes', async () => {
        const repository = createRepository();
        await repository.applyPull('account-1', 'collection', [
            remoteEntity('collection', 'stale', { name: 'Stale' }, 2),
            remoteEntity('collection', 'kept', { name: 'Kept' }, 2),
        ], 2, false);
        await repository.apply('account-1', {
            patches: [{ entityType: 'collection', id: 'stale', field: 'name', value: 'Stale edit' }],
        });
        await repository.create('account-1', [{
            entityType: 'collection',
            id: 'pending-create',
            fields: { name: 'Pending' },
        }]);
        await repository.create('account-1', [{
            entityType: 'collection',
            id: 'pending-delete',
            fields: { name: 'To delete' },
        }]);
        await repository.acknowledgeCreate('account-1', 'collection', 'pending-delete', {
            status: 'created',
            entityType: 'collection',
            entityId: 'pending-delete',
            serverRevision: 2,
            fields: { name: 'To delete' },
        });
        await repository.apply('account-1', {
            deletes: [{ entityType: 'collection', id: 'pending-delete' }],
        });

        await repository.applyPull(
            'account-1',
            'collection',
            [remoteEntity('collection', 'kept', { name: 'Kept' }, 4)],
            4,
            true,
        );

        expect(await repository.getRecord('account-1', 'collection', 'stale')).toBeNull();
        expect(await repository.getRecord('account-1', 'collection', 'pending-create')).not.toBeNull();
        expect(await repository.getRecord('account-1', 'collection', 'pending-delete'))
            .toMatchObject({ deletedLocally: true });
        expect(await repository.getLive('account-1', 'collection', 'kept'))
            .toMatchObject({ serverRevision: 4, fields: { name: 'Kept' } });
        expect(await repository.getCursor('account-1', 'collection')).toBe(4);

        const outbox = await repository.listOutbox('account-1');
        expect(outbox.some((operation) => operation.entityId === 'stale')).toBe(false);
        expect(outbox.some((operation) =>
            operation.entityId === 'pending-create' && operation.kind === 'create')).toBe(true);
        expect(outbox.some((operation) =>
            operation.entityId === 'pending-delete' && operation.kind === 'delete')).toBe(true);
    });

    it('aborts a pull merge without partial changes when the transaction fails', async () => {
        const repository = createRepository();
        await repository.applyPull(
            'account-1',
            'bundle',
            [remoteEntity('bundle', 'bundle-1', { name: 'Kept' }, 2)],
            2,
            false,
        );
        const outboxBefore = await repository.listOutbox('account-1');

        const originalPut = IDBObjectStore.prototype.put;
        let putCount = 0;
        const putSpy = vi.spyOn(IDBObjectStore.prototype, 'put').mockImplementation(function (
            this: IDBObjectStore,
            value: unknown,
            key?: IDBValidKey,
        ) {
            putCount++;
            if (putCount === 2) throw new Error('Simulated pull merge failure');
            return key === undefined
                ? originalPut.call(this, value as never)
                : originalPut.call(this, value as never, key);
        });
        try {
            await expect(repository.applyPull(
                'account-1',
                'bundle',
                [remoteEntity('bundle', 'bundle-2', { name: 'New' }, 3)],
                3,
                false,
            )).rejects.toThrow('Simulated pull merge failure');
        } finally {
            putSpy.mockRestore();
        }

        expect(putCount).toBe(2);
        expect(await repository.getRecord('account-1', 'bundle', 'bundle-2')).toBeNull();
        expect(await repository.getCursor('account-1', 'bundle')).toBe(2);
        expect(await repository.listOutbox('account-1')).toEqual(outboxBefore);
    });

    it('caches app limits in the limits store on the upgraded database', async () => {
        const databaseName = `mycollections-sync-test-${crypto.randomUUID()}`;
        const repository = new SyncRepository(databaseName);
        expect(await repository.readAppLimits()).toBeNull();

        const firstRows = [
            { key: 'max_entries_per_collection', value: 10000 },
            { key: 'max_columns_per_collection', value: 10 },
        ];
        await repository.saveAppLimits(firstRows);
        expect(await repository.readAppLimits()).toEqual(firstRows);

        const secondRows = [{ key: 'max_bundles_per_user', value: 4 }];
        await repository.saveAppLimits(secondRows);
        expect(await repository.readAppLimits()).toEqual(secondRows);

        const database = await openRawDatabase(databaseName);
        try {
            expect(database.version).toBe(2);
            expect(database.objectStoreNames.contains('limits')).toBe(true);
        } finally {
            database.close();
        }
    });
});
