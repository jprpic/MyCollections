import { Injectable, Signal, inject, signal } from '@angular/core';

import { SYNC_ENTITY_GRAPH } from '../models/sync-entity-graph';
import { GUEST_OWNER_ID, SyncEntityType } from '../models/sync.model';
import { OutboxOperation, SyncRepository } from './sync-repository';
import {
    SYNC_RPC,
    SyncCreateRequest,
    SyncCreateResult,
    SyncDeleteRequest,
    SyncDeleteResult,
    SyncPatchRequest,
    SyncPatchResult,
    SyncPullDeltaRequest,
    SyncPullResult,
    SyncPullSnapshotRequest,
    SyncRemoteEntity,
} from './sync-rpc';

type DependencyState = 'ready' | 'unacknowledged' | 'missing';

interface FollowUpWaiter {
    promise: Promise<void>;
    resolve: () => void;
    reject: (error: unknown) => void;
}

function compareOperations(left: OutboxOperation, right: OutboxOperation): number {
    return SYNC_ENTITY_GRAPH[left.entityType].order - SYNC_ENTITY_GRAPH[right.entityType].order
        || left.createdAt - right.createdAt
        || left.key.localeCompare(right.key);
}

/**
 * Pushes create outbox operations for a signed-in owner to the sync RPC in dependency
 * order, retrying with the same operation id and create snapshot, and records the
 * server's acknowledgment (or failure) locally. Guests never call the adapter.
 */
@Injectable({ providedIn: 'root' })
export class SyncEngine {
    private readonly repository = inject(SyncRepository);
    private readonly rpc = inject(SYNC_RPC);

    private readonly activeRounds = new Map<string, Promise<void>>();
    private readonly followUps = new Map<string, FollowUpWaiter>();
    private readonly roundVersion = signal(0);
    /** Increments once per settled push round, success or failure. */
    readonly syncVersion: Signal<number> = this.roundVersion.asReadonly();

    requestSync(ownerId: string): Promise<void> {
        if (ownerId === GUEST_OWNER_ID) return Promise.resolve();
        if (!this.activeRounds.has(ownerId)) {
            return this.launchRound(ownerId);
        }
        const existing = this.followUps.get(ownerId);
        if (existing) return existing.promise;

        let resolve!: () => void;
        let reject!: (error: unknown) => void;
        const promise = new Promise<void>((res, rej) => {
            resolve = res;
            reject = rej;
        });
        this.followUps.set(ownerId, { promise, resolve, reject });
        return promise;
    }

    /**
     * Pulls every entity stream for a signed-in owner in descriptor order, falling back
     * to a snapshot when a cursor has expired. A failing stream does not stop the
     * remaining streams; failures reject once at the end.
     */
    async pull(ownerId: string): Promise<void> {
        if (ownerId === GUEST_OWNER_ID) return;
        const failures: unknown[] = [];
        const descriptors = Object.values(SYNC_ENTITY_GRAPH)
            .sort((left, right) => left.order - right.order);
        for (const descriptor of descriptors) {
            try {
                await this.pullStream(ownerId, descriptor.entityType);
            } catch (error) {
                failures.push(error);
            }
        }
        if (failures.length === 1) throw failures[0];
        if (failures.length > 1) {
            throw new AggregateError(failures, 'Sync pull failed for several streams.');
        }
    }

    private launchRound(ownerId: string): Promise<void> {
        const round = this.runRound(ownerId);
        const active = round.finally(() => {
            this.activeRounds.delete(ownerId);
            const followUp = this.followUps.get(ownerId);
            if (!followUp) return;
            this.followUps.delete(ownerId);
            void this.launchRound(ownerId).then(followUp.resolve, followUp.reject);
        });
        this.activeRounds.set(ownerId, active);
        return active;
    }

    private async runRound(ownerId: string): Promise<void> {
        try {
            await this.processCreates(ownerId);
            await this.processPatches(ownerId);
            await this.processDeletes(ownerId);
        } finally {
            this.roundVersion.update((value) => value + 1);
        }
    }

    private async processCreates(ownerId: string): Promise<void> {
        const operations = await this.repository.listOutbox(ownerId);
        const creates = operations
            .filter((operation) => operation.kind === 'create')
            .sort(compareOperations);
        for (const operation of creates) {
            await this.processCreate(ownerId, operation);
        }
    }

    private async processCreate(ownerId: string, operation: OutboxOperation): Promise<void> {
        const record = await this.repository.getRecord(
            ownerId,
            operation.entityType,
            operation.entityId,
        );
        if (!record) {
            await this.repository.retireEntity(
                ownerId,
                operation.entityType,
                operation.entityId,
            );
            return;
        }
        if (record.deletedLocally) return;

        const dependency = await this.checkDependencies(
            ownerId,
            operation.entityType,
            record.fields,
        );
        if (dependency === 'missing') {
            await this.repository.retireEntity(
                ownerId,
                operation.entityType,
                operation.entityId,
            );
            return;
        }
        if (dependency === 'unacknowledged') return;

        const submitted = await this.repository.markOperationSubmitted(ownerId, operation.key);
        if (!submitted) return;
        if (!submitted.operationId) {
            await this.repository.markOperationFailed(ownerId, operation.key);
            return;
        }

        const request: SyncCreateRequest = {
            ownerId,
            entityType: operation.entityType,
            entityId: operation.entityId,
            operationId: submitted.operationId,
            fields: submitted.createFields ?? record.fields,
        };

        let result: SyncCreateResult;
        try {
            result = await this.rpc.create(request);
            this.assertResultMatches(request, result);
        } catch {
            await this.repository.markOperationFailed(ownerId, operation.key);
            return;
        }

        await this.repository.acknowledgeCreate(
            ownerId,
            operation.entityType,
            operation.entityId,
            result,
        );
    }

    private async processPatches(ownerId: string): Promise<void> {
        const operations = await this.repository.listOutbox(ownerId);
        const patches = operations
            .filter((operation) => operation.kind === 'patch')
            .sort(compareOperations);
        for (const operation of patches) {
            await this.processPatch(ownerId, operation);
        }
    }

    private async processPatch(ownerId: string, operation: OutboxOperation): Promise<void> {
        const entity = await this.repository.getLive(
            ownerId,
            operation.entityType,
            operation.entityId,
        );
        if (!entity) {
            await this.repository.retireOperation(ownerId, operation.key);
            return;
        }
        if (entity.serverRevision === null) return;

        const dependency = await this.checkDependencies(
            ownerId,
            operation.entityType,
            entity.fields,
        );
        if (dependency === 'missing') {
            await this.repository.retireEntity(
                ownerId,
                operation.entityType,
                operation.entityId,
            );
            return;
        }
        if (dependency === 'unacknowledged') return;

        const submitted = await this.repository.markOperationSubmitted(ownerId, operation.key);
        if (!submitted) return;
        if (submitted.field === null || !submitted.operationId) {
            await this.repository.markOperationFailed(ownerId, operation.key);
            return;
        }

        const request: SyncPatchRequest = {
            ownerId,
            entityType: submitted.entityType,
            entityId: submitted.entityId,
            operationId: submitted.operationId,
            field: submitted.field,
            value: submitted.value,
        };

        let result: SyncPatchResult;
        try {
            result = await this.rpc.patch(request);
            this.assertPatchResultMatches(request, result);
        } catch {
            await this.repository.markOperationFailed(ownerId, operation.key);
            return;
        }

        if (result.status === 'dropped') {
            await this.repository.retireEntity(
                ownerId,
                submitted.entityType,
                submitted.entityId,
            );
            return;
        }

        await this.repository.acknowledgePatch(
            ownerId,
            submitted.entityType,
            submitted.entityId,
            submitted.field,
            submitted.version,
            result,
        );
    }

    private async processDeletes(ownerId: string): Promise<void> {
        const operations = await this.repository.listOutbox(ownerId);
        const deletes = operations
            .filter((operation) => operation.kind === 'delete')
            .sort(compareOperations);
        for (const operation of deletes) {
            await this.processDelete(ownerId, operation);
        }
    }

    private async processDelete(ownerId: string, operation: OutboxOperation): Promise<void> {
        const submitted = await this.repository.markOperationSubmitted(ownerId, operation.key);
        if (!submitted) return;
        if (!submitted.operationId) {
            await this.repository.markOperationFailed(ownerId, operation.key);
            return;
        }

        const request: SyncDeleteRequest = {
            ownerId,
            entityType: submitted.entityType,
            entityId: submitted.entityId,
            operationId: submitted.operationId,
        };

        let result: SyncDeleteResult;
        try {
            result = await this.rpc.delete(request);
            this.assertDeleteResultMatches(request, result);
        } catch {
            await this.repository.markOperationFailed(ownerId, operation.key);
            return;
        }

        await this.repository.retireEntity(ownerId, submitted.entityType, submitted.entityId);
    }

    private assertResultMatches(request: SyncCreateRequest, result: SyncCreateResult): void {
        if (result.entityType !== request.entityType || result.entityId !== request.entityId) {
            throw new Error('Sync response did not match the request.');
        }
        if (!['created', 'updated', 'idempotent', 'dropped'].includes(result.status)) {
            throw new Error('Sync response status is invalid.');
        }
        if (result.status !== 'dropped'
            && (typeof result.serverRevision !== 'number' || result.fields === null)) {
            throw new Error('Sync response is missing its revision or fields.');
        }
    }

    private assertPatchResultMatches(request: SyncPatchRequest, result: SyncPatchResult): void {
        if (result.entityType !== request.entityType || result.entityId !== request.entityId) {
            throw new Error('Sync response did not match the request.');
        }
        if (!['patched', 'idempotent', 'dropped'].includes(result.status)) {
            throw new Error('Sync response status is invalid.');
        }
        if (result.status !== 'dropped'
            && (typeof result.serverRevision !== 'number' || result.fields === null)) {
            throw new Error('Sync response is missing its revision or fields.');
        }
    }

    private assertDeleteResultMatches(request: SyncDeleteRequest, result: SyncDeleteResult): void {
        if (result.entityType !== request.entityType || result.entityId !== request.entityId) {
            throw new Error('Sync response did not match the request.');
        }
        if (!['deleted', 'idempotent', 'dropped'].includes(result.status)) {
            throw new Error('Sync response status is invalid.');
        }
        if (result.status !== 'dropped'
            && typeof result.serverRevision !== 'number') {
            throw new Error('Sync response is missing its revision.');
        }
    }

    private async pullStream(ownerId: string, entityType: SyncEntityType): Promise<void> {
        const cursor = await this.repository.getCursor(ownerId, entityType);
        const deltaRequest: SyncPullDeltaRequest = {
            ownerId,
            entityType,
            afterRevision: cursor,
        };
        const delta = await this.rpc.pullDelta(deltaRequest);
        this.assertPullResultMatches(deltaRequest, delta, true);

        if (delta.status === 'cursor_expired') {
            const snapshotRequest: SyncPullSnapshotRequest = { ownerId, entityType };
            const snapshot = await this.rpc.pullSnapshot(snapshotRequest);
            this.assertPullResultMatches(snapshotRequest, snapshot, false);
            await this.repository.applyPull(
                ownerId,
                entityType,
                snapshot.entities,
                snapshot.highWaterRevision,
                true,
            );
            return;
        }

        if (delta.highWaterRevision < cursor) {
            throw new Error('Sync pull response is behind the stored cursor.');
        }
        await this.repository.applyPull(
            ownerId,
            entityType,
            delta.entities,
            delta.highWaterRevision,
            false,
        );
    }

    private assertPullResultMatches(
        request: SyncPullDeltaRequest | SyncPullSnapshotRequest,
        result: SyncPullResult,
        allowExpired: boolean,
    ): void {
        if (result.entityType !== request.entityType) {
            throw new Error('Sync pull response did not match the request.');
        }
        if (result.status !== 'ok' && !(allowExpired && result.status === 'cursor_expired')) {
            throw new Error('Sync pull response status is invalid.');
        }
        if (!Array.isArray(result.entities)) {
            throw new Error('Sync pull response is missing its entities.');
        }
        if (!Number.isInteger(result.highWaterRevision) || result.highWaterRevision < 0) {
            throw new Error('Sync pull response revision is invalid.');
        }
        for (const entity of result.entities) {
            this.assertRemoteEntity(request.entityType, entity);
        }
    }

    private assertRemoteEntity(entityType: SyncEntityType, entity: SyncRemoteEntity): void {
        if (!entity || entity.entityType !== entityType) {
            throw new Error('Sync pull entity did not match the stream.');
        }
        if (typeof entity.entityId !== 'string' || entity.entityId === '') {
            throw new Error('Sync pull entity id is invalid.');
        }
        if (!Number.isInteger(entity.serverRevision) || entity.serverRevision < 0) {
            throw new Error('Sync pull entity revision is invalid.');
        }
        if (entity.deletedAt === null) {
            if (typeof entity.fields !== 'object'
                || entity.fields === null
                || Array.isArray(entity.fields)) {
                throw new Error('Sync pull entity fields are missing.');
            }
        } else if (typeof entity.deletedAt !== 'string' || entity.fields !== null) {
            throw new Error('Sync pull tombstone is malformed.');
        }
    }

    private async checkDependencies(
        ownerId: string,
        entityType: SyncEntityType,
        fields: Record<string, unknown>,
    ): Promise<DependencyState> {
        for (const relation of SYNC_ENTITY_GRAPH[entityType].parents) {
            const parentId = fields[relation.field];
            if (typeof parentId !== 'string' || parentId === '') {
                if (relation.presence === 'required') return 'missing';
                continue;
            }
            const parent = await this.repository.getLive(
                ownerId,
                relation.entityType,
                parentId,
            );
            if (!parent) {
                if (relation.presence === 'required') return 'missing';
                continue;
            }
            if (parent.serverRevision === null) return 'unacknowledged';
        }
        return 'ready';
    }
}
