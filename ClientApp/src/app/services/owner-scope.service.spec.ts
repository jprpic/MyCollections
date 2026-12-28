import 'fake-indexeddb/auto';

import { signal, WritableSignal } from '@angular/core';
import { TestBed } from '@angular/core/testing';
import type { User } from '@supabase/supabase-js';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';

import { AuthService } from './auth.service';
import {
    GUEST_OWNER_ID,
    OwnerScopeService,
    REFRESH_TIMEOUT_MS,
    SESSION_RESTORE_TIMEOUT_MS,
} from './owner-scope.service';
import { SyncEngine } from './sync-engine';
import { SYNC_DATABASE_NAME, SyncRepository } from './sync-repository';

interface FakeAuth {
    initialized: WritableSignal<boolean>;
    user: WritableSignal<User | null>;
}

interface FakeSyncEngine {
    requestSync: ReturnType<typeof vi.fn<(ownerId: string) => Promise<void>>>;
    pull: ReturnType<typeof vi.fn<(ownerId: string) => Promise<void>>>;
    syncVersion: WritableSignal<number>;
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

function createFakeSyncEngine(): FakeSyncEngine {
    return {
        requestSync: vi.fn(async (_ownerId: string): Promise<void> => undefined),
        pull: vi.fn(async (_ownerId: string): Promise<void> => undefined),
        syncVersion: signal(0),
    };
}

function configureDeferred(auth: FakeAuth): {
    repository: SyncRepository;
    databaseName: string;
    syncEngine: FakeSyncEngine;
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
    syncEngine: FakeSyncEngine;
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

async function flushMicrotasks(): Promise<void> {
    for (let round = 0; round < 10; round++) {
        await Promise.resolve();
    }
}

async function configureSignedInAccount(accountId = 'account-a'): Promise<{
    auth: FakeAuth;
    repository: SyncRepository;
    ownerScope: OwnerScopeService;
    syncEngine: FakeSyncEngine;
}> {
    const auth = createFakeAuth(true, makeUser(accountId));
    const context = configure(auth);
    await expect(context.ownerScope.resolveOwnerId()).resolves.toBe(accountId);
    await vi.waitFor(() => {
        expect(context.syncEngine.pull).toHaveBeenCalled();
    });
    await flushMicrotasks();
    context.syncEngine.requestSync.mockClear();
    context.syncEngine.pull.mockClear();
    return { auth, ...context };
}

function setVisibilityState(state: 'visible' | 'hidden'): void {
    Object.defineProperty(document, 'visibilityState', {
        configurable: true,
        get: () => state,
    });
}

describe('OwnerScopeService', () => {
    beforeEach(() => {
        TestBed.resetTestingModule();
    });

    afterEach(() => {
        vi.useRealTimers();
        delete (document as unknown as Record<string, unknown>)['visibilityState'];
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

    it('schedules sync after a committed claim and starts one startup refresh', async () => {
        const auth = createFakeAuth(true, makeUser('account-a'));
        const { repository, getOwnerScope, syncEngine } = configureDeferred(auth);
        await repository.create(GUEST_OWNER_ID, [collectionEntity('collection-1', 'Vinyls')]);
        const ownerScope = getOwnerScope();
        TestBed.flushEffects();

        await expect(ownerScope.resolveOwnerId()).resolves.toBe('account-a');
        await vi.waitFor(() => {
            expect(syncEngine.pull).toHaveBeenCalledTimes(1);
        });
        const callsBeforeSignOut = syncEngine.requestSync.mock.calls.length;
        expect(callsBeforeSignOut).toBeGreaterThanOrEqual(1);
        expect(syncEngine.requestSync).toHaveBeenCalledWith('account-a');
        expect(syncEngine.pull).toHaveBeenCalledWith('account-a');

        await expect(ownerScope.resolveOwnerId()).resolves.toBe('account-a');
        auth.user.set(null);
        await expect(ownerScope.resolveOwnerId()).resolves.toBe(GUEST_OWNER_ID);
        expect(syncEngine.requestSync).toHaveBeenCalledTimes(callsBeforeSignOut);
        expect(syncEngine.pull).toHaveBeenCalledTimes(1);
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

    it('starts one refresh after the account scope transition on startup', async () => {
        const auth = createFakeAuth(true, makeUser('account-a'));
        const { ownerScope, syncEngine } = configure(auth);

        await expect(ownerScope.resolveOwnerId()).resolves.toBe('account-a');
        await vi.waitFor(() => {
            expect(syncEngine.pull).toHaveBeenCalledWith('account-a');
        });
        await flushMicrotasks();

        expect(syncEngine.requestSync).toHaveBeenCalledWith('account-a');
        expect(syncEngine.pull).toHaveBeenCalledTimes(1);
        expect(ownerScope.refreshVersion()).toBe(1);
    });

    it('resolves guest without touching the engine or versions', async () => {
        const auth = createFakeAuth(true, null);
        const { ownerScope, syncEngine } = configure(auth);

        await expect(ownerScope.refreshData()).resolves.toBe('guest');

        expect(syncEngine.requestSync).not.toHaveBeenCalled();
        expect(syncEngine.pull).not.toHaveBeenCalled();
        expect(ownerScope.refreshVersion()).toBe(0);
    });

    it('shares one in-flight refresh pass and outcome across concurrent callers', async () => {
        const account = await configureSignedInAccount();
        let resolvePull!: () => void;
        account.syncEngine.pull.mockImplementationOnce(() => new Promise<void>((resolve) => {
            resolvePull = resolve;
        }));

        const first = account.ownerScope.refreshData();
        const second = account.ownerScope.refreshData();
        expect(second).toBe(first);
        await flushMicrotasks();

        expect(account.syncEngine.requestSync).toHaveBeenCalledTimes(1);
        expect(account.syncEngine.pull).toHaveBeenCalledTimes(1);

        resolvePull();
        await expect(Promise.all([first, second])).resolves.toEqual(['refreshed', 'refreshed']);
    });

    it('pushes queued writes before pulling', async () => {
        const account = await configureSignedInAccount();
        const events: string[] = [];
        let resolvePush!: () => void;
        account.syncEngine.requestSync.mockImplementationOnce(async () => {
            events.push('push-start');
            await new Promise<void>((resolve) => {
                resolvePush = resolve;
            });
            events.push('push-end');
        });
        account.syncEngine.pull.mockImplementationOnce(async () => {
            events.push('pull');
        });

        const outcome = account.ownerScope.refreshData();
        await flushMicrotasks();
        expect(events).toEqual(['push-start']);

        let settled = false;
        void outcome.then(() => { settled = true; });
        await flushMicrotasks();
        expect(settled).toBe(false);

        resolvePush();
        await expect(outcome).resolves.toBe('refreshed');
        expect(events).toEqual(['push-start', 'push-end', 'pull']);
    });

    it('resolves failed on a pull error, bumps refreshVersion, and lets a later trigger run', async () => {
        const account = await configureSignedInAccount();
        const before = account.ownerScope.refreshVersion();
        account.syncEngine.pull.mockRejectedValueOnce(new Error('stream down'));

        await expect(account.ownerScope.refreshData()).resolves.toBe('failed');
        expect(account.ownerScope.refreshVersion()).toBe(before + 1);

        await expect(account.ownerScope.refreshData()).resolves.toBe('refreshed');
        expect(account.syncEngine.pull).toHaveBeenCalledTimes(2);
        expect(account.ownerScope.refreshVersion()).toBe(before + 2);
    });

    it('resolves failed without pulling when the push fails', async () => {
        const account = await configureSignedInAccount();
        account.syncEngine.requestSync.mockRejectedValueOnce(new Error('push down'));

        await expect(account.ownerScope.refreshData()).resolves.toBe('failed');
        expect(account.syncEngine.pull).not.toHaveBeenCalled();
    });

    it('times out a hung refresh, releases the slot, and still bumps when the late pass settles', async () => {
        const account = await configureSignedInAccount();
        const before = account.ownerScope.refreshVersion();
        vi.useFakeTimers({ toFake: ['setTimeout', 'clearTimeout'] });
        let resolveLatePull!: () => void;
        account.syncEngine.pull.mockImplementationOnce(() => new Promise<void>((resolve) => {
            resolveLatePull = resolve;
        }));

        const hung = account.ownerScope.refreshData();
        await flushMicrotasks();
        expect(account.syncEngine.pull).toHaveBeenCalledTimes(1);

        await vi.advanceTimersByTimeAsync(REFRESH_TIMEOUT_MS);
        await expect(hung).resolves.toBe('timed-out');
        expect(account.ownerScope.refreshVersion()).toBe(before);

        let resolveSecondPull!: () => void;
        account.syncEngine.pull.mockImplementationOnce(() => new Promise<void>((resolve) => {
            resolveSecondPull = resolve;
        }));
        const second = account.ownerScope.refreshData();
        await flushMicrotasks();
        expect(account.syncEngine.pull).toHaveBeenCalledTimes(2);
        resolveSecondPull();
        await expect(second).resolves.toBe('refreshed');
        expect(account.ownerScope.refreshVersion()).toBe(before + 1);

        resolveLatePull();
        await flushMicrotasks();
        expect(account.ownerScope.refreshVersion()).toBe(before + 2);
    });

    it('starts a refresh when returning to the foreground and ignores hidden transitions', async () => {
        const account = await configureSignedInAccount();
        const before = account.ownerScope.refreshVersion();

        setVisibilityState('hidden');
        document.dispatchEvent(new Event('visibilitychange'));
        await flushMicrotasks();
        expect(account.syncEngine.requestSync).not.toHaveBeenCalled();
        expect(account.syncEngine.pull).not.toHaveBeenCalled();

        setVisibilityState('visible');
        document.dispatchEvent(new Event('visibilitychange'));
        await vi.waitFor(() => {
            expect(account.syncEngine.pull).toHaveBeenCalledTimes(1);
        });
        expect(account.ownerScope.refreshVersion()).toBe(before + 1);
    });

    it('tracks offline state from events and refreshes only when connectivity returns', async () => {
        const account = await configureSignedInAccount();
        expect(account.ownerScope.offline()).toBe(false);

        window.dispatchEvent(new Event('offline'));
        expect(account.ownerScope.offline()).toBe(true);
        await flushMicrotasks();
        expect(account.syncEngine.pull).not.toHaveBeenCalled();

        window.dispatchEvent(new Event('online'));
        expect(account.ownerScope.offline()).toBe(false);
        await vi.waitFor(() => {
            expect(account.syncEngine.pull).toHaveBeenCalledTimes(1);
        });
    });

    it('does not bump refreshVersion when the active owner changes during the pass', async () => {
        const account = await configureSignedInAccount();
        const before = account.ownerScope.refreshVersion();
        let resolvePull!: () => void;
        account.syncEngine.pull.mockImplementationOnce(() => new Promise<void>((resolve) => {
            resolvePull = resolve;
        }));

        const outcome = account.ownerScope.refreshData();
        await flushMicrotasks();
        account.auth.user.set(null);
        await expect(account.ownerScope.resolveOwnerId()).resolves.toBe(GUEST_OWNER_ID);

        resolvePull();
        await expect(outcome).resolves.toBe('refreshed');
        await flushMicrotasks();
        expect(account.ownerScope.refreshVersion()).toBe(before);
    });

    it('derives syncState from the active owner outbox and keeps the guest synced', async () => {
        const guestAuth = createFakeAuth(true, null);
        const guest = configure(guestAuth);
        await guest.repository.create(GUEST_OWNER_ID, [
            collectionEntity('collection-guest', 'Guest'),
        ]);
        await guest.ownerScope.resolveOwnerId();
        TestBed.flushEffects();
        await flushMicrotasks();
        expect(guest.ownerScope.syncState()).toBe('synced');

        TestBed.resetTestingModule();
        const account = await configureSignedInAccount();
        await account.repository.create('account-a', [
            collectionEntity('collection-1', 'Vinyls'),
        ]);
        account.syncEngine.syncVersion.set(1);
        TestBed.flushEffects();
        await vi.waitFor(() => {
            expect(account.ownerScope.syncState()).toBe('pending');
        });

        const [pendingOperation] = await account.repository.listOutbox('account-a');
        await account.repository.markOperationFailed('account-a', pendingOperation.key);
        account.syncEngine.syncVersion.set(2);
        TestBed.flushEffects();
        await vi.waitFor(() => {
            expect(account.ownerScope.syncState()).toBe('failed');
        });

        await account.repository.retireEntity('account-a', 'collection', 'collection-1');
        account.syncEngine.syncVersion.set(3);
        TestBed.flushEffects();
        await vi.waitFor(() => {
            expect(account.ownerScope.syncState()).toBe('synced');
        });
    });

    it('re-reads syncState after a refresh pass settles', async () => {
        const account = await configureSignedInAccount();
        await account.repository.create('account-a', [
            collectionEntity('collection-1', 'Vinyls'),
        ]);
        TestBed.flushEffects();
        await vi.waitFor(() => {
            expect(account.ownerScope.syncState()).toBe('pending');
        });

        await account.repository.retireEntity('account-a', 'collection', 'collection-1');
        await expect(account.ownerScope.refreshData()).resolves.toBe('refreshed');
        TestBed.flushEffects();
        await vi.waitFor(() => {
            expect(account.ownerScope.syncState()).toBe('synced');
        });
    });
});
