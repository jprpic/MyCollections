import { Bundle, Collection, Column, EntryRow } from './library.model';

/** A live public collection fetched directly from Supabase for the read-only reader view. */
export interface PublicCollectionDetails {
    collection: Collection;
    ownerId: string;
    ownerDisplayName: string;
    columns: Column[];
    entries: EntryRow[];
}

/** A live public bundle with its public member collections in tab order. */
export interface PublicBundleDetails {
    bundle: Bundle;
    ownerId: string;
    ownerDisplayName: string;
    /** Live public member collections in tab order (bundlePosition, createdAt, id). */
    collections: Collection[];
}

export type PublicProfileItem =
    | { kind: 'collection'; collection: Collection }
    | { kind: 'bundle'; bundle: Bundle };

/** A live public profile: display name plus its public collections and bundles. */
export interface PublicProfileDetails {
    userId: string;
    displayName: string;
    /** Public collections and public bundles interleaved, newest first (createdAt desc, id asc). */
    items: PublicProfileItem[];
}
