import 'fake-indexeddb/auto';

import { TestBed } from '@angular/core/testing';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';

import { Collection, Column, CreateCollectionResult } from '../models/library.model';
import { cellValueId } from '../utils/cell-id.utils';
import { LibraryService } from './library.service';
import { GUEST_OWNER_ID } from './owner-scope.service';
import { EntityRecord, OutboxOperation, SYNC_DATABASE_NAME, SyncRepository } from './sync-repository';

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

async function createValidCollection(
    library: LibraryService,
    name: string,
): Promise<Extract<CreateCollectionResult, { status: 'created' }>> {
    const result = await library.createCollection({ name });
    expect(result.status).toBe('created');
    return result as Extract<CreateCollectionResult, { status: 'created' }>;
}

interface TypedColumns {
    name: Column;
    count: Column;
    price: Column;
    made: Column;
    condition: Column;
    favourite: Column;
    empty: Column;
}

async function setupTypedCollection(
    repository: SyncRepository,
    library: LibraryService,
): Promise<{ collectionId: string; columns: TypedColumns }> {
    const created = await createValidCollection(library, 'Vinyls');
    const collectionId = created.collection.id;
    const initial = await library.getCollection(collectionId);
    const name = initial!.columns[0];
    await repository.create(GUEST_OWNER_ID, [
        {
            entityType: 'column',
            id: 'column-count',
            fields: {
                collectionId, label: 'Count', dataType: 'number', position: 2,
                enumValues: null, createdAt: '2026-12-27T10:00:00.000Z',
            },
        },
        {
            entityType: 'column',
            id: 'column-price',
            fields: {
                collectionId, label: 'Price', dataType: 'decimal', position: 3,
                enumValues: null, createdAt: '2026-12-27T10:00:00.000Z',
            },
        },
        {
            entityType: 'column',
            id: 'column-made',
            fields: {
                collectionId, label: 'Made', dataType: 'date', position: 4,
                enumValues: null, createdAt: '2026-12-27T10:00:00.000Z',
            },
        },
        {
            entityType: 'column',
            id: 'column-condition',
            fields: {
                collectionId, label: 'Condition', dataType: 'enum', position: 5,
                enumValues: [{ id: 'm', label: 'M' }, { id: 'vg', label: 'VG' }],
                createdAt: '2026-12-27T10:00:00.000Z',
            },
        },
        {
            entityType: 'column',
            id: 'column-favourite',
            fields: {
                collectionId, label: 'Favourite', dataType: 'bool', position: 6,
                enumValues: null, createdAt: '2026-12-27T10:00:00.000Z',
            },
        },
        {
            entityType: 'column',
            id: 'column-empty',
            fields: {
                collectionId, label: 'Empty', dataType: 'text', position: 7,
                enumValues: null, createdAt: '2026-12-27T10:00:00.000Z',
            },
        },
    ]);
    const details = await library.getCollection(collectionId);
    const byId = new Map(details!.columns.map((column) => [column.id, column]));
    return {
        collectionId,
        columns: {
            name,
            count: byId.get('column-count')!,
            price: byId.get('column-price')!,
            made: byId.get('column-made')!,
            condition: byId.get('column-condition')!,
            favourite: byId.get('column-favourite')!,
            empty: byId.get('column-empty')!,
        },
    };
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

    it('creates an entry with deterministic cell ids and create ops for non-empty cells only', async () => {
        const { repository, library } = configureLibrary();
        const created = await createValidCollection(library, 'Vinyls');
        const details = await library.getCollection(created.collection.id);
        const nameColumn = details!.columns[0];

        const result = await library.createEntry(created.collection.id, {
            [nameColumn.id]: '  Dark Side  ',
            'unknown-column': 'ignored',
        });
        expect(result.status).toBe('created');
        if (result.status !== 'created') return;

        expect(result.row.entry).toMatchObject({
            collectionId: created.collection.id,
            createdAt: '2026-12-27T10:00:00.000Z',
        });
        expect(result.row.values).toEqual({ [nameColumn.id]: 'Dark Side' });
        const entryId = result.row.entry.id;

        const entries = await repository.readLive(GUEST_OWNER_ID, 'entry');
        expect(entries).toHaveLength(1);
        expect(entries[0]).toMatchObject({
            id: entryId,
            deletedLocally: false,
            fields: { collectionId: created.collection.id, createdAt: '2026-12-27T10:00:00.000Z' },
        });

        const cellId = cellValueId(entryId, nameColumn.id);
        const cells = await repository.readLive(GUEST_OWNER_ID, 'entry_value');
        expect(cells).toHaveLength(1);
        expect(cells[0]).toMatchObject({
            id: cellId,
            deletedLocally: false,
            fields: {
                collectionId: created.collection.id,
                entryId,
                columnId: nameColumn.id,
                value: 'Dark Side',
            },
        });

        const outbox = await repository.listOutbox(GUEST_OWNER_ID);
        const entryOperation = outbox.find((operation) =>
            operation.entityType === 'entry' && operation.entityId === entryId,
        )!;
        expect(entryOperation).toMatchObject({ kind: 'create', submitted: false });
        expect(entryOperation.createFields).toEqual({
            collectionId: created.collection.id,
            createdAt: '2026-12-27T10:00:00.000Z',
        });
        const cellOperation = outbox.find((operation) => operation.entityType === 'entry_value')!;
        expect(cellOperation).toMatchObject({
            entityId: cellId,
            kind: 'create',
            submitted: false,
        });
        expect(cellOperation.createFields).toEqual(cells[0].fields);
        expect(outbox.filter((operation) =>
            operation.entityType === 'entry' || operation.entityType === 'entry_value',
        )).toHaveLength(2);
    });

    it('refuses an empty entry, ignores unknown columns, and returns collection-not-found', async () => {
        const { repository, library } = configureLibrary();
        const created = await createValidCollection(library, 'Vinyls');
        const details = await library.getCollection(created.collection.id);
        const nameColumn = details!.columns[0];
        const outboxBefore = await repository.listOutbox(GUEST_OWNER_ID);

        expect(await library.createEntry(created.collection.id, {})).toEqual({ status: 'empty' });
        expect(await library.createEntry(created.collection.id, { [nameColumn.id]: '   ' }))
            .toEqual({ status: 'empty' });
        expect(await library.createEntry(created.collection.id, { 'unknown-column': 'x' }))
            .toEqual({ status: 'empty' });
        expect(await repository.readLive(GUEST_OWNER_ID, 'entry')).toEqual([]);
        expect(await repository.readLive(GUEST_OWNER_ID, 'entry_value')).toEqual([]);
        expect(await repository.listOutbox(GUEST_OWNER_ID)).toEqual(outboxBefore);

        expect(await library.createEntry('missing', { [nameColumn.id]: 'x' }))
            .toEqual({ status: 'collection-not-found' });
    });

    it('lists entries in creation order with sparse values scoped to live records', async () => {
        const { databaseName, repository, library } = configureLibrary();
        const created = await createValidCollection(library, 'Vinyls');
        const collectionId = created.collection.id;
        const initial = await library.getCollection(collectionId);
        const nameColumn = initial!.columns[0];
        await repository.create(GUEST_OWNER_ID, [
            {
                entityType: 'column',
                id: 'column-artist',
                fields: {
                    collectionId, label: 'Artist', dataType: 'text', position: 2,
                    enumValues: null, createdAt: '2026-12-27T10:00:00.000Z',
                },
            },
        ]);
        await repository.create(GUEST_OWNER_ID, [
            {
                entityType: 'entry',
                id: 'entry-late',
                fields: { collectionId, createdAt: '2026-12-27T10:02:00.000Z' },
            },
            {
                entityType: 'entry',
                id: 'entry-early-b',
                fields: { collectionId, createdAt: '2026-12-27T10:00:00.000Z' },
            },
            {
                entityType: 'entry',
                id: 'entry-early-a',
                fields: { collectionId, createdAt: '2026-12-27T10:00:00.000Z' },
            },
            {
                entityType: 'entry',
                id: 'entry-other',
                fields: { collectionId: 'other-collection', createdAt: '2026-12-27T09:00:00.000Z' },
            },
            {
                entityType: 'entry_value',
                id: 'cell-1',
                fields: {
                    collectionId, entryId: 'entry-early-b', columnId: nameColumn.id,
                    value: '  Early B  ',
                },
            },
            {
                entityType: 'entry_value',
                id: 'cell-2',
                fields: {
                    collectionId, entryId: 'entry-early-b', columnId: 'column-artist',
                    value: 'Artist',
                },
            },
            {
                entityType: 'entry_value',
                id: 'cell-3',
                fields: {
                    collectionId, entryId: 'entry-late', columnId: nameColumn.id, value: 'Late',
                },
            },
            {
                entityType: 'entry_value',
                id: 'cell-orphan',
                fields: {
                    collectionId, entryId: 'missing-entry', columnId: nameColumn.id, value: 'Orphan',
                },
            },
            {
                entityType: 'entry_value',
                id: 'cell-missing-column',
                fields: {
                    collectionId, entryId: 'entry-late', columnId: 'missing-column', value: 'Gone',
                },
            },
            {
                entityType: 'entry_value',
                id: 'cell-cleared',
                fields: {
                    collectionId, entryId: 'entry-late', columnId: 'column-artist', value: null,
                },
            },
        ]);
        await putRaw<EntityRecord>(databaseName, 'entities', {
            key: JSON.stringify([GUEST_OWNER_ID, 'entry', 'entry-deleted']),
            ownerId: GUEST_OWNER_ID,
            entityType: 'entry',
            id: 'entry-deleted',
            serverRevision: null,
            deletedLocally: true,
            fields: { collectionId, createdAt: '2026-12-27T09:30:00.000Z' },
        });
        await repository.create('other-owner', [{
            entityType: 'entry',
            id: 'entry-foreign',
            fields: { collectionId, createdAt: '2026-12-27T08:00:00.000Z' },
        }]);

        const rows = await library.listEntries(collectionId);
        expect(rows.map((row) => row.entry.id))
            .toEqual(['entry-early-a', 'entry-early-b', 'entry-late']);
        expect(rows[0].values).toEqual({});
        expect(rows[1].values).toEqual({
            [nameColumn.id]: 'Early B',
            'column-artist': 'Artist',
        });
        expect(rows[2].values).toEqual({ [nameColumn.id]: 'Late' });
        expect(await library.listEntries('missing')).toEqual([]);
    });

    it('updateEntry writes only changed cells and clears with null or false', async () => {
        const { repository, library } = configureLibrary();
        const { collectionId, columns } = await setupTypedCollection(repository, library);
        const created = await library.createEntry(collectionId, {
            [columns.name.id]: 'Dark Side',
            [columns.count.id]: 1,
            [columns.price.id]: 9.5,
            [columns.made.id]: '1973-03-01',
            [columns.condition.id]: 'm',
            [columns.favourite.id]: true,
        });
        expect(created.status).toBe('created');
        if (created.status !== 'created') return;
        const entryId = created.row.entry.id;
        const cellId = (columnId: string): string => cellValueId(entryId, columnId);

        const updated = await library.updateEntry(entryId, {
            [columns.name.id]: ' Dark Side ',
            [columns.count.id]: 2,
            [columns.condition.id]: 'vg',
            [columns.empty.id]: 'now',
        });
        expect(updated.status).toBe('saved');
        if (updated.status !== 'saved') return;
        expect(updated.row.values).toEqual({
            [columns.name.id]: 'Dark Side',
            [columns.count.id]: 2,
            [columns.condition.id]: 'vg',
            [columns.empty.id]: 'now',
        });

        const outbox = await repository.listOutbox(GUEST_OWNER_ID);
        const entryValueOps = outbox.filter((operation) => operation.entityType === 'entry_value');
        const patchFor = (columnId: string) => entryValueOps.find((operation) =>
            operation.kind === 'patch'
            && operation.entityId === cellId(columnId)
            && operation.field === 'value',
        );
        expect(patchFor(columns.name.id)).toBeUndefined();
        expect(patchFor(columns.count.id)).toMatchObject({
            value: 2, version: 1, submitted: false, operationId: null,
        });
        expect(patchFor(columns.price.id)).toMatchObject({ value: null });
        expect(patchFor(columns.made.id)).toMatchObject({ value: null });
        expect(patchFor(columns.condition.id)).toMatchObject({ value: 'vg' });
        expect(patchFor(columns.favourite.id)).toMatchObject({ value: false });

        const newCellId = cellId(columns.empty.id);
        const newCellOperation = entryValueOps.find((operation) =>
            operation.kind === 'create' && operation.entityId === newCellId,
        )!;
        expect(newCellOperation).toBeTruthy();
        expect(newCellOperation.createFields).toEqual({
            collectionId,
            entryId,
            columnId: columns.empty.id,
            value: 'now',
        });

        expect((await repository.getLive(GUEST_OWNER_ID, 'entry_value', cellId(columns.price.id)))
            ?.fields['value']).toBeNull();
        expect((await repository.getLive(GUEST_OWNER_ID, 'entry_value', cellId(columns.favourite.id)))
            ?.fields['value']).toBe(false);
        expect((await repository.getLive(GUEST_OWNER_ID, 'entry_value', newCellId))
            ?.fields['value']).toBe('now');
        expect((await repository.getLive(GUEST_OWNER_ID, 'entry_value', cellId(columns.name.id)))
            ?.fields['value']).toBe('Dark Side');
    });

    it('writes nothing for a no-op or empty update and returns not-found for missing entries', async () => {
        const { databaseName, repository, library } = configureLibrary();
        const { collectionId, columns } = await setupTypedCollection(repository, library);
        const created = await library.createEntry(collectionId, { [columns.name.id]: 'Dark Side' });
        expect(created.status).toBe('created');
        if (created.status !== 'created') return;
        const entryId = created.row.entry.id;
        const outboxBefore = await repository.listOutbox(GUEST_OWNER_ID);

        const noOp = await library.updateEntry(entryId, { [columns.name.id]: 'Dark Side' });
        expect(noOp.status).toBe('saved');
        expect(await repository.listOutbox(GUEST_OWNER_ID)).toEqual(outboxBefore);

        expect(await library.updateEntry(entryId, { [columns.name.id]: '   ' }))
            .toEqual({ status: 'empty' });
        expect(await repository.listOutbox(GUEST_OWNER_ID)).toEqual(outboxBefore);
        expect((await repository.getLive(
            GUEST_OWNER_ID, 'entry_value', cellValueId(entryId, columns.name.id),
        ))?.fields['value']).toBe('Dark Side');

        expect(await library.updateEntry('missing', { [columns.name.id]: 'x' }))
            .toEqual({ status: 'not-found' });
        await putRaw<EntityRecord>(databaseName, 'entities', {
            key: JSON.stringify([GUEST_OWNER_ID, 'entry', 'entry-deleted']),
            ownerId: GUEST_OWNER_ID,
            entityType: 'entry',
            id: 'entry-deleted',
            serverRevision: null,
            deletedLocally: true,
            fields: { collectionId, createdAt: '2026-12-27T10:00:00.000Z' },
        });
        expect(await library.updateEntry('entry-deleted', { [columns.name.id]: 'x' }))
            .toEqual({ status: 'not-found' });
    });

    it('cancels an unsubmitted create entry and its cells on delete', async () => {
        const { repository, library } = configureLibrary();
        const created = await createValidCollection(library, 'Vinyls');
        const details = await library.getCollection(created.collection.id);
        const nameColumn = details!.columns[0];
        const entryResult = await library.createEntry(created.collection.id, {
            [nameColumn.id]: 'Dark Side',
        });
        if (entryResult.status !== 'created') throw new Error('expected created entry');
        const entryId = entryResult.row.entry.id;

        expect(await library.deleteEntry(entryId)).toEqual({ status: 'deleted' });
        expect(await repository.readLive(GUEST_OWNER_ID, 'entry')).toEqual([]);
        expect(await repository.readLive(GUEST_OWNER_ID, 'entry_value')).toEqual([]);
        const outbox = await repository.listOutbox(GUEST_OWNER_ID);
        expect(outbox.filter((operation) =>
            operation.entityType === 'entry' || operation.entityType === 'entry_value',
        )).toEqual([]);
        expect(outbox.filter((operation) =>
            operation.entityType === 'collection' || operation.entityType === 'column',
        )).toHaveLength(2);
        expect(await library.deleteEntry(entryId)).toEqual({ status: 'not-found' });
    });

    it('tombstones an acknowledged entry, removing its cells and patch ops on delete', async () => {
        const { databaseName, repository, library } = configureLibrary();
        const created = await createValidCollection(library, 'Vinyls');
        const details = await library.getCollection(created.collection.id);
        const nameColumn = details!.columns[0];
        const entryResult = await library.createEntry(created.collection.id, {
            [nameColumn.id]: 'Dark Side',
        });
        if (entryResult.status !== 'created') throw new Error('expected created entry');
        const entryId = entryResult.row.entry.id;

        const entryCreate = (await repository.listOutbox(GUEST_OWNER_ID, 'entry'))
            .find((operation) => operation.kind === 'create')!;
        await putRaw<OutboxOperation>(databaseName, 'outbox', {
            ...entryCreate,
            submitted: true,
            operationId: 'ack-1',
        });
        await library.updateEntry(entryId, { [nameColumn.id]: 'Wish' });

        expect(await library.deleteEntry(entryId)).toEqual({ status: 'deleted' });
        const rawEntry = await getRaw<EntityRecord>(
            databaseName, 'entities', JSON.stringify([GUEST_OWNER_ID, 'entry', entryId]),
        );
        expect(rawEntry?.deletedLocally).toBe(true);
        const cellId = cellValueId(entryId, nameColumn.id);
        expect(await getRaw(
            databaseName, 'entities', JSON.stringify([GUEST_OWNER_ID, 'entry_value', cellId]),
        )).toBeUndefined();

        const outbox = await repository.listOutbox(GUEST_OWNER_ID);
        expect(outbox.filter((operation) => operation.entityType === 'entry_value')).toEqual([]);
        const entryOperations = outbox.filter((operation) => operation.entityType === 'entry');
        expect(entryOperations.map((operation) => operation.kind).sort())
            .toEqual(['create', 'delete']);
        expect(entryOperations.find((operation) => operation.kind === 'delete'))
            .toMatchObject({ entityId: entryId, submitted: false });
        expect(entryOperations.find((operation) => operation.kind === 'create'))
            .toMatchObject({ submitted: true, operationId: 'ack-1' });
        expect(await library.listEntries(created.collection.id)).toEqual([]);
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
