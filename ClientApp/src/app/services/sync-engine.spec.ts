import 'fake-indexeddb/auto';

import { TestBed } from '@angular/core/testing';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';

import { cellValueId } from '../utils/cell-id.utils';
import { SyncEngine } from './sync-engine';
import {
    SYNC_RPC,
    SyncCreateRequest,
    SyncCreateResult,
    SyncPullDeltaRequest,
    SyncPullResult,
    SyncRemoteEntity,
} from './sync-rpc';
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

    it('merges canonical fields without clobbering a pending patch, then sends the patch', async () => {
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
        expect(rpc.patchRequests).toHaveLength(1);
        expect(rpc.patchRequests[0]).toMatchObject({
            entityType: 'collection',
            entityId: 'collection-1',
            field: 'name',
            value: 'Edited locally',
        });
        const record = await repository.getLive('account-a', 'collection', 'collection-1');
        expect(record).toMatchObject({ serverRevision: 2 });
        expect(record?.fields).toMatchObject({
            name: 'Edited locally',
            description: 'Server description',
            visibility: 'private',
        });
        expect(await repository.listOutbox('account-a')).toEqual([]);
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

    it('sends creates, then patches, then deletes in descriptor order', async () => {
        const { repository, engine, rpc } = configure();
        const order: string[] = [];
        rpc.handler = (request) => {
            order.push(`create:${request.entityType}:${request.entityId}`);
            return createdResult(request);
        };
        rpc.patchHandler = (request) => {
            order.push(`patch:${request.entityType}:${request.entityId}:${request.field}`);
            return {
                status: 'patched',
                entityType: request.entityType,
                entityId: request.entityId,
                serverRevision: 2,
                fields: { [request.field]: request.value },
            };
        };
        rpc.deleteHandler = (request) => {
            order.push(`delete:${request.entityType}:${request.entityId}`);
            return {
                status: 'deleted',
                entityType: request.entityType,
                entityId: request.entityId,
                serverRevision: 2,
            };
        };

        await repository.create('account-a', [
            collectionEntity('collection-1'),
            bundleEntity('bundle-1'),
            bundleEntity('bundle-2'),
            columnEntity('column-1', 'collection-1'),
        ]);
        await engine.requestSync('account-a');
        order.length = 0;

        await repository.apply('account-a', {
            creates: [entryEntity('entry-1', 'collection-1')],
            patches: [
                { entityType: 'column', id: 'column-1', field: 'label', value: 'Title' },
                { entityType: 'collection', id: 'collection-1', field: 'name', value: 'Records' },
            ],
            deletes: [{ entityType: 'bundle', id: 'bundle-2' }],
        });
        await engine.requestSync('account-a');

        expect(order).toEqual([
            'create:entry:entry-1',
            'patch:collection:collection-1:name',
            'patch:column:column-1:label',
            'delete:bundle:bundle-2',
        ]);
        expect(rpc.patchRequests).toHaveLength(2);
        expect(await repository.listOutbox('account-a')).toEqual([]);
    });

    it('sends a minimal per-field patch request with the operation id', async () => {
        const { repository, engine, rpc } = configure();
        await repository.create('account-a', [collectionEntity('collection-1')]);
        await engine.requestSync('account-a');
        await repository.apply('account-a', {
            patches: [{
                entityType: 'collection',
                id: 'collection-1',
                field: 'description',
                value: 'New description',
            }],
        });

        await engine.requestSync('account-a');

        expect(rpc.patchRequests).toHaveLength(1);
        const sent = rpc.patchRequests[0];
        expect(sent).toMatchObject({
            ownerId: 'account-a',
            entityType: 'collection',
            entityId: 'collection-1',
            field: 'description',
            value: 'New description',
        });
        expect(sent.operationId).toEqual(expect.any(String));
        expect(sent.operationId.length).toBeGreaterThan(0);
        expect(Object.keys(sent)).not.toContain('fields');
        expect(await repository.listOutbox('account-a')).toEqual([]);
        const record = await repository.getLive('account-a', 'collection', 'collection-1');
        expect(record?.fields['description']).toBe('New description');
    });

    it('defers a patch while its entity create is unacknowledged', async () => {
        const { repository, engine, rpc } = configure();
        await repository.create('account-a', [collectionEntity('collection-1')]);
        await repository.apply('account-a', {
            patches: [{
                entityType: 'collection',
                id: 'collection-1',
                field: 'name',
                value: 'Edited',
            }],
        });
        rpc.handler = () => { throw new Error('network'); };

        await engine.requestSync('account-a');

        expect(rpc.patchRequests).toEqual([]);
        const outbox = await repository.listOutbox('account-a');
        expect(outbox.find((operation) => operation.kind === 'patch'))
            .toMatchObject({ submitted: false, failed: false });
        expect(outbox.find((operation) => operation.kind === 'create'))
            .toMatchObject({ submitted: true, failed: true });
    });

    it('defers a cell patch until its parents are acknowledged', async () => {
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
        let failEntry = true;
        rpc.handler = (request) => {
            if (request.entityType === 'entry' && failEntry) throw new Error('network');
            return createdResult(request);
        };
        await repository.apply('account-a', {
            patches: [{ entityType: 'entry_value', id: cellId, field: 'value', value: 'Edited' }],
        });

        await engine.requestSync('account-a');

        expect(rpc.patchRequests).toEqual([]);

        failEntry = false;
        await engine.requestSync('account-a');

        expect(rpc.patchRequests).toHaveLength(1);
        expect(rpc.patchRequests[0]).toMatchObject({
            entityType: 'entry_value',
            entityId: cellId,
            field: 'value',
            value: 'Edited',
        });
        expect(await repository.listOutbox('account-a')).toEqual([]);
    });

    it('retires the entity and its operations when the server drops a patch', async () => {
        const { repository, engine, rpc } = configure();
        await repository.create('account-a', [collectionEntity('collection-1')]);
        await engine.requestSync('account-a');
        await repository.apply('account-a', {
            patches: [
                { entityType: 'collection', id: 'collection-1', field: 'name', value: 'A' },
                { entityType: 'collection', id: 'collection-1', field: 'description', value: 'B' },
            ],
        });
        rpc.patchHandler = (request) => ({
            status: 'dropped',
            entityType: request.entityType,
            entityId: request.entityId,
            serverRevision: null,
            fields: null,
        });

        await engine.requestSync('account-a');

        expect(rpc.patchRequests).toHaveLength(1);
        expect(await repository.getLive('account-a', 'collection', 'collection-1')).toBeNull();
        expect(await repository.getRecord('account-a', 'collection', 'collection-1')).toBeNull();
        expect(await repository.listOutbox('account-a')).toEqual([]);

        await engine.requestSync('account-a');
        expect(rpc.patchRequests).toHaveLength(1);
    });

    it('marks a failed patch and retries it with the same operation id', async () => {
        const { repository, engine, rpc } = configure();
        await repository.create('account-a', [collectionEntity('collection-1')]);
        await engine.requestSync('account-a');
        await repository.apply('account-a', {
            patches: [{
                entityType: 'collection',
                id: 'collection-1',
                field: 'name',
                value: 'Edited',
            }],
        });
        rpc.patchHandler = () => { throw new Error('boom'); };

        await expect(engine.requestSync('account-a')).resolves.toBeUndefined();

        expect(rpc.patchRequests).toHaveLength(1);
        const failed = (await repository.listOutbox('account-a'))[0];
        expect(failed).toMatchObject({ kind: 'patch', submitted: true, failed: true });

        rpc.patchHandler = (request) => ({
            status: 'patched',
            entityType: request.entityType,
            entityId: request.entityId,
            serverRevision: 2,
            fields: { name: request.value },
        });
        await engine.requestSync('account-a');

        expect(rpc.patchRequests).toHaveLength(2);
        expect(rpc.patchRequests[1].operationId).toBe(rpc.patchRequests[0].operationId);
        expect(await repository.listOutbox('account-a')).toEqual([]);
    });

    it('keeps a newer coalesced patch when an older acknowledgement arrives', async () => {
        const { repository, engine, rpc } = configure();
        await repository.create('account-a', [collectionEntity('collection-1')]);
        await engine.requestSync('account-a');
        await repository.apply('account-a', {
            patches: [{
                entityType: 'collection',
                id: 'collection-1',
                field: 'name',
                value: 'First edit',
            }],
        });

        let release!: () => void;
        const blocked = new Promise<void>((resolve) => { release = resolve; });
        let firstPatch = true;
        rpc.patchHandler = async (request) => {
            if (firstPatch) {
                firstPatch = false;
                await blocked;
            }
            return {
                status: 'patched',
                entityType: request.entityType,
                entityId: request.entityId,
                serverRevision: 2,
                fields: { name: request.value },
            };
        };

        const round = engine.requestSync('account-a');
        await vi.waitFor(() => {
            expect(rpc.patchRequests).toHaveLength(1);
        });
        await repository.apply('account-a', {
            patches: [{
                entityType: 'collection',
                id: 'collection-1',
                field: 'name',
                value: 'Second edit',
            }],
        });
        release();
        await round;

        const outbox = await repository.listOutbox('account-a');
        const remaining = outbox.find((operation) => operation.kind === 'patch')!;
        expect(remaining).toMatchObject({ field: 'name', value: 'Second edit', version: 2 });
        expect(remaining.operationId).not.toBe(rpc.patchRequests[0].operationId);
        expect((await repository.getLive('account-a', 'collection', 'collection-1'))
            ?.fields['name']).toBe('Second edit');
    });

    it('retires an orphan patch operation without calling the adapter or touching a pending delete', async () => {
        const { databaseName, repository, engine, rpc } = configure();
        await repository.listOutbox('account-a');
        await putRaw(databaseName, 'entities', {
            key: JSON.stringify(['account-a', 'collection', 'collection-1']),
            ownerId: 'account-a',
            entityType: 'collection',
            id: 'collection-1',
            serverRevision: 1,
            deletedLocally: true,
            fields: { name: 'Gone' },
        });
        await putRaw(databaseName, 'outbox', {
            key: JSON.stringify(['account-a', 'collection', 'collection-1', 'patch', 'name']),
            ownerId: 'account-a',
            entityType: 'collection',
            entityId: 'collection-1',
            kind: 'patch',
            field: 'name',
            value: 'Ghost edit',
            version: 1,
            operationId: 'patch-op',
            submitted: false,
            createFields: null,
            failed: false,
            createdAt: 1,
        });
        await putRaw(databaseName, 'outbox', {
            key: JSON.stringify(['account-a', 'collection', 'collection-1', 'delete', null]),
            ownerId: 'account-a',
            entityType: 'collection',
            entityId: 'collection-1',
            kind: 'delete',
            field: null,
            value: null,
            version: 1,
            operationId: 'delete-op',
            submitted: false,
            createFields: null,
            failed: false,
            createdAt: 2,
        });
        rpc.deleteHandler = (request) => ({
            status: 'dropped',
            entityType: request.entityType,
            entityId: request.entityId,
            serverRevision: null,
        });

        await engine.requestSync('account-a');

        expect(rpc.patchRequests).toEqual([]);
        expect(rpc.deleteRequests).toHaveLength(1);
        expect(rpc.deleteRequests[0].operationId).toBe('delete-op');
        expect(await repository.listOutbox('account-a')).toEqual([]);
        expect(await repository.getRecord('account-a', 'collection', 'collection-1')).toBeNull();
    });

    it('sends a delete with its operation id, retires the tombstone, and treats dropped as retired', async () => {
        const { repository, engine, rpc } = configure();
        await repository.create('account-a', [collectionEntity('collection-1'), bundleEntity('bundle-1')]);
        await engine.requestSync('account-a');
        await repository.apply('account-a', {
            deletes: [
                { entityType: 'collection', id: 'collection-1' },
                { entityType: 'bundle', id: 'bundle-1' },
            ],
        });
        rpc.deleteHandler = (request) => request.entityType === 'collection'
            ? {
                status: 'dropped',
                entityType: request.entityType,
                entityId: request.entityId,
                serverRevision: null,
            }
            : {
                status: 'deleted',
                entityType: request.entityType,
                entityId: request.entityId,
                serverRevision: 3,
            };

        await engine.requestSync('account-a');

        expect(rpc.deleteRequests.map((request) => request.entityType))
            .toEqual(['bundle', 'collection']);
        expect(rpc.deleteRequests[0]).toMatchObject({
            ownerId: 'account-a',
            entityId: 'bundle-1',
        });
        expect(rpc.deleteRequests[0].operationId).toEqual(expect.any(String));
        expect(await repository.getRecord('account-a', 'collection', 'collection-1')).toBeNull();
        expect(await repository.getRecord('account-a', 'bundle', 'bundle-1')).toBeNull();
        expect(await repository.listOutbox('account-a')).toEqual([]);
    });

    it('marks a failed delete and retries it with the same operation id', async () => {
        const { repository, engine, rpc } = configure();
        await repository.create('account-a', [bundleEntity('bundle-1')]);
        await engine.requestSync('account-a');
        await repository.apply('account-a', {
            deletes: [{ entityType: 'bundle', id: 'bundle-1' }],
        });
        rpc.deleteHandler = () => { throw new Error('boom'); };

        await expect(engine.requestSync('account-a')).resolves.toBeUndefined();

        expect(rpc.deleteRequests).toHaveLength(1);
        const failed = (await repository.listOutbox('account-a'))[0];
        expect(failed).toMatchObject({ kind: 'delete', submitted: true, failed: true });
        expect(await repository.getRecord('account-a', 'bundle', 'bundle-1'))
            .toMatchObject({ deletedLocally: true });

        rpc.deleteHandler = (request) => ({
            status: 'idempotent',
            entityType: request.entityType,
            entityId: request.entityId,
            serverRevision: 2,
        });
        await engine.requestSync('account-a');

        expect(rpc.deleteRequests).toHaveLength(2);
        expect(rpc.deleteRequests[1].operationId).toBe(rpc.deleteRequests[0].operationId);
        expect(await repository.getRecord('account-a', 'bundle', 'bundle-1')).toBeNull();
        expect(await repository.listOutbox('account-a')).toEqual([]);
    });

    it('treats a malformed or mismatched patch or delete response as a failed operation', async () => {
        const { repository, engine, rpc } = configure();
        await repository.create('account-a', [collectionEntity('collection-1')]);
        await engine.requestSync('account-a');
        await repository.apply('account-a', {
            patches: [{ entityType: 'collection', id: 'collection-1', field: 'name', value: 'X' }],
        });
        rpc.patchHandler = (request) => ({
            status: 'patched',
            entityType: request.entityType,
            entityId: 'wrong-entity',
            serverRevision: 2,
            fields: { name: 'X' },
        });

        await engine.requestSync('account-a');
        expect((await repository.listOutbox('account-a'))[0])
            .toMatchObject({ kind: 'patch', submitted: true, failed: true });

        rpc.patchHandler = (request) => ({
            status: 'patched',
            entityType: request.entityType,
            entityId: request.entityId,
            serverRevision: null,
            fields: null,
        });
        await engine.requestSync('account-a');
        expect((await repository.listOutbox('account-a'))[0])
            .toMatchObject({ kind: 'patch', submitted: true, failed: true });

        rpc.patchHandler = null;
        await engine.requestSync('account-a');
        expect(await repository.listOutbox('account-a')).toEqual([]);

        await repository.apply('account-a', {
            deletes: [{ entityType: 'collection', id: 'collection-1' }],
        });
        rpc.deleteHandler = (request) => ({
            status: 'deleted',
            entityType: request.entityType,
            entityId: request.entityId,
            serverRevision: null,
        });
        await engine.requestSync('account-a');
        expect((await repository.listOutbox('account-a'))[0])
            .toMatchObject({ kind: 'delete', submitted: true, failed: true });
    });

    it('sends only the collection delete after a local cascade purged live children', async () => {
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
        await repository.apply('account-a', {
            deletes: [{ entityType: 'collection', id: 'collection-1' }],
        });
        rpc.requests.length = 0;
        rpc.patchRequests.length = 0;
        rpc.deleteRequests.length = 0;

        await engine.requestSync('account-a');

        expect(rpc.requests).toEqual([]);
        expect(rpc.patchRequests).toEqual([]);
        expect(rpc.deleteRequests).toHaveLength(1);
        expect(rpc.deleteRequests[0]).toMatchObject({
            entityType: 'collection',
            entityId: 'collection-1',
        });
        expect(await repository.listOutbox('account-a')).toEqual([]);
    });

    it('skips a local tombstoned create and sends its delete instead', async () => {
        const { databaseName, repository, engine, rpc } = configure();
        await repository.create('account-a', [collectionEntity('collection-1')]);
        const [createOperation] = await repository.listOutbox('account-a');
        await putRaw(databaseName, 'outbox', { ...createOperation, submitted: true });

        await repository.apply('account-a', {
            deletes: [{ entityType: 'collection', id: 'collection-1' }],
        });
        expect((await repository.listOutbox('account-a')).map((operation) => operation.kind).sort())
            .toEqual(['create', 'delete']);

        rpc.deleteHandler = (request) => ({
            status: 'dropped',
            entityType: request.entityType,
            entityId: request.entityId,
            serverRevision: null,
        });
        await engine.requestSync('account-a');

        expect(rpc.requests).toEqual([]);
        expect(rpc.deleteRequests).toHaveLength(1);
        expect(rpc.deleteRequests[0]).toMatchObject({
            entityType: 'collection',
            entityId: 'collection-1',
        });
        expect(await repository.getRecord('account-a', 'collection', 'collection-1')).toBeNull();
        expect(await repository.listOutbox('account-a')).toEqual([]);
    });
});

describe('SyncEngine pull', () => {
    function remote(
        entityType: SyncRemoteEntity['entityType'],
        entityId: string,
        fields: Record<string, unknown> | null,
        serverRevision: number,
        deletedAt: string | null = null,
    ): SyncRemoteEntity {
        return { entityType, entityId, serverRevision, deletedAt, fields };
    }

    function okPull(
        request: SyncPullDeltaRequest,
        entities: SyncRemoteEntity[] = [],
        highWaterRevision: number = request.afterRevision,
    ): SyncPullResult {
        return {
            status: 'ok',
            entityType: request.entityType,
            entities,
            highWaterRevision,
        };
    }

    beforeEach(() => {
        TestBed.resetTestingModule();
    });

    afterEach(() => {
        TestBed.resetTestingModule();
    });

    it('resolves without adapter calls or cursor changes for the guest scope', async () => {
        const { repository, engine, rpc } = configure();

        await expect(engine.pull('guest')).resolves.toBeUndefined();

        expect(rpc.pullDeltaRequests).toEqual([]);
        expect(rpc.pullSnapshotRequests).toEqual([]);
        expect(await repository.getCursor('guest', 'bundle')).toBe(0);
    });

    it('pulls every stream in descriptor order and advances each cursor', async () => {
        const { repository, engine, rpc } = configure();
        rpc.pullDeltaHandler = (request) => okPull(request, [], 4);

        await engine.pull('account-a');

        expect(rpc.pullDeltaRequests.map((request) => request.entityType)).toEqual([
            'profile',
            'bundle',
            'collection',
            'column',
            'entry',
            'entry_value',
        ]);
        expect(rpc.pullDeltaRequests.every((request) => request.afterRevision === 0)).toBe(true);
        expect(rpc.pullDeltaRequests.every((request) => request.ownerId === 'account-a')).toBe(true);
        expect(rpc.pullSnapshotRequests).toEqual([]);
        for (const entityType of [
            'profile',
            'bundle',
            'collection',
            'column',
            'entry',
            'entry_value',
        ] as const) {
            expect(await repository.getCursor('account-a', entityType)).toBe(4);
        }
    });

    it('sends the stored cursor on a second pull and merges remote changes once', async () => {
        const { repository, engine, rpc } = configure();
        rpc.pullDeltaHandler = (request) => {
            if (request.entityType === 'collection' && request.afterRevision < 3) {
                return okPull(request, [remote('collection', 'collection-1', {
                    name: 'Remote',
                    description: null,
                    visibility: 'private',
                    bundleId: null,
                    bundlePosition: null,
                    createdAt,
                }, 3)], 3);
            }
            const highWater = request.entityType === 'collection'
                ? Math.max(request.afterRevision, 3)
                : request.afterRevision;
            return okPull(request, [], highWater);
        };

        await engine.pull('account-a');
        expect(await repository.getLive('account-a', 'collection', 'collection-1'))
            .toMatchObject({ serverRevision: 3, fields: { name: 'Remote' } });

        const requestCount = rpc.pullDeltaRequests.length;
        await engine.pull('account-a');

        const secondPull = rpc.pullDeltaRequests.slice(requestCount);
        expect(secondPull).toHaveLength(6);
        const collectionRequest = secondPull.find((request) =>
            request.entityType === 'collection')!;
        expect(collectionRequest.afterRevision).toBe(3);
        expect(await repository.getCursor('account-a', 'collection')).toBe(3);
        expect(await repository.getLive('account-a', 'collection', 'collection-1'))
            .toMatchObject({ serverRevision: 3, fields: { name: 'Remote' } });
        expect(rpc.pullSnapshotRequests).toEqual([]);
    });

    it('falls back to a snapshot when a delta cursor expires and reconciles stale rows', async () => {
        const { repository, engine, rpc } = configure();
        await repository.applyPull('account-a', 'collection', [
            remote('collection', 'collection-stale', { name: 'Stale' }, 2),
        ], 2, false);
        rpc.pullDeltaHandler = (request) => request.entityType === 'collection'
            ? {
                status: 'cursor_expired',
                entityType: 'collection',
                entities: [],
                highWaterRevision: 10,
            }
            : okPull(request);
        rpc.pullSnapshotHandler = (request) => request.entityType === 'collection'
            ? {
                status: 'ok',
                entityType: 'collection',
                entities: [remote('collection', 'collection-new', { name: 'Fresh' }, 10)],
                highWaterRevision: 10,
            }
            : { status: 'ok', entityType: request.entityType, entities: [], highWaterRevision: 0 };

        await engine.pull('account-a');

        expect(rpc.pullSnapshotRequests.map((request) => request.entityType))
            .toEqual(['collection']);
        expect(await repository.getRecord('account-a', 'collection', 'collection-stale')).toBeNull();
        expect(await repository.getLive('account-a', 'collection', 'collection-new'))
            .toMatchObject({ serverRevision: 10, fields: { name: 'Fresh' } });
        expect(await repository.getCursor('account-a', 'collection')).toBe(10);
    });

    it('preserves a pending local patch field while merging remote fields', async () => {
        const { repository, engine, rpc } = configure();
        await repository.create('account-a', [collectionEntity('collection-1')]);
        await repository.apply('account-a', {
            patches: [{
                entityType: 'collection',
                id: 'collection-1',
                field: 'name',
                value: 'Local edit',
            }],
        });
        rpc.pullDeltaHandler = (request) => request.entityType === 'collection'
            ? okPull(request, [remote('collection', 'collection-1', {
                name: 'Remote',
                description: 'Remote desc',
                visibility: 'public',
                bundleId: null,
                bundlePosition: null,
                createdAt,
            }, 2)], 2)
            : okPull(request);

        await engine.pull('account-a');

        const record = await repository.getLive('account-a', 'collection', 'collection-1');
        expect(record?.fields).toMatchObject({
            name: 'Local edit',
            description: 'Remote desc',
            visibility: 'public',
        });
        expect(record?.serverRevision).toBe(2);
        expect(await repository.listOutbox('account-a'))
            .toEqual(expect.arrayContaining([
                expect.objectContaining({ kind: 'create' }),
                expect.objectContaining({ kind: 'patch', field: 'name', value: 'Local edit' }),
            ]));
    });

    it('removes the local entity and pending operations when a remote tombstone arrives', async () => {
        const { repository, engine, rpc } = configure();
        await repository.create('account-a', [collectionEntity('collection-1')]);
        await repository.apply('account-a', {
            patches: [{
                entityType: 'collection',
                id: 'collection-1',
                field: 'name',
                value: 'Local edit',
            }],
        });
        rpc.pullDeltaHandler = (request) => request.entityType === 'collection'
            ? okPull(request, [
                remote('collection', 'collection-1', null, 5, '2026-12-28T10:00:00.000Z'),
            ], 5)
            : okPull(request);

        await engine.pull('account-a');

        expect(await repository.getRecord('account-a', 'collection', 'collection-1')).toBeNull();
        expect(await repository.listOutbox('account-a')).toEqual([]);
        expect(await repository.getCursor('account-a', 'collection')).toBe(5);

        await engine.requestSync('account-a');
        expect(rpc.requests).toEqual([]);
        expect(rpc.patchRequests).toEqual([]);
    });

    it('rejects a delta behind the stored cursor without advancing the cursor', async () => {
        const { repository, engine, rpc } = configure();
        rpc.pullDeltaHandler = (request) => request.entityType === 'bundle'
            ? okPull(request, [], 5)
            : okPull(request);
        await engine.pull('account-a');
        expect(await repository.getCursor('account-a', 'bundle')).toBe(5);

        rpc.pullDeltaHandler = (request) => request.entityType === 'bundle'
            ? okPull(request, [], 3)
            : okPull(request);

        await expect(engine.pull('account-a')).rejects.toThrow('behind the stored cursor');
        expect(await repository.getCursor('account-a', 'bundle')).toBe(5);
    });

    it('rejects a malformed pull response without advancing the cursor', async () => {
        const { repository, engine, rpc } = configure();
        rpc.pullDeltaHandler = (request) => request.entityType === 'bundle'
            ? {
                status: 'ok',
                entityType: 'bundle',
                entities: [remote('bundle', 'bundle-1', null, 3)],
                highWaterRevision: 3,
            }
            : okPull(request);

        await expect(engine.pull('account-a')).rejects.toThrow('fields are missing');
        expect(await repository.getCursor('account-a', 'bundle')).toBe(0);
        expect(await repository.getRecord('account-a', 'bundle', 'bundle-1')).toBeNull();
        expect(rpc.pullDeltaRequests).toHaveLength(6);
    });

    it('pulls the remaining streams when one stream fails, then rejects', async () => {
        const { repository, engine, rpc } = configure();
        rpc.pullDeltaHandler = (request) => {
            if (request.entityType === 'column') throw new Error('column stream down');
            return okPull(request, [], 4);
        };

        await expect(engine.pull('account-a')).rejects.toThrow('column stream down');

        expect(rpc.pullDeltaRequests.map((request) => request.entityType)).toEqual([
            'profile',
            'bundle',
            'collection',
            'column',
            'entry',
            'entry_value',
        ]);
        expect(await repository.getCursor('account-a', 'column')).toBe(0);
        expect(await repository.getCursor('account-a', 'bundle')).toBe(4);
        expect(await repository.getCursor('account-a', 'entry_value')).toBe(4);
    });

    it('rejects with an AggregateError when several streams fail', async () => {
        const { engine, rpc } = configure();
        rpc.pullDeltaHandler = (request) => {
            if (request.entityType === 'column' || request.entityType === 'entry') {
                throw new Error(`${request.entityType} down`);
            }
            return okPull(request);
        };

        let failure: unknown;
        try {
            await engine.pull('account-a');
        } catch (error) {
            failure = error;
        }
        expect(failure).toBeInstanceOf(AggregateError);
        const errors = (failure as AggregateError).errors as Error[];
        expect(errors.map((error) => error.message).sort()).toEqual([
            'column down',
            'entry down',
        ]);
    });

    it('bumps syncVersion after a completed push round', async () => {
        const { repository, engine } = configure();
        await repository.create('account-a', [bundleEntity('bundle-1')]);
        expect(engine.syncVersion()).toBe(0);

        await engine.requestSync('account-a');

        expect(engine.syncVersion()).toBe(1);
    });

    it('bumps syncVersion after a push round whose operations failed', async () => {
        const { repository, engine, rpc } = configure();
        await repository.create('account-a', [bundleEntity('bundle-1')]);
        rpc.handler = () => {
            throw new Error('network');
        };

        await engine.requestSync('account-a');

        expect(engine.syncVersion()).toBe(1);
        expect((await repository.listOutbox('account-a'))[0]).toMatchObject({ failed: true });
    });

    it('never bumps syncVersion for the guest scope or a pull', async () => {
        const { engine, rpc } = configure();
        rpc.pullDeltaHandler = (request) => okPull(request, [], 2);

        await engine.requestSync('guest');
        await engine.pull('account-a');

        expect(engine.syncVersion()).toBe(0);
    });
});
