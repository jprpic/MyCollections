export type SyncEntityType = 'bundle' | 'collection' | 'column' | 'entry' | 'entry_value' | 'profile';

export type SyncOperationKind = 'create' | 'patch' | 'delete';

/** The local-only owner scope used before sign-in. */
export const GUEST_OWNER_ID = 'guest';
