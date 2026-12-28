import 'fake-indexeddb/auto';

import { TestBed } from '@angular/core/testing';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';

import { cellValueId } from '../utils/cell-id.utils';
import { SyncEngine } from './sync-engine';
import { SYNC_RPC, SyncCreateRequest, SyncCreateResult } from './sync-rpc';
import { FakeSyncRpcAdapter } from './sync-rpc.fake';
import { NewEntity, SYNC_DATABASE_NAME, SyncRepository } from './sync-repository';

const createdAt = '2026-12-27T10:00:00.000Z';

function bundleEntity(id: string): NewEntity {
    return {
        entityType: 'bundle',
        id,
        fields: { name: `Bundle ${id}`, description: null, visibility: 'private', createdAt },
    };
}

function collectionEntity(id: string, bundleId: string | null = null): NewEntity {
    return {
        entityType: 'collection',
        id,
        fields: {
            name: 'Records',
            description: null,
            visibility: 'private',
            bundleId,
            bundlePosition: bundleId ? 1 : null,
            createdAt,
        },
    };
}

function columnEntity(id: string, collectionId: string): NewEntity {
    return {
        entityType: 'column',
        id,
        fields: {
            collectionId,
            label: 'Name',
            dataType: 'text',
            position: 1,
            enumValues: null,
            createdAt,
        },
    };
}

function entryEntity(id: string, collectionId: string): NewEntity {
    return { entityType: 'entry', id, fields: { collectionId, createdAt } };
}

function cellEntity(
    id: string,
    collectionId: string,
    entryId: string,
    columnId: string,
): NewEntity {
    return {
        entityType: 'entry_value',
        id,
        fields: { collectionId, entryId, columnId, value: 'Hello' },
    };
}

function profileEntity(id: string): NewEntity {
    return { entityType: 'profile', id, fields: { displayName: 'Ada' } };
}

function createdResult(request: SyncCreateRequest): SyncCreateResult {
    return {
        status: 'created',
        entityType: request.entityType,
        entityId: request.entityId,
        serverRevision: 1,
        fields: { ...request.fields },
    };
}

function configure(): {
    databaseName: string;
    repository: SyncRepository;
    engine: SyncEngine;
    rpc: FakeSyncRpcAdapter;
} {
    const databaseName = `mycollections-sync-engine-test-${crypto.randomUUID()}`;
    const rpc = new FakeSyncRpcAdapter();
    TestBed.configureTestingModule({
        providers: [
            { provide: SYNC_DATABASE_NAME, useValue: databaseName },
            { provide: SYNC_RPC, useValue: rpc },
        ],
    });
    return {
        databaseName,
        repository: TestBed.inject(SyncRepository),
        engine: TestBed.inject(SyncEngine),
        rpc,
    };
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

describe('SyncEngine', () => {
    beforeEach(() => {
        TestBed.resetTestingModule();
    });

    afterEach(() => {
        TestBed.resetTestingModule();
    });

    it('resolves immediately for the guest scope without touching the outbox or adapter', async () => {
        const { repository, engine, rpc } = configure();
        await repository.create('guest', [bundleEntity('guest-bundle')]);

        await expect(engine.requestSync('guest')).resolves.toBeUndefined();

        expect(rpc.requests).toEqual([]);
        expect(await repository.listOutbox('guest')).toHaveLength(1);
        expect(await repository.getLive('guest', 'bundle', 'guest-bundle')).not.toBeNull();
    });

    it('sends profile creates first then hierarchy creates in dependency order', async () => {
        const { repository, engine, rpc } = configure();
        await repository.create('account-a', [
            cellEntity('cell-1', 'collection-1', 'entry-1', 'column-1'),
            columnEntity('column-1', 'collection-1'),
            profileEntity('profile-1'),
            entryEntity('entry-1', 'collection-1'),
            collectionEntity('collection-1', 'bundle-1'),
            bundleEntity('bundle-1'),
        ]);

        await engine.requestSync('account-a');

        expect(rpc.requests.map((request) => request.entityType)).toEqual([
            'profile',
            'bundle',
            'collection',
            'column',
            'entry',
            'entry_value',
        ]);
        expect(rpc.requests.map((request) => request.entityId)).toEqual([
            'profile-1',
            'bundle-1',
            'collection-1',
            'column-1',
            'entry-1',
            'cell-1',
        ]);
        expect(await repository.listOutbox('account-a')).toEqual([]);
    });

    it('defers children when a parent fails and retries the parent with the same operation id and snapshot', async () => {
        const { repository, engine, rpc } = configure();
        await repository.create('account-a', [
            bundleEntity('bundle-1'),
            collectionEntity('collection-1', 'bundle-1'),
            columnEntity('column-1', 'collection-1'),
        ]);
        let failBundle = true;
        rpc.handler = (request) => {
            if (request.entityType === 'bundle' && failBundle) throw new Error('network');
            return createdResult(request);
        };

        await expect(engine.requestSync('account-a')).resolves.toBeUndefined();

        expect(rpc.requests.map((request) => request.entityType)).toEqual(['bundle']);
        const outboxAfterFailure = await repository.listOutbox('account-a');
        expect(outboxAfterFailure.find((operation) => operation.entityType === 'bundle'))
            .toMatchObject({ submitted: true, failed: true });
        expect(outboxAfterFailure.find((operation) => operation.entityType === 'collection'))
            .toMatchObject({ submitted: false, failed: false });
        expect(outboxAfterFailure.find((operation) => operation.entityType === 'column'))
            .toMatchObject({ submitted: false, failed: false });

        await repository.apply('account-a', {
            patches: [{
                entityType: 'bundle',
                id: 'bundle-1',
                field: 'name',
                value: 'Edited locally',
            }],
        });

        const firstBundleRequest = rpc.requests[0];
        failBundle = false;
        await engine.requestSync('account-a');

        expect(rpc.requests.map((request) => request.entityType)).toEqual([
            'bundle',
            'bundle',
            'collection',
            'column',
        ]);
        const retryRequest = rpc.requests[1];
        expect(retryRequest.operationId).toBe(firstBundleRequest.operationId);
        expect(retryRequest.fields).toEqual(firstBundleRequest.fields);
        expect(retryRequest.fields['name']).toBe('Bundle bundle-1');
        expect(rpc.requests[2]).toMatchObject({
            entityType: 'collection',
            entityId: 'collection-1',
        });
        expect(rpc.requests[3]).toMatchObject({ entityType: 'column', entityId: 'column-1' });
        expect((await repository.listOutbox('account-a'))
            .filter((operation) => operation.kind === 'create')).toEqual([]);
    });

    it('retires child creates whose parent is missing locally without calling the adapter', async () => {
        const { repository, engine, rpc } = configure();
        await repository.create('account-a', [
            columnEntity('column-1', 'missing-collection'),
            cellEntity('cell-1', 'missing-collection', 'missing-entry', 'missing-column'),
        ]);

        await engine.requestSync('account-a');

        expect(rpc.requests).toEqual([]);
        expect(await repository.getLive('account-a', 'column', 'column-1')).toBeNull();
        expect(await repository.getLive('account-a', 'entry_value', 'cell-1')).toBeNull();
        expect(await repository.listOutbox('account-a')).toEqual([]);
    });

    it('retires an orphan create operation whose entity is gone', async () => {
        const { databaseName, repository, engine, rpc } = configure();
        await repository.listOutbox('account-a');
        await putRaw(databaseName, 'outbox', {
            key: JSON.stringify(['account-a', 'bundle', 'orphan-bundle', 'create', null]),
            ownerId: 'account-a',
            entityType: 'bundle',
            entityId: 'orphan-bundle',
            kind: 'create',
            field: null,
            value: null,
            version: 1,
            operationId: 'orphan-operation',
            submitted: false,
            createFields: { name: 'Orphan' },
            failed: false,
            createdAt: 1,
        });

        await engine.requestSync('account-a');

        expect(rpc.requests).toEqual([]);
        expect(await repository.listOutbox('account-a')).toEqual([]);
    });

    it('retires the entity and its outbox operations when the server drops a create', async () => {
        const { repository, engine, rpc } = configure();
        await repository.create('account-a', [bundleEntity('bundle-1')]);
        rpc.handler = (request) => ({
            status: 'dropped',
            entityType: request.entityType,
            entityId: request.entityId,
            serverRevision: null,
            fields: null,
        });

        await engine.requestSync('account-a');

        expect(rpc.requests).toHaveLength(1);
        expect(await repository.getLive('account-a', 'bundle', 'bundle-1')).toBeNull();
        expect(await repository.listOutbox('account-a')).toEqual([]);

        await engine.requestSync('account-a');
        expect(rpc.requests).toHaveLength(1);
    });

    it('acknowledges an idempotent create once, recording the server revision and fields', async () => {
        const { repository, engine, rpc } = configure();
        await repository.create('account-a', [collectionEntity('collection-1')]);
        rpc.handler = (request) => ({
            status: 'idempotent',
            entityType: request.entityType,
            entityId: request.entityId,
            serverRevision: 7,
            fields: {
                name: 'Server name',
                description: null,
                visibility: 'public',
                bundleId: null,
                bundlePosition: null,
                createdAt,
            },
        });

        await engine.requestSync('account-a');

        const record = await repository.getLive('account-a', 'collection', 'collection-1');
        expect(record).toMatchObject({ serverRevision: 7 });
        expect(record?.fields).toMatchObject({ name: 'Server name', visibility: 'public' });
        expect(await repository.listOutbox('account-a')).toEqual([]);

        await engine.requestSync('account-a');
        expect(rpc.requests).toHaveLength(1);
    });

    it('merges canonical fields without clobbering a pending patch and ignores patch operations', async () => {
        const { repository, engine, rpc } = configure();
        await repository.create('account-a', [collectionEntity('collection-1')]);
        await repository.apply('account-a', {
            patches: [{
                entityType: 'collection',
                id: 'collection-1',
                field: 'name',
                value: 'Edited locally',
            }],
        });
        rpc.handler = (request) => ({
            status: 'created',
            entityType: request.entityType,
            entityId: request.entityId,
            serverRevision: 2,
            fields: {
                name: 'Server name',
                description: 'Server description',
                visibility: 'private',
                bundleId: null,
                bundlePosition: null,
                createdAt,
            },
        });

        await engine.requestSync('account-a');

        expect(rpc.requests).toHaveLength(1);
        expect(rpc.requests[0].fields['name']).toBe('Records');
        const record = await repository.getLive('account-a', 'collection', 'collection-1');
        expect(record).toMatchObject({ serverRevision: 2 });
        expect(record?.fields).toMatchObject({
            name: 'Edited locally',
            description: 'Server description',
            visibility: 'private',
        });
        expect((await repository.listOutbox('account-a')).map((operation) => operation.kind))
            .toEqual(['patch']);
    });

    it('sends a cell create with the deterministic cellValueId', async () => {
        const { repository, engine, rpc } = configure();
        const entryId = 'entry-1';
        const columnId = 'column-1';
        const cellId = cellValueId(entryId, columnId);
        await repository.create('account-a', [
            collectionEntity('collection-1'),
            columnEntity(columnId, 'collection-1'),
            entryEntity(entryId, 'collection-1'),
            cellEntity(cellId, 'collection-1', entryId, columnId),
        ]);

        await engine.requestSync('account-a');

        const cellRequest = rpc.requests.find((request) => request.entityType === 'entry_value');
        expect(cellRequest?.entityId).toBe(cellId);
        expect(cellRequest?.fields).toMatchObject({
            collectionId: 'collection-1',
            entryId,
            columnId,
            value: 'Hello',
        });
    });

    it('sends a collection immediately when its optional bundle parent is missing', async () => {
        const { repository, engine, rpc } = configure();
        await repository.create('account-a', [
            collectionEntity('collection-1', 'missing-bundle'),
        ]);

        await engine.requestSync('account-a');

        expect(rpc.requests.map((request) => request.entityType)).toEqual(['collection']);
        expect(rpc.requests[0].entityId).toBe('collection-1');
        expect(await repository.listOutbox('account-a')).toEqual([]);
    });

    it('defers a collection while its live optional bundle parent is unacknowledged', async () => {
        const { repository, engine, rpc } = configure();
        await repository.create('account-a', [
            bundleEntity('bundle-1'),
            collectionEntity('collection-1', 'bundle-1'),
        ]);
        let failBundle = true;
        rpc.handler = (request) => {
            if (request.entityType === 'bundle' && failBundle) throw new Error('network');
            return createdResult(request);
        };

        await engine.requestSync('account-a');

        expect(rpc.requests.map((request) => request.entityType)).toEqual(['bundle']);
        expect(await repository.getLive('account-a', 'collection', 'collection-1')).not.toBeNull();
        expect(await repository.listOutbox('account-a'))
            .toEqual(expect.arrayContaining([
                expect.objectContaining({ entityType: 'collection', submitted: false }),
                expect.objectContaining({ entityType: 'bundle', failed: true }),
            ]));

        failBundle = false;
        await engine.requestSync('account-a');

        expect(rpc.requests.map((request) => request.entityType)).toEqual([
            'bundle',
            'bundle',
            'collection',
        ]);
        expect(await repository.listOutbox('account-a')).toEqual([]);
    });

    it('coalesces overlapping requestSync calls into one queued follow-up round', async () => {
        const { repository, engine, rpc } = configure();
        await repository.create('account-a', [bundleEntity('bundle-1')]);

        let release!: () => void;
        const blocked = new Promise<void>((resolve) => { release = resolve; });
        let blockFirst = true;
        rpc.handler = async (request) => {
            if (blockFirst) {
                blockFirst = false;
                await blocked;
            }
            return createdResult(request);
        };

        const round = engine.requestSync('account-a');
        await vi.waitFor(() => {
            expect(rpc.requests).toHaveLength(1);
        });
        await repository.create('account-a', [bundleEntity('bundle-2')]);
        const followUpA = engine.requestSync('account-a');
        const followUpB = engine.requestSync('account-a');
        expect(followUpA).toBe(followUpB);

        release();
        await round;
        await followUpA;

        expect(rpc.requests.map((request) => request.entityId)).toEqual([
            'bundle-1',
            'bundle-2',
        ]);
        expect(await repository.listOutbox('account-a')).toEqual([]);
    });

    it('marks a failed operation and retries it with the same operation id on the next round', async () => {
        const { repository, engine, rpc } = configure();
        await repository.create('account-a', [
            bundleEntity('bundle-1'),
            bundleEntity('bundle-2'),
        ]);
        rpc.handler = (request) => {
            if (request.entityId === 'bundle-1') throw new Error('boom');
            return createdResult(request);
        };

        await expect(engine.requestSync('account-a')).resolves.toBeUndefined();

        expect(rpc.requests.map((request) => request.entityId)).toEqual([
            'bundle-1',
            'bundle-2',
        ]);
        const [failed] = await repository.listOutbox('account-a');
        expect(failed).toMatchObject({
            entityId: 'bundle-1',
            submitted: true,
            failed: true,
        });

        const firstAttempt = rpc.requests[0];
        rpc.handler = createdResult;
        await engine.requestSync('account-a');

        expect(rpc.requests).toHaveLength(3);
        expect(rpc.requests[2].operationId).toBe(firstAttempt.operationId);
        expect(rpc.requests[2].fields).toEqual(firstAttempt.fields);
        expect(await repository.listOutbox('account-a')).toEqual([]);
    });

    it('treats a malformed or mismatched response as a failed create', async () => {
        const badHandlers: Array<(request: SyncCreateRequest) => SyncCreateResult> = [
            (request) => ({
                status: 'created',
                entityType: 'collection',
                entityId: request.entityId,
                serverRevision: 1,
                fields: { ...request.fields },
            }),
            (request) => ({
                status: 'created',
                entityType: request.entityType,
                entityId: request.entityId,
                serverRevision: null,
                fields: null,
            }),
        ];

        for (const badHandler of badHandlers) {
            TestBed.resetTestingModule();
            const { repository, engine, rpc } = configure();
            await repository.create('account-a', [bundleEntity('bundle-1')]);
            rpc.handler = badHandler;

            await expect(engine.requestSync('account-a')).resolves.toBeUndefined();

            const [operation] = await repository.listOutbox('account-a');
            expect(operation).toMatchObject({ submitted: true, failed: true });
            expect(await repository.getLive('account-a', 'bundle', 'bundle-1')).not.toBeNull();
        }
    });
});
