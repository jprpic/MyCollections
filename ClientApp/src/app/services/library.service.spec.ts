import 'fake-indexeddb/auto';

import { signal, WritableSignal } from '@angular/core';
import { TestBed } from '@angular/core/testing';
import type { User } from '@supabase/supabase-js';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';

import { Collection, Column, ColumnCreateDataType, CreateCollectionResult } from '../models/library.model';
import { AppLimitRow } from '../utils/limits.utils';
import { cellValueId } from '../utils/cell-id.utils';
import { AuthService } from './auth.service';
import { LibraryService } from './library.service';
import { APP_LIMITS_SOURCE } from './limits-source';
import { FakeLimitsSource } from './limits-source.fake';
import { LimitsService } from './limits.service';
import { GUEST_OWNER_ID } from './owner-scope.service';
import { SyncEngine } from './sync-engine';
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

function configureLibrary(options?: {
    initialized?: boolean;
    user?: User | null;
    limits?: {
        rows?: AppLimitRow[];
        handler?: () => Promise<AppLimitRow[]> | AppLimitRow[];
    };
}): {
    databaseName: string;
    repository: SyncRepository;
    library: LibraryService;
    limitsService: LimitsService;
    limitsSource: FakeLimitsSource;
    auth: { initialized: WritableSignal<boolean>; user: WritableSignal<User | null> };
    syncEngine: {
        requestSync: ReturnType<typeof vi.fn<(ownerId: string) => Promise<void>>>;
        pull: ReturnType<typeof vi.fn<(ownerId: string) => Promise<void>>>;
        syncVersion: WritableSignal<number>;
    };
} {
    const databaseName = `mycollections-library-test-${crypto.randomUUID()}`;
    const auth = {
        initialized: signal(options?.initialized ?? true),
        user: signal<User | null>(options?.user ?? null),
    };
    const syncEngine = {
        requestSync: vi.fn(async (_ownerId: string): Promise<void> => undefined),
        pull: vi.fn(async (_ownerId: string): Promise<void> => undefined),
        syncVersion: signal(0),
    };
    const limitsSource = new FakeLimitsSource();
    limitsSource.rows = options?.limits?.rows ?? [];
    limitsSource.handler = options?.limits?.handler ?? null;
    TestBed.configureTestingModule({
        providers: [
            { provide: SYNC_DATABASE_NAME, useValue: databaseName },
            { provide: AuthService, useValue: auth },
            { provide: SyncEngine, useValue: syncEngine },
            { provide: APP_LIMITS_SOURCE, useValue: limitsSource },
        ],
    });
    const repository = TestBed.inject(SyncRepository);
    const limitsService = TestBed.inject(LimitsService);
    const library = TestBed.inject(LibraryService);
    return {
        databaseName,
        repository,
        library,
        limitsService,
        limitsSource,
        auth,
        syncEngine,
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
            value: 2, version: 1, submitted: false, operationId: expect.any(String),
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

describe('LibraryService collection and column editing', () => {
    beforeEach(() => {
        TestBed.resetTestingModule();
        vi.useFakeTimers({ toFake: ['Date'] });
        vi.setSystemTime(new Date('2026-12-27T10:00:00.000Z'));
    });

    afterEach(() => {
        vi.useRealTimers();
        TestBed.resetTestingModule();
    });

    async function markSubmitted(databaseName: string, operation: OutboxOperation): Promise<void> {
        await putRaw<OutboxOperation>(databaseName, 'outbox', {
            ...operation,
            submitted: true,
            operationId: 'ack-operation',
        });
    }

    function deletedCollectionRecord(id: string): EntityRecord {
        return {
            key: JSON.stringify([GUEST_OWNER_ID, 'collection', id]),
            ownerId: GUEST_OWNER_ID,
            entityType: 'collection',
            id,
            serverRevision: null,
            deletedLocally: true,
            fields: { name: 'Deleted', createdAt: '2026-12-27T10:00:00.000Z' },
        };
    }

    function deletedColumnRecord(id: string, collectionId: string): EntityRecord {
        return {
            key: JSON.stringify([GUEST_OWNER_ID, 'column', id]),
            ownerId: GUEST_OWNER_ID,
            entityType: 'column',
            id,
            serverRevision: null,
            deletedLocally: true,
            fields: {
                collectionId,
                label: 'Deleted',
                dataType: 'text',
                position: 2,
                enumValues: null,
                createdAt: '2026-12-27T10:00:00.000Z',
            },
        };
    }

    it('updateCollection patches only changed fields, coalesces patches, and skips no-ops', async () => {
        const { repository, library } = configureLibrary();
        const created = await createValidCollection(library, 'Vinyls');
        const collectionId = created.collection.id;

        const first = await library.updateCollection(collectionId, {
            name: '  Records  ',
            description: '  New description  ',
        });
        expect(first.status).toBe('saved');
        if (first.status !== 'saved') return;
        expect(first.collection).toMatchObject({
            id: collectionId,
            name: 'Records',
            description: 'New description',
        });
        expect((await repository.getLive(GUEST_OWNER_ID, 'collection', collectionId))?.fields)
            .toMatchObject({ name: 'Records', description: 'New description' });

        const outboxAfterFirst = await repository.listOutbox(GUEST_OWNER_ID);
        const firstPatches = outboxAfterFirst.filter((operation) =>
            operation.entityType === 'collection' && operation.kind === 'patch',
        );
        expect(firstPatches.map((operation) => `${operation.field}:${String(operation.value)}`).sort())
            .toEqual(['description:New description', 'name:Records']);
        expect(firstPatches.every((operation) => operation.submitted === false)).toBe(true);

        const noop = await library.updateCollection(collectionId, {
            name: 'Records',
            description: 'New description',
        });
        expect(noop.status).toBe('saved');
        expect(await repository.listOutbox(GUEST_OWNER_ID)).toEqual(outboxAfterFirst);

        const cleared = await library.updateCollection(collectionId, {
            name: 'Records',
            description: '   ',
        });
        expect(cleared.status).toBe('saved');
        if (cleared.status !== 'saved') return;
        expect(cleared.collection.description).toBeNull();

        const outboxAfterClear = await repository.listOutbox(GUEST_OWNER_ID);
        const namePatch = outboxAfterClear.find((operation) =>
            operation.entityType === 'collection' && operation.kind === 'patch' && operation.field === 'name',
        );
        const descriptionPatch = outboxAfterClear.find((operation) =>
            operation.entityType === 'collection'
            && operation.kind === 'patch'
            && operation.field === 'description',
        );
        expect(namePatch).toMatchObject({ value: 'Records', version: 1 });
        expect(descriptionPatch).toMatchObject({ value: null, version: 2 });
    });

    it('updateCollection patches visibility only when it changes and skips no-ops', async () => {
        const { repository, library } = configureLibrary();
        const created = await createValidCollection(library, 'Vinyls');
        const collectionId = created.collection.id;

        const madePublic = await library.updateCollection(collectionId, {
            name: 'Vinyls',
            description: null,
            visibility: 'public',
        });
        expect(madePublic.status).toBe('saved');
        if (madePublic.status !== 'saved') return;
        expect(madePublic.collection.visibility).toBe('public');
        expect((await repository.getLive(GUEST_OWNER_ID, 'collection', collectionId))?.fields['visibility'])
            .toBe('public');

        const outboxAfterPublic = await repository.listOutbox(GUEST_OWNER_ID);
        const visibilityPatches = outboxAfterPublic.filter((operation) =>
            operation.entityType === 'collection'
            && operation.kind === 'patch'
            && operation.field === 'visibility',
        );
        expect(visibilityPatches).toHaveLength(1);
        expect(visibilityPatches[0]).toMatchObject({ value: 'public', version: 1 });

        const noop = await library.updateCollection(collectionId, {
            name: 'Vinyls',
            description: null,
            visibility: 'public',
        });
        expect(noop.status).toBe('saved');
        expect(await repository.listOutbox(GUEST_OWNER_ID)).toEqual(outboxAfterPublic);

        const madePrivate = await library.updateCollection(collectionId, {
            name: 'Vinyls',
            description: null,
            visibility: 'private',
        });
        expect(madePrivate.status).toBe('saved');
        if (madePrivate.status !== 'saved') return;
        expect(madePrivate.collection.visibility).toBe('private');
        const allVisibilityPatches = (await repository.listOutbox(GUEST_OWNER_ID))
            .filter((operation) =>
                operation.entityType === 'collection'
                && operation.kind === 'patch'
                && operation.field === 'visibility',
            );
        expect(allVisibilityPatches).toHaveLength(1);
        expect(allVisibilityPatches[0]).toMatchObject({ value: 'private', version: 2 });
    });

    it('updateCollection rejects a blank name and returns not-found for missing or deleted collections', async () => {
        const { databaseName, repository, library } = configureLibrary();
        const created = await createValidCollection(library, 'Vinyls');
        const collectionId = created.collection.id;
        const outboxBefore = await repository.listOutbox(GUEST_OWNER_ID);

        expect(await library.updateCollection(collectionId, { name: '   ', description: 'x' }))
            .toEqual({ status: 'invalid-name' });
        expect(await library.updateCollection('missing', { name: 'Records' }))
            .toEqual({ status: 'not-found' });
        await putRaw<EntityRecord>(
            databaseName, 'entities', deletedCollectionRecord('deleted-collection'),
        );
        expect(await library.updateCollection('deleted-collection', { name: 'Records' }))
            .toEqual({ status: 'not-found' });
        expect(await repository.listOutbox(GUEST_OWNER_ID)).toEqual(outboxBefore);
        expect((await repository.getLive(GUEST_OWNER_ID, 'collection', collectionId))?.fields['name'])
            .toBe('Vinyls');
    });

    it('deleteCollection purges an unsubmitted collection with its children and outbox operations', async () => {
        const { databaseName, repository, library } = configureLibrary();
        const created = await createValidCollection(library, 'Vinyls');
        const collectionId = created.collection.id;
        const details = await library.getCollection(collectionId);
        const nameColumn = details!.columns[0];
        const entry = await library.createEntry(collectionId, { [nameColumn.id]: 'Dark Side' });
        if (entry.status !== 'created') throw new Error('expected created entry');

        expect(await library.deleteCollection(collectionId)).toEqual({ status: 'deleted' });
        expect(await getRaw(
            databaseName, 'entities', JSON.stringify([GUEST_OWNER_ID, 'collection', collectionId]),
        )).toBeUndefined();
        expect(await getRaw(
            databaseName, 'entities', JSON.stringify([GUEST_OWNER_ID, 'column', nameColumn.id]),
        )).toBeUndefined();
        expect(await getRaw(
            databaseName, 'entities', JSON.stringify([GUEST_OWNER_ID, 'entry', entry.row.entry.id]),
        )).toBeUndefined();
        expect(await getRaw(
            databaseName, 'entities',
            JSON.stringify([GUEST_OWNER_ID, 'entry_value', cellValueId(entry.row.entry.id, nameColumn.id)]),
        )).toBeUndefined();
        expect(await repository.listOutbox(GUEST_OWNER_ID)).toEqual([]);
    });

    it('deleteCollection tombstones an acknowledged collection and purges its children', async () => {
        const { databaseName, repository, library } = configureLibrary();
        const created = await createValidCollection(library, 'Vinyls');
        const collectionId = created.collection.id;
        const details = await library.getCollection(collectionId);
        const nameColumn = details!.columns[0];
        const entry = await library.createEntry(collectionId, { [nameColumn.id]: 'Dark Side' });
        if (entry.status !== 'created') throw new Error('expected created entry');
        const collectionCreate = (await repository.listOutbox(GUEST_OWNER_ID, 'collection'))
            .find((operation) => operation.kind === 'create')!;
        await markSubmitted(databaseName, collectionCreate);
        await library.updateCollection(collectionId, { name: 'Records' });

        expect(await library.deleteCollection(collectionId)).toEqual({ status: 'deleted' });
        const rawCollection = await getRaw<EntityRecord>(
            databaseName, 'entities', JSON.stringify([GUEST_OWNER_ID, 'collection', collectionId]),
        );
        expect(rawCollection?.deletedLocally).toBe(true);
        expect(await getRaw(
            databaseName, 'entities', JSON.stringify([GUEST_OWNER_ID, 'column', nameColumn.id]),
        )).toBeUndefined();
        expect(await getRaw(
            databaseName, 'entities', JSON.stringify([GUEST_OWNER_ID, 'entry', entry.row.entry.id]),
        )).toBeUndefined();
        expect(await getRaw(
            databaseName, 'entities',
            JSON.stringify([GUEST_OWNER_ID, 'entry_value', cellValueId(entry.row.entry.id, nameColumn.id)]),
        )).toBeUndefined();

        const outbox = await repository.listOutbox(GUEST_OWNER_ID);
        const collectionOperations = outbox.filter((operation) => operation.entityType === 'collection');
        expect(collectionOperations.map((operation) => operation.kind).sort())
            .toEqual(['create', 'delete']);
        expect(collectionOperations.find((operation) => operation.kind === 'create'))
            .toMatchObject({ submitted: true, operationId: 'ack-operation' });
        expect(collectionOperations.find((operation) => operation.kind === 'delete'))
            .toMatchObject({ submitted: false });
        expect(outbox.filter((operation) => operation.entityType !== 'collection')).toEqual([]);
    });

    it('deleteCollection returns not-found for missing or deleted collections', async () => {
        const { databaseName, repository, library } = configureLibrary();
        expect(await library.deleteCollection('missing')).toEqual({ status: 'not-found' });
        await putRaw<EntityRecord>(
            databaseName, 'entities', deletedCollectionRecord('deleted-collection'),
        );
        expect(await library.deleteCollection('deleted-collection'))
            .toEqual({ status: 'not-found' });
        expect(await repository.listOutbox(GUEST_OWNER_ID)).toEqual([]);
    });

    it('createColumn appends the column last with one create operation', async () => {
        const { repository, library } = configureLibrary();
        const created = await createValidCollection(library, 'Vinyls');
        const collectionId = created.collection.id;
        const outboxBefore = await repository.listOutbox(GUEST_OWNER_ID);

        const first = await library.createColumn(collectionId, {
            label: '  Year  ',
            dataType: 'number',
        });
        expect(first.status).toBe('created');
        if (first.status !== 'created') return;
        expect(first.column).toMatchObject({
            collectionId,
            label: 'Year',
            dataType: 'number',
            position: 2,
            enumValues: null,
            createdAt: '2026-12-27T10:00:00.000Z',
        });
        const second = await library.createColumn(collectionId, {
            label: 'Price',
            dataType: 'decimal',
        });
        expect(second.status).toBe('created');
        if (second.status !== 'created') return;
        expect(second.column.position).toBe(3);

        const details = await library.getCollection(collectionId);
        expect(details?.columns.map((column) => column.label)).toEqual(['Name', 'Year', 'Price']);

        const outbox = await repository.listOutbox(GUEST_OWNER_ID);
        const newOperations = outbox.filter((operation) =>
            !outboxBefore.some((before) => before.key === operation.key),
        );
        expect(newOperations).toHaveLength(2);
        expect(newOperations.every((operation) =>
            operation.entityType === 'column'
            && operation.kind === 'create'
            && operation.submitted === false,
        )).toBe(true);
        const yearOperation = newOperations.find((operation) =>
            operation.entityId === first.column.id,
        )!;
        expect(yearOperation.createFields).toEqual({
            collectionId,
            label: 'Year',
            dataType: 'number',
            position: 2,
            enumValues: null,
            createdAt: '2026-12-27T10:00:00.000Z',
        });
    });

    it('createColumn rejects blank labels, unsupported types, and missing collections', async () => {
        const { repository, library } = configureLibrary();
        const created = await createValidCollection(library, 'Vinyls');
        const collectionId = created.collection.id;
        const outboxBefore = await repository.listOutbox(GUEST_OWNER_ID);

        expect(await library.createColumn(collectionId, { label: '   ', dataType: 'text' }))
            .toEqual({ status: 'invalid-label' });
        expect(await library.createColumn(collectionId, {
            label: 'Bad',
            dataType: 'unknown' as unknown as ColumnCreateDataType,
        })).toEqual({ status: 'invalid-type' });
        expect(await library.createColumn('missing', { label: 'Year', dataType: 'number' }))
            .toEqual({ status: 'collection-not-found' });
        expect(await repository.readLive(GUEST_OWNER_ID, 'column')).toHaveLength(1);
        expect(await repository.listOutbox(GUEST_OWNER_ID)).toEqual(outboxBefore);
    });

    it('updateColumn patches only the label and skips no-ops', async () => {
        const { repository, library } = configureLibrary();
        const created = await createValidCollection(library, 'Vinyls');
        const collectionId = created.collection.id;
        const columnResult = await library.createColumn(collectionId, {
            label: 'Year',
            dataType: 'number',
        });
        if (columnResult.status !== 'created') throw new Error('expected created column');
        const columnId = columnResult.column.id;
        const outboxBefore = await repository.listOutbox(GUEST_OWNER_ID);

        const saved = await library.updateColumn(columnId, { label: '  Released  ' });
        expect(saved.status).toBe('saved');
        if (saved.status !== 'saved') return;
        expect(saved.column).toMatchObject({
            id: columnId,
            label: 'Released',
            dataType: 'number',
            position: 2,
            enumValues: null,
        });
        const record = await repository.getLive(GUEST_OWNER_ID, 'column', columnId);
        expect(record?.fields['label']).toBe('Released');
        expect(record?.fields['dataType']).toBe('number');
        expect(record?.fields['position']).toBe(2);

        const outbox = await repository.listOutbox(GUEST_OWNER_ID);
        const newOperations = outbox.filter((operation) =>
            !outboxBefore.some((before) => before.key === operation.key),
        );
        expect(newOperations).toHaveLength(1);
        expect(newOperations[0]).toMatchObject({
            entityType: 'column',
            entityId: columnId,
            kind: 'patch',
            field: 'label',
            value: 'Released',
        });

        const outboxAfterPatch = await repository.listOutbox(GUEST_OWNER_ID);
        const noop = await library.updateColumn(columnId, { label: 'Released' });
        expect(noop.status).toBe('saved');
        expect(await repository.listOutbox(GUEST_OWNER_ID)).toEqual(outboxAfterPatch);
    });

    it('updateColumn rejects blank labels and returns not-found for missing or deleted columns', async () => {
        const { databaseName, repository, library } = configureLibrary();
        const created = await createValidCollection(library, 'Vinyls');
        const details = await library.getCollection(created.collection.id);
        const nameColumn = details!.columns[0];
        const outboxBefore = await repository.listOutbox(GUEST_OWNER_ID);

        expect(await library.updateColumn(nameColumn.id, { label: '   ' }))
            .toEqual({ status: 'invalid-label' });
        expect(await library.updateColumn('missing', { label: 'Label' }))
            .toEqual({ status: 'not-found' });
        await putRaw<EntityRecord>(
            databaseName,
            'entities',
            deletedColumnRecord('deleted-column', created.collection.id),
        );
        expect(await library.updateColumn('deleted-column', { label: 'Label' }))
            .toEqual({ status: 'not-found' });
        expect(await repository.listOutbox(GUEST_OWNER_ID)).toEqual(outboxBefore);
    });

    it('deleteColumn removes the column together with its cell values', async () => {
        const { repository, library } = configureLibrary();
        const created = await createValidCollection(library, 'Vinyls');
        const collectionId = created.collection.id;
        const year = await library.createColumn(collectionId, { label: 'Year', dataType: 'number' });
        if (year.status !== 'created') throw new Error('expected created column');
        const details = await library.getCollection(collectionId);
        const nameColumn = details!.columns[0];
        const entry = await library.createEntry(collectionId, {
            [nameColumn.id]: 'Dark Side',
            [year.column.id]: 1973,
        });
        if (entry.status !== 'created') throw new Error('expected created entry');
        const entryId = entry.row.entry.id;

        expect(await library.deleteColumn(year.column.id)).toEqual({ status: 'deleted' });
        expect(await repository.getLive(GUEST_OWNER_ID, 'column', year.column.id)).toBeNull();
        expect(await repository.getLive(
            GUEST_OWNER_ID, 'entry_value', cellValueId(entryId, year.column.id),
        )).toBeNull();
        expect((await repository.getLive(
            GUEST_OWNER_ID, 'entry_value', cellValueId(entryId, nameColumn.id),
        ))?.fields['value']).toBe('Dark Side');
        expect(await repository.getLive(GUEST_OWNER_ID, 'entry', entryId)).not.toBeNull();
        expect((await library.listEntries(collectionId))[0].values)
            .toEqual({ [nameColumn.id]: 'Dark Side' });
    });

    it('deleteColumn refuses the last remaining column and returns not-found for missing columns', async () => {
        const { databaseName, repository, library } = configureLibrary();
        const created = await createValidCollection(library, 'Vinyls');
        const details = await library.getCollection(created.collection.id);
        const nameColumn = details!.columns[0];
        const outboxBefore = await repository.listOutbox(GUEST_OWNER_ID);

        expect(await library.deleteColumn(nameColumn.id)).toEqual({ status: 'last-column' });
        expect(await repository.listOutbox(GUEST_OWNER_ID)).toEqual(outboxBefore);
        expect(await repository.getLive(GUEST_OWNER_ID, 'column', nameColumn.id)).not.toBeNull();

        expect(await library.deleteColumn('missing')).toEqual({ status: 'not-found' });
        await putRaw<EntityRecord>(
            databaseName,
            'entities',
            deletedColumnRecord('deleted-column', created.collection.id),
        );
        expect(await library.deleteColumn('deleted-column')).toEqual({ status: 'not-found' });
    });

    it('reorderColumn swaps neighbours and patches only changed positions', async () => {
        const { repository, library } = configureLibrary();
        const created = await createValidCollection(library, 'Vinyls');
        const collectionId = created.collection.id;
        const details = await library.getCollection(collectionId);
        const nameColumn = details!.columns[0];
        const year = await library.createColumn(collectionId, { label: 'Year', dataType: 'number' });
        const price = await library.createColumn(collectionId, { label: 'Price', dataType: 'decimal' });
        if (year.status !== 'created' || price.status !== 'created') {
            throw new Error('expected created columns');
        }
        const outboxBefore = await repository.listOutbox(GUEST_OWNER_ID);

        const result = await library.reorderColumn(price.column.id, 'up');
        expect(result.status).toBe('reordered');
        if (result.status !== 'reordered') return;
        expect(result.columns.map((column) => [column.label, column.position])).toEqual([
            ['Name', 1],
            ['Price', 2],
            ['Year', 3],
        ]);
        expect((await repository.getLive(GUEST_OWNER_ID, 'column', nameColumn.id))?.fields['position'])
            .toBe(1);
        expect((await repository.getLive(GUEST_OWNER_ID, 'column', price.column.id))?.fields['position'])
            .toBe(2);
        expect((await repository.getLive(GUEST_OWNER_ID, 'column', year.column.id))?.fields['position'])
            .toBe(3);

        const outbox = await repository.listOutbox(GUEST_OWNER_ID);
        const newOperations = outbox.filter((operation) =>
            !outboxBefore.some((before) => before.key === operation.key),
        );
        expect(newOperations
            .map((operation) => `${operation.entityId}:${operation.field}:${String(operation.value)}`)
            .sort()).toEqual([
            `${price.column.id}:position:2`,
            `${year.column.id}:position:3`,
        ].sort());
    });

    it('reorderColumn at a normalized boundary is unchanged and writes nothing', async () => {
        const { repository, library } = configureLibrary();
        const created = await createValidCollection(library, 'Vinyls');
        const collectionId = created.collection.id;
        const details = await library.getCollection(collectionId);
        const nameColumn = details!.columns[0];
        await library.createColumn(collectionId, { label: 'Year', dataType: 'number' });
        const outboxBefore = await repository.listOutbox(GUEST_OWNER_ID);

        const result = await library.reorderColumn(nameColumn.id, 'up');
        expect(result.status).toBe('unchanged');
        if (result.status !== 'unchanged') return;
        expect(result.columns.map((column) => column.label)).toEqual(['Name', 'Year']);
        expect(await repository.listOutbox(GUEST_OWNER_ID)).toEqual(outboxBefore);
    });

    it('reorderColumn normalizes duplicate positions on the next reorder', async () => {
        const { repository, library } = configureLibrary();
        const created = await createValidCollection(library, 'Vinyls');
        const collectionId = created.collection.id;
        const details = await library.getCollection(collectionId);
        const nameColumn = details!.columns[0];
        await repository.create(GUEST_OWNER_ID, [
            {
                entityType: 'column',
                id: 'column-a',
                fields: {
                    collectionId,
                    label: 'A',
                    dataType: 'text',
                    position: 2,
                    enumValues: null,
                    createdAt: '2026-12-27T09:00:00.000Z',
                },
            },
            {
                entityType: 'column',
                id: 'column-b',
                fields: {
                    collectionId,
                    label: 'B',
                    dataType: 'text',
                    position: 2,
                    enumValues: null,
                    createdAt: '2026-12-27T10:00:00.000Z',
                },
            },
        ]);

        const result = await library.reorderColumn(nameColumn.id, 'up');
        expect(result.status).toBe('reordered');
        if (result.status !== 'reordered') return;
        expect(result.columns.map((column) => [column.id, column.position])).toEqual([
            [nameColumn.id, 1],
            ['column-a', 2],
            ['column-b', 3],
        ]);
        expect((await repository.getLive(GUEST_OWNER_ID, 'column', 'column-a'))?.fields['position'])
            .toBe(2);
        expect((await repository.getLive(GUEST_OWNER_ID, 'column', 'column-b'))?.fields['position'])
            .toBe(3);
    });

    it('reorderColumn returns not-found for missing or deleted columns', async () => {
        const { databaseName, repository, library } = configureLibrary();
        const created = await createValidCollection(library, 'Vinyls');
        const outboxBefore = await repository.listOutbox(GUEST_OWNER_ID);

        expect(await library.reorderColumn('missing', 'up')).toEqual({ status: 'not-found' });
        await putRaw<EntityRecord>(
            databaseName,
            'entities',
            deletedColumnRecord('deleted-column', created.collection.id),
        );
        expect(await library.reorderColumn('deleted-column', 'down'))
            .toEqual({ status: 'not-found' });
        expect(await repository.listOutbox(GUEST_OWNER_ID)).toEqual(outboxBefore);
    });
});

describe('LibraryService enum columns', () => {
    beforeEach(() => {
        TestBed.resetTestingModule();
        vi.useFakeTimers({ toFake: ['Date'] });
        vi.setSystemTime(new Date('2026-12-27T10:00:00.000Z'));
    });

    afterEach(() => {
        vi.useRealTimers();
        vi.restoreAllMocks();
        TestBed.resetTestingModule();
    });

    function newOperations(before: OutboxOperation[], after: OutboxOperation[]): OutboxOperation[] {
        return after.filter((operation) =>
            !before.some((previous) => previous.key === operation.key),
        );
    }

    async function setupEnumColumn(
        library: LibraryService,
    ): Promise<{ collectionId: string; nameColumn: Column; enumColumn: Column }> {
        const created = await createValidCollection(library, 'Vinyls');
        const collectionId = created.collection.id;
        const details = await library.getCollection(collectionId);
        const nameColumn = details!.columns[0];
        const result = await library.createColumn(collectionId, {
            label: 'Condition',
            dataType: 'enum',
            enumValues: [{ id: 'm', label: 'M' }, { id: 'vg', label: 'VG' }],
        });
        if (result.status !== 'created') throw new Error('expected created enum column');
        return { collectionId, nameColumn, enumColumn: result.column };
    }

    it('createColumn stores trimmed enum values in order on one create operation', async () => {
        const { repository, library } = configureLibrary();
        const created = await createValidCollection(library, 'Vinyls');
        const collectionId = created.collection.id;
        const outboxBefore = await repository.listOutbox(GUEST_OWNER_ID);

        const result = await library.createColumn(collectionId, {
            label: '  Condition  ',
            dataType: 'enum',
            enumValues: [
                { id: ' m ', label: ' M ' },
                { id: 'vg', label: ' VG+ ' },
            ],
        });
        expect(result.status).toBe('created');
        if (result.status !== 'created') return;
        expect(result.column).toMatchObject({
            collectionId,
            label: 'Condition',
            dataType: 'enum',
            position: 2,
            enumValues: [{ id: 'm', label: 'M' }, { id: 'vg', label: 'VG+' }],
        });

        const operations = newOperations(
            outboxBefore,
            await repository.listOutbox(GUEST_OWNER_ID),
        );
        expect(operations).toHaveLength(1);
        expect(operations[0]).toMatchObject({
            entityType: 'column',
            entityId: result.column.id,
            kind: 'create',
            submitted: false,
        });
        expect(operations[0].createFields).toEqual({
            collectionId,
            label: 'Condition',
            dataType: 'enum',
            position: 2,
            enumValues: [{ id: 'm', label: 'M' }, { id: 'vg', label: 'VG+' }],
            createdAt: '2026-12-27T10:00:00.000Z',
        });
        const details = await library.getCollection(collectionId);
        expect(details?.columns[1].enumValues)
            .toEqual([{ id: 'm', label: 'M' }, { id: 'vg', label: 'VG+' }]);
    });

    it('createColumn allows an enum column with no values', async () => {
        const { repository, library } = configureLibrary();
        const created = await createValidCollection(library, 'Vinyls');
        const collectionId = created.collection.id;

        const result = await library.createColumn(collectionId, {
            label: 'Condition',
            dataType: 'enum',
        });
        expect(result.status).toBe('created');
        if (result.status !== 'created') return;
        expect(result.column.enumValues).toEqual([]);

        const record = await repository.getLive(GUEST_OWNER_ID, 'column', result.column.id);
        expect(record?.fields['enumValues']).toEqual([]);
        const details = await library.getCollection(collectionId);
        expect(details?.columns[1].enumValues).toEqual([]);
    });

    it('createColumn rejects invalid enum values and writes nothing', async () => {
        const { repository, library } = configureLibrary();
        const created = await createValidCollection(library, 'Vinyls');
        const collectionId = created.collection.id;
        const outboxBefore = await repository.listOutbox(GUEST_OWNER_ID);

        expect(await library.createColumn(collectionId, {
            label: 'Condition',
            dataType: 'enum',
            enumValues: [{ id: 'm', label: '   ' }],
        })).toEqual({ status: 'invalid-enum-values' });
        expect(await library.createColumn(collectionId, {
            label: 'Condition',
            dataType: 'enum',
            enumValues: [{ id: '  ', label: 'M' }],
        })).toEqual({ status: 'invalid-enum-values' });
        expect(await library.createColumn(collectionId, {
            label: 'Condition',
            dataType: 'enum',
            enumValues: [{ id: 'm', label: 'M' }, { id: ' m ', label: 'Other' }],
        })).toEqual({ status: 'invalid-enum-values' });

        expect(await repository.readLive(GUEST_OWNER_ID, 'column')).toHaveLength(1);
        expect(await repository.listOutbox(GUEST_OWNER_ID)).toEqual(outboxBefore);
    });

    it('createColumn ignores supplied enum values for non-enum columns and stores null', async () => {
        const { repository, library } = configureLibrary();
        const created = await createValidCollection(library, 'Vinyls');
        const collectionId = created.collection.id;
        const outboxBefore = await repository.listOutbox(GUEST_OWNER_ID);

        const result = await library.createColumn(collectionId, {
            label: 'Year',
            dataType: 'number',
            enumValues: [{ id: 'm', label: 'M' }],
        });
        expect(result.status).toBe('created');
        if (result.status !== 'created') return;
        expect(result.column.enumValues).toBeNull();

        const operations = newOperations(
            outboxBefore,
            await repository.listOutbox(GUEST_OWNER_ID),
        );
        expect(operations).toHaveLength(1);
        expect(operations[0].createFields).toMatchObject({ enumValues: null });
        const details = await library.getCollection(collectionId);
        expect(details?.columns[1].enumValues).toBeNull();
    });

    it('updateColumn renaming an enum value patches the whole array and leaves cells connected', async () => {
        const { repository, library } = configureLibrary();
        const { collectionId, nameColumn, enumColumn } = await setupEnumColumn(library);
        const created = await library.createEntry(collectionId, {
            [nameColumn.id]: 'Dark Side',
            [enumColumn.id]: 'm',
        });
        if (created.status !== 'created') throw new Error('expected created entry');
        const outboxBefore = await repository.listOutbox(GUEST_OWNER_ID);

        const result = await library.updateColumn(enumColumn.id, {
            label: 'Condition',
            enumValues: [{ id: 'm', label: 'Mint' }, { id: 'vg', label: 'VG' }],
        });
        expect(result.status).toBe('saved');
        if (result.status !== 'saved') return;
        expect(result.column.enumValues)
            .toEqual([{ id: 'm', label: 'Mint' }, { id: 'vg', label: 'VG' }]);

        const operations = newOperations(
            outboxBefore,
            await repository.listOutbox(GUEST_OWNER_ID),
        );
        expect(operations).toHaveLength(1);
        expect(operations[0]).toMatchObject({
            entityType: 'column',
            entityId: enumColumn.id,
            kind: 'patch',
            field: 'enumValues',
            value: [{ id: 'm', label: 'Mint' }, { id: 'vg', label: 'VG' }],
            submitted: false,
        });

        const cellId = cellValueId(created.row.entry.id, enumColumn.id);
        expect((await repository.getLive(GUEST_OWNER_ID, 'entry_value', cellId))
            ?.fields['value']).toBe('m');
        const entries = await library.listEntries(collectionId);
        expect(entries[0].values).toEqual({
            [nameColumn.id]: 'Dark Side',
            [enumColumn.id]: 'm',
        });
    });

    it('updateColumn reordering enum values patches only the array with no cell writes', async () => {
        const { repository, library } = configureLibrary();
        const { collectionId, nameColumn, enumColumn } = await setupEnumColumn(library);
        const created = await library.createEntry(collectionId, {
            [nameColumn.id]: 'Dark Side',
            [enumColumn.id]: 'm',
        });
        if (created.status !== 'created') throw new Error('expected created entry');
        const outboxBefore = await repository.listOutbox(GUEST_OWNER_ID);

        const result = await library.updateColumn(enumColumn.id, {
            label: 'Condition',
            enumValues: [{ id: 'vg', label: 'VG' }, { id: 'm', label: 'M' }],
        });
        expect(result.status).toBe('saved');
        if (result.status !== 'saved') return;
        expect(result.column.enumValues)
            .toEqual([{ id: 'vg', label: 'VG' }, { id: 'm', label: 'M' }]);

        const operations = newOperations(
            outboxBefore,
            await repository.listOutbox(GUEST_OWNER_ID),
        );
        expect(operations).toHaveLength(1);
        expect(operations[0]).toMatchObject({
            entityType: 'column',
            entityId: enumColumn.id,
            kind: 'patch',
            field: 'enumValues',
            value: [{ id: 'vg', label: 'VG' }, { id: 'm', label: 'M' }],
        });
        expect(operations.some((operation) => operation.entityType === 'entry_value')).toBe(false);
    });

    it('updateColumn adding an enum value patches only the array with no cell writes', async () => {
        const { repository, library } = configureLibrary();
        const { enumColumn } = await setupEnumColumn(library);
        const outboxBefore = await repository.listOutbox(GUEST_OWNER_ID);

        const result = await library.updateColumn(enumColumn.id, {
            label: 'Condition',
            enumValues: [
                { id: 'm', label: 'M' },
                { id: 'vg', label: 'VG' },
                { id: 'g', label: 'G' },
            ],
        });
        expect(result.status).toBe('saved');

        const operations = newOperations(
            outboxBefore,
            await repository.listOutbox(GUEST_OWNER_ID),
        );
        expect(operations).toHaveLength(1);
        expect(operations[0]).toMatchObject({
            entityType: 'column',
            entityId: enumColumn.id,
            kind: 'patch',
            field: 'enumValues',
            value: [
                { id: 'm', label: 'M' },
                { id: 'vg', label: 'VG' },
                { id: 'g', label: 'G' },
            ],
        });
    });

    it('updateColumn removing an unused enum value patches only the array', async () => {
        const { repository, library } = configureLibrary();
        const { enumColumn } = await setupEnumColumn(library);
        const outboxBefore = await repository.listOutbox(GUEST_OWNER_ID);

        const result = await library.updateColumn(enumColumn.id, {
            label: 'Condition',
            enumValues: [{ id: 'm', label: 'M' }],
        });
        expect(result.status).toBe('saved');

        const operations = newOperations(
            outboxBefore,
            await repository.listOutbox(GUEST_OWNER_ID),
        );
        expect(operations).toHaveLength(1);
        expect(operations[0]).toMatchObject({
            entityType: 'column',
            entityId: enumColumn.id,
            kind: 'patch',
            field: 'enumValues',
            value: [{ id: 'm', label: 'M' }],
        });
        expect(operations.some((operation) => operation.entityType === 'entry_value')).toBe(false);
    });

    it('updateColumn removing a used enum value clears only the affected cells in one transaction', async () => {
        const { repository, library } = configureLibrary();
        const { collectionId, nameColumn, enumColumn } = await setupEnumColumn(library);
        const entryOne = await library.createEntry(collectionId, {
            [nameColumn.id]: 'A',
            [enumColumn.id]: 'm',
        });
        const entryTwo = await library.createEntry(collectionId, {
            [nameColumn.id]: 'B',
            [enumColumn.id]: 'vg',
        });
        const entryThree = await library.createEntry(collectionId, {
            [nameColumn.id]: 'C',
            [enumColumn.id]: 'm',
        });
        if (entryOne.status !== 'created'
            || entryTwo.status !== 'created'
            || entryThree.status !== 'created') {
            throw new Error('expected created entries');
        }
        const outboxBefore = await repository.listOutbox(GUEST_OWNER_ID);
        const applySpy = vi.spyOn(repository, 'apply');

        const result = await library.updateColumn(enumColumn.id, {
            label: 'Condition',
            enumValues: [{ id: 'vg', label: 'VG' }],
        });
        expect(result.status).toBe('saved');
        if (result.status !== 'saved') return;
        expect(result.column.enumValues).toEqual([{ id: 'vg', label: 'VG' }]);

        expect(applySpy).toHaveBeenCalledTimes(1);
        const patches = applySpy.mock.calls[0][1].patches ?? [];
        expect(patches).toHaveLength(3);
        expect(patches).toContainEqual({
            entityType: 'column',
            id: enumColumn.id,
            field: 'enumValues',
            value: [{ id: 'vg', label: 'VG' }],
        });
        expect(patches).toContainEqual({
            entityType: 'entry_value',
            id: cellValueId(entryOne.row.entry.id, enumColumn.id),
            field: 'value',
            value: null,
        });
        expect(patches).toContainEqual({
            entityType: 'entry_value',
            id: cellValueId(entryThree.row.entry.id, enumColumn.id),
            field: 'value',
            value: null,
        });
        expect(patches.some((patch) =>
            patch.entityType === 'entry_value'
            && patch.id === cellValueId(entryTwo.row.entry.id, enumColumn.id),
        )).toBe(false);

        const operations = newOperations(
            outboxBefore,
            await repository.listOutbox(GUEST_OWNER_ID),
        );
        expect(operations).toHaveLength(3);
        expect(operations.every((operation) => operation.submitted === false)).toBe(true);
        expect(operations.filter((operation) => operation.entityType === 'entry_value'))
            .toHaveLength(2);
        expect(operations.filter((operation) => operation.entityType === 'entry_value')
            .every((operation) => operation.kind === 'patch'
                && operation.field === 'value'
                && operation.value === null)).toBe(true);

        expect((await repository.getLive(
            GUEST_OWNER_ID, 'entry_value', cellValueId(entryTwo.row.entry.id, enumColumn.id),
        ))?.fields['value']).toBe('vg');
        expect((await repository.getLive(
            GUEST_OWNER_ID, 'entry_value', cellValueId(entryOne.row.entry.id, nameColumn.id),
        ))?.fields['value']).toBe('A');
        const rows = await library.listEntries(collectionId);
        expect(rows.find((row) => row.entry.id === entryOne.row.entry.id)?.values)
            .toEqual({ [nameColumn.id]: 'A' });
        expect(rows.find((row) => row.entry.id === entryTwo.row.entry.id)?.values)
            .toEqual({ [nameColumn.id]: 'B', [enumColumn.id]: 'vg' });
        expect(rows.find((row) => row.entry.id === entryThree.row.entry.id)?.values)
            .toEqual({ [nameColumn.id]: 'C' });
    });

    it('updateColumn applies a label change, enum value change, and cell clears together', async () => {
        const { repository, library } = configureLibrary();
        const { collectionId, nameColumn, enumColumn } = await setupEnumColumn(library);
        const created = await library.createEntry(collectionId, {
            [nameColumn.id]: 'Dark Side',
            [enumColumn.id]: 'm',
        });
        if (created.status !== 'created') throw new Error('expected created entry');
        const outboxBefore = await repository.listOutbox(GUEST_OWNER_ID);
        const applySpy = vi.spyOn(repository, 'apply');

        const result = await library.updateColumn(enumColumn.id, {
            label: 'Grade',
            enumValues: [{ id: 'vg', label: 'Very Good' }],
        });
        expect(result.status).toBe('saved');
        if (result.status !== 'saved') return;
        expect(result.column.label).toBe('Grade');
        expect(result.column.enumValues).toEqual([{ id: 'vg', label: 'Very Good' }]);

        expect(applySpy).toHaveBeenCalledTimes(1);
        const patches = applySpy.mock.calls[0][1].patches ?? [];
        expect(patches).toHaveLength(3);
        expect(patches).toContainEqual({
            entityType: 'column', id: enumColumn.id, field: 'label', value: 'Grade',
        });
        expect(patches).toContainEqual({
            entityType: 'column',
            id: enumColumn.id,
            field: 'enumValues',
            value: [{ id: 'vg', label: 'Very Good' }],
        });
        expect(patches).toContainEqual({
            entityType: 'entry_value',
            id: cellValueId(created.row.entry.id, enumColumn.id),
            field: 'value',
            value: null,
        });
        expect(patches.some((patch) => patch.field === 'dataType' || patch.field === 'position'))
            .toBe(false);

        const operations = newOperations(
            outboxBefore,
            await repository.listOutbox(GUEST_OWNER_ID),
        );
        expect(operations.map((operation) => `${operation.entityType}:${operation.field}`).sort())
            .toEqual(['column:enumValues', 'column:label', 'entry_value:value']);
    });

    it('updateColumn skips writes for unchanged enum values and supports label-only edits', async () => {
        const { repository, library } = configureLibrary();
        const { enumColumn } = await setupEnumColumn(library);
        const outboxBefore = await repository.listOutbox(GUEST_OWNER_ID);

        const noop = await library.updateColumn(enumColumn.id, {
            label: 'Condition',
            enumValues: [{ id: 'm', label: 'M' }, { id: 'vg', label: 'VG' }],
        });
        expect(noop.status).toBe('saved');
        expect(await repository.listOutbox(GUEST_OWNER_ID)).toEqual(outboxBefore);

        const labelOnly = await library.updateColumn(enumColumn.id, { label: '  Grade  ' });
        expect(labelOnly.status).toBe('saved');
        if (labelOnly.status !== 'saved') return;
        expect(labelOnly.column).toMatchObject({
            label: 'Grade',
            enumValues: [{ id: 'm', label: 'M' }, { id: 'vg', label: 'VG' }],
        });
        const operations = newOperations(
            outboxBefore,
            await repository.listOutbox(GUEST_OWNER_ID),
        );
        expect(operations).toHaveLength(1);
        expect(operations[0]).toMatchObject({
            entityType: 'column',
            entityId: enumColumn.id,
            kind: 'patch',
            field: 'label',
            value: 'Grade',
        });
    });

    it('updateColumn rejects invalid enum values and blank labels without writing', async () => {
        const { repository, library } = configureLibrary();
        const { enumColumn } = await setupEnumColumn(library);
        const outboxBefore = await repository.listOutbox(GUEST_OWNER_ID);

        expect(await library.updateColumn(enumColumn.id, {
            label: 'Condition',
            enumValues: [{ id: 'm', label: '   ' }],
        })).toEqual({ status: 'invalid-enum-values' });
        expect(await library.updateColumn(enumColumn.id, {
            label: 'Condition',
            enumValues: [{ id: ' ', label: 'M' }],
        })).toEqual({ status: 'invalid-enum-values' });
        expect(await library.updateColumn(enumColumn.id, {
            label: 'Condition',
            enumValues: [{ id: 'm', label: 'M' }, { id: 'm', label: 'Other' }],
        })).toEqual({ status: 'invalid-enum-values' });
        expect(await library.updateColumn(enumColumn.id, {
            label: '   ',
            enumValues: [{ id: 'm', label: 'M' }],
        })).toEqual({ status: 'invalid-label' });

        expect(await repository.listOutbox(GUEST_OWNER_ID)).toEqual(outboxBefore);
        expect((await repository.getLive(GUEST_OWNER_ID, 'column', enumColumn.id))
            ?.fields['enumValues'])
            .toEqual([{ id: 'm', label: 'M' }, { id: 'vg', label: 'VG' }]);
    });

    it('updateColumn returns not-found for missing and deleted columns', async () => {
        const { databaseName, repository, library } = configureLibrary();
        const { collectionId } = await setupEnumColumn(library);
        const outboxBefore = await repository.listOutbox(GUEST_OWNER_ID);

        expect(await library.updateColumn('missing', { label: 'Condition' }))
            .toEqual({ status: 'not-found' });
        await putRaw<EntityRecord>(databaseName, 'entities', {
            key: JSON.stringify([GUEST_OWNER_ID, 'column', 'deleted-column']),
            ownerId: GUEST_OWNER_ID,
            entityType: 'column',
            id: 'deleted-column',
            serverRevision: null,
            deletedLocally: true,
            fields: {
                collectionId,
                label: 'Deleted',
                dataType: 'enum',
                position: 2,
                enumValues: [],
                createdAt: '2026-12-27T10:00:00.000Z',
            },
        });
        expect(await library.updateColumn('deleted-column', { label: 'Condition' }))
            .toEqual({ status: 'not-found' });
        expect(await repository.listOutbox(GUEST_OWNER_ID)).toEqual(outboxBefore);
    });

    it('updateColumn ignores enum values supplied for a non-enum column', async () => {
        const { repository, library } = configureLibrary();
        const created = await createValidCollection(library, 'Vinyls');
        const year = await library.createColumn(created.collection.id, {
            label: 'Year',
            dataType: 'number',
        });
        if (year.status !== 'created') throw new Error('expected created column');
        const outboxBefore = await repository.listOutbox(GUEST_OWNER_ID);

        const unchanged = await library.updateColumn(year.column.id, {
            label: 'Year',
            enumValues: [{ id: 'm', label: 'M' }],
        });
        expect(unchanged.status).toBe('saved');
        if (unchanged.status !== 'saved') return;
        expect(unchanged.column.enumValues).toBeNull();
        expect(await repository.listOutbox(GUEST_OWNER_ID)).toEqual(outboxBefore);

        const renamed = await library.updateColumn(year.column.id, {
            label: 'Released',
            enumValues: [{ id: 'm', label: 'M' }],
        });
        expect(renamed.status).toBe('saved');
        if (renamed.status !== 'saved') return;
        expect(renamed.column).toMatchObject({ label: 'Released', enumValues: null });
        const operations = newOperations(
            outboxBefore,
            await repository.listOutbox(GUEST_OWNER_ID),
        );
        expect(operations).toHaveLength(1);
        expect(operations[0]).toMatchObject({
            entityType: 'column',
            entityId: year.column.id,
            kind: 'patch',
            field: 'label',
            value: 'Released',
        });
        expect((await repository.getLive(GUEST_OWNER_ID, 'column', year.column.id))
            ?.fields['enumValues']).toBeNull();
    });
});

describe('LibraryService presets', () => {
    beforeEach(() => {
        TestBed.resetTestingModule();
        vi.useFakeTimers({ toFake: ['Date'] });
        vi.setSystemTime(new Date('2026-12-27T10:00:00.000Z'));
    });

    afterEach(() => {
        vi.useRealTimers();
        vi.restoreAllMocks();
        TestBed.resetTestingModule();
    });

    it('creates a Vinyls collection with five columns and six create operations in one transaction', async () => {
        const { repository, library } = configureLibrary();

        const result = await library.createCollection({
            name: 'Records',
            description: 'My vinyls',
            preset: 'vinyls',
        });
        expect(result.status).toBe('created');
        if (result.status !== 'created') return;
        const collectionId = result.collection.id;

        const columns = (await repository.readLive(GUEST_OWNER_ID, 'column'))
            .filter((record) => record.fields['collectionId'] === collectionId)
            .sort((left, right) => Number(left.fields['position']) - Number(right.fields['position']));
        expect(columns).toHaveLength(5);
        expect(columns.map((column) => column.fields['label']))
            .toEqual(['Name', 'Artist', 'Condition', 'Year', 'Notes']);
        expect(columns.map((column) => column.fields['dataType']))
            .toEqual(['text', 'text', 'enum', 'number', 'text']);
        expect(columns.map((column) => column.fields['position'])).toEqual([1, 2, 3, 4, 5]);
        expect(columns.every((column) => column.fields['createdAt'] === '2026-12-27T10:00:00.000Z'))
            .toBe(true);
        expect(new Set(columns.map((column) => column.id)).size).toBe(5);
        expect(columns[0].fields['enumValues']).toBeNull();
        expect(columns[1].fields['enumValues']).toBeNull();
        expect(columns[3].fields['enumValues']).toBeNull();
        expect(columns[4].fields['enumValues']).toBeNull();

        const conditionValues = columns[2].fields['enumValues'] as { id: string; label: string }[];
        expect(conditionValues.map((value) => value.label))
            .toEqual(['M', 'NM', 'VG+', 'VG', 'G+', 'G', 'F', 'P']);
        expect(conditionValues.map((value) => value.id)).toEqual([
            'vinyls-condition-m',
            'vinyls-condition-nm',
            'vinyls-condition-vg-plus',
            'vinyls-condition-vg',
            'vinyls-condition-g-plus',
            'vinyls-condition-g',
            'vinyls-condition-f',
            'vinyls-condition-p',
        ]);

        const outbox = await repository.listOutbox(GUEST_OWNER_ID);
        expect(outbox).toHaveLength(6);
        expect(outbox.every((operation) =>
            operation.kind === 'create'
            && operation.ownerId === GUEST_OWNER_ID
            && operation.submitted === false,
        )).toBe(true);
        expect(outbox.filter((operation) => operation.entityType === 'column')).toHaveLength(5);
        expect(outbox.filter((operation) => operation.entityType === 'collection')).toHaveLength(1);
        expect(new Set(outbox.map((operation) => operation.operationId)).size).toBe(6);

        const details = await library.getCollection(collectionId);
        expect(details?.columns.map((column) => column.label))
            .toEqual(['Name', 'Artist', 'Condition', 'Year', 'Notes']);
        expect(details?.columns[2].enumValues).toEqual(conditionValues);
    });

    it('creates an explicit empty preset with the same Name column as the default', async () => {
        const { repository, library } = configureLibrary();

        const omitted = await library.createCollection({ name: 'Omitted' });
        const explicit = await library.createCollection({ name: 'Explicit', preset: 'empty' });
        expect(omitted.status).toBe('created');
        expect(explicit.status).toBe('created');
        if (omitted.status !== 'created' || explicit.status !== 'created') return;

        const columns = await repository.readLive(GUEST_OWNER_ID, 'column');
        const omittedColumn = columns.find((column) =>
            column.fields['collectionId'] === omitted.collection.id,
        )!;
        const explicitColumn = columns.find((column) =>
            column.fields['collectionId'] === explicit.collection.id,
        )!;
        expect(omittedColumn.fields).toMatchObject({
            label: 'Name',
            dataType: 'text',
            position: 1,
            enumValues: null,
        });
        expect(explicitColumn.fields).toMatchObject({
            label: 'Name',
            dataType: 'text',
            position: 1,
            enumValues: null,
        });
        expect(await repository.listOutbox(GUEST_OWNER_ID)).toHaveLength(4);
    });

    it('refuses a blank name with Vinyls and writes nothing', async () => {
        const { repository, library } = configureLibrary();

        expect(await library.createCollection({ name: '   ', preset: 'vinyls' }))
            .toEqual({ status: 'invalid-name' });

        expect(await repository.readLive(GUEST_OWNER_ID, 'collection')).toEqual([]);
        expect(await repository.readLive(GUEST_OWNER_ID, 'column')).toEqual([]);
        expect(await repository.listOutbox(GUEST_OWNER_ID)).toEqual([]);
    });

    it('lets preset columns be renamed, reordered, and deleted like any other column', async () => {
        const { library } = configureLibrary();
        const created = await library.createCollection({ name: 'Records', preset: 'vinyls' });
        if (created.status !== 'created') throw new Error('expected created collection');
        const collectionId = created.collection.id;
        const details = await library.getCollection(collectionId);
        const columns = details!.columns;
        expect(columns.map((column) => column.label))
            .toEqual(['Name', 'Artist', 'Condition', 'Year', 'Notes']);

        const renamed = await library.updateColumn(columns[1].id, { label: 'Band' });
        expect(renamed.status).toBe('saved');
        if (renamed.status !== 'saved') return;
        expect(renamed.column.label).toBe('Band');

        const reordered = await library.reorderColumn(columns[4].id, 'up');
        expect(reordered.status).toBe('reordered');
        if (reordered.status !== 'reordered') return;
        expect(reordered.columns.map((column) => column.label))
            .toEqual(['Name', 'Band', 'Condition', 'Notes', 'Year']);
        expect(reordered.columns.map((column) => column.position)).toEqual([1, 2, 3, 4, 5]);

        expect(await library.deleteColumn(columns[3].id)).toEqual({ status: 'deleted' });
        const afterDelete = await library.getCollection(collectionId);
        expect(afterDelete?.columns.map((column) => column.label))
            .toEqual(['Name', 'Band', 'Condition', 'Notes']);
    });
});

describe('LibraryService bundles', () => {
    beforeEach(() => {
        TestBed.resetTestingModule();
        vi.useFakeTimers({ toFake: ['Date'] });
        vi.setSystemTime(new Date('2026-12-27T10:00:00.000Z'));
    });

    afterEach(() => {
        vi.useRealTimers();
        vi.restoreAllMocks();
        TestBed.resetTestingModule();
    });

    async function markSubmitted(databaseName: string, operation: OutboxOperation): Promise<void> {
        await putRaw<OutboxOperation>(databaseName, 'outbox', {
            ...operation,
            submitted: true,
            operationId: 'ack-operation',
        });
    }

    async function createBundleRecord(
        repository: SyncRepository,
        id: string,
        createdAt: string,
        name = `Bundle ${id}`,
    ): Promise<void> {
        await repository.create(GUEST_OWNER_ID, [{
            entityType: 'bundle',
            id,
            fields: { name, description: null, visibility: 'private', createdAt },
        }]);
    }

    async function createCollectionRecord(
        repository: SyncRepository,
        id: string,
        fields: { createdAt: string; bundleId: string | null; bundlePosition: number | null },
    ): Promise<void> {
        await repository.create(GUEST_OWNER_ID, [{
            entityType: 'collection',
            id,
            fields: {
                name: `Collection ${id}`,
                description: null,
                visibility: 'private',
                bundleId: fields.bundleId,
                bundlePosition: fields.bundlePosition,
                createdAt: fields.createdAt,
            },
        }]);
    }

    it('creates a bundle with trimmed fields and one bundle create operation', async () => {
        const { repository, library } = configureLibrary();

        const result = await library.createBundle({
            name: '  Records  ',
            description: '  Vinyls and wishlist  ',
        });
        expect(result.status).toBe('created');
        if (result.status !== 'created') return;
        expect(result.bundle).toMatchObject({
            name: 'Records',
            description: 'Vinyls and wishlist',
            visibility: 'private',
            createdAt: '2026-12-27T10:00:00.000Z',
        });
        expect(result.bundle.id).toEqual(expect.any(String));

        const records = await repository.readLive(GUEST_OWNER_ID, 'bundle');
        expect(records).toHaveLength(1);
        expect(records[0].fields).toEqual({
            name: 'Records',
            description: 'Vinyls and wishlist',
            visibility: 'private',
            createdAt: '2026-12-27T10:00:00.000Z',
        });
        const outbox = await repository.listOutbox(GUEST_OWNER_ID, 'bundle');
        expect(outbox).toHaveLength(1);
        expect(outbox[0]).toMatchObject({
            entityType: 'bundle',
            entityId: result.bundle.id,
            kind: 'create',
            submitted: false,
        });
        expect(outbox[0].createFields).toEqual(records[0].fields);
    });

    it('refuses a blank bundle name and writes nothing', async () => {
        const { repository, library } = configureLibrary();

        expect(await library.createBundle({ name: '' })).toEqual({ status: 'invalid-name' });
        expect(await library.createBundle({ name: '   ', description: 'x' }))
            .toEqual({ status: 'invalid-name' });

        expect(await repository.readLive(GUEST_OWNER_ID, 'bundle')).toEqual([]);
        expect(await repository.listOutbox(GUEST_OWNER_ID)).toEqual([]);
    });

    it('maps a blank or missing bundle description to null', async () => {
        const { repository, library } = configureLibrary();

        const blank = await library.createBundle({ name: 'Blank', description: '   ' });
        const missing = await library.createBundle({ name: 'Missing' });
        expect(blank.status).toBe('created');
        expect(missing.status).toBe('created');
        if (blank.status !== 'created' || missing.status !== 'created') return;
        expect(blank.bundle.description).toBeNull();
        expect(missing.bundle.description).toBeNull();

        const records = await repository.readLive(GUEST_OWNER_ID, 'bundle');
        expect(records.every((record) => record.fields['description'] === null)).toBe(true);
    });

    it('updateBundle patches only changed fields and skips no-ops', async () => {
        const { repository, library } = configureLibrary();
        const created = await library.createBundle({ name: 'Records', description: 'Old' });
        if (created.status !== 'created') throw new Error('expected created bundle');
        const bundleId = created.bundle.id;
        const outboxBefore = await repository.listOutbox(GUEST_OWNER_ID);

        const renamed = await library.updateBundle(bundleId, {
            name: '  Vinyls  ',
            description: '  New description  ',
        });
        expect(renamed.status).toBe('saved');
        if (renamed.status !== 'saved') return;
        expect(renamed.bundle).toMatchObject({
            id: bundleId,
            name: 'Vinyls',
            description: 'New description',
            visibility: 'private',
        });
        const outboxAfterRename = await repository.listOutbox(GUEST_OWNER_ID);
        const newOperations = outboxAfterRename.filter((operation) =>
            !outboxBefore.some((previous) => previous.key === operation.key),
        );
        expect(newOperations
            .map((operation) => `${operation.field}:${String(operation.value)}`)
            .sort()).toEqual(['description:New description', 'name:Vinyls']);

        const noop = await library.updateBundle(bundleId, {
            name: 'Vinyls',
            description: 'New description',
        });
        expect(noop.status).toBe('saved');
        expect(await repository.listOutbox(GUEST_OWNER_ID)).toEqual(outboxAfterRename);

        const descriptionOnly = await library.updateBundle(bundleId, {
            name: 'Vinyls',
            description: '   ',
        });
        expect(descriptionOnly.status).toBe('saved');
        if (descriptionOnly.status !== 'saved') return;
        expect(descriptionOnly.bundle.description).toBeNull();
        const outboxAfterClear = await repository.listOutbox(GUEST_OWNER_ID);
        const descriptionOperations = outboxAfterClear.filter((operation) =>
            operation.entityType === 'bundle'
            && operation.kind === 'patch'
            && operation.field === 'description',
        );
        expect(descriptionOperations).toHaveLength(1);
        expect(descriptionOperations[0]).toMatchObject({
            entityType: 'bundle',
            entityId: bundleId,
            kind: 'patch',
            field: 'description',
            value: null,
            version: 2,
        });
        expect(outboxAfterClear.some((operation) =>
            operation.entityType === 'bundle'
            && operation.field === 'name'
            && operation.value === 'Vinyls',
        )).toBe(true);
    });

    it('updateBundle rejects blank names and returns not-found for missing bundles', async () => {
        const { repository, library } = configureLibrary();
        const created = await library.createBundle({ name: 'Records' });
        if (created.status !== 'created') throw new Error('expected created bundle');
        const outboxBefore = await repository.listOutbox(GUEST_OWNER_ID);

        expect(await library.updateBundle(created.bundle.id, { name: '   ' }))
            .toEqual({ status: 'invalid-name' });
        expect(await library.updateBundle('missing', { name: 'Vinyls' }))
            .toEqual({ status: 'not-found' });
        expect(await repository.listOutbox(GUEST_OWNER_ID)).toEqual(outboxBefore);
    });

    it('updateBundle patches visibility only when it changes', async () => {
        const { repository, library } = configureLibrary();
        const created = await library.createBundle({ name: 'Records' });
        if (created.status !== 'created') throw new Error('expected created bundle');
        const bundleId = created.bundle.id;
        expect(created.bundle.visibility).toBe('private');

        const published = await library.updateBundle(bundleId, {
            name: 'Records',
            visibility: 'public',
        });
        expect(published.status).toBe('saved');
        if (published.status !== 'saved') return;
        expect(published.bundle.visibility).toBe('public');
        const outboxAfterPublish = await repository.listOutbox(GUEST_OWNER_ID);
        expect(outboxAfterPublish.filter((operation) =>
            operation.entityType === 'bundle'
            && operation.kind === 'patch'
            && operation.field === 'visibility'
            && operation.value === 'public',
        )).toHaveLength(1);

        const same = await library.updateBundle(bundleId, {
            name: 'Records',
            visibility: 'public',
        });
        expect(same.status).toBe('saved');
        expect(await repository.listOutbox(GUEST_OWNER_ID)).toEqual(outboxAfterPublish);

        const omitted = await library.updateBundle(bundleId, { name: 'Records' });
        expect(omitted.status).toBe('saved');
        if (omitted.status === 'saved') expect(omitted.bundle.visibility).toBe('public');
        expect(await repository.listOutbox(GUEST_OWNER_ID)).toEqual(outboxAfterPublish);

        const hidden = await library.updateBundle(bundleId, {
            name: 'Records',
            visibility: 'private',
        });
        expect(hidden.status).toBe('saved');
        if (hidden.status === 'saved') expect(hidden.bundle.visibility).toBe('private');
        const outboxAfterHide = await repository.listOutbox(GUEST_OWNER_ID);
        expect(outboxAfterHide.filter((operation) =>
            operation.entityType === 'bundle'
            && operation.kind === 'patch'
            && operation.field === 'visibility'
            && operation.value === 'private',
        )).toHaveLength(1);
    });

    it('deleteBundle detaches members and removes an unsubmitted bundle in one transaction', async () => {
        const { databaseName, repository, library } = configureLibrary();
        const created = await library.createBundle({ name: 'Records' });
        if (created.status !== 'created') throw new Error('expected created bundle');
        const bundleId = created.bundle.id;
        const first = await library.createCollection({ name: 'Vinyls', bundleId });
        const second = await library.createCollection({ name: 'Wishlist', bundleId });
        if (first.status !== 'created' || second.status !== 'created') {
            throw new Error('expected created collections');
        }
        await createCollectionRecord(repository, 'no-position', {
            createdAt: '2026-12-27T10:05:00.000Z',
            bundleId,
            bundlePosition: null,
        });
        const applySpy = vi.spyOn(repository, 'apply');

        expect(await library.deleteBundle(bundleId)).toEqual({ status: 'deleted' });

        expect(applySpy).toHaveBeenCalledTimes(1);
        const changeSet = applySpy.mock.calls[0][1];
        expect(changeSet.deletes).toEqual([{ entityType: 'bundle', id: bundleId }]);
        expect(changeSet.patches).toEqual(expect.arrayContaining([
            { entityType: 'collection', id: first.collection.id, field: 'bundleId', value: null },
            {
                entityType: 'collection',
                id: first.collection.id,
                field: 'bundlePosition',
                value: null,
            },
            { entityType: 'collection', id: second.collection.id, field: 'bundleId', value: null },
            {
                entityType: 'collection',
                id: second.collection.id,
                field: 'bundlePosition',
                value: null,
            },
            { entityType: 'collection', id: 'no-position', field: 'bundleId', value: null },
        ]));
        expect(changeSet.patches?.some((patch) =>
            patch.id === 'no-position' && patch.field === 'bundlePosition',
        )).toBe(false);

        expect(await repository.getLive(GUEST_OWNER_ID, 'bundle', bundleId)).toBeNull();
        expect(await getRaw(
            databaseName,
            'entities',
            JSON.stringify([GUEST_OWNER_ID, 'bundle', bundleId]),
        )).toBeUndefined();
        expect(await repository.listOutbox(GUEST_OWNER_ID, 'bundle')).toEqual([]);

        for (const collectionId of [first.collection.id, second.collection.id, 'no-position']) {
            const record = await repository.getLive(GUEST_OWNER_ID, 'collection', collectionId);
            expect(record).not.toBeNull();
            expect(record?.fields['bundleId']).toBeNull();
            expect(record?.fields['bundlePosition']).toBeNull();
        }
        expect(await library.getBundle(bundleId)).toBeNull();
    });

    it('deleteBundle tombstones an acknowledged bundle while detaching its members', async () => {
        const { databaseName, repository, library } = configureLibrary();
        const created = await library.createBundle({ name: 'Records' });
        if (created.status !== 'created') throw new Error('expected created bundle');
        const bundleId = created.bundle.id;
        const member = await library.createCollection({ name: 'Vinyls', bundleId });
        if (member.status !== 'created') throw new Error('expected created collection');
        const bundleCreate = (await repository.listOutbox(GUEST_OWNER_ID, 'bundle'))
            .find((operation) => operation.kind === 'create')!;
        await markSubmitted(databaseName, bundleCreate);

        expect(await library.deleteBundle(bundleId)).toEqual({ status: 'deleted' });

        const rawBundle = await getRaw<EntityRecord>(
            databaseName,
            'entities',
            JSON.stringify([GUEST_OWNER_ID, 'bundle', bundleId]),
        );
        expect(rawBundle?.deletedLocally).toBe(true);
        const bundleOperations = await repository.listOutbox(GUEST_OWNER_ID, 'bundle');
        expect(bundleOperations.map((operation) => operation.kind).sort())
            .toEqual(['create', 'delete']);
        expect(await repository.getLive(GUEST_OWNER_ID, 'collection', member.collection.id))
            .toMatchObject({ fields: { bundleId: null, bundlePosition: null } });
    });

    it('deleteBundle returns not-found for missing or deleted bundles', async () => {
        const { databaseName, repository, library } = configureLibrary();
        expect(await library.deleteBundle('missing')).toEqual({ status: 'not-found' });
        await putRaw<EntityRecord>(databaseName, 'entities', {
            key: JSON.stringify([GUEST_OWNER_ID, 'bundle', 'deleted-bundle']),
            ownerId: GUEST_OWNER_ID,
            entityType: 'bundle',
            id: 'deleted-bundle',
            serverRevision: null,
            deletedLocally: true,
            fields: { name: 'Deleted', description: null, visibility: 'private', createdAt: '2026-12-27T10:00:00.000Z' },
        });
        expect(await library.deleteBundle('deleted-bundle')).toEqual({ status: 'not-found' });
        expect(await repository.listOutbox(GUEST_OWNER_ID)).toEqual([]);
    });

    it('getBundle returns the bundle with live members in tab order and null otherwise', async () => {
        const { databaseName, repository, library } = configureLibrary();
        await createBundleRecord(repository, 'bundle-1', '2026-12-27T10:00:00.000Z');
        await createCollectionRecord(repository, 'late', {
            createdAt: '2026-12-27T10:01:00.000Z',
            bundleId: 'bundle-1',
            bundlePosition: 2,
        });
        await createCollectionRecord(repository, 'first', {
            createdAt: '2026-12-27T10:02:00.000Z',
            bundleId: 'bundle-1',
            bundlePosition: 1,
        });
        await createCollectionRecord(repository, 'missing-position', {
            createdAt: '2026-12-27T09:00:00.000Z',
            bundleId: 'bundle-1',
            bundlePosition: null,
        });
        await createCollectionRecord(repository, 'standalone', {
            createdAt: '2026-12-27T10:03:00.000Z',
            bundleId: null,
            bundlePosition: null,
        });
        await putRaw<EntityRecord>(databaseName, 'entities', {
            key: JSON.stringify([GUEST_OWNER_ID, 'collection', 'deleted-member']),
            ownerId: GUEST_OWNER_ID,
            entityType: 'collection',
            id: 'deleted-member',
            serverRevision: null,
            deletedLocally: true,
            fields: {
                name: 'Deleted',
                description: null,
                visibility: 'private',
                bundleId: 'bundle-1',
                bundlePosition: 0,
                createdAt: '2026-12-27T08:00:00.000Z',
            },
        });

        const details = await library.getBundle('bundle-1');
        expect(details?.bundle).toMatchObject({
            id: 'bundle-1',
            name: 'Bundle bundle-1',
            visibility: 'private',
        });
        expect(details?.collections.map((collection) => collection.id))
            .toEqual(['first', 'late', 'missing-position']);

        expect(await library.getBundle('missing')).toBeNull();
        await putRaw<EntityRecord>(databaseName, 'entities', {
            key: JSON.stringify([GUEST_OWNER_ID, 'bundle', 'deleted-bundle']),
            ownerId: GUEST_OWNER_ID,
            entityType: 'bundle',
            id: 'deleted-bundle',
            serverRevision: null,
            deletedLocally: true,
            fields: { name: 'Deleted', description: null, visibility: 'private', createdAt: '2026-12-27T10:00:00.000Z' },
        });
        expect(await library.getBundle('deleted-bundle')).toBeNull();
    });

    it('listBundles returns newest bundles with live member counts and excludes other owners and deleted bundles', async () => {
        const { databaseName, repository, library } = configureLibrary();
        await createBundleRecord(repository, 'older', '2026-12-27T09:00:00.000Z');
        await createBundleRecord(repository, 'newer', '2026-12-27T11:00:00.000Z');
        await createBundleRecord(repository, 'tied-a', '2026-12-27T10:00:00.000Z');
        await createBundleRecord(repository, 'tied-b', '2026-12-27T10:00:00.000Z');
        await createCollectionRecord(repository, 'member-one', {
            createdAt: '2026-12-27T10:00:00.000Z',
            bundleId: 'older',
            bundlePosition: 1,
        });
        await createCollectionRecord(repository, 'member-two', {
            createdAt: '2026-12-27T10:01:00.000Z',
            bundleId: 'older',
            bundlePosition: 2,
        });
        await createCollectionRecord(repository, 'standalone', {
            createdAt: '2026-12-27T10:02:00.000Z',
            bundleId: null,
            bundlePosition: null,
        });
        await putRaw<EntityRecord>(databaseName, 'entities', {
            key: JSON.stringify([GUEST_OWNER_ID, 'collection', 'deleted-member']),
            ownerId: GUEST_OWNER_ID,
            entityType: 'collection',
            id: 'deleted-member',
            serverRevision: null,
            deletedLocally: true,
            fields: {
                name: 'Deleted',
                description: null,
                visibility: 'private',
                bundleId: 'older',
                bundlePosition: 3,
                createdAt: '2026-12-27T10:03:00.000Z',
            },
        });
        await putRaw<EntityRecord>(databaseName, 'entities', {
            key: JSON.stringify([GUEST_OWNER_ID, 'bundle', 'deleted-bundle']),
            ownerId: GUEST_OWNER_ID,
            entityType: 'bundle',
            id: 'deleted-bundle',
            serverRevision: null,
            deletedLocally: true,
            fields: { name: 'Deleted', description: null, visibility: 'private', createdAt: '2026-12-27T12:00:00.000Z' },
        });
        await repository.create('other-owner', [{
            entityType: 'bundle',
            id: 'other-bundle',
            fields: { name: 'Other', description: null, visibility: 'private', createdAt: '2026-12-27T12:00:00.000Z' },
        }]);

        const bundles = await library.listBundles();
        expect(bundles.map((summary) => summary.bundle.id)).toEqual([
            'newer',
            ...['tied-a', 'tied-b'].sort((left, right) => left < right ? -1 : left > right ? 1 : 0),
            'older',
        ]);
        expect(bundles.find((summary) => summary.bundle.id === 'older')?.memberCount).toBe(2);
        expect(bundles.find((summary) => summary.bundle.id === 'newer')?.memberCount).toBe(0);
    });

    it('listStandaloneCollections returns only live standalone collections newest first', async () => {
        const { databaseName, repository, library } = configureLibrary();
        await createBundleRecord(repository, 'bundle-1', '2026-12-27T10:00:00.000Z');
        await createCollectionRecord(repository, 'standalone-old', {
            createdAt: '2026-12-27T09:00:00.000Z',
            bundleId: null,
            bundlePosition: null,
        });
        await createCollectionRecord(repository, 'standalone-new', {
            createdAt: '2026-12-27T11:00:00.000Z',
            bundleId: null,
            bundlePosition: null,
        });
        await createCollectionRecord(repository, 'bundled', {
            createdAt: '2026-12-27T12:00:00.000Z',
            bundleId: 'bundle-1',
            bundlePosition: 1,
        });
        await putRaw<EntityRecord>(databaseName, 'entities', {
            key: JSON.stringify([GUEST_OWNER_ID, 'collection', 'deleted-standalone']),
            ownerId: GUEST_OWNER_ID,
            entityType: 'collection',
            id: 'deleted-standalone',
            serverRevision: null,
            deletedLocally: true,
            fields: {
                name: 'Deleted',
                description: null,
                visibility: 'private',
                bundleId: null,
                bundlePosition: null,
                createdAt: '2026-12-27T13:00:00.000Z',
            },
        });

        const standalone = await library.listStandaloneCollections();
        expect(standalone.map((collection) => collection.id))
            .toEqual(['standalone-new', 'standalone-old']);
    });

    it('createCollection with a bundleId assigns tab membership in the same create transaction', async () => {
        const { repository, library } = configureLibrary();
        const created = await library.createBundle({ name: 'Records' });
        if (created.status !== 'created') throw new Error('expected created bundle');
        const bundleId = created.bundle.id;
        const first = await library.createCollection({
            name: 'Vinyls',
            description: 'Owned',
            preset: 'vinyls',
            bundleId,
        });
        expect(first.status).toBe('created');
        if (first.status !== 'created') return;
        expect(first.collection).toMatchObject({
            name: 'Vinyls',
            bundleId,
            bundlePosition: 1,
            visibility: 'private',
        });
        const createSpy = vi.spyOn(repository, 'create');
        const second = await library.createCollection({ name: 'Wishlist', bundleId });
        expect(second.status).toBe('created');
        if (second.status !== 'created') return;
        expect(second.collection).toMatchObject({ bundleId, bundlePosition: 2 });
        expect(createSpy).toHaveBeenCalledTimes(1);
        const creates = createSpy.mock.calls[0][1];
        expect(creates.map((entity) => entity.entityType)).toEqual(['collection', 'column']);
        expect(creates[0].fields).toEqual({
            name: 'Wishlist',
            description: null,
            visibility: 'private',
            bundleId,
            bundlePosition: 2,
            createdAt: '2026-12-27T10:00:00.000Z',
        });

        const details = await library.getBundle(bundleId);
        expect(details?.collections.map((collection) => [collection.name, collection.bundlePosition]))
            .toEqual([['Vinyls', 1], ['Wishlist', 2]]);
        const outbox = await repository.listOutbox(GUEST_OWNER_ID);
        expect(outbox.filter((operation) => operation.entityType === 'collection')).toHaveLength(2);
        expect(outbox.filter((operation) => operation.entityType === 'column')).toHaveLength(6);
    });

    it('createCollection refuses a missing or deleted bundle and writes nothing', async () => {
        const { databaseName, repository, library } = configureLibrary();
        const outboxBefore = await repository.listOutbox(GUEST_OWNER_ID);
        expect(await library.createCollection({ name: 'Vinyls', bundleId: 'missing' }))
            .toEqual({ status: 'bundle-not-found' });
        await putRaw<EntityRecord>(databaseName, 'entities', {
            key: JSON.stringify([GUEST_OWNER_ID, 'bundle', 'deleted-bundle']),
            ownerId: GUEST_OWNER_ID,
            entityType: 'bundle',
            id: 'deleted-bundle',
            serverRevision: null,
            deletedLocally: true,
            fields: { name: 'Deleted', description: null, visibility: 'private', createdAt: '2026-12-27T10:00:00.000Z' },
        });
        expect(await library.createCollection({ name: 'Vinyls', bundleId: 'deleted-bundle' }))
            .toEqual({ status: 'bundle-not-found' });

        expect(await repository.readLive(GUEST_OWNER_ID, 'collection')).toEqual([]);
        expect(await repository.readLive(GUEST_OWNER_ID, 'column')).toEqual([]);
        expect(await repository.listOutbox(GUEST_OWNER_ID)).toEqual(outboxBefore);
    });

    it('addCollectionToBundle patches membership and next position in one transaction', async () => {
        const { repository, library } = configureLibrary();
        const created = await library.createBundle({ name: 'Records' });
        if (created.status !== 'created') throw new Error('expected created bundle');
        const bundleId = created.bundle.id;
        const existing = await library.createCollection({ name: 'Vinyls', bundleId });
        const standalone = await library.createCollection({ name: 'Wishlist' });
        if (existing.status !== 'created' || standalone.status !== 'created') {
            throw new Error('expected created collections');
        }
        const outboxBefore = await repository.listOutbox(GUEST_OWNER_ID);
        const applySpy = vi.spyOn(repository, 'apply');

        const result = await library.addCollectionToBundle(bundleId, standalone.collection.id);
        expect(result.status).toBe('added');
        if (result.status !== 'added') return;
        expect(result.collection).toMatchObject({
            id: standalone.collection.id,
            bundleId,
            bundlePosition: 2,
        });
        expect(applySpy).toHaveBeenCalledTimes(1);
        expect(applySpy.mock.calls[0][1].patches).toEqual([
            {
                entityType: 'collection',
                id: standalone.collection.id,
                field: 'bundleId',
                value: bundleId,
            },
            {
                entityType: 'collection',
                id: standalone.collection.id,
                field: 'bundlePosition',
                value: 2,
            },
        ]);
        const stored = await repository.getLive(GUEST_OWNER_ID, 'collection', standalone.collection.id);
        expect(stored?.fields).toMatchObject({ bundleId, bundlePosition: 2 });

        const operations = (await repository.listOutbox(GUEST_OWNER_ID)).filter((operation) =>
            !outboxBefore.some((previous) => previous.key === operation.key),
        );
        expect(operations.map((operation) => `${operation.field}:${String(operation.value)}`).sort())
            .toEqual(['bundleId:' + bundleId, 'bundlePosition:2']);
    });

    it('addCollectionToBundle refuses collections already in a bundle and missing targets without writing', async () => {
        const { repository, library } = configureLibrary();
        const bundle = await library.createBundle({ name: 'Records' });
        const otherBundle = await library.createBundle({ name: 'Other' });
        if (bundle.status !== 'created' || otherBundle.status !== 'created') {
            throw new Error('expected created bundles');
        }
        const member = await library.createCollection({ name: 'Vinyls', bundleId: bundle.bundle.id });
        if (member.status !== 'created') throw new Error('expected created collection');
        const outboxBefore = await repository.listOutbox(GUEST_OWNER_ID);

        expect(await library.addCollectionToBundle(bundle.bundle.id, member.collection.id))
            .toEqual({ status: 'already-in-bundle' });
        expect(await library.addCollectionToBundle(otherBundle.bundle.id, member.collection.id))
            .toEqual({ status: 'already-in-bundle' });
        expect(await library.addCollectionToBundle('missing', member.collection.id))
            .toEqual({ status: 'bundle-not-found' });
        expect(await library.addCollectionToBundle(bundle.bundle.id, 'missing'))
            .toEqual({ status: 'collection-not-found' });

        expect(await repository.getLive(GUEST_OWNER_ID, 'collection', member.collection.id))
            .toMatchObject({ fields: { bundleId: bundle.bundle.id, bundlePosition: 1 } });
        expect(await repository.listOutbox(GUEST_OWNER_ID)).toEqual(outboxBefore);
    });

    it('removeCollectionFromBundle clears membership in one transaction', async () => {
        const { repository, library } = configureLibrary();
        const bundle = await library.createBundle({ name: 'Records' });
        if (bundle.status !== 'created') throw new Error('expected created bundle');
        const member = await library.createCollection({ name: 'Vinyls', bundleId: bundle.bundle.id });
        if (member.status !== 'created') throw new Error('expected created collection');
        const outboxBefore = await repository.listOutbox(GUEST_OWNER_ID);
        const applySpy = vi.spyOn(repository, 'apply');

        const result = await library.removeCollectionFromBundle(
            bundle.bundle.id,
            member.collection.id,
        );
        expect(result.status).toBe('removed');
        if (result.status !== 'removed') return;
        expect(result.collection).toMatchObject({
            id: member.collection.id,
            bundleId: null,
            bundlePosition: null,
        });
        expect(applySpy).toHaveBeenCalledTimes(1);
        expect(applySpy.mock.calls[0][1].patches).toEqual([
            {
                entityType: 'collection',
                id: member.collection.id,
                field: 'bundleId',
                value: null,
            },
            {
                entityType: 'collection',
                id: member.collection.id,
                field: 'bundlePosition',
                value: null,
            },
        ]);
        expect(await repository.getLive(GUEST_OWNER_ID, 'collection', member.collection.id))
            .toMatchObject({ fields: { bundleId: null, bundlePosition: null } });
        expect(await library.listStandaloneCollections()).toHaveLength(1);
        const operations = (await repository.listOutbox(GUEST_OWNER_ID)).filter((operation) =>
            !outboxBefore.some((previous) => previous.key === operation.key),
        );
        expect(operations.map((operation) => `${operation.field}:${String(operation.value)}`).sort())
            .toEqual(['bundleId:null', 'bundlePosition:null']);
    });

    it('removeCollectionFromBundle refuses non-members and missing bundles without writing', async () => {
        const { repository, library } = configureLibrary();
        const bundle = await library.createBundle({ name: 'Records' });
        const otherBundle = await library.createBundle({ name: 'Other' });
        if (bundle.status !== 'created' || otherBundle.status !== 'created') {
            throw new Error('expected created bundles');
        }
        const standalone = await library.createCollection({ name: 'Wishlist' });
        const otherMember = await library.createCollection({
            name: 'Other list',
            bundleId: otherBundle.bundle.id,
        });
        if (standalone.status !== 'created' || otherMember.status !== 'created') {
            throw new Error('expected created collections');
        }
        const outboxBefore = await repository.listOutbox(GUEST_OWNER_ID);

        expect(await library.removeCollectionFromBundle(bundle.bundle.id, standalone.collection.id))
            .toEqual({ status: 'not-a-member' });
        expect(await library.removeCollectionFromBundle(bundle.bundle.id, otherMember.collection.id))
            .toEqual({ status: 'not-a-member' });
        expect(await library.removeCollectionFromBundle('missing', standalone.collection.id))
            .toEqual({ status: 'bundle-not-found' });
        expect(await library.removeCollectionFromBundle(bundle.bundle.id, 'missing'))
            .toEqual({ status: 'not-a-member' });

        expect(await repository.getLive(GUEST_OWNER_ID, 'collection', otherMember.collection.id))
            .toMatchObject({
                fields: { bundleId: otherBundle.bundle.id, bundlePosition: 1 },
            });
        expect(await repository.listOutbox(GUEST_OWNER_ID)).toEqual(outboxBefore);
    });

    it('deleting a member collection removes its tab and leaves the bundle live', async () => {
        const { repository, library } = configureLibrary();
        const bundle = await library.createBundle({ name: 'Records' });
        if (bundle.status !== 'created') throw new Error('expected created bundle');
        const first = await library.createCollection({ name: 'Vinyls', bundleId: bundle.bundle.id });
        const second = await library.createCollection({ name: 'Wishlist', bundleId: bundle.bundle.id });
        if (first.status !== 'created' || second.status !== 'created') {
            throw new Error('expected created collections');
        }

        expect(await library.deleteCollection(first.collection.id)).toEqual({ status: 'deleted' });

        const details = await library.getBundle(bundle.bundle.id);
        expect(details?.bundle.id).toBe(bundle.bundle.id);
        expect(details?.collections.map((collection) => collection.id))
            .toEqual([second.collection.id]);
        const summaries = await library.listBundles();
        expect(summaries.find((summary) => summary.bundle.id === bundle.bundle.id)?.memberCount)
            .toBe(1);
        expect(await repository.getLive(GUEST_OWNER_ID, 'bundle', bundle.bundle.id)).not.toBeNull();
    });
});

describe('LibraryService owner scopes', () => {
    function makeUser(id: string): User {
        return {
            id,
            app_metadata: {},
            user_metadata: {},
            aud: 'authenticated',
            created_at: '2026-12-28T00:00:00.000Z',
            email: `${id}@mycollections.test`,
        };
    }

    function collectionEntity(ownerId: string, id: string, name: string) {
        return {
            entityType: 'collection' as const,
            id,
            fields: {
                name,
                description: null,
                visibility: 'private',
                bundleId: null,
                bundlePosition: null,
                createdAt: '2026-12-28T10:00:00.000Z',
            },
        };
    }

    beforeEach(() => {
        TestBed.resetTestingModule();
    });

    afterEach(() => {
        vi.restoreAllMocks();
        TestBed.resetTestingModule();
    });

    it('resolves the owner scope before reads and writes so claimed guest data lands in the account', async () => {
        const { repository, library } = configureLibrary({
            initialized: true,
            user: makeUser('account-a'),
        });
        await repository.create(GUEST_OWNER_ID, [
            collectionEntity(GUEST_OWNER_ID, 'guest-collection', 'Guest Vinyls'),
        ]);

        const collections = await library.listCollections();
        expect(collections.map((collection) => collection.name)).toEqual(['Guest Vinyls']);
        expect(await repository.readLive(GUEST_OWNER_ID, 'collection')).toEqual([]);
        expect((await repository.readLive('account-a', 'collection')).map((record) => record.id))
            .toEqual(['guest-collection']);

        const created = await library.createCollection({ name: 'Account Books' });
        expect(created.status).toBe('created');
        if (created.status !== 'created') return;
        const stored = await repository.readLive('account-a', 'collection');
        expect(stored.map((record) => record.id).sort()).toEqual(
            [created.collection.id, 'guest-collection'].sort(),
        );
        expect(await repository.readLive(GUEST_OWNER_ID, 'collection')).toEqual([]);
    });

    it('keeps account data invisible to the guest and isolates different accounts on sign-in and sign-out', async () => {
        const { repository, library, auth } = configureLibrary({
            initialized: true,
            user: null,
        });
        await library.createCollection({ name: 'Guest Books' });
        await repository.create('account-a', [
            collectionEntity('account-a', 'collection-a', 'Account A Vinyls'),
        ]);
        await repository.create('account-b', [
            collectionEntity('account-b', 'collection-b', 'Account B Vinyls'),
        ]);

        expect((await library.listCollections()).map((collection) => collection.name))
            .toEqual(['Guest Books']);

        auth.user.set(makeUser('account-a'));
        expect((await library.listCollections()).map((collection) => collection.name).sort())
            .toEqual(['Account A Vinyls', 'Guest Books']);
        expect(await repository.readLive(GUEST_OWNER_ID, 'collection')).toEqual([]);

        auth.user.set(null);
        expect(await library.listCollections()).toEqual([]);

        auth.user.set(makeUser('account-b'));
        expect((await library.listCollections()).map((collection) => collection.name))
            .toEqual(['Account B Vinyls']);
        const accountARecords = await repository.readLive('account-a', 'collection');
        expect(accountARecords).toHaveLength(2);
        expect(accountARecords.map((record) => record.id)).toContain('collection-a');
        expect(accountARecords.map((record) => record.id)).not.toContain('collection-b');
    });

    it('triggers sync after an account-scope write and never after a guest write or read', async () => {
        const guestContext = configureLibrary({ initialized: true, user: null });
        await guestContext.library.createCollection({ name: 'Guest Vinyls' });
        await guestContext.library.listCollections();
        expect(guestContext.syncEngine.requestSync).not.toHaveBeenCalled();

        TestBed.resetTestingModule();
        const accountContext = configureLibrary({
            initialized: true,
            user: makeUser('account-a'),
        });
        await accountContext.library.listCollections();
        await vi.waitFor(() => {
            expect(accountContext.syncEngine.pull).toHaveBeenCalled();
        });
        accountContext.syncEngine.requestSync.mockClear();

        await accountContext.library.createCollection({ name: 'Account Vinyls' });

        expect(accountContext.syncEngine.requestSync).toHaveBeenCalledTimes(1);
        expect(accountContext.syncEngine.requestSync).toHaveBeenCalledWith('account-a');
    });

    it('triggers sync only after an account-scope write that changes data', async () => {
        const { library, syncEngine } = configureLibrary({
            initialized: true,
            user: makeUser('account-a'),
        });
        const created = await library.createCollection({ name: 'Vinyls' });
        if (created.status !== 'created') throw new Error('expected created collection');
        await vi.waitFor(() => {
            expect(syncEngine.pull).toHaveBeenCalled();
        });
        syncEngine.requestSync.mockClear();

        await library.updateCollection(created.collection.id, { name: 'Vinyls' });
        expect(syncEngine.requestSync).not.toHaveBeenCalled();

        await library.updateCollection(created.collection.id, { name: 'Records' });
        expect(syncEngine.requestSync).toHaveBeenCalledTimes(1);
        expect(syncEngine.requestSync).toHaveBeenCalledWith('account-a');
    });

    it('reports guest collections as synced regardless of guest outbox operations', async () => {
        const { library } = configureLibrary({ initialized: true, user: null });
        const created = await library.createCollection({ name: 'Vinyls' });
        if (created.status !== 'created') throw new Error('expected created collection');

        expect(await library.getCollectionSyncState(created.collection.id)).toBe('synced');
    });

    it('derives the collection sync state from its own outbox operations', async () => {
        const { repository, library } = configureLibrary({
            initialized: true,
            user: makeUser('account-a'),
        });
        await library.listCollections();
        expect(await library.getCollectionSyncState('collection-1')).toBe('synced');

        await repository.create('account-a', [
            collectionEntity('account-a', 'collection-1', 'Vinyls'),
        ]);
        expect(await library.getCollectionSyncState('collection-1')).toBe('pending');

        const [operation] = await repository.listOutbox('account-a');
        await repository.markOperationFailed('account-a', operation.key);
        expect(await library.getCollectionSyncState('collection-1')).toBe('failed');
    });

    it('counts column, entry, and cell operations toward their collection only', async () => {
        const { repository, library } = configureLibrary({
            initialized: true,
            user: makeUser('account-a'),
        });
        await library.listCollections();
        await repository.create('account-a', [
            {
                entityType: 'bundle',
                id: 'bundle-1',
                fields: { name: 'Records', description: null, visibility: 'private', createdAt: '2026-12-28T10:00:00.000Z' },
            },
            { entityType: 'profile', id: 'account-a', fields: { displayName: 'Ada' } },
            collectionEntity('account-a', 'collection-other', 'Other'),
            collectionEntity('account-a', 'collection-1', 'Vinyls'),
            {
                entityType: 'column',
                id: 'column-1',
                fields: {
                    collectionId: 'collection-1',
                    label: 'Name',
                    dataType: 'text',
                    position: 1,
                    enumValues: null,
                    createdAt: '2026-12-28T10:00:00.000Z',
                },
            },
            {
                entityType: 'entry',
                id: 'entry-1',
                fields: { collectionId: 'collection-1', createdAt: '2026-12-28T10:00:00.000Z' },
            },
            {
                entityType: 'entry_value',
                id: 'cell-1',
                fields: {
                    collectionId: 'collection-1',
                    entryId: 'entry-1',
                    columnId: 'column-1',
                    value: 'Dark Side',
                },
            },
        ]);

        const failingNonMembers = (await repository.listOutbox('account-a')).filter((operation) =>
            operation.entityType === 'bundle'
            || operation.entityType === 'profile'
            || (operation.entityType === 'collection' && operation.entityId === 'collection-other'),
        );
        expect(failingNonMembers.length).toBeGreaterThan(0);
        for (const operation of failingNonMembers) {
            await repository.markOperationFailed('account-a', operation.key);
        }
        expect(await library.getCollectionSyncState('collection-1')).toBe('pending');

        const collectionOperation = (await repository.listOutbox('account-a')).find((operation) =>
            operation.entityType === 'collection' && operation.entityId === 'collection-1',
        )!;
        await repository.retireOperation('account-a', collectionOperation.key);
        for (const entity of [
            { entityType: 'column' as const, id: 'column-1', key: 'column' },
            { entityType: 'entry' as const, id: 'entry-1', key: 'entry' },
            { entityType: 'entry_value' as const, id: 'cell-1', key: 'cell' },
        ]) {
            const operation = (await repository.listOutbox('account-a')).find((candidate) =>
                candidate.entityType === entity.entityType && candidate.entityId === entity.id,
            )!;
            await repository.markOperationFailed('account-a', operation.key);
            expect(await library.getCollectionSyncState('collection-1')).toBe('failed');
            await repository.retireEntity('account-a', entity.entityType, entity.id);
            const remaining = (await repository.listOutbox('account-a')).filter((candidate) =>
                candidate.entityType === 'column'
                || candidate.entityType === 'entry'
                || candidate.entityType === 'entry_value',
            );
            if (remaining.length === 0) {
                expect(await library.getCollectionSyncState('collection-1')).toBe('synced');
            }
        }
    });

    it('counts operations on locally tombstoned child records toward their collection', async () => {
        const { repository, library } = configureLibrary({
            initialized: true,
            user: makeUser('account-a'),
        });
        await library.listCollections();
        await repository.create('account-a', [
            collectionEntity('account-a', 'collection-1', 'Vinyls'),
            {
                entityType: 'column',
                id: 'column-1',
                fields: {
                    collectionId: 'collection-1',
                    label: 'Name',
                    dataType: 'text',
                    position: 1,
                    enumValues: null,
                    createdAt: '2026-12-28T10:00:00.000Z',
                },
            },
        ]);
        const collectionOperation = (await repository.listOutbox('account-a')).find((operation) =>
            operation.entityType === 'collection')!;
        await repository.retireOperation('account-a', collectionOperation.key);
        const columnOperation = (await repository.listOutbox('account-a')).find((operation) =>
            operation.entityType === 'column')!;
        await repository.markOperationSubmitted('account-a', columnOperation.key);
        await repository.apply('account-a', {
            deletes: [{ entityType: 'column', id: 'column-1' }],
        });

        expect(await repository.getRecord('account-a', 'column', 'column-1'))
            .toMatchObject({ deletedLocally: true });
        expect(await library.getCollectionSyncState('collection-1')).toBe('pending');
    });

    describe('LibraryService limits', () => {
        const limitRow = (key: string, value: number): AppLimitRow => ({ key, value });

        it('blocks createEntry at the cached entry cap without writing and allows one below', async () => {
            const { repository, library, limitsService } = configureLibrary({
                limits: { rows: [limitRow('max_entries_per_collection', 2)] },
            });
            await limitsService.initialize();

            const created = await library.createCollection({ name: 'Vinyls' });
            expect(created.status).toBe('created');
            if (created.status !== 'created') return;
            const collectionId = created.collection.id;
            const columnId = (await library.getCollection(collectionId))!.columns[0].id;

            expect((await library.createEntry(collectionId, { [columnId]: 'One' })).status)
                .toBe('created');
            expect((await library.createEntry(collectionId, { [columnId]: 'Two' })).status)
                .toBe('created');

            const entriesBefore = await repository.readLive(GUEST_OWNER_ID, 'entry');
            const outboxBefore = await repository.listOutbox(GUEST_OWNER_ID);

            const blocked = await library.createEntry(collectionId, { [columnId]: 'Three' });
            expect(blocked).toEqual({
                status: 'limit-reached',
                limit: 'max_entries_per_collection',
                max: 2,
            });
            expect(await repository.readLive(GUEST_OWNER_ID, 'entry')).toHaveLength(entriesBefore.length);
            expect(await repository.readLive(GUEST_OWNER_ID, 'entry_value')).toHaveLength(2);
            expect(await repository.listOutbox(GUEST_OWNER_ID)).toHaveLength(outboxBefore.length);
        });

        it('blocks createColumn at the cached column cap without writing and allows one below', async () => {
            const { repository, library, limitsService } = configureLibrary({
                limits: { rows: [limitRow('max_columns_per_collection', 2)] },
            });
            await limitsService.initialize();

            const created = await library.createCollection({ name: 'Vinyls' });
            expect(created.status).toBe('created');
            if (created.status !== 'created') return;
            const collectionId = created.collection.id;

            expect((await library.createColumn(collectionId, { label: 'Artist', dataType: 'text' })).status)
                .toBe('created');
            const outboxBefore = await repository.listOutbox(GUEST_OWNER_ID);

            const blocked = await library.createColumn(collectionId, {
                label: 'Year',
                dataType: 'number',
            });
            expect(blocked).toEqual({
                status: 'limit-reached',
                limit: 'max_columns_per_collection',
                max: 2,
            });
            expect(await repository.readLive(GUEST_OWNER_ID, 'column')).toHaveLength(2);
            expect(await repository.listOutbox(GUEST_OWNER_ID)).toHaveLength(outboxBefore.length);
        });

        it('blocks createCollection when a preset exceeds the cached column cap', async () => {
            const { repository, library, limitsService } = configureLibrary({
                limits: { rows: [limitRow('max_columns_per_collection', 4)] },
            });
            await limitsService.initialize();

            const outboxBefore = await repository.listOutbox(GUEST_OWNER_ID);
            const blocked = await library.createCollection({ name: 'Vinyls', preset: 'vinyls' });
            expect(blocked).toEqual({
                status: 'limit-reached',
                limit: 'max_columns_per_collection',
                max: 4,
            });
            expect(await repository.readLive(GUEST_OWNER_ID, 'collection')).toHaveLength(0);
            expect(await repository.readLive(GUEST_OWNER_ID, 'column')).toHaveLength(0);
            expect(await repository.listOutbox(GUEST_OWNER_ID)).toHaveLength(outboxBefore.length);

            expect((await library.createCollection({ name: 'Small' })).status).toBe('created');
        });

        it('allows a preset whose columns exactly match the cached column cap', async () => {
            const { library, limitsService } = configureLibrary({
                limits: { rows: [limitRow('max_columns_per_collection', 5)] },
            });
            await limitsService.initialize();

            const created = await library.createCollection({ name: 'Vinyls', preset: 'vinyls' });
            expect(created.status).toBe('created');
        });

        it('blocks createCollection inside a bundle at the cached member cap', async () => {
            const { repository, library, limitsService } = configureLibrary({
                limits: { rows: [limitRow('max_collections_per_bundle', 2)] },
            });
            await limitsService.initialize();

            const bundleResult = await library.createBundle({ name: 'Records' });
            expect(bundleResult.status).toBe('created');
            if (bundleResult.status !== 'created') return;
            const bundleId = bundleResult.bundle.id;

            expect((await library.createCollection({ name: 'One', bundleId })).status).toBe('created');
            expect((await library.createCollection({ name: 'Two', bundleId })).status).toBe('created');
            const outboxBefore = await repository.listOutbox(GUEST_OWNER_ID);

            const blocked = await library.createCollection({ name: 'Three', bundleId });
            expect(blocked).toEqual({
                status: 'limit-reached',
                limit: 'max_collections_per_bundle',
                max: 2,
            });
            expect(await repository.readLive(GUEST_OWNER_ID, 'collection')).toHaveLength(2);
            expect(await repository.listOutbox(GUEST_OWNER_ID)).toHaveLength(outboxBefore.length);
        });

        it('blocks addCollectionToBundle at the cached member cap without writing', async () => {
            const { repository, library, limitsService } = configureLibrary({
                limits: { rows: [limitRow('max_collections_per_bundle', 2)] },
            });
            await limitsService.initialize();

            const bundleResult = await library.createBundle({ name: 'Records' });
            expect(bundleResult.status).toBe('created');
            if (bundleResult.status !== 'created') return;
            const bundleId = bundleResult.bundle.id;
            expect((await library.createCollection({ name: 'One', bundleId })).status).toBe('created');
            expect((await library.createCollection({ name: 'Two', bundleId })).status).toBe('created');
            const standalone = await library.createCollection({ name: 'Standalone' });
            expect(standalone.status).toBe('created');
            if (standalone.status !== 'created') return;
            const outboxBefore = await repository.listOutbox(GUEST_OWNER_ID);

            const blocked = await library.addCollectionToBundle(
                bundleId,
                standalone.collection.id,
            );
            expect(blocked).toEqual({
                status: 'limit-reached',
                limit: 'max_collections_per_bundle',
                max: 2,
            });
            expect(await repository.listOutbox(GUEST_OWNER_ID)).toHaveLength(outboxBefore.length);
            expect(await library.getBundle(bundleId)).toMatchObject({
                collections: [{ name: 'One' }, { name: 'Two' }],
            });
            const stored = await repository.getLive(
                GUEST_OWNER_ID,
                'collection',
                standalone.collection.id,
            );
            expect(stored?.fields['bundleId']).toBeNull();
        });

        it('blocks createBundle at the cached bundles-per-user cap without writing', async () => {
            const { repository, library, limitsService } = configureLibrary({
                limits: { rows: [limitRow('max_bundles_per_user', 2)] },
            });
            await limitsService.initialize();

            expect((await library.createBundle({ name: 'One' })).status).toBe('created');
            expect((await library.createBundle({ name: 'Two' })).status).toBe('created');
            const outboxBefore = await repository.listOutbox(GUEST_OWNER_ID);

            const blocked = await library.createBundle({ name: 'Three' });
            expect(blocked).toEqual({
                status: 'limit-reached',
                limit: 'max_bundles_per_user',
                max: 2,
            });
            expect(await repository.readLive(GUEST_OWNER_ID, 'bundle')).toHaveLength(2);
            expect(await repository.listOutbox(GUEST_OWNER_ID)).toHaveLength(outboxBefore.length);
        });

        it('fails open before the first limits read completes', async () => {
            const pending = new Promise<AppLimitRow[]>(() => undefined);
            const { repository, library, limitsService } = configureLibrary({
                limits: { handler: () => pending },
            });
            expect(limitsService.limits()).toEqual({});

            const created = await library.createCollection({ name: 'Vinyls' });
            expect(created.status).toBe('created');
            if (created.status !== 'created') return;
            const columnId = (await library.getCollection(created.collection.id))!.columns[0].id;
            for (let index = 0; index < 3; index++) {
                expect((await library.createEntry(created.collection.id, {
                    [columnId]: `Row ${index}`,
                })).status).toBe('created');
            }
            expect(await repository.readLive(GUEST_OWNER_ID, 'entry')).toHaveLength(3);
        });

        it('enforces cached keys individually and fails open for missing keys', async () => {
            const { library, limitsService } = configureLibrary({
                limits: {
                    rows: [
                        limitRow('max_columns_per_collection', 1),
                        // No max_entries_per_collection row: entries must fail open.
                    ],
                },
            });
            await limitsService.initialize();

            const created = await library.createCollection({ name: 'Vinyls' });
            expect(created.status).toBe('created');
            if (created.status !== 'created') return;
            const columnId = (await library.getCollection(created.collection.id))!.columns[0].id;

            expect((await library.createColumn(created.collection.id, {
                label: 'Extra',
                dataType: 'text',
            }))).toEqual({
                status: 'limit-reached',
                limit: 'max_columns_per_collection',
                max: 1,
            });
            for (let index = 0; index < 3; index++) {
                expect((await library.createEntry(created.collection.id, {
                    [columnId]: `Row ${index}`,
                })).status).toBe('created');
            }
        });

        it('leaves unrelated writes unaffected when limits are cached', async () => {
            const { library, limitsService } = configureLibrary({
                limits: {
                    rows: [
                        limitRow('max_entries_per_collection', 1),
                        limitRow('max_columns_per_collection', 1),
                        limitRow('max_collections_per_bundle', 1),
                        limitRow('max_bundles_per_user', 1),
                    ],
                },
            });
            await limitsService.initialize();

            const created = await library.createCollection({ name: 'Vinyls' });
            expect(created.status).toBe('created');
            if (created.status !== 'created') return;
            const collectionId = created.collection.id;
            const column = (await library.getCollection(collectionId))!.columns[0];
            const entry = await library.createEntry(collectionId, { [column.id]: 'First' });
            expect(entry.status).toBe('created');
            if (entry.status !== 'created') return;

            expect(await library.updateCollection(collectionId, { name: 'Renamed' }))
                .toMatchObject({ status: 'saved' });
            expect(await library.updateColumn(column.id, { label: 'Title' }))
                .toMatchObject({ status: 'saved' });
            expect(await library.updateEntry(entry.row.entry.id, { [column.id]: 'Second' }))
                .toMatchObject({ status: 'saved' });
        });

        it('changing the source values changes the threshold and reported max', async () => {
            for (const max of [1, 3]) {
                TestBed.resetTestingModule();
                const { repository, library, limitsService } = configureLibrary({
                    limits: { rows: [limitRow('max_entries_per_collection', max)] },
                });
                await limitsService.initialize();

                const created = await library.createCollection({ name: 'Vinyls' });
                expect(created.status).toBe('created');
                if (created.status !== 'created') continue;
                const collectionId = created.collection.id;
                const columnId = (await library.getCollection(collectionId))!.columns[0].id;
                for (let index = 0; index < max; index++) {
                    expect((await library.createEntry(collectionId, {
                        [columnId]: `Row ${index}`,
                    })).status).toBe('created');
                }

                expect(await library.createEntry(collectionId, { [columnId]: 'Over' })).toEqual({
                    status: 'limit-reached',
                    limit: 'max_entries_per_collection',
                    max,
                });
                expect(await repository.readLive(GUEST_OWNER_ID, 'entry')).toHaveLength(max);
            }
        });
    });
});

describe('LibraryService profiles', () => {
    function makeUser(id: string): User {
        return {
            id,
            app_metadata: {},
            user_metadata: {},
            aud: 'authenticated',
            created_at: '2026-12-28T00:00:00.000Z',
            email: `${id}@mycollections.test`,
        };
    }

    function profileEntity(id: string, displayName: string) {
        return {
            entityType: 'profile' as const,
            id,
            fields: { displayName },
        };
    }

    async function configureSignedInProfile(): Promise<ReturnType<typeof configureLibrary>> {
        const context = configureLibrary({
            initialized: true,
            user: makeUser('account-a'),
        });
        await context.repository.create('account-a', [profileEntity('account-a', 'Ada')]);
        await context.library.getProfile();
        await vi.waitFor(() => {
            expect(context.syncEngine.pull).toHaveBeenCalled();
        });
        context.syncEngine.requestSync.mockClear();
        return context;
    }

    beforeEach(() => {
        TestBed.resetTestingModule();
    });

    afterEach(() => {
        vi.restoreAllMocks();
        TestBed.resetTestingModule();
    });

    it('returns null for a guest and for an account without a local profile', async () => {
        const guest = configureLibrary({ initialized: true, user: null });
        expect(await guest.library.getProfile()).toBeNull();

        TestBed.resetTestingModule();
        const account = configureLibrary({
            initialized: true,
            user: makeUser('account-a'),
        });
        expect(await account.library.getProfile()).toBeNull();
    });

    it('maps the pulled local profile for the signed-in account', async () => {
        const { repository, library } = configureLibrary({
            initialized: true,
            user: makeUser('account-a'),
        });
        await repository.create('account-a', [profileEntity('account-a', 'Ada')]);

        expect(await library.getProfile()).toEqual({ id: 'account-a', displayName: 'Ada' });
    });

    it('writes one profile patch in one transaction and schedules sync', async () => {
        const { repository, library, syncEngine } = await configureSignedInProfile();

        const result = await library.updateProfile({ displayName: '  Ada Lovelace  ' });

        expect(result).toEqual({
            status: 'saved',
            profile: { id: 'account-a', displayName: 'Ada Lovelace' },
        });
        const record = await repository.getLive('account-a', 'profile', 'account-a');
        expect(record?.fields['displayName']).toBe('Ada Lovelace');
        const patches = (await repository.listOutbox('account-a')).filter((operation) =>
            operation.entityType === 'profile'
            && operation.entityId === 'account-a'
            && operation.kind === 'patch',
        );
        expect(patches).toHaveLength(1);
        expect(patches[0]).toMatchObject({ field: 'displayName', value: 'Ada Lovelace' });
        expect(syncEngine.requestSync).toHaveBeenCalledTimes(1);
        expect(syncEngine.requestSync).toHaveBeenCalledWith('account-a');
    });

    it('does not write or schedule sync when the display name is unchanged', async () => {
        const { repository, library, syncEngine } = await configureSignedInProfile();
        const before = await repository.listOutbox('account-a');

        const result = await library.updateProfile({ displayName: '  Ada  ' });

        expect(result).toEqual({
            status: 'saved',
            profile: { id: 'account-a', displayName: 'Ada' },
        });
        expect(await repository.listOutbox('account-a')).toEqual(before);
        expect(syncEngine.requestSync).not.toHaveBeenCalled();
    });

    it('refuses a blank display name and a missing profile without writing', async () => {
        const { repository, library, syncEngine } = configureLibrary({
            initialized: true,
            user: makeUser('account-a'),
        });
        await library.getProfile();
        await vi.waitFor(() => {
            expect(syncEngine.pull).toHaveBeenCalled();
        });
        syncEngine.requestSync.mockClear();

        expect(await library.updateProfile({ displayName: '   ' }))
            .toEqual({ status: 'invalid-name' });
        expect(await library.updateProfile({ displayName: 'Ada' }))
            .toEqual({ status: 'profile-unavailable' });
        expect(await repository.listOutbox('account-a')).toEqual([]);
        expect(syncEngine.requestSync).not.toHaveBeenCalled();
    });

    it('rejects profile writes for the guest scope', async () => {
        const { repository, library } = configureLibrary({ initialized: true, user: null });

        expect(await library.updateProfile({ displayName: 'Ada' }))
            .toEqual({ status: 'not-signed-in' });
        expect(await repository.listOutbox(GUEST_OWNER_ID)).toEqual([]);
    });
});
