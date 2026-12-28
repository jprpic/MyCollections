import 'fake-indexeddb/auto';

import { TestBed } from '@angular/core/testing';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';

import { GUEST_OWNER_ID } from '../models/sync.model';
import { SyncEngine } from './sync-engine';
import { SYNC_DATABASE_NAME, SyncRepository } from './sync-repository';
import { SyncWrites } from './sync-writes';

function configure(): {
    repository: SyncRepository;
    writes: SyncWrites;
    syncEngine: { requestSync: ReturnType<typeof vi.fn> };
} {
    const databaseName = `mycollections-sync-writes-test-${crypto.randomUUID()}`;
    const syncEngine = {
        requestSync: vi.fn(async (_ownerId: string): Promise<void> => undefined),
    };
    TestBed.configureTestingModule({
        providers: [
            { provide: SYNC_DATABASE_NAME, useValue: databaseName },
            { provide: SyncEngine, useValue: syncEngine },
        ],
    });
    return {
        repository: TestBed.inject(SyncRepository),
        writes: TestBed.inject(SyncWrites),
        syncEngine,
    };
}

function collectionEntity(id: string, name: string) {
    return {
        entityType: 'collection' as const,
        id,
        fields: { name, createdAt: '2026-12-28T10:00:00.000Z' },
    };
}

describe('SyncWrites', () => {
    beforeEach(() => {
        TestBed.resetTestingModule();
    });

    afterEach(() => {
        TestBed.resetTestingModule();
    });

    it('schedules sync once after a committed account create', async () => {
        const { repository, writes, syncEngine } = configure();

        await writes.create('account-a', [collectionEntity('collection-1', 'Vinyls')]);

        expect(syncEngine.requestSync).toHaveBeenCalledTimes(1);
        expect(syncEngine.requestSync).toHaveBeenCalledWith('account-a');
        expect((await repository.readLive('account-a', 'collection')).map((record) => record.id))
            .toEqual(['collection-1']);
    });

    it('does not schedule sync for an empty create', async () => {
        const { repository, writes, syncEngine } = configure();

        await writes.create('account-a', []);

        expect(syncEngine.requestSync).not.toHaveBeenCalled();
        expect(await repository.listOutbox('account-a')).toEqual([]);
    });

    it('does not schedule sync for a guest create', async () => {
        const { repository, writes, syncEngine } = configure();

        await writes.create(GUEST_OWNER_ID, [collectionEntity('collection-guest', 'Guest')]);

        expect(syncEngine.requestSync).not.toHaveBeenCalled();
        expect((await repository.readLive(GUEST_OWNER_ID, 'collection')).map((record) => record.id))
            .toEqual(['collection-guest']);
    });

    it('schedules sync once after a committed account apply', async () => {
        const { repository, writes, syncEngine } = configure();
        await repository.create('account-a', [collectionEntity('collection-1', 'Vinyls')]);

        await writes.apply('account-a', {
            patches: [{
                entityType: 'collection',
                id: 'collection-1',
                field: 'name',
                value: 'Records',
            }],
        });

        expect(syncEngine.requestSync).toHaveBeenCalledTimes(1);
        expect(syncEngine.requestSync).toHaveBeenCalledWith('account-a');
        const record = await repository.getLive('account-a', 'collection', 'collection-1');
        expect(record?.fields['name']).toBe('Records');
    });

    it('does not schedule sync for an apply with no changes', async () => {
        const { writes, syncEngine } = configure();

        await writes.apply('account-a', {});
        await writes.apply('account-a', { creates: [], patches: [], deletes: [] });

        expect(syncEngine.requestSync).not.toHaveBeenCalled();
    });

    it('does not schedule sync for a guest apply', async () => {
        const { repository, writes, syncEngine } = configure();
        await repository.create(GUEST_OWNER_ID, [collectionEntity('collection-guest', 'Guest')]);

        await writes.apply(GUEST_OWNER_ID, {
            patches: [{
                entityType: 'collection',
                id: 'collection-guest',
                field: 'name',
                value: 'Renamed',
            }],
        });

        expect(syncEngine.requestSync).not.toHaveBeenCalled();
    });

    it('propagates a repository create rejection without scheduling sync', async () => {
        const { repository, writes, syncEngine } = configure();
        vi.spyOn(repository, 'create').mockRejectedValueOnce(new Error('Create failed'));

        await expect(
            writes.create('account-a', [collectionEntity('collection-1', 'Vinyls')]),
        ).rejects.toThrow('Create failed');

        expect(syncEngine.requestSync).not.toHaveBeenCalled();
    });

    it('propagates a repository apply rejection without scheduling sync', async () => {
        const { repository, writes, syncEngine } = configure();
        vi.spyOn(repository, 'apply').mockRejectedValueOnce(new Error('Apply failed'));

        await expect(
            writes.apply('account-a', {
                deletes: [{ entityType: 'collection', id: 'collection-1' }],
            }),
        ).rejects.toThrow('Apply failed');

        expect(syncEngine.requestSync).not.toHaveBeenCalled();
    });

    it('schedules sync only after the repository commit resolves', async () => {
        const { repository, writes, syncEngine } = configure();
        const originalCreate = repository.create.bind(repository);
        let release!: () => void;
        const blocked = new Promise<void>((resolve) => { release = resolve; });
        vi.spyOn(repository, 'create').mockImplementation(async (ownerId, entities) => {
            await blocked;
            return originalCreate(ownerId, entities);
        });

        const pending = writes.create('account-a', [collectionEntity('collection-1', 'Vinyls')]);
        await vi.waitFor(() => {
            expect(syncEngine.requestSync).not.toHaveBeenCalled();
        });
        release();
        await pending;

        expect(syncEngine.requestSync).toHaveBeenCalledTimes(1);
        expect(syncEngine.requestSync).toHaveBeenCalledWith('account-a');
    });

    it('schedules sync once with the account owner after a committed claim', async () => {
        const { repository, writes, syncEngine } = configure();
        await repository.create(GUEST_OWNER_ID, [collectionEntity('collection-1', 'Vinyls')]);

        const outcome = await writes.claimScope(GUEST_OWNER_ID, 'account-a');

        expect(outcome).toEqual({ claimed: 1 });
        expect(syncEngine.requestSync).toHaveBeenCalledTimes(1);
        expect(syncEngine.requestSync).toHaveBeenCalledWith('account-a');
        expect(await repository.readLive(GUEST_OWNER_ID, 'collection')).toEqual([]);
        expect((await repository.readLive('account-a', 'collection')).map((record) => record.id))
            .toEqual(['collection-1']);
    });

    it('propagates a claim rejection without scheduling sync', async () => {
        const { repository, writes, syncEngine } = configure();
        await repository.create(GUEST_OWNER_ID, [collectionEntity('collection-1', 'Vinyls')]);
        vi.spyOn(repository, 'claimScope').mockRejectedValueOnce(new Error('Claim failed'));

        await expect(writes.claimScope(GUEST_OWNER_ID, 'account-a')).rejects.toThrow('Claim failed');

        expect(syncEngine.requestSync).not.toHaveBeenCalled();
    });

    it('swallows a sync engine rejection so the committed write still resolves', async () => {
        const { writes, syncEngine } = configure();
        syncEngine.requestSync.mockRejectedValueOnce(new Error('Engine offline'));

        await expect(
            writes.create('account-a', [collectionEntity('collection-1', 'Vinyls')]),
        ).resolves.toBeUndefined();
        expect(syncEngine.requestSync).toHaveBeenCalledTimes(1);
    });
});
