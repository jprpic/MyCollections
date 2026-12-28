import { Injectable, InjectionToken, inject } from '@angular/core';

import type { SyncEntityType } from '../models/sync.model';
import { AuthService } from './auth.service';

export type SyncCreateStatus = 'created' | 'updated' | 'idempotent' | 'dropped';

export type SyncPatchStatus = 'patched' | 'idempotent' | 'dropped';

export type SyncDeleteStatus = 'deleted' | 'idempotent' | 'dropped';

export interface SyncCreateRequest {
    ownerId: string;
    entityType: SyncEntityType;
    entityId: string;
    operationId: string;
    fields: Record<string, unknown>;
}

export interface SyncCreateResult {
    status: SyncCreateStatus;
    entityType: SyncEntityType;
    entityId: string;
    /** Null only when the response status is `dropped`. */
    serverRevision: number | null;
    /** Null only when the response status is `dropped`. */
    fields: Record<string, unknown> | null;
}

export interface SyncPatchRequest {
    ownerId: string;
    entityType: SyncEntityType;
    entityId: string;
    operationId: string;
    field: string;
    value: unknown;
}

export interface SyncPatchResult {
    status: SyncPatchStatus;
    entityType: SyncEntityType;
    entityId: string;
    /** Null only when the response status is `dropped`. */
    serverRevision: number | null;
    /** Null only when the response status is `dropped`. */
    fields: Record<string, unknown> | null;
}

export interface SyncDeleteRequest {
    ownerId: string;
    entityType: SyncEntityType;
    entityId: string;
    operationId: string;
}

export interface SyncDeleteResult {
    status: SyncDeleteStatus;
    entityType: SyncEntityType;
    entityId: string;
    /** Null only when the response status is `dropped`. */
    serverRevision: number | null;
}

export interface SyncPullDeltaRequest {
    ownerId: string;
    entityType: SyncEntityType;
    afterRevision: number;
}

export interface SyncPullSnapshotRequest {
    ownerId: string;
    entityType: SyncEntityType;
}

export interface SyncRemoteEntity {
    entityType: SyncEntityType;
    entityId: string;
    serverRevision: number;
    /** ISO UTC; null for a live row. */
    deletedAt: string | null;
    /** Null only when deletedAt is non-null. */
    fields: Record<string, unknown> | null;
}

export type SyncPullStatus = 'ok' | 'cursor_expired';

export interface SyncPullResult {
    status: SyncPullStatus;
    entityType: SyncEntityType;
    entities: SyncRemoteEntity[];
    highWaterRevision: number;
}

export interface SyncRpcAdapter {
    create(request: SyncCreateRequest): Promise<SyncCreateResult>;
    patch(request: SyncPatchRequest): Promise<SyncPatchResult>;
    delete(request: SyncDeleteRequest): Promise<SyncDeleteResult>;
    pullDelta(request: SyncPullDeltaRequest): Promise<SyncPullResult>;
    pullSnapshot(request: SyncPullSnapshotRequest): Promise<SyncPullResult>;
}

const syncEntityTypes: readonly SyncEntityType[] = [
    'bundle',
    'collection',
    'column',
    'entry',
    'entry_value',
    'profile',
];

const syncCreateStatuses: readonly SyncCreateStatus[] = [
    'created',
    'updated',
    'idempotent',
    'dropped',
];

const syncPatchStatuses: readonly SyncPatchStatus[] = [
    'patched',
    'idempotent',
    'dropped',
];

const syncDeleteStatuses: readonly SyncDeleteStatus[] = [
    'deleted',
    'idempotent',
    'dropped',
];

const syncPullStatuses: readonly SyncPullStatus[] = ['ok', 'cursor_expired'];

function isRecord(value: unknown): value is Record<string, unknown> {
    return typeof value === 'object' && value !== null && !Array.isArray(value);
}

function toError(error: unknown): Error {
    if (error instanceof Error) return error;
    if (isRecord(error) && typeof error['message'] === 'string') {
        const wrapped = new Error(error['message']);
        for (const key of ['code', 'details', 'hint'] as const) {
            if (typeof error[key] === 'string') {
                (wrapped as unknown as Record<string, unknown>)[key] = error[key];
            }
        }
        return wrapped;
    }
    return new Error('Sync request failed.');
}

function normalizeFields(fields: unknown): Record<string, unknown> {
    if (!isRecord(fields)) {
        throw new Error('Sync response fields are missing.');
    }
    const normalized: Record<string, unknown> = { ...fields };
    if (Object.hasOwn(normalized, 'createdAt')) {
        const createdAt = normalized['createdAt'];
        if (typeof createdAt !== 'string') {
            throw new Error('Sync response createdAt is malformed.');
        }
        const date = new Date(createdAt);
        if (Number.isNaN(date.getTime())) {
            throw new Error('Sync response createdAt is malformed.');
        }
        normalized['createdAt'] = date.toISOString();
    }
    return normalized;
}

function parseResponse(request: SyncCreateRequest, data: unknown): SyncCreateResult {
    if (!isRecord(data)) {
        throw new Error('Sync response is malformed.');
    }

    const status = data['status'];
    if (typeof status !== 'string'
        || !(syncCreateStatuses as readonly string[]).includes(status)) {
        throw new Error('Sync response status is invalid.');
    }

    const entityType = data['entity_type'];
    if (typeof entityType !== 'string'
        || !(syncEntityTypes as readonly string[]).includes(entityType)) {
        throw new Error('Sync response entity type is invalid.');
    }
    if (entityType !== request.entityType) {
        throw new Error('Sync response entity type does not match the request.');
    }

    const entityId = data['entity_id'];
    if (typeof entityId !== 'string' || entityId !== request.entityId) {
        throw new Error('Sync response entity id does not match the request.');
    }

    if (status === 'dropped') {
        return {
            status,
            entityType,
            entityId,
            serverRevision: null,
            fields: null,
        };
    }

    const revision = data['server_revision'];
    if (typeof revision !== 'number' || !Number.isInteger(revision) || revision < 0) {
        throw new Error('Sync response revision is missing.');
    }

    return {
        status: status as SyncCreateStatus,
        entityType,
        entityId,
        serverRevision: revision,
        fields: normalizeFields(data['fields']),
    };
}

function parsePatchResponse(request: SyncPatchRequest, data: unknown): SyncPatchResult {
    if (!isRecord(data)) {
        throw new Error('Sync response is malformed.');
    }

    const status = data['status'];
    if (typeof status !== 'string'
        || !(syncPatchStatuses as readonly string[]).includes(status)) {
        throw new Error('Sync response status is invalid.');
    }

    const entityType = data['entity_type'];
    if (typeof entityType !== 'string'
        || !(syncEntityTypes as readonly string[]).includes(entityType)) {
        throw new Error('Sync response entity type is invalid.');
    }
    if (entityType !== request.entityType) {
        throw new Error('Sync response entity type does not match the request.');
    }

    const entityId = data['entity_id'];
    if (typeof entityId !== 'string' || entityId !== request.entityId) {
        throw new Error('Sync response entity id does not match the request.');
    }

    if (status === 'dropped') {
        return {
            status,
            entityType: request.entityType,
            entityId,
            serverRevision: null,
            fields: null,
        };
    }

    const revision = data['server_revision'];
    if (typeof revision !== 'number' || !Number.isInteger(revision) || revision < 0) {
        throw new Error('Sync response revision is missing.');
    }

    return {
        status: status as SyncPatchStatus,
        entityType: request.entityType,
        entityId,
        serverRevision: revision,
        fields: normalizeFields(data['fields']),
    };
}

function parseDeleteResponse(request: SyncDeleteRequest, data: unknown): SyncDeleteResult {
    if (!isRecord(data)) {
        throw new Error('Sync response is malformed.');
    }

    const status = data['status'];
    if (typeof status !== 'string'
        || !(syncDeleteStatuses as readonly string[]).includes(status)) {
        throw new Error('Sync response status is invalid.');
    }

    const entityType = data['entity_type'];
    if (typeof entityType !== 'string'
        || !(syncEntityTypes as readonly string[]).includes(entityType)) {
        throw new Error('Sync response entity type is invalid.');
    }
    if (entityType !== request.entityType) {
        throw new Error('Sync response entity type does not match the request.');
    }

    const entityId = data['entity_id'];
    if (typeof entityId !== 'string' || entityId !== request.entityId) {
        throw new Error('Sync response entity id does not match the request.');
    }

    if (status === 'dropped') {
        return {
            status,
            entityType: request.entityType,
            entityId,
            serverRevision: null,
        };
    }

    const revision = data['server_revision'];
    if (typeof revision !== 'number' || !Number.isInteger(revision) || revision < 0) {
        throw new Error('Sync response revision is missing.');
    }

    return {
        status: status as SyncDeleteStatus,
        entityType: request.entityType,
        entityId,
        serverRevision: revision,
    };
}

function normalizeTimestamp(value: unknown, message: string): string {
    if (typeof value !== 'string') throw new Error(message);
    const date = new Date(value);
    if (Number.isNaN(date.getTime())) throw new Error(message);
    return date.toISOString();
}

function parseRemoteEntity(entityType: SyncEntityType, value: unknown): SyncRemoteEntity {
    if (!isRecord(value)) {
        throw new Error('Sync pull entity is malformed.');
    }
    if (value['entity_type'] !== entityType) {
        throw new Error('Sync pull entity type does not match the stream.');
    }
    const entityId = value['entity_id'];
    if (typeof entityId !== 'string' || entityId === '') {
        throw new Error('Sync pull entity id is invalid.');
    }
    const revision = value['server_revision'];
    if (typeof revision !== 'number' || !Number.isInteger(revision) || revision < 0) {
        throw new Error('Sync pull entity revision is invalid.');
    }
    const deletedAtRaw = value['deleted_at'];
    if (deletedAtRaw === null) {
        return {
            entityType,
            entityId,
            serverRevision: revision,
            deletedAt: null,
            fields: normalizeFields(value['fields']),
        };
    }
    const deletedAt = normalizeTimestamp(
        deletedAtRaw,
        'Sync pull entity deletion time is invalid.',
    );
    if (value['fields'] !== null) {
        throw new Error('Sync pull tombstone fields must be null.');
    }
    return {
        entityType,
        entityId,
        serverRevision: revision,
        deletedAt,
        fields: null,
    };
}

function parsePullResponse(entityType: SyncEntityType, data: unknown): SyncPullResult {
    if (!isRecord(data)) {
        throw new Error('Sync pull response is malformed.');
    }
    const status = data['status'];
    if (typeof status !== 'string'
        || !(syncPullStatuses as readonly string[]).includes(status)) {
        throw new Error('Sync pull response status is invalid.');
    }
    const responseType = data['entity_type'];
    if (typeof responseType !== 'string'
        || !(syncEntityTypes as readonly string[]).includes(responseType)) {
        throw new Error('Sync pull response entity type is invalid.');
    }
    if (responseType !== entityType) {
        throw new Error('Sync pull response entity type does not match the stream.');
    }
    const rawEntities = data['entities'];
    if (!Array.isArray(rawEntities)) {
        throw new Error('Sync pull response entities are missing.');
    }
    const highWater = data['high_water_revision'];
    if (typeof highWater !== 'number' || !Number.isInteger(highWater) || highWater < 0) {
        throw new Error('Sync pull response revision is missing.');
    }
    return {
        status: status as SyncPullStatus,
        entityType,
        entities: rawEntities.map((entity) => parseRemoteEntity(entityType, entity)),
        highWaterRevision: highWater,
    };
}

/**
 * The only place that calls the sync RPC and parses its response envelope. Field names
 * cross the wire unchanged (camelCase domain names); only `createdAt` is normalized to
 * canonical ISO UTC.
 */
@Injectable({ providedIn: 'root' })
export class SupabaseSyncRpcAdapter implements SyncRpcAdapter {
    private readonly auth = inject(AuthService);

    async create(request: SyncCreateRequest): Promise<SyncCreateResult> {
        const { data, error } = await this.auth.client.rpc('sync_create_entity', {
            p_owner_id: request.ownerId,
            p_entity_type: request.entityType,
            p_entity_id: request.entityId,
            p_operation_id: request.operationId,
            p_fields: request.fields,
        });
        if (error) throw toError(error);
        return parseResponse(request, data);
    }

    async patch(request: SyncPatchRequest): Promise<SyncPatchResult> {
        const { data, error } = await this.auth.client.rpc('sync_patch_entity', {
            p_owner_id: request.ownerId,
            p_entity_type: request.entityType,
            p_entity_id: request.entityId,
            p_operation_id: request.operationId,
            p_field_name: request.field,
            p_field_value: request.value,
        });
        if (error) throw toError(error);
        return parsePatchResponse(request, data);
    }

    async delete(request: SyncDeleteRequest): Promise<SyncDeleteResult> {
        const { data, error } = await this.auth.client.rpc('sync_delete_entity', {
            p_owner_id: request.ownerId,
            p_entity_type: request.entityType,
            p_entity_id: request.entityId,
            p_operation_id: request.operationId,
        });
        if (error) throw toError(error);
        return parseDeleteResponse(request, data);
    }

    async pullDelta(request: SyncPullDeltaRequest): Promise<SyncPullResult> {
        const { data, error } = await this.auth.client.rpc('sync_pull_delta', {
            p_owner_id: request.ownerId,
            p_entity_type: request.entityType,
            p_after_revision: request.afterRevision,
        });
        if (error) throw toError(error);
        return parsePullResponse(request.entityType, data);
    }

    async pullSnapshot(request: SyncPullSnapshotRequest): Promise<SyncPullResult> {
        const { data, error } = await this.auth.client.rpc('sync_pull_snapshot', {
            p_owner_id: request.ownerId,
            p_entity_type: request.entityType,
        });
        if (error) throw toError(error);
        return parsePullResponse(request.entityType, data);
    }
}

export const SYNC_RPC = new InjectionToken<SyncRpcAdapter>('SYNC_RPC', {
    providedIn: 'root',
    factory: () => inject(SupabaseSyncRpcAdapter),
});
