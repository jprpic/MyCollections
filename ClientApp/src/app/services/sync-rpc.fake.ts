import type { SyncCreateRequest, SyncCreateResult, SyncRpcAdapter } from './sync-rpc';

export type FakeSyncCreateHandler = (
    request: SyncCreateRequest,
) => Promise<SyncCreateResult> | SyncCreateResult;

/** Configurable in-memory sync RPC double for tests. */
export class FakeSyncRpcAdapter implements SyncRpcAdapter {
    readonly requests: SyncCreateRequest[] = [];
    handler: FakeSyncCreateHandler | null = null;

    async create(request: SyncCreateRequest): Promise<SyncCreateResult> {
        this.requests.push(request);
        if (this.handler) return this.handler(request);
        return {
            status: 'created',
            entityType: request.entityType,
            entityId: request.entityId,
            serverRevision: 1,
            fields: { ...request.fields },
        };
    }
}
