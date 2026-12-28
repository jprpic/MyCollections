import 'fake-indexeddb/auto';

import { signal, WritableSignal } from '@angular/core';
import { TestBed } from '@angular/core/testing';
import type { User } from '@supabase/supabase-js';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';

import { AuthService } from './auth.service';
import {
    GUEST_OWNER_ID,
    OwnerScopeService,
    SESSION_RESTORE_TIMEOUT_MS,
} from './owner-scope.service';
import { SyncEngine } from './sync-engine';
import { SYNC_DATABASE_NAME, SyncRepository } from './sync-repository';

interface FakeAuth {
    initialized: WritableSignal<boolean>;
    user: WritableSignal<User | null>;
}

function makeUser(id: string): User {
    return {
        id,
        app_metadata: {},
        user_metadata: {},
        aud: 'authenticated',
        created_at: '2026-12-28T00:00:00.000Z',
        email: `${id}@mycollections.test`,
    };
}

function createFakeAuth(initialized = false, user: User | null = null): FakeAuth {
    return {
        initialized: signal(initialized),
        user: signal<User | null>(user),
    };
}

function createFakeSyncEngine(): { requestSync: ReturnType<typeof vi.fn> } {
    return { requestSync: vi.fn(async (_ownerId: string): Promise<void> => undefined) };
}

function configureDeferred(auth: FakeAuth): {
    repository: SyncRepository;
    databaseName: string;
    syncEngine: { requestSync: ReturnType<typeof vi.fn> };
    getOwnerScope: () => OwnerScopeService;
} {
    const databaseName = `mycollections-owner-scope-test-${crypto.randomUUID()}`;
    const syncEngine = createFakeSyncEngine();
    TestBed.configureTestingModule({
        providers: [
            { provide: SYNC_DATABASE_NAME, useValue: databaseName },
            { provide: AuthService, useValue: auth },
            { provide: SyncEngine, useValue: syncEngine },
        ],
    });
    return {
        repository: TestBed.inject(SyncRepository),
        databaseName,
        syncEngine,
        getOwnerScope: () => TestBed.inject(OwnerScopeService),
    };
}

function configure(auth: FakeAuth): {
    repository: SyncRepository;
    databaseName: string;
    ownerScope: OwnerScopeService;
    syncEngine: { requestSync: ReturnType<typeof vi.fn> };
} {
    const deferred = configureDeferred(auth);
    return {
        repository: deferred.repository,
        databaseName: deferred.databaseName,
        ownerScope: deferred.getOwnerScope(),
        syncEngine: deferred.syncEngine,
    };
}

function collectionEntity(id: string, name: string) {
    return {
        entityType: 'collection' as const,
        id,
        fields: { name, createdAt: '2026-12-28T10:00:00.000Z' },
    };
}

describe('OwnerScopeService', () => {
    beforeEach(() => {
        TestBed.resetTestingModule();
    });

    afterEach(() => {
        vi.useRealTimers();
        TestBed.resetTestingModule();
    });

    it('starts in the guest scope', () => {
        const auth = createFakeAuth();
        const { ownerScope } = configure(auth);

        expect(ownerScope.activeOwnerId()).toBe(GUEST_OWNER_ID);
    });

    it('claims guest data into a restored session and switches scope before resolving', async () => {
        const auth = createFakeAuth(true, makeUser('account-a'));
        const databaseName = `mycollections-owner-scope-test-${crypto.randomUUID()}`;
        TestBed.configureTestingModule({
            providers: [
                { provide: SYNC_DATABASE_NAME, useValue: databaseName },
                { provide: AuthService, useValue: auth },
                { provide: SyncEngine, useValue: createFakeSyncEngine() },
            ],
        });
        const repository = TestBed.inject(SyncRepository);
        await repository.create(GUEST_OWNER_ID, [
            collectionEntity('collection-1', 'Vinyls'),
        ]);
        const ownerScope = TestBed.inject(OwnerScopeService);

        await expect(ownerScope.resolveOwnerId()).resolves.toBe('account-a');
        expect(ownerScope.activeOwnerId()).toBe('account-a');
        expect(await repository.readLive(GUEST_OWNER_ID, 'collection')).toEqual([]);
        expect((await repository.readLive('account-a', 'collection')).map((record) => record.id))
            .toEqual(['collection-1']);
        expect((await repository.listOutbox('account-a')).map((operation) => operation.kind))
            .toEqual(['create']);
    });

    it('falls back to guest when restore stalls, then claims and switches on late auth', async () => {
        vi.useFakeTimers({ toFake: ['setTimeout', 'clearTimeout'] });
        const auth = createFakeAuth(false, null);
        const { repository, ownerScope } = configure(auth);

        const waited = ownerScope.resolveOwnerId();
        let settled = false;
        void waited.then(() => { settled = true; });
        await Promise.resolve();
        expect(settled).toBe(false);

        await vi.advanceTimersByTimeAsync(SESSION_RESTORE_TIMEOUT_MS);
        await expect(waited).resolves.toBe(GUEST_OWNER_ID);
        expect(ownerScope.activeOwnerId()).toBe(GUEST_OWNER_ID);

        await repository.create(GUEST_OWNER_ID, [collectionEntity('collection-late', 'Late')]);
        auth.user.set(makeUser('account-a'));
        auth.initialized.set(true);
        TestBed.flushEffects();

        await expect(ownerScope.resolveOwnerId()).resolves.toBe('account-a');
        expect(ownerScope.activeOwnerId()).toBe('account-a');
        expect(await repository.readLive(GUEST_OWNER_ID, 'collection')).toEqual([]);
        expect((await repository.readLive('account-a', 'collection')).map((record) => record.id))
            .toEqual(['collection-late']);
    });

    it('switches to the account after sign-in and claims guest data', async () => {
        const auth = createFakeAuth(true, null);
        const { repository, ownerScope } = configure(auth);
        await expect(ownerScope.resolveOwnerId()).resolves.toBe(GUEST_OWNER_ID);
        await repository.create(GUEST_OWNER_ID, [collectionEntity('collection-1', 'Vinyls')]);

        auth.user.set(makeUser('account-a'));
        TestBed.flushEffects();

        await expect(ownerScope.resolveOwnerId()).resolves.toBe('account-a');
        expect(ownerScope.activeOwnerId()).toBe('account-a');
        expect(await repository.readLive(GUEST_OWNER_ID, 'collection')).toEqual([]);
        expect(await repository.readLive('account-a', 'collection')).toHaveLength(1);
    });

    it('returns to guest on sign-out while keeping account data isolated and restorable', async () => {
        const auth = createFakeAuth(true, makeUser('account-a'));
        const { repository, getOwnerScope } = configureDeferred(auth);
        await repository.create(GUEST_OWNER_ID, [collectionEntity('collection-1', 'Vinyls')]);
        const ownerScope = getOwnerScope();
        TestBed.flushEffects();
        await expect(ownerScope.resolveOwnerId()).resolves.toBe('account-a');
        const accountOutbox = await repository.listOutbox('account-a');

        auth.user.set(null);
        TestBed.flushEffects();
        await expect(ownerScope.resolveOwnerId()).resolves.toBe(GUEST_OWNER_ID);
        expect(ownerScope.activeOwnerId()).toBe(GUEST_OWNER_ID);
        expect(await repository.readLive(GUEST_OWNER_ID, 'collection')).toEqual([]);
        expect(await repository.readLive('account-a', 'collection')).toHaveLength(1);

        auth.user.set(makeUser('account-a'));
        await expect(ownerScope.resolveOwnerId()).resolves.toBe('account-a');
        expect(ownerScope.activeOwnerId()).toBe('account-a');
        const restored = await repository.readLive('account-a', 'collection');
        expect(restored.map((record) => record.id)).toEqual(['collection-1']);
        expect(await repository.listOutbox('account-a')).toEqual(accountOutbox);
    });

    it('keeps different accounts isolated on the same device', async () => {
        const auth = createFakeAuth(true, makeUser('account-a'));
        const { repository, getOwnerScope } = configureDeferred(auth);
        await repository.create(GUEST_OWNER_ID, [collectionEntity('collection-a', 'For A')]);
        const ownerScope = getOwnerScope();
        TestBed.flushEffects();
        await expect(ownerScope.resolveOwnerId()).resolves.toBe('account-a');

        auth.user.set(null);
        await expect(ownerScope.resolveOwnerId()).resolves.toBe(GUEST_OWNER_ID);
        await repository.create(GUEST_OWNER_ID, [collectionEntity('collection-b', 'For B')]);

        auth.user.set(makeUser('account-b'));
        await expect(ownerScope.resolveOwnerId()).resolves.toBe('account-b');
        expect(ownerScope.activeOwnerId()).toBe('account-b');
        expect((await repository.readLive('account-a', 'collection')).map((record) => record.id))
            .toEqual(['collection-a']);
        expect((await repository.readLive('account-b', 'collection')).map((record) => record.id))
            .toEqual(['collection-b']);
        expect(await repository.readLive(GUEST_OWNER_ID, 'collection')).toEqual([]);
    });

    it('keeps guest data and retries when the claim transaction fails', async () => {
        const auth = createFakeAuth(true, makeUser('account-a'));
        const { repository, getOwnerScope } = configureDeferred(auth);
        await repository.create(GUEST_OWNER_ID, [collectionEntity('collection-1', 'Vinyls')]);
        const guestOutboxBefore = await repository.listOutbox(GUEST_OWNER_ID);
        const ownerScope = getOwnerScope();
        TestBed.flushEffects();
        const claimSpy = vi.spyOn(repository, 'claimScope')
            .mockRejectedValueOnce(new Error('Claim failed'));

        await expect(ownerScope.resolveOwnerId()).rejects.toThrow('Claim failed');
        expect(ownerScope.activeOwnerId()).toBe(GUEST_OWNER_ID);
        expect(await repository.readLive(GUEST_OWNER_ID, 'collection')).toHaveLength(1);
        expect(await repository.listOutbox(GUEST_OWNER_ID)).toEqual(guestOutboxBefore);
        expect(await repository.readLive('account-a', 'collection')).toEqual([]);
        expect(claimSpy).toHaveBeenCalledTimes(1);

        await expect(ownerScope.resolveOwnerId()).resolves.toBe('account-a');
        expect(ownerScope.activeOwnerId()).toBe('account-a');
        expect(claimSpy).toHaveBeenCalledTimes(2);
        expect(await repository.readLive(GUEST_OWNER_ID, 'collection')).toEqual([]);
        expect(await repository.readLive('account-a', 'collection')).toHaveLength(1);
    });

    it('waits for an in-flight claim and does not run concurrent claims twice', async () => {
        const auth = createFakeAuth(true, makeUser('account-a'));
        const { repository, getOwnerScope } = configureDeferred(auth);
        await repository.create(GUEST_OWNER_ID, [collectionEntity('collection-1', 'Vinyls')]);

        const originalClaim = repository.claimScope.bind(repository);
        let release!: () => void;
        const blocked = new Promise<void>((resolve) => { release = resolve; });
        const claimSpy = vi.spyOn(repository, 'claimScope').mockImplementation(async (guest, account) => {
            await blocked;
            return originalClaim(guest, account);
        });

        const ownerScope = getOwnerScope();
        TestBed.flushEffects();
        const first = ownerScope.resolveOwnerId();
        const second = ownerScope.resolveOwnerId();
        await vi.waitFor(() => {
            expect(claimSpy).toHaveBeenCalledTimes(1);
        });
        expect(ownerScope.activeOwnerId()).toBe(GUEST_OWNER_ID);

        release();
        await expect(Promise.all([first, second])).resolves.toEqual(['account-a', 'account-a']);
        expect(claimSpy).toHaveBeenCalledTimes(1);
        expect(ownerScope.activeOwnerId()).toBe('account-a');
    });

    it('schedules sync once after a committed claim to an account scope', async () => {
        const auth = createFakeAuth(true, makeUser('account-a'));
        const { repository, getOwnerScope, syncEngine } = configureDeferred(auth);
        await repository.create(GUEST_OWNER_ID, [collectionEntity('collection-1', 'Vinyls')]);
        const ownerScope = getOwnerScope();
        TestBed.flushEffects();

        await expect(ownerScope.resolveOwnerId()).resolves.toBe('account-a');
        await expect(ownerScope.resolveOwnerId()).resolves.toBe('account-a');

        await vi.waitFor(() => {
            expect(syncEngine.requestSync).toHaveBeenCalledTimes(1);
        });
        expect(syncEngine.requestSync).toHaveBeenCalledWith('account-a');

        auth.user.set(null);
        await expect(ownerScope.resolveOwnerId()).resolves.toBe(GUEST_OWNER_ID);
        expect(syncEngine.requestSync).toHaveBeenCalledTimes(1);
    });

    it('does not schedule sync when the claim transaction fails', async () => {
        const auth = createFakeAuth(true, makeUser('account-a'));
        const { repository, getOwnerScope, syncEngine } = configureDeferred(auth);
        await repository.create(GUEST_OWNER_ID, [collectionEntity('collection-1', 'Vinyls')]);
        const ownerScope = getOwnerScope();
        TestBed.flushEffects();
        vi.spyOn(repository, 'claimScope').mockRejectedValueOnce(new Error('Claim failed'));

        await expect(ownerScope.resolveOwnerId()).rejects.toThrow('Claim failed');

        expect(ownerScope.activeOwnerId()).toBe(GUEST_OWNER_ID);
        expect(syncEngine.requestSync).not.toHaveBeenCalled();
    });
});
