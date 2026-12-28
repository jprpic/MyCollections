import 'fake-indexeddb/auto';

import { TestBed } from '@angular/core/testing';
import { beforeEach, describe, expect, it, vi } from 'vitest';

import { APP_LIMITS_SOURCE } from './limits-source';
import { FakeLimitsSource } from './limits-source.fake';
import { LimitsService } from './limits.service';
import { SYNC_DATABASE_NAME, SyncRepository } from './sync-repository';

function deferred<T>(): {
    promise: Promise<T>;
    resolve: (value: T) => void;
    reject: (reason?: unknown) => void;
} {
    let resolve!: (value: T) => void;
    let reject!: (reason?: unknown) => void;
    const promise = new Promise<T>((res, rej) => {
        resolve = res;
        reject = rej;
    });
    return { promise, resolve, reject };
}

function configure(source: FakeLimitsSource): {
    databaseName: string;
    repository: SyncRepository;
    limits: LimitsService;
} {
    const databaseName = `mycollections-limits-test-${crypto.randomUUID()}`;
    TestBed.configureTestingModule({
        providers: [
            { provide: SYNC_DATABASE_NAME, useValue: databaseName },
            { provide: APP_LIMITS_SOURCE, useValue: source },
        ],
    });
    return {
        databaseName,
        repository: TestBed.inject(SyncRepository),
        limits: TestBed.inject(LimitsService),
    };
}

describe('LimitsService', () => {
    beforeEach(() => {
        TestBed.resetTestingModule();
    });

    it('loads cached rows first, then overwrites with source rows and persists them', async () => {
        const source = new FakeLimitsSource();
        const pending = deferred<{ key: string; value: unknown }[]>();
        source.handler = () => pending.promise;
        TestBed.configureTestingModule({
            providers: [
                { provide: SYNC_DATABASE_NAME, useValue: `mycollections-limits-test-${crypto.randomUUID()}` },
                { provide: APP_LIMITS_SOURCE, useValue: source },
            ],
        });
        const repository = TestBed.inject(SyncRepository);
        await repository.saveAppLimits([
            { key: 'max_columns_per_collection', value: 7 },
            { key: 'max_bundles_per_user', value: 4 },
        ]);

        const limits = TestBed.inject(LimitsService);
        await vi.waitFor(() => {
            expect(limits.limits()).toEqual({
                max_columns_per_collection: 7,
                max_bundles_per_user: 4,
            });
        });

        pending.resolve([
            { key: 'max_columns_per_collection', value: 12 },
            { key: 'max_entries_per_collection', value: 500 },
        ]);
        await limits.initialize();

        expect(limits.limits()).toEqual({
            max_columns_per_collection: 12,
            max_entries_per_collection: 500,
        });
        expect(await repository.readAppLimits()).toEqual([
            { key: 'max_entries_per_collection', value: 500 },
            { key: 'max_columns_per_collection', value: 12 },
        ]);
    });

    it('uses the cached rows when the source fails', async () => {
        const source = new FakeLimitsSource();
        source.handler = async () => {
            throw new Error('offline');
        };
        TestBed.configureTestingModule({
            providers: [
                { provide: SYNC_DATABASE_NAME, useValue: `mycollections-limits-test-${crypto.randomUUID()}` },
                { provide: APP_LIMITS_SOURCE, useValue: source },
            ],
        });
        const repository = TestBed.inject(SyncRepository);
        await repository.saveAppLimits([
            { key: 'max_collections_per_bundle', value: 3 },
        ]);

        const limits = TestBed.inject(LimitsService);
        await limits.initialize();

        expect(limits.limits()).toEqual({ max_collections_per_bundle: 3 });
        expect(source.requests).toBe(1);
    });

    it('leaves limits empty and fails open with no cache and a failing source', async () => {
        const source = new FakeLimitsSource();
        source.handler = async () => {
            throw new Error('offline');
        };
        const { limits } = configure(source);

        await expect(limits.initialize()).resolves.toBeUndefined();
        expect(limits.limits()).toEqual({});
    });

    it('replaces cached limits with a successful source read even when partial or empty', async () => {
        const cases: { rows: { key: string; value: unknown }[]; expected: Record<string, number> }[] = [
            {
                rows: [{ key: 'max_columns_per_collection', value: 2 }],
                expected: { max_columns_per_collection: 2 },
            },
            {
                rows: [],
                expected: {},
            },
        ];
        for (const testCase of cases) {
            TestBed.resetTestingModule();
            const source = new FakeLimitsSource();
            source.rows = testCase.rows;
            TestBed.configureTestingModule({
                providers: [
                    { provide: SYNC_DATABASE_NAME, useValue: `mycollections-limits-test-${crypto.randomUUID()}` },
                    { provide: APP_LIMITS_SOURCE, useValue: source },
                ],
            });
            const repository = TestBed.inject(SyncRepository);
            await repository.saveAppLimits([
                { key: 'max_columns_per_collection', value: 7 },
                { key: 'max_bundles_per_user', value: 4 },
            ]);

            const limits = TestBed.inject(LimitsService);
            await limits.initialize();

            expect(limits.limits()).toEqual(testCase.expected);
        }
    });

    it('ignores unknown and malformed rows', async () => {
        const source = new FakeLimitsSource();
        source.rows = [
            { key: 'unknown', value: 5 },
            { key: 'max_entries_per_collection', value: 'many' },
            { key: 'max_columns_per_collection', value: 0 },
            { key: 'max_bundles_per_user', value: 2 },
        ];
        const { repository, limits } = configure(source);

        await limits.initialize();

        expect(limits.limits()).toEqual({ max_bundles_per_user: 2 });
        expect(await repository.readAppLimits()).toEqual([
            { key: 'max_bundles_per_user', value: 2 },
        ]);
    });

    it('shares one initialization promise and reads the source once', async () => {
        const source = new FakeLimitsSource();
        source.rows = [{ key: 'max_bundles_per_user', value: 9 }];
        const { limits } = configure(source);

        const first = limits.initialize();
        const second = limits.initialize();
        expect(first).toBe(second);
        await first;
        await second;

        expect(source.requests).toBe(1);
        expect(limits.limits()).toEqual({ max_bundles_per_user: 9 });
    });

    it('reads limits with no auth session', async () => {
        const source = new FakeLimitsSource();
        source.rows = [{ key: 'max_entries_per_collection', value: 10000 }];
        const { limits } = configure(source);

        await limits.initialize();

        expect(limits.limits()).toEqual({ max_entries_per_collection: 10000 });
    });
});
