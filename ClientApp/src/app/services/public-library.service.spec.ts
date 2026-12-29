import { TestBed } from '@angular/core/testing';
import { beforeEach, describe, expect, it } from 'vitest';

import { AuthService } from './auth.service';
import { PublicLibraryService } from './public-library.service';

interface QueryCall {
    table: string;
    columns: string;
    eqs: [string, unknown][];
    is: [string, unknown][];
    maybeSingle: boolean;
}

interface QueryResult {
    data: unknown;
    error: unknown;
}

type QueryHandler = (call: QueryCall) => QueryResult;

class FakeQuery {
    private readonly call: QueryCall;
    private logged = false;

    constructor(
        table: string,
        private readonly resolve: (call: QueryCall) => QueryResult,
        private readonly calls: QueryCall[],
    ) {
        this.call = { table, columns: '', eqs: [], is: [], maybeSingle: false };
    }

    select(columns: string): FakeQuery {
        this.call.columns = columns;
        return this;
    }

    eq(column: string, value: unknown): FakeQuery {
        this.call.eqs.push([column, value]);
        return this;
    }

    is(column: string, value: unknown): FakeQuery {
        this.call.is.push([column, value]);
        return this;
    }

    maybeSingle(): Promise<QueryResult> {
        this.call.maybeSingle = true;
        this.logCall();
        return Promise.resolve(this.resolve(this.call));
    }

    then<TResult1 = QueryResult, TResult2 = never>(
        onfulfilled?: ((value: QueryResult) => TResult1 | PromiseLike<TResult1>) | null,
        onrejected?: ((reason: unknown) => TResult2 | PromiseLike<TResult2>) | null,
    ): Promise<TResult1 | TResult2> {
        this.logCall();
        return Promise.resolve(this.resolve(this.call)).then(onfulfilled, onrejected);
    }

    private logCall(): void {
        if (this.logged) return;
        this.logged = true;
        this.calls.push({
            ...this.call,
            eqs: [...this.call.eqs],
            is: [...this.call.is],
        });
    }
}

function configure(handlers: Partial<Record<string, QueryHandler>> = {}): {
    service: PublicLibraryService;
    calls: QueryCall[];
} {
    const calls: QueryCall[] = [];
    const from = (table: string): FakeQuery => {
        const handler = handlers[table] ?? (() => ({ data: [], error: null }));
        return new FakeQuery(table, handler, calls);
    };
    TestBed.configureTestingModule({
        providers: [
            { provide: AuthService, useValue: { client: { from } } },
        ],
    });
    return {
        service: TestBed.inject(PublicLibraryService),
        calls,
    };
}

const collectionRow = {
    id: 'col-1',
    owner_id: 'owner-1',
    name: 'Vinyls',
    description: 'Records I own',
    bundle_id: null,
    bundle_position: null,
    created_at: '2026-12-27T10:00:00+00:00',
};

const columnRows = [
    {
        id: 'col-e',
        collection_id: 'col-1',
        label: 'Owned',
        data_type: 'bool',
        position: 5,
        enum_values: null,
        created_at: '2026-12-27T10:00:00+00:00',
    },
    {
        id: 'col-c',
        collection_id: 'col-1',
        label: 'Condition',
        data_type: 'enum',
        position: 3,
        enum_values: [{ id: 'm', label: 'M' }, { id: 'vg', label: 'VG' }],
        created_at: '2026-12-27T10:00:00+00:00',
    },
    {
        id: 'col-a',
        collection_id: 'col-1',
        label: 'Name',
        data_type: 'text',
        position: 1,
        enum_values: null,
        created_at: '2026-12-27T10:00:00+00:00',
    },
    { label: 'Malformed' },
    {
        id: 'col-b',
        collection_id: 'col-1',
        label: 'Artist',
        data_type: 'text',
        position: 2,
        enum_values: null,
        created_at: '2026-12-27T10:00:00+00:00',
    },
    {
        id: 'col-d',
        collection_id: 'col-1',
        label: 'Year',
        data_type: 'number',
        position: 4,
        enum_values: null,
        created_at: '2026-12-27T10:00:00+00:00',
    },
];

const entryRows = [
    {
        id: 'entry-2',
        collection_id: 'col-1',
        created_at: '2026-12-27T10:05:00+00:00',
    },
    { collection_id: 'col-1' },
    {
        id: 'entry-1',
        collection_id: 'col-1',
        created_at: '2026-12-27T10:00:00+00:00',
    },
];

const valueRows = [
    { entry_id: 'entry-1', column_id: 'col-a', value: 'Dark Side' },
    { entry_id: 'entry-1', column_id: 'col-b', value: 'Pink Floyd' },
    { entry_id: 'entry-1', column_id: 'col-d', value: 1973 },
    { entry_id: 'entry-1', column_id: 'col-e', value: true },
    { entry_id: 'entry-2', column_id: 'col-a', value: null },
    { entry_id: 'entry-2', column_id: 'col-c', value: 'stale' },
    { entry_id: 'entry-2', column_id: 'col-d', value: 'not-a-number' },
    { entry_id: 'entry-2', column_id: 'col-c', value: 'vg' },
    { column_id: 'col-a', value: 'Orphan' },
];

const bundleRow = {
    id: 'bundle-1',
    owner_id: 'owner-1',
    name: 'Records',
    description: 'My vinyls',
    created_at: '2026-12-27T10:00:00+00:00',
};

const memberRows = [
    {
        id: 'col-nopos',
        owner_id: 'owner-1',
        name: 'Loose',
        description: null,
        bundle_id: 'bundle-1',
        bundle_position: null,
        created_at: '2026-12-27T10:01:00+00:00',
    },
    {
        id: 'col-late',
        owner_id: 'owner-1',
        name: 'Wishlist',
        description: null,
        bundle_id: 'bundle-1',
        bundle_position: 2,
        created_at: '2026-12-27T10:05:00+00:00',
    },
    { name: 'Malformed' },
    {
        id: 'col-first',
        owner_id: 'owner-1',
        name: 'Vinyls',
        description: 'Records I own',
        bundle_id: 'bundle-1',
        bundle_position: 1,
        created_at: '2026-12-27T10:00:00+00:00',
    },
];

describe('PublicLibraryService', () => {
    beforeEach(() => {
        TestBed.resetTestingModule();
    });

    function standardHandlers(overrides: Partial<Record<string, QueryHandler>> = {}): Partial<Record<string, QueryHandler>> {
        return {
            collections: () => ({ data: collectionRow, error: null }),
            columns: () => ({ data: columnRows, error: null }),
            entries: () => ({ data: entryRows, error: null }),
            entry_values: () => ({ data: valueRows, error: null }),
            profiles: () => ({ data: { display_name: 'Ada' }, error: null }),
            ...overrides,
        };
    }

    it('filters the collection and its children to live public data', async () => {
        const { service, calls } = configure(standardHandlers());

        await service.getPublicCollection('col-1');

        const collectionCall = calls.find((call) => call.table === 'collections')!;
        expect(collectionCall.columns).toBe(
            'id, owner_id, name, description, bundle_id, bundle_position, created_at',
        );
        expect(collectionCall.eqs).toEqual([['id', 'col-1'], ['visibility', 'public']]);
        expect(collectionCall.is).toEqual([['deleted_at', null]]);
        expect(collectionCall.maybeSingle).toBe(true);

        for (const [table, columns] of [
            [
                'columns',
                'id, collection_id, label, data_type, position, enum_values, created_at',
            ],
            ['entries', 'id, collection_id, created_at'],
            ['entry_values', 'entry_id, column_id, value'],
        ] as [string, string][]) {
            const call = calls.find((entry) => entry.table === table)!;
            expect(call.columns).toBe(columns);
            expect(call.eqs).toEqual([['collection_id', 'col-1']]);
            expect(call.is).toEqual([['deleted_at', null]]);
            expect(call.maybeSingle).toBe(false);
        }

        const profileCall = calls.find((call) => call.table === 'profiles')!;
        expect(profileCall.columns).toBe('display_name');
        expect(profileCall.eqs).toEqual([['id', 'owner-1']]);
        expect(profileCall.is).toEqual([]);
        expect(profileCall.maybeSingle).toBe(true);
    });

    it('maps the collection, owner, ordered columns, entries, and normalized cells', async () => {
        const { service } = configure(standardHandlers());

        const details = await service.getPublicCollection('col-1');

        expect(details).not.toBeNull();
        expect(details!.collection).toEqual({
            id: 'col-1',
            name: 'Vinyls',
            description: 'Records I own',
            visibility: 'public',
            bundleId: null,
            bundlePosition: null,
            createdAt: '2026-12-27T10:00:00+00:00',
        });
        expect(details!.ownerId).toBe('owner-1');
        expect(details!.ownerDisplayName).toBe('Ada');
        expect(details!.columns.map((column) => [column.id, column.label, column.dataType]))
            .toEqual([
                ['col-a', 'Name', 'text'],
                ['col-b', 'Artist', 'text'],
                ['col-c', 'Condition', 'enum'],
                ['col-d', 'Year', 'number'],
                ['col-e', 'Owned', 'bool'],
            ]);
        expect(details!.columns[2].enumValues).toEqual([
            { id: 'm', label: 'M' },
            { id: 'vg', label: 'VG' },
        ]);
        expect(details!.entries.map((row) => row.entry.id)).toEqual(['entry-1', 'entry-2']);
        expect(details!.entries[0].entry).toEqual({
            id: 'entry-1',
            collectionId: 'col-1',
            createdAt: '2026-12-27T10:00:00+00:00',
        });
        expect(details!.entries[0].values).toEqual({
            'col-a': 'Dark Side',
            'col-b': 'Pink Floyd',
            'col-d': 1973,
            'col-e': true,
        });
        expect(details!.entries[1].values).toEqual({ 'col-c': 'vg' });
    });

    it('returns an empty display name when the owner has no profile row', async () => {
        const { service } = configure(standardHandlers({
            profiles: () => ({ data: null, error: null }),
        }));

        const details = await service.getPublicCollection('col-1');

        expect(details!.ownerDisplayName).toBe('');
    });

    it('returns null for a missing or not-public collection without querying children', async () => {
        const { service, calls } = configure({
            collections: () => ({ data: null, error: null }),
        });

        await expect(service.getPublicCollection('missing')).resolves.toBeNull();
        expect(calls.map((call) => call.table)).toEqual(['collections']);
    });

    it('throws when the collection query returns an error', async () => {
        const { service, calls } = configure({
            collections: () => ({ data: null, error: { message: 'offline' } }),
        });

        await expect(service.getPublicCollection('col-1')).rejects.toThrow('offline');
        expect(calls.map((call) => call.table)).toEqual(['collections']);
    });

    it('throws when a child query or the profile query returns an error', async () => {
        const childFailure = configure(standardHandlers({
            entries: () => ({ data: null, error: { message: 'entries failed' } }),
        }));
        await expect(childFailure.service.getPublicCollection('col-1'))
            .rejects.toThrow('entries failed');

        TestBed.resetTestingModule();
        const profileFailure = configure(standardHandlers({
            profiles: () => ({ data: null, error: { message: 'profile failed' } }),
        }));
        await expect(profileFailure.service.getPublicCollection('col-1'))
            .rejects.toThrow('profile failed');
    });

    it('loads a public bundle with its live public members in tab order and the owner name', async () => {
        const { service, calls } = configure({
            bundles: () => ({ data: bundleRow, error: null }),
            collections: () => ({ data: memberRows, error: null }),
            profiles: () => ({ data: { display_name: 'Ada' }, error: null }),
        });

        const details = await service.getPublicBundle('bundle-1');

        const bundleCall = calls.find((call) => call.table === 'bundles')!;
        expect(bundleCall.columns).toBe('id, owner_id, name, description, created_at');
        expect(bundleCall.eqs).toEqual([['id', 'bundle-1'], ['visibility', 'public']]);
        expect(bundleCall.is).toEqual([['deleted_at', null]]);
        expect(bundleCall.maybeSingle).toBe(true);

        const membersCall = calls.find((call) => call.table === 'collections')!;
        expect(membersCall.columns).toBe(
            'id, owner_id, name, description, bundle_id, bundle_position, created_at',
        );
        expect(membersCall.eqs).toEqual([
            ['bundle_id', 'bundle-1'],
            ['owner_id', 'owner-1'],
            ['visibility', 'public'],
        ]);
        expect(membersCall.is).toEqual([['deleted_at', null]]);
        expect(membersCall.maybeSingle).toBe(false);

        const profileCall = calls.find((call) => call.table === 'profiles')!;
        expect(profileCall.columns).toBe('display_name');
        expect(profileCall.eqs).toEqual([['id', 'owner-1']]);

        expect(details).not.toBeNull();
        expect(details!.bundle).toEqual({
            id: 'bundle-1',
            name: 'Records',
            description: 'My vinyls',
            visibility: 'public',
            createdAt: '2026-12-27T10:00:00+00:00',
        });
        expect(details!.ownerId).toBe('owner-1');
        expect(details!.ownerDisplayName).toBe('Ada');
        expect(details!.collections.map((collection) => collection.id))
            .toEqual(['col-first', 'col-late', 'col-nopos']);
        expect(details!.collections[0]).toEqual({
            id: 'col-first',
            name: 'Vinyls',
            description: 'Records I own',
            visibility: 'public',
            bundleId: 'bundle-1',
            bundlePosition: 1,
            createdAt: '2026-12-27T10:00:00+00:00',
        });
    });

    it('returns an empty display name when the bundle owner has no profile row', async () => {
        const { service } = configure({
            bundles: () => ({ data: bundleRow, error: null }),
            collections: () => ({ data: memberRows, error: null }),
            profiles: () => ({ data: null, error: null }),
        });

        const details = await service.getPublicBundle('bundle-1');

        expect(details!.ownerDisplayName).toBe('');
    });

    it('returns null for a missing or not-public bundle without querying members', async () => {
        const { service, calls } = configure({
            bundles: () => ({ data: null, error: null }),
        });

        await expect(service.getPublicBundle('missing')).resolves.toBeNull();
        expect(calls.map((call) => call.table)).toEqual(['bundles']);
    });

    it('throws when the bundle query returns an error', async () => {
        const { service, calls } = configure({
            bundles: () => ({ data: null, error: { message: 'offline' } }),
        });

        await expect(service.getPublicBundle('bundle-1')).rejects.toThrow('offline');
        expect(calls.map((call) => call.table)).toEqual(['bundles']);
    });

    it('throws when a member or profile query returns an error', async () => {
        const memberFailure = configure({
            bundles: () => ({ data: bundleRow, error: null }),
            collections: () => ({ data: null, error: { message: 'members failed' } }),
            profiles: () => ({ data: { display_name: 'Ada' }, error: null }),
        });
        await expect(memberFailure.service.getPublicBundle('bundle-1'))
            .rejects.toThrow('members failed');

        TestBed.resetTestingModule();
        const profileFailure = configure({
            bundles: () => ({ data: bundleRow, error: null }),
            collections: () => ({ data: memberRows, error: null }),
            profiles: () => ({ data: null, error: { message: 'profile failed' } }),
        });
        await expect(profileFailure.service.getPublicBundle('bundle-1'))
            .rejects.toThrow('profile failed');
    });

    it('returns null for a missing or tombstoned profile without querying public items', async () => {
        const { service, calls } = configure({
            profiles: () => ({ data: null, error: null }),
        });

        await expect(service.getPublicProfile('missing')).resolves.toBeNull();
        expect(calls.map((call) => call.table)).toEqual(['profiles']);
        expect(calls[0].eqs).toEqual([['id', 'missing']]);
        expect(calls[0].is).toEqual([['deleted_at', null]]);
        expect(calls[0].maybeSingle).toBe(true);
    });

    it('filters public collections and bundles by owner, visibility, and deleted state', async () => {
        const { service, calls } = configure({
            profiles: () => ({ data: { id: 'owner-1', display_name: 'Ada' }, error: null }),
            collections: () => ({ data: [], error: null }),
            bundles: () => ({ data: [], error: null }),
        });

        await service.getPublicProfile('owner-1');

        const profileCall = calls.find((call) => call.table === 'profiles')!;
        expect(profileCall.columns).toBe('id, display_name');
        expect(profileCall.eqs).toEqual([['id', 'owner-1']]);
        expect(profileCall.is).toEqual([['deleted_at', null]]);

        const collectionCall = calls.find((call) => call.table === 'collections')!;
        expect(collectionCall.columns).toBe(
            'id, owner_id, name, description, bundle_id, bundle_position, created_at',
        );
        expect(collectionCall.eqs).toEqual([
            ['owner_id', 'owner-1'],
            ['visibility', 'public'],
        ]);
        expect(collectionCall.is).toEqual([['deleted_at', null]]);
        expect(collectionCall.maybeSingle).toBe(false);

        const bundleCall = calls.find((call) => call.table === 'bundles')!;
        expect(bundleCall.columns).toBe('id, owner_id, name, description, created_at');
        expect(bundleCall.eqs).toEqual([
            ['owner_id', 'owner-1'],
            ['visibility', 'public'],
        ]);
        expect(bundleCall.is).toEqual([['deleted_at', null]]);
        expect(bundleCall.maybeSingle).toBe(false);
    });

    it('merges public collections and bundles newest first and skips malformed rows', async () => {
        const { service } = configure({
            profiles: () => ({ data: { id: 'owner-1', display_name: 'Ada' }, error: null }),
            collections: () => ({
                data: [
                    { ...collectionRow, id: 'col-a', created_at: '2026-12-27T10:00:00+00:00' },
                    { name: 'Malformed' },
                    { ...collectionRow, id: 'col-b', created_at: '2026-12-27T10:05:00+00:00' },
                ],
                error: null,
            }),
            bundles: () => ({
                data: [
                    { ...bundleRow, id: 'bundle-a', created_at: '2026-12-27T10:00:00+00:00' },
                    { ...bundleRow, id: 'bundle-b', created_at: '2026-12-27T10:05:00+00:00' },
                    { label: 'Malformed' },
                ],
                error: null,
            }),
        });

        const details = await service.getPublicProfile('owner-1');

        expect(details).not.toBeNull();
        expect(details!.userId).toBe('owner-1');
        expect(details!.displayName).toBe('Ada');
        expect(details!.items.map((item) => item.kind === 'collection'
            ? `collection:${item.collection.id}`
            : `bundle:${item.bundle.id}`)).toEqual([
            'bundle:bundle-b',
            'collection:col-b',
            'bundle:bundle-a',
            'collection:col-a',
        ]);
        const firstCollection = details!.items[1];
        expect(firstCollection.kind).toBe('collection');
        if (firstCollection.kind === 'collection') {
            expect(firstCollection.collection).toEqual({
                id: 'col-b',
                name: 'Vinyls',
                description: 'Records I own',
                visibility: 'public',
                bundleId: null,
                bundlePosition: null,
                createdAt: '2026-12-27T10:05:00+00:00',
            });
        }
        const firstBundle = details!.items[0];
        expect(firstBundle.kind).toBe('bundle');
        if (firstBundle.kind === 'bundle') {
            expect(firstBundle.bundle).toEqual({
                id: 'bundle-b',
                name: 'Records',
                description: 'My vinyls',
                visibility: 'public',
                createdAt: '2026-12-27T10:05:00+00:00',
            });
        }
    });

    it('returns a profile with no public items when nothing is shared', async () => {
        const { service } = configure({
            profiles: () => ({ data: { id: 'owner-1', display_name: 'Ada' }, error: null }),
            collections: () => ({ data: [], error: null }),
            bundles: () => ({ data: [], error: null }),
        });

        const details = await service.getPublicProfile('owner-1');

        expect(details).toEqual({ userId: 'owner-1', displayName: 'Ada', items: [] });
    });

    it('throws when the profile or a public item query returns an error', async () => {
        const profileFailure = configure({
            profiles: () => ({ data: null, error: { message: 'profile failed' } }),
        });
        await expect(profileFailure.service.getPublicProfile('owner-1'))
            .rejects.toThrow('profile failed');
        expect(profileFailure.calls.map((call) => call.table)).toEqual(['profiles']);

        TestBed.resetTestingModule();
        const collectionFailure = configure({
            profiles: () => ({ data: { id: 'owner-1', display_name: 'Ada' }, error: null }),
            collections: () => ({ data: null, error: { message: 'collections failed' } }),
            bundles: () => ({ data: [], error: null }),
        });
        await expect(collectionFailure.service.getPublicProfile('owner-1'))
            .rejects.toThrow('collections failed');

        TestBed.resetTestingModule();
        const bundleFailure = configure({
            profiles: () => ({ data: { id: 'owner-1', display_name: 'Ada' }, error: null }),
            collections: () => ({ data: [], error: null }),
            bundles: () => ({ data: null, error: { message: 'bundles failed' } }),
        });
        await expect(bundleFailure.service.getPublicProfile('owner-1'))
            .rejects.toThrow('bundles failed');
    });
});
