import 'fake-indexeddb/auto';

import { TestBed } from '@angular/core/testing';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';

import { Collection, CreateCollectionResult } from '../models/library.model';
import { LibraryService } from './library.service';
import { GUEST_OWNER_ID } from './owner-scope.service';
import { EntityRecord, SYNC_DATABASE_NAME, SyncRepository } from './sync-repository';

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

function configureLibrary(): {
    databaseName: string;
    repository: SyncRepository;
    library: LibraryService;
} {
    const databaseName = `mycollections-library-test-${crypto.randomUUID()}`;
    TestBed.configureTestingModule({
        providers: [{ provide: SYNC_DATABASE_NAME, useValue: databaseName }],
    });
    return {
        databaseName,
        repository: TestBed.inject(SyncRepository),
        library: TestBed.inject(LibraryService),
    };
}

async function createValidCollection(
    library: LibraryService,
    name: string,
): Promise<Extract<CreateCollectionResult, { status: 'created' }>> {
    const result = await library.createCollection({ name });
    expect(result.status).toBe('created');
    return result as Extract<CreateCollectionResult, { status: 'created' }>;
}

describe('LibraryService', () => {
    beforeEach(() => {
        TestBed.resetTestingModule();
        vi.useFakeTimers({ toFake: ['Date'] });
        vi.setSystemTime(new Date('2026-12-27T10:00:00.000Z'));
    });

    afterEach(() => {
        vi.useRealTimers();
        TestBed.resetTestingModule();
    });

    it('creates a collection with its Name text column and two guest-scope create operations', async () => {
        const { repository, library } = configureLibrary();

        const result = await library.createCollection({ name: 'Vinyls', description: 'Records I own' });
        expect(result.status).toBe('created');
        if (result.status !== 'created') return;

        expect(result.collection).toMatchObject({
            name: 'Vinyls',
            description: 'Records I own',
            visibility: 'private',
            bundleId: null,
            bundlePosition: null,
            createdAt: '2026-12-27T10:00:00.000Z',
        });
        expect(result.collection.id).toEqual(expect.any(String));

        const collections = await repository.readLive(GUEST_OWNER_ID, 'collection');
        const columns = await repository.readLive(GUEST_OWNER_ID, 'column');
        expect(collections).toHaveLength(1);
        expect(columns).toHaveLength(1);
        expect(collections[0].fields).toEqual({
            name: 'Vinyls',
            description: 'Records I own',
            visibility: 'private',
            bundleId: null,
            bundlePosition: null,
            createdAt: '2026-12-27T10:00:00.000Z',
        });
        expect(columns[0].fields).toEqual({
            collectionId: result.collection.id,
            label: 'Name',
            dataType: 'text',
            position: 1,
            enumValues: null,
            createdAt: '2026-12-27T10:00:00.000Z',
        });

        const outbox = await repository.listOutbox(GUEST_OWNER_ID);
        expect(outbox).toHaveLength(2);
        expect(outbox.map((operation) => operation.entityType).sort()).toEqual(['collection', 'column']);
        expect(outbox.every((operation) =>
            operation.kind === 'create'
            && operation.ownerId === GUEST_OWNER_ID
            && operation.submitted === false,
        )).toBe(true);
        const collectionOperation = outbox.find((operation) => operation.entityType === 'collection')!;
        const columnOperation = outbox.find((operation) => operation.entityType === 'column')!;
        expect(collectionOperation.createFields).toEqual(collections[0].fields);
        expect(columnOperation.createFields).toEqual(columns[0].fields);
        expect(new Set(outbox.map((operation) => operation.operationId)).size).toBe(2);
    });

    it('trims name and description and maps a blank or missing description to null', async () => {
        const { repository, library } = configureLibrary();

        const first = await library.createCollection({ name: '  Vinyls  ', description: '  Records I own  ' });
        expect(first.status).toBe('created');
        if (first.status !== 'created') return;
        expect(first.collection.name).toBe('Vinyls');
        expect(first.collection.description).toBe('Records I own');

        const second = await library.createCollection({ name: ' Books ', description: '   ' });
        expect(second.status).toBe('created');
        if (second.status !== 'created') return;
        expect(second.collection.name).toBe('Books');
        expect(second.collection.description).toBeNull();

        const third = await library.createCollection({ name: 'Films' });
        expect(third.status).toBe('created');
        if (third.status !== 'created') return;
        expect(third.collection.description).toBeNull();

        const records = await repository.readLive(GUEST_OWNER_ID, 'collection');
        expect(records.find((record) => record.id === second.collection.id)?.fields['name']).toBe('Books');
        expect(records.find((record) => record.id === second.collection.id)?.fields['description']).toBeNull();
    });

    it('returns invalid-name for a blank name and writes nothing', async () => {
        const { repository, library } = configureLibrary();

        expect(await library.createCollection({ name: '' })).toEqual({ status: 'invalid-name' });
        expect(await library.createCollection({ name: '   ', description: 'x' }))
            .toEqual({ status: 'invalid-name' });

        expect(await repository.readLive(GUEST_OWNER_ID, 'collection')).toEqual([]);
        expect(await repository.readLive(GUEST_OWNER_ID, 'column')).toEqual([]);
        expect(await repository.listOutbox(GUEST_OWNER_ID)).toEqual([]);
    });

    it('lists live collections newest first for the active owner with a deterministic id tiebreak', async () => {
        const { databaseName, repository, library } = configureLibrary();

        vi.setSystemTime(new Date('2026-12-27T10:00:00.000Z'));
        const older = await createValidCollection(library, 'Older');
        vi.setSystemTime(new Date('2026-12-27T10:01:00.000Z'));
        const newer = await createValidCollection(library, 'Newer');
        vi.setSystemTime(new Date('2026-12-27T10:02:00.000Z'));
        const tiedA = await createValidCollection(library, 'Tied A');
        const tiedB = await createValidCollection(library, 'Tied B');

        await repository.create('other-owner', [{
            entityType: 'collection',
            id: 'other-collection',
            fields: { name: 'Other', createdAt: '2026-12-27T11:00:00.000Z' },
        }]);
        await putRaw<EntityRecord>(databaseName, 'entities', {
            key: JSON.stringify([GUEST_OWNER_ID, 'collection', 'deleted-collection']),
            ownerId: GUEST_OWNER_ID,
            entityType: 'collection',
            id: 'deleted-collection',
            serverRevision: null,
            deletedLocally: true,
            fields: { name: 'Deleted', createdAt: '2026-12-27T12:00:00.000Z' },
        });

        const collections = await library.listCollections();
        const expectedTiedIds = [tiedA.collection.id, tiedB.collection.id]
            .sort((left, right) => left < right ? -1 : left > right ? 1 : 0);
        expect(collections.map((collection) => collection.id)).toEqual([
            ...expectedTiedIds,
            newer.collection.id,
            older.collection.id,
        ]);
        expect(collections.some((collection) => collection.id === 'other-collection')).toBe(false);
        expect(collections.some((collection) => collection.id === 'deleted-collection')).toBe(false);
    });

    it('returns a collection with ordered columns and null for unknown or deleted ids', async () => {
        const { databaseName, repository, library } = configureLibrary();
        const created = await createValidCollection(library, 'Vinyls');
        const collectionId = created.collection.id;

        await repository.create(GUEST_OWNER_ID, [
            {
                entityType: 'column',
                id: 'column-a',
                fields: {
                    collectionId,
                    label: 'Label A',
                    dataType: 'text',
                    position: 2,
                    enumValues: null,
                    createdAt: '2026-12-27T10:00:30.000Z',
                },
            },
            {
                entityType: 'column',
                id: 'column-b',
                fields: {
                    collectionId,
                    label: 'Artist',
                    dataType: 'text',
                    position: 2,
                    enumValues: null,
                    createdAt: '2026-12-27T10:01:00.000Z',
                },
            },
            {
                entityType: 'column',
                id: 'column-c',
                fields: {
                    collectionId,
                    label: 'Condition',
                    dataType: 'enum',
                    position: 3,
                    enumValues: [{ id: 'm', label: 'M' }, { id: 'nm', label: 'NM' }],
                    createdAt: '2026-12-27T10:02:00.000Z',
                },
            },
            {
                entityType: 'column',
                id: 'column-other',
                fields: {
                    collectionId: 'other-collection',
                    label: 'Other',
                    dataType: 'text',
                    position: 1,
                    enumValues: null,
                    createdAt: '2026-12-27T10:00:00.000Z',
                },
            },
        ]);

        const details = await library.getCollection(collectionId);
        expect(details?.collection).toMatchObject({ id: collectionId, name: 'Vinyls' });
        expect(details?.columns.map((column) => column.label)).toEqual([
            'Name',
            'Label A',
            'Artist',
            'Condition',
        ]);
        const condition = details?.columns.find((column) => column.label === 'Condition');
        expect(condition).toMatchObject({
            dataType: 'enum',
            position: 3,
            enumValues: [{ id: 'm', label: 'M' }, { id: 'nm', label: 'NM' }],
        });

        expect(await library.getCollection('missing')).toBeNull();
        await putRaw<EntityRecord>(databaseName, 'entities', {
            key: JSON.stringify([GUEST_OWNER_ID, 'collection', 'deleted-collection']),
            ownerId: GUEST_OWNER_ID,
            entityType: 'collection',
            id: 'deleted-collection',
            serverRevision: null,
            deletedLocally: true,
            fields: { name: 'Deleted', createdAt: '2026-12-27T10:00:00.000Z' },
        });
        expect(await library.getCollection('deleted-collection')).toBeNull();
    });

    it('maps stored collection records into domain objects', async () => {
        const { library } = configureLibrary();
        const created = await createValidCollection(library, 'Books');
        const list = await library.listCollections();
        const stored: Collection = list.find((collection) => collection.id === created.collection.id)!;
        expect(stored).toEqual(created.collection);
    });
});
