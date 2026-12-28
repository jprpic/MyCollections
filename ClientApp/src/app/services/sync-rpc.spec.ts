import { TestBed } from '@angular/core/testing';
import { beforeEach, describe, expect, it, vi } from 'vitest';

import { AuthService } from './auth.service';
import {
    SYNC_RPC,
    SupabaseSyncRpcAdapter,
    SyncCreateRequest,
    SyncCreateResult,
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
});
