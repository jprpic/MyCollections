import { Injectable, inject } from '@angular/core';

import { GUEST_OWNER_ID, SyncEntityType } from '../models/sync.model';
import { OutboxOperation, SyncRepository } from './sync-repository';
import { SYNC_RPC, SyncCreateRequest, SyncCreateResult } from './sync-rpc';

type DependencyState = 'ready' | 'unacknowledged' | 'missing';
type HierarchyEntityType = Exclude<SyncEntityType, 'profile'>;

const hierarchyLevels: Record<HierarchyEntityType, number> = {
    bundle: 0,
    collection: 1,
    column: 2,
    entry: 2,
    entry_value: 3,
};

interface FollowUpWaiter {
    promise: Promise<void>;
    resolve: () => void;
    reject: (error: unknown) => void;
}

function compareOperations(left: OutboxOperation, right: OutboxOperation): number {
    return left.createdAt - right.createdAt || left.key.localeCompare(right.key);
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
        const operations = await this.repository.listOutbox(ownerId);
        const creates = operations.filter((operation) => operation.kind === 'create');
        if (creates.length === 0) return;

        const profileCreates = creates
            .filter((operation) => operation.entityType === 'profile')
            .sort(compareOperations);
        const hierarchyCreates = creates
            .filter((operation) => operation.entityType !== 'profile')
            .sort((left, right) =>
                hierarchyLevels[left.entityType as HierarchyEntityType]
                - hierarchyLevels[right.entityType as HierarchyEntityType]
                || compareOperations(left, right),
            );

        for (const operation of profileCreates) {
            await this.processCreate(ownerId, operation);
        }
        for (const operation of hierarchyCreates) {
            await this.processCreate(ownerId, operation);
        }
    }

    private async processCreate(ownerId: string, operation: OutboxOperation): Promise<void> {
        const entity = await this.repository.getLive(
            ownerId,
            operation.entityType,
            operation.entityId,
        );
        if (!entity) {
            await this.repository.retireEntity(
                ownerId,
                operation.entityType,
                operation.entityId,
            );
            return;
        }

        const dependency = await this.checkCreateDependencies(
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

        if (!operation.operationId) {
            await this.repository.markOperationFailed(ownerId, operation.key);
            return;
        }

        if (!(await this.repository.markCreateSubmitted(ownerId, operation.key))) return;

        const request: SyncCreateRequest = {
            ownerId,
            entityType: operation.entityType,
            entityId: operation.entityId,
            operationId: operation.operationId,
            fields: operation.createFields ?? entity.fields,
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

    private async checkCreateDependencies(
        ownerId: string,
        entityType: SyncEntityType,
        fields: Record<string, unknown>,
    ): Promise<DependencyState> {
        switch (entityType) {
            case 'bundle':
            case 'profile':
                return 'ready';
            case 'collection': {
                const bundleId = fields['bundleId'];
                if (typeof bundleId !== 'string' || bundleId === '') return 'ready';
                const bundle = await this.repository.getLive(ownerId, 'bundle', bundleId);
                if (!bundle) return 'ready';
                return bundle.serverRevision === null ? 'unacknowledged' : 'ready';
            }
            case 'column':
            case 'entry':
                return this.requireParent(ownerId, 'collection', fields['collectionId']);
            case 'entry_value': {
                const collection = await this.requireParent(
                    ownerId,
                    'collection',
                    fields['collectionId'],
                );
                if (collection !== 'ready') return collection;
                const entry = await this.requireParent(ownerId, 'entry', fields['entryId']);
                if (entry !== 'ready') return entry;
                return this.requireParent(ownerId, 'column', fields['columnId']);
            }
            default:
                return 'ready';
        }
    }

    private async requireParent(
        ownerId: string,
        entityType: SyncEntityType,
        parentId: unknown,
    ): Promise<DependencyState> {
        if (typeof parentId !== 'string' || parentId === '') return 'missing';
        const parent = await this.repository.getLive(ownerId, entityType, parentId);
        if (!parent) return 'missing';
        return parent.serverRevision === null ? 'unacknowledged' : 'ready';
    }
}
