import type {
    SyncCreateRequest,
    SyncCreateResult,
    SyncDeleteRequest,
    SyncDeleteResult,
    SyncPatchRequest,
    SyncPatchResult,
    SyncPullDeltaRequest,
    SyncPullResult,
    SyncPullSnapshotRequest,
    SyncRpcAdapter,
} from './sync-rpc';

export type FakeSyncCreateHandler = (
    request: SyncCreateRequest,
) => Promise<SyncCreateResult> | SyncCreateResult;

export type FakeSyncPatchHandler = (
    request: SyncPatchRequest,
) => Promise<SyncPatchResult> | SyncPatchResult;

export type FakeSyncDeleteHandler = (
    request: SyncDeleteRequest,
) => Promise<SyncDeleteResult> | SyncDeleteResult;

export type FakeSyncPullDeltaHandler = (
    request: SyncPullDeltaRequest,
) => Promise<SyncPullResult> | SyncPullResult;

export type FakeSyncPullSnapshotHandler = (
    request: SyncPullSnapshotRequest,
) => Promise<SyncPullResult> | SyncPullResult;

/** Configurable in-memory sync RPC double for tests. */
export class FakeSyncRpcAdapter implements SyncRpcAdapter {
    readonly requests: SyncCreateRequest[] = [];
    readonly patchRequests: SyncPatchRequest[] = [];
    readonly deleteRequests: SyncDeleteRequest[] = [];
    readonly pullDeltaRequests: SyncPullDeltaRequest[] = [];
    readonly pullSnapshotRequests: SyncPullSnapshotRequest[] = [];
    handler: FakeSyncCreateHandler | null = null;
    patchHandler: FakeSyncPatchHandler | null = null;
    deleteHandler: FakeSyncDeleteHandler | null = null;
    pullDeltaHandler: FakeSyncPullDeltaHandler | null = null;
    pullSnapshotHandler: FakeSyncPullSnapshotHandler | null = null;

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

    async patch(request: SyncPatchRequest): Promise<SyncPatchResult> {
        this.patchRequests.push(request);
        if (this.patchHandler) return this.patchHandler(request);
        return {
            status: 'patched',
            entityType: request.entityType,
            entityId: request.entityId,
            serverRevision: 1,
            fields: { [request.field]: request.value },
        };
    }

    async delete(request: SyncDeleteRequest): Promise<SyncDeleteResult> {
        this.deleteRequests.push(request);
        if (this.deleteHandler) return this.deleteHandler(request);
        return {
            status: 'deleted',
            entityType: request.entityType,
            entityId: request.entityId,
            serverRevision: 1,
        };
    }

    async pullDelta(request: SyncPullDeltaRequest): Promise<SyncPullResult> {
        this.pullDeltaRequests.push(request);
        if (this.pullDeltaHandler) return this.pullDeltaHandler(request);
        return {
            status: 'ok',
            entityType: request.entityType,
            entities: [],
            highWaterRevision: request.afterRevision,
        };
    }

    async pullSnapshot(request: SyncPullSnapshotRequest): Promise<SyncPullResult> {
        this.pullSnapshotRequests.push(request);
        if (this.pullSnapshotHandler) return this.pullSnapshotHandler(request);
        return {
            status: 'ok',
            entityType: request.entityType,
            entities: [],
            highWaterRevision: 0,
        };
    }
}
