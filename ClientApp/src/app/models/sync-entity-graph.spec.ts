import { readFileSync } from 'node:fs';

import { describe, expect, it } from 'vitest';

import { SYNC_ENTITY_GRAPH } from './sync-entity-graph';
import { SyncEntityType } from './sync.model';

const entityTypes: SyncEntityType[] = [
    'profile',
    'bundle',
    'collection',
    'column',
    'entry',
    'entry_value',
];

const migrationSql = readFileSync(
    '../supabase/migrations/20261228020000_sync_create_entity.sql',
    'utf8',
);

function sqlCreateWhitelists(sql: string): Record<SyncEntityType, string[]> {
    const functionStart = sql.indexOf('create or replace function public.sync_create_entity');
    expect(functionStart, 'sync_create_entity function').toBeGreaterThanOrEqual(0);
    const body = sql.slice(functionStart);
    const whitelists = {} as Record<SyncEntityType, string[]>;
    for (const type of entityTypes) {
        const branchStart = body.indexOf(`p_entity_type = '${type}' then`);
        expect(branchStart, `SQL branch for ${type}`).toBeGreaterThanOrEqual(0);
        const keysStart = body.indexOf('jsonb_object_keys(p_fields)', branchStart);
        expect(keysStart, `field whitelist for ${type}`).toBeGreaterThan(branchStart);
        const notInStart = body.indexOf('not in', keysStart);
        const openParen = body.indexOf('(', notInStart);
        const closeParen = body.indexOf(')', openParen);
        const list = body.slice(openParen + 1, closeParen);
        whitelists[type] = Array.from(list.matchAll(/'([^']+)'/g), (match) => match[1]);
    }
    return whitelists;
}

describe('SYNC_ENTITY_GRAPH', () => {
    it('describes all six entity types', () => {
        expect(Object.keys(SYNC_ENTITY_GRAPH).sort()).toEqual([...entityTypes].sort());
        for (const type of entityTypes) {
            expect(SYNC_ENTITY_GRAPH[type].entityType).toBe(type);
        }
    });

    it('assigns unique ascending order ranks with parents always earlier', () => {
        const descriptors = Object.values(SYNC_ENTITY_GRAPH);
        const orders = descriptors.map((descriptor) => descriptor.order);
        expect(new Set(orders).size).toBe(orders.length);
        expect([...orders].sort((left, right) => left - right))
            .toEqual([0, 1, 2, 3, 4, 5]);
        for (const descriptor of descriptors) {
            for (const parent of descriptor.parents) {
                expect(SYNC_ENTITY_GRAPH[parent.entityType].order, descriptor.entityType)
                    .toBeLessThan(descriptor.order);
            }
        }
        expect(
            [...descriptors]
                .sort((left, right) => left.order - right.order)
                .map((descriptor) => descriptor.entityType),
        ).toEqual(['profile', 'bundle', 'collection', 'column', 'entry', 'entry_value']);
    });

    it('records required and optional parent relations', () => {
        expect(SYNC_ENTITY_GRAPH.profile.parents).toEqual([]);
        expect(SYNC_ENTITY_GRAPH.bundle.parents).toEqual([]);
        expect(SYNC_ENTITY_GRAPH.collection.parents).toEqual([
            { entityType: 'bundle', field: 'bundleId', presence: 'optional' },
        ]);
        for (const type of ['column', 'entry'] as const) {
            expect(SYNC_ENTITY_GRAPH[type].parents).toEqual([
                { entityType: 'collection', field: 'collectionId', presence: 'required' },
            ]);
        }
        expect(SYNC_ENTITY_GRAPH.entry_value.parents).toEqual([
            { entityType: 'collection', field: 'collectionId', presence: 'required' },
            { entityType: 'entry', field: 'entryId', presence: 'required' },
            { entityType: 'column', field: 'columnId', presence: 'required' },
        ]);
    });

    it('marks every type except profile as claimable', () => {
        for (const type of entityTypes) {
            expect(SYNC_ENTITY_GRAPH[type].claimable).toBe(type !== 'profile');
        }
    });

    it('matches each createFields list to the sync_create_entity SQL whitelist', () => {
        const whitelists = sqlCreateWhitelists(migrationSql);
        for (const type of entityTypes) {
            expect([...SYNC_ENTITY_GRAPH[type].createFields].sort(), type)
                .toEqual([...whitelists[type]].sort());
        }
    });
});
