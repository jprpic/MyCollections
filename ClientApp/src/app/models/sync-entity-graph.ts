import { SyncEntityType } from './sync.model';

export type SyncParentPresence = 'required' | 'optional';

export interface SyncParentRelation {
    entityType: SyncEntityType;
    /** The camelCase field on the child entity that holds the parent entity id. */
    field: string;
    presence: SyncParentPresence;
}

export interface SyncEntityDescriptor {
    entityType: SyncEntityType;
    /** Ascending send order; also the claim order for claimable types. */
    order: number;
    parents: readonly SyncParentRelation[];
    /** Field names accepted by sync_create_entity for this entity type. */
    createFields: readonly string[];
    /** Guest-scope entities of this type are claimed into the account scope. */
    claimable: boolean;
}

/**
 * The client's single declarative description of how sync entities depend on each
 * other: send/claim order, required and optional parents, create fields, and
 * claimability. SQL keeps its own validation as the server authority.
 */
export const SYNC_ENTITY_GRAPH: Record<SyncEntityType, SyncEntityDescriptor> = {
    profile: {
        entityType: 'profile',
        order: 0,
        parents: [],
        createFields: ['displayName'],
        claimable: false,
    },
    bundle: {
        entityType: 'bundle',
        order: 1,
        parents: [],
        createFields: ['name', 'description', 'visibility', 'createdAt'],
        claimable: true,
    },
    collection: {
        entityType: 'collection',
        order: 2,
        parents: [{ entityType: 'bundle', field: 'bundleId', presence: 'optional' }],
        createFields: [
            'name',
            'description',
            'visibility',
            'bundleId',
            'bundlePosition',
            'createdAt',
        ],
        claimable: true,
    },
    column: {
        entityType: 'column',
        order: 3,
        parents: [{ entityType: 'collection', field: 'collectionId', presence: 'required' }],
        createFields: [
            'collectionId',
            'label',
            'dataType',
            'position',
            'enumValues',
            'createdAt',
        ],
        claimable: true,
    },
    entry: {
        entityType: 'entry',
        order: 4,
        parents: [{ entityType: 'collection', field: 'collectionId', presence: 'required' }],
        createFields: ['collectionId', 'createdAt'],
        claimable: true,
    },
    entry_value: {
        entityType: 'entry_value',
        order: 5,
        parents: [
            { entityType: 'collection', field: 'collectionId', presence: 'required' },
            { entityType: 'entry', field: 'entryId', presence: 'required' },
            { entityType: 'column', field: 'columnId', presence: 'required' },
        ],
        createFields: ['collectionId', 'entryId', 'columnId', 'value'],
        claimable: true,
    },
};
