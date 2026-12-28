import { TestBed } from '@angular/core/testing';
import { beforeEach, describe, expect, it, vi } from 'vitest';

import { AuthService } from './auth.service';
import { SupabaseLimitsSource } from './limits-source';

function configure(result: { data: unknown; error: unknown }): {
    source: SupabaseLimitsSource;
    from: ReturnType<typeof vi.fn>;
    select: ReturnType<typeof vi.fn>;
} {
    const select = vi.fn(async () => result);
    const from = vi.fn(() => ({ select }));
    TestBed.configureTestingModule({
        providers: [
            { provide: AuthService, useValue: { client: { from } } },
        ],
    });
    return {
        source: TestBed.inject(SupabaseLimitsSource),
        from,
        select,
    };
}

describe('SupabaseLimitsSource', () => {
    beforeEach(() => {
        TestBed.resetTestingModule();
    });

    it('reads key/value rows from the app_limits table', async () => {
        const { source, from, select } = configure({
            data: [
                { key: 'max_entries_per_collection', value: 10000 },
                { key: 'max_columns_per_collection', value: 10 },
            ],
            error: null,
        });

        await expect(source.readLimits()).resolves.toEqual([
            { key: 'max_entries_per_collection', value: 10000 },
            { key: 'max_columns_per_collection', value: 10 },
        ]);
        expect(from).toHaveBeenCalledWith('app_limits');
        expect(select).toHaveBeenCalledWith('key, value');
    });

    it('throws when the query returns an error', async () => {
        const { source } = configure({ data: null, error: { message: 'offline' } });

        await expect(source.readLimits()).rejects.toThrow('offline');
    });

    it('skips malformed row entries', async () => {
        const { source } = configure({
            data: [null, 'bad', { key: 'max_bundles_per_user', value: 3 }],
            error: null,
        });

        await expect(source.readLimits()).resolves.toEqual([
            { key: 'max_bundles_per_user', value: 3 },
        ]);
    });
});
