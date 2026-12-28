import { TestBed } from '@angular/core/testing';
import { beforeEach, describe, expect, it, vi } from 'vitest';

import { AuthService } from './auth.service';
import {
    SYNC_RPC,
    SupabaseSyncRpcAdapter,
    SyncCreateRequest,
    SyncCreateResult,
    SyncDeleteRequest,
    SyncPatchRequest,
    SyncPullDeltaRequest,
    SyncPullSnapshotRequest,
} from './sync-rpc';

interface RpcCall {
    name: string;
    params: Record<string, unknown>;
}

function makeRequest(): SyncCreateRequest {
    return {
        ownerId: 'account-a',
        entityType: 'collection',
        entityId: 'collection-1',
        operationId: 'operation-1',
        fields: {
            name: 'Vinyls',
            description: null,
            visibility: 'private',
            bundleId: null,
            bundlePosition: null,
            createdAt: '2026-12-27T10:00:00.000Z',
        },
    };
}

function configure(
    rpcImplementation: (name: string, params: Record<string, unknown>) => Promise<{
        data: unknown;
        error: unknown;
    }>,
): { adapter: SupabaseSyncRpcAdapter; calls: RpcCall[] } {
    const calls: RpcCall[] = [];
    const rpc = vi.fn(async (name: string, params: Record<string, unknown>) => {
        calls.push({ name, params });
        return rpcImplementation(name, params);
    });
    TestBed.configureTestingModule({
        providers: [
            { provide: AuthService, useValue: { client: { rpc } } },
        ],
    });
    return {
        adapter: TestBed.inject(SupabaseSyncRpcAdapter),
        calls,
    };
}

function successResponse(
    request: SyncCreateRequest,
    overrides: Record<string, unknown> = {},
): Record<string, unknown> {
    return {
        status: 'created',
        entity_type: request.entityType,
        entity_id: request.entityId,
        server_revision: 3,
        fields: {
            ...request.fields,
            createdAt: '2026-12-27T10:00:00+00:00',
        },
        ...overrides,
    };
}

describe('SupabaseSyncRpcAdapter', () => {
    beforeEach(() => {
        TestBed.resetTestingModule();
    });

    it('calls sync_create_entity with the request parameters and parses the envelope', async () => {
        const request = makeRequest();
        const { adapter, calls } = configure(async () => ({
            data: successResponse(request),
            error: null,
        }));

        const result = await adapter.create(request);

        expect(calls).toEqual([{
            name: 'sync_create_entity',
            params: {
                p_owner_id: 'account-a',
                p_entity_type: 'collection',
                p_entity_id: 'collection-1',
                p_operation_id: 'operation-1',
                p_fields: request.fields,
            },
        }]);
        expect(result).toEqual({
            status: 'created',
            entityType: 'collection',
            entityId: 'collection-1',
            serverRevision: 3,
            fields: {
                ...request.fields,
                createdAt: '2026-12-27T10:00:00.000Z',
            },
        });
    });

    it('parses updated and idempotent responses', async () => {
        const request = makeRequest();
        for (const status of ['updated', 'idempotent'] as const) {
            TestBed.resetTestingModule();
            const { adapter } = configure(async () => ({
                data: successResponse(request, { status, server_revision: 7 }),
                error: null,
            }));
            const result = await adapter.create(request);
            expect(result.status).toBe(status);
            expect(result.serverRevision).toBe(7);
        }
    });

    it('parses a dropped response with a null revision and fields', async () => {
        const request = makeRequest();
        const { adapter } = configure(async () => ({
            data: {
                status: 'dropped',
                entity_type: 'collection',
                entity_id: 'collection-1',
                server_revision: null,
                fields: null,
            },
            error: null,
        }));

        await expect(adapter.create(request)).resolves.toEqual({
            status: 'dropped',
            entityType: 'collection',
            entityId: 'collection-1',
            serverRevision: null,
            fields: null,
        });
    });

    it('throws the Supabase error message', async () => {
        const request = makeRequest();
        const { adapter } = configure(async () => ({
            data: null,
            error: { message: 'invalid cell value' },
        }));

        await expect(adapter.create(request)).rejects.toThrow('invalid cell value');
    });

    it('rejects a response that does not match the request entity', async () => {
        const request = makeRequest();
        const { adapter } = configure(async () => ({
            data: successResponse(request, { entity_type: 'bundle' }),
            error: null,
        }));

        await expect(adapter.create(request)).rejects.toThrow('entity type does not match');
    });

    it('rejects a response with a different entity id', async () => {
        const request = makeRequest();
        const { adapter } = configure(async () => ({
            data: successResponse(request, { entity_id: 'other' }),
            error: null,
        }));

        await expect(adapter.create(request)).rejects.toThrow('entity id does not match');
    });

    it('rejects a malformed response envelope', async () => {
        const request = makeRequest();
        const malformedResponses: unknown[] = [
            null,
            'nope',
            { ...successResponse(request), status: 'unknown' },
            { ...successResponse(request), entity_type: 'widget' },
            { ...successResponse(request), server_revision: null },
            { ...successResponse(request), server_revision: '3' },
            { ...successResponse(request), fields: null },
            { ...successResponse(request), fields: { createdAt: 'not-a-date' } },
            { ...successResponse(request), fields: { createdAt: 5 } },
        ];

        for (const data of malformedResponses) {
            TestBed.resetTestingModule();
            const { adapter } = configure(async () => ({ data, error: null }));
            await expect(adapter.create(request)).rejects.toThrow();
        }
    });

    it('defaults the SYNC_RPC token to the Supabase adapter', () => {
        TestBed.configureTestingModule({
            providers: [{ provide: AuthService, useValue: { client: { rpc: vi.fn() } } }],
        });
        const adapter = TestBed.inject(SYNC_RPC);
        expect(adapter).toBeInstanceOf(SupabaseSyncRpcAdapter);
    });

    it('calls sync_patch_entity with the request parameters and parses the envelope', async () => {
        const request: SyncPatchRequest = {
            ownerId: 'account-a',
            entityType: 'collection',
            entityId: 'collection-1',
            operationId: 'operation-1',
            field: 'name',
            value: 'Records',
        };
        const { adapter, calls } = configure(async () => ({
            data: {
                status: 'patched',
                entity_type: 'collection',
                entity_id: 'collection-1',
                server_revision: 4,
                fields: {
                    name: 'Records',
                    description: null,
                    visibility: 'private',
                    bundleId: null,
                    bundlePosition: null,
                    createdAt: '2026-12-27T10:00:00+00:00',
                },
            },
            error: null,
        }));

        const result = await adapter.patch(request);

        expect(calls).toEqual([{
            name: 'sync_patch_entity',
            params: {
                p_owner_id: 'account-a',
                p_entity_type: 'collection',
                p_entity_id: 'collection-1',
                p_operation_id: 'operation-1',
                p_field_name: 'name',
                p_field_value: 'Records',
            },
        }]);
        expect(result).toEqual({
            status: 'patched',
            entityType: 'collection',
            entityId: 'collection-1',
            serverRevision: 4,
            fields: expect.objectContaining({
                name: 'Records',
                createdAt: '2026-12-27T10:00:00.000Z',
            }),
        });
    });

    it('parses patch idempotent, dropped, and malformed responses', async () => {
        const request: SyncPatchRequest = {
            ownerId: 'account-a',
            entityType: 'bundle',
            entityId: 'bundle-1',
            operationId: 'operation-1',
            field: 'name',
            value: 'Records',
        };

        TestBed.resetTestingModule();
        const { adapter: idempotentAdapter } = configure(async () => ({
            data: {
                status: 'idempotent',
                entity_type: 'bundle',
                entity_id: 'bundle-1',
                server_revision: 6,
                fields: { name: 'Records' },
            },
            error: null,
        }));
        await expect(idempotentAdapter.patch(request)).resolves.toMatchObject({
            status: 'idempotent',
            serverRevision: 6,
        });

        TestBed.resetTestingModule();
        const { adapter: droppedAdapter } = configure(async () => ({
            data: {
                status: 'dropped',
                entity_type: 'bundle',
                entity_id: 'bundle-1',
                server_revision: null,
                fields: null,
            },
            error: null,
        }));
        await expect(droppedAdapter.patch(request)).resolves.toEqual({
            status: 'dropped',
            entityType: 'bundle',
            entityId: 'bundle-1',
            serverRevision: null,
            fields: null,
        });

        const malformedResponses: unknown[] = [
            null,
            { status: 'created', entity_type: 'bundle', entity_id: 'bundle-1', server_revision: 1, fields: {} },
            { status: 'patched', entity_type: 'bundle', entity_id: 'other', server_revision: 1, fields: {} },
            { status: 'patched', entity_type: 'bundle', entity_id: 'bundle-1', server_revision: null, fields: {} },
            { status: 'patched', entity_type: 'bundle', entity_id: 'bundle-1', server_revision: 1, fields: null },
            { status: 'patched', entity_type: 'bundle', entity_id: 'bundle-1', server_revision: 1, fields: { createdAt: 5 } },
        ];
        for (const data of malformedResponses) {
            TestBed.resetTestingModule();
            const { adapter } = configure(async () => ({ data, error: null }));
            await expect(adapter.patch(request)).rejects.toThrow();
        }
    });

    it('calls sync_delete_entity with the request parameters and parses the envelope', async () => {
        const request: SyncDeleteRequest = {
            ownerId: 'account-a',
            entityType: 'entry',
            entityId: 'entry-1',
            operationId: 'operation-1',
        };
        const { adapter, calls } = configure(async () => ({
            data: {
                status: 'deleted',
                entity_type: 'entry',
                entity_id: 'entry-1',
                server_revision: 9,
                fields: { collectionId: 'collection-1', createdAt: '2026-12-27T10:00:00+00:00' },
                deleted_at: '2026-12-28T10:00:00+00:00',
            },
            error: null,
        }));

        const result = await adapter.delete(request);

        expect(calls).toEqual([{
            name: 'sync_delete_entity',
            params: {
                p_owner_id: 'account-a',
                p_entity_type: 'entry',
                p_entity_id: 'entry-1',
                p_operation_id: 'operation-1',
            },
        }]);
        expect(result).toEqual({
            status: 'deleted',
            entityType: 'entry',
            entityId: 'entry-1',
            serverRevision: 9,
        });
    });

    it('parses delete idempotent, dropped, and malformed responses', async () => {
        const request: SyncDeleteRequest = {
            ownerId: 'account-a',
            entityType: 'bundle',
            entityId: 'bundle-1',
            operationId: 'operation-1',
        };

        TestBed.resetTestingModule();
        const { adapter: idempotentAdapter } = configure(async () => ({
            data: {
                status: 'idempotent',
                entity_type: 'bundle',
                entity_id: 'bundle-1',
                server_revision: 4,
            },
            error: null,
        }));
        await expect(idempotentAdapter.delete(request)).resolves.toEqual({
            status: 'idempotent',
            entityType: 'bundle',
            entityId: 'bundle-1',
            serverRevision: 4,
        });

        TestBed.resetTestingModule();
        const { adapter: droppedAdapter } = configure(async () => ({
            data: {
                status: 'dropped',
                entity_type: 'bundle',
                entity_id: 'bundle-1',
                server_revision: null,
                fields: null,
            },
            error: null,
        }));
        await expect(droppedAdapter.delete(request)).resolves.toEqual({
            status: 'dropped',
            entityType: 'bundle',
            entityId: 'bundle-1',
            serverRevision: null,
        });

        TestBed.resetTestingModule();
        const { adapter: errorAdapter } = configure(async () => ({
            data: null,
            error: { message: 'entity unavailable' },
        }));
        await expect(errorAdapter.delete(request)).rejects.toThrow('entity unavailable');

        const malformedResponses: unknown[] = [
            null,
            { status: 'patched', entity_type: 'bundle', entity_id: 'bundle-1', server_revision: 1 },
            { status: 'deleted', entity_type: 'bundle', entity_id: 'other', server_revision: 1 },
            { status: 'deleted', entity_type: 'widget', entity_id: 'bundle-1', server_revision: 1 },
            { status: 'deleted', entity_type: 'bundle', entity_id: 'bundle-1', server_revision: null },
        ];
        for (const data of malformedResponses) {
            TestBed.resetTestingModule();
            const { adapter } = configure(async () => ({ data, error: null }));
            await expect(adapter.delete(request)).rejects.toThrow();
        }
    });

    it('calls sync_pull_delta with the request parameters and parses entities', async () => {
        const request: SyncPullDeltaRequest = {
            ownerId: 'account-a',
            entityType: 'collection',
            afterRevision: 3,
        };
        const { adapter, calls } = configure(async () => ({
            data: {
                status: 'ok',
                entity_type: 'collection',
                entities: [
                    {
                        entity_type: 'collection',
                        entity_id: 'collection-1',
                        server_revision: 4,
                        deleted_at: null,
                        fields: {
                            name: 'Vinyls',
                            description: null,
                            visibility: 'private',
                            bundleId: null,
                            bundlePosition: null,
                            createdAt: '2026-12-27T10:00:00+00:00',
                        },
                    },
                    {
                        entity_type: 'collection',
                        entity_id: 'collection-2',
                        server_revision: 5,
                        deleted_at: '2026-12-28T10:00:00+00:00',
                        fields: null,
                    },
                ],
                high_water_revision: 7,
            },
            error: null,
        }));

        const result = await adapter.pullDelta(request);

        expect(calls).toEqual([{
            name: 'sync_pull_delta',
            params: {
                p_owner_id: 'account-a',
                p_entity_type: 'collection',
                p_after_revision: 3,
            },
        }]);
        expect(result).toEqual({
            status: 'ok',
            entityType: 'collection',
            entities: [
                {
                    entityType: 'collection',
                    entityId: 'collection-1',
                    serverRevision: 4,
                    deletedAt: null,
                    fields: expect.objectContaining({
                        name: 'Vinyls',
                        createdAt: '2026-12-27T10:00:00.000Z',
                    }),
                },
                {
                    entityType: 'collection',
                    entityId: 'collection-2',
                    serverRevision: 5,
                    deletedAt: '2026-12-28T10:00:00.000Z',
                    fields: null,
                },
            ],
            highWaterRevision: 7,
        });
    });

    it('calls sync_pull_snapshot with the request parameters and parses the envelope', async () => {
        const request: SyncPullSnapshotRequest = {
            ownerId: 'account-a',
            entityType: 'bundle',
        };
        const { adapter, calls } = configure(async () => ({
            data: {
                status: 'ok',
                entity_type: 'bundle',
                entities: [
                    {
                        entity_type: 'bundle',
                        entity_id: 'bundle-1',
                        server_revision: 6,
                        deleted_at: null,
                        fields: {
                            name: 'Records',
                            description: null,
                            visibility: 'private',
                            createdAt: '2026-12-27T10:00:00+00:00',
                        },
                    },
                ],
                high_water_revision: 6,
            },
            error: null,
        }));

        const result = await adapter.pullSnapshot(request);

        expect(calls).toEqual([{
            name: 'sync_pull_snapshot',
            params: {
                p_owner_id: 'account-a',
                p_entity_type: 'bundle',
            },
        }]);
        expect(result).toEqual({
            status: 'ok',
            entityType: 'bundle',
            entities: [
                expect.objectContaining({
                    entityId: 'bundle-1',
                    serverRevision: 6,
                    deletedAt: null,
                    fields: expect.objectContaining({
                        name: 'Records',
                        createdAt: '2026-12-27T10:00:00.000Z',
                    }),
                }),
            ],
            highWaterRevision: 6,
        });
    });

    it('parses a cursor_expired pull delta envelope', async () => {
        const request: SyncPullDeltaRequest = {
            ownerId: 'account-a',
            entityType: 'bundle',
            afterRevision: 1,
        };
        const { adapter } = configure(async () => ({
            data: {
                status: 'cursor_expired',
                entity_type: 'bundle',
                entities: [],
                high_water_revision: 12,
            },
            error: null,
        }));

        await expect(adapter.pullDelta(request)).resolves.toEqual({
            status: 'cursor_expired',
            entityType: 'bundle',
            entities: [],
            highWaterRevision: 12,
        });
    });

    it('throws the Supabase error for a failed pull', async () => {
        const request: SyncPullDeltaRequest = {
            ownerId: 'account-a',
            entityType: 'bundle',
            afterRevision: 0,
        };
        const { adapter } = configure(async () => ({
            data: null,
            error: { message: 'owner unavailable' },
        }));

        await expect(adapter.pullDelta(request)).rejects.toThrow('owner unavailable');
    });

    it('rejects malformed pull responses', async () => {
        const request: SyncPullDeltaRequest = {
            ownerId: 'account-a',
            entityType: 'bundle',
            afterRevision: 0,
        };
        const entity = {
            entity_type: 'bundle',
            entity_id: 'bundle-1',
            server_revision: 4,
            deleted_at: null,
            fields: {
                name: 'Alpha',
                description: null,
                visibility: 'private',
                createdAt: '2026-12-27T10:00:00+00:00',
            },
        };
        const base = {
            status: 'ok',
            entity_type: 'bundle',
            entities: [entity],
            high_water_revision: 4,
        };
        const malformedResponses: unknown[] = [
            null,
            { ...base, status: 'unknown' },
            { ...base, entity_type: 'widget' },
            { ...base, entity_type: 'collection' },
            { ...base, entities: 'nope' },
            { ...base, high_water_revision: null },
            { ...base, high_water_revision: -1 },
            { ...base, entities: [null] },
            { ...base, entities: [{ ...entity, entity_type: 'collection' }] },
            { ...base, entities: [{ ...entity, entity_id: '' }] },
            { ...base, entities: [{ ...entity, server_revision: null }] },
            { ...base, entities: [{ ...entity, server_revision: -1 }] },
            { ...base, entities: [{ ...entity, fields: null }] },
            { ...base, entities: [{ ...entity, fields: { createdAt: 'not-a-date' } }] },
            { ...base, entities: [{ ...entity, deleted_at: 'not-a-date', fields: null }] },
            {
                ...base,
                entities: [{
                    ...entity,
                    deleted_at: '2026-12-28T10:00:00Z',
                    fields: { name: 'x' },
                }],
            },
            { ...base, entities: [{ ...entity, deleted_at: '2026-12-28T10:00:00Z' }] },
        ];

        for (const data of malformedResponses) {
            TestBed.resetTestingModule();
            const { adapter } = configure(async () => ({ data, error: null }));
            await expect(adapter.pullDelta(request)).rejects.toThrow();
        }
    });
});

describe('FakeSyncRpcAdapter', () => {
    it('records requests and delegates to the configured handler', async () => {
        const { FakeSyncRpcAdapter } = await import('./sync-rpc.fake');
        const fake = new FakeSyncRpcAdapter();
        const request: SyncCreateRequest = {
            ownerId: 'account-a',
            entityType: 'bundle',
            entityId: 'bundle-1',
            operationId: 'operation-1',
            fields: { name: 'Vinyls' },
        };

        const defaultResult: SyncCreateResult = await fake.create(request);
        expect(defaultResult).toEqual({
            status: 'created',
            entityType: 'bundle',
            entityId: 'bundle-1',
            serverRevision: 1,
            fields: { name: 'Vinyls' },
        });

        fake.handler = (received) => ({
            status: 'updated',
            entityType: received.entityType,
            entityId: received.entityId,
            serverRevision: 9,
            fields: { name: 'Server' },
        });
        const handled = await fake.create(request);
        expect(handled.serverRevision).toBe(9);
        expect(fake.requests).toHaveLength(2);
    });

    it('records patch and delete requests and delegates to their handlers', async () => {
        const { FakeSyncRpcAdapter } = await import('./sync-rpc.fake');
        const fake = new FakeSyncRpcAdapter();
        const patchRequest: SyncPatchRequest = {
            ownerId: 'account-a',
            entityType: 'collection',
            entityId: 'collection-1',
            operationId: 'operation-1',
            field: 'name',
            value: 'Records',
        };
        const deleteRequest: SyncDeleteRequest = {
            ownerId: 'account-a',
            entityType: 'collection',
            entityId: 'collection-1',
            operationId: 'operation-2',
        };

        await expect(fake.patch(patchRequest)).resolves.toEqual({
            status: 'patched',
            entityType: 'collection',
            entityId: 'collection-1',
            serverRevision: 1,
            fields: { name: 'Records' },
        });
        fake.patchHandler = (received) => ({
            status: 'idempotent',
            entityType: received.entityType,
            entityId: received.entityId,
            serverRevision: 4,
            fields: { name: 'Server' },
        });
        expect((await fake.patch(patchRequest)).serverRevision).toBe(4);
        expect(fake.patchRequests).toHaveLength(2);

        await expect(fake.delete(deleteRequest)).resolves.toEqual({
            status: 'deleted',
            entityType: 'collection',
            entityId: 'collection-1',
            serverRevision: 1,
        });
        fake.deleteHandler = (received) => ({
            status: 'dropped',
            entityType: received.entityType,
            entityId: received.entityId,
            serverRevision: null,
        });
        expect((await fake.delete(deleteRequest)).status).toBe('dropped');
        expect(fake.deleteRequests).toHaveLength(2);
    });

    it('records pull requests and delegates to their handlers and defaults', async () => {
        const { FakeSyncRpcAdapter } = await import('./sync-rpc.fake');
        const fake = new FakeSyncRpcAdapter();
        const deltaRequest: SyncPullDeltaRequest = {
            ownerId: 'account-a',
            entityType: 'bundle',
            afterRevision: 4,
        };
        const snapshotRequest: SyncPullSnapshotRequest = {
            ownerId: 'account-a',
            entityType: 'bundle',
        };

        await expect(fake.pullDelta(deltaRequest)).resolves.toEqual({
            status: 'ok',
            entityType: 'bundle',
            entities: [],
            highWaterRevision: 4,
        });
        fake.pullDeltaHandler = (received) => ({
            status: 'cursor_expired',
            entityType: received.entityType,
            entities: [],
            highWaterRevision: 9,
        });
        await expect(fake.pullDelta(deltaRequest)).resolves.toMatchObject({
            status: 'cursor_expired',
            highWaterRevision: 9,
        });
        expect(fake.pullDeltaRequests).toHaveLength(2);
        expect(fake.pullDeltaRequests[0]).toEqual(deltaRequest);

        await expect(fake.pullSnapshot(snapshotRequest)).resolves.toEqual({
            status: 'ok',
            entityType: 'bundle',
            entities: [],
            highWaterRevision: 0,
        });
        fake.pullSnapshotHandler = (received) => ({
            status: 'ok',
            entityType: received.entityType,
            entities: [],
            highWaterRevision: 9,
        });
        expect((await fake.pullSnapshot(snapshotRequest)).highWaterRevision).toBe(9);
        expect(fake.pullSnapshotRequests).toHaveLength(2);
        expect(fake.pullSnapshotRequests[0]).toEqual(snapshotRequest);
    });
});
