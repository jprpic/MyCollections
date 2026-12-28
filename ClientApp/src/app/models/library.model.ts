import type { PresetId } from '../utils/presets.utils';

export type CollectionVisibility = 'private' | 'public';

export type ColumnDataType = 'text' | 'number' | 'decimal' | 'enum' | 'date' | 'bool';

export type ColumnCreateDataType = 'text' | 'number' | 'decimal' | 'enum' | 'date' | 'bool';

export interface ColumnEnumValue {
    id: string;
    label: string;
}

export interface Collection {
    id: string;
    name: string;
    description: string | null;
    visibility: CollectionVisibility;
    bundleId: string | null;
    bundlePosition: number | null;
    createdAt: string;
}

export interface Column {
    id: string;
    collectionId: string;
    label: string;
    dataType: ColumnDataType;
    position: number;
    enumValues: ColumnEnumValue[] | null;
    createdAt: string;
}

export interface CollectionDetails {
    collection: Collection;
    columns: Column[];
}

export interface CreateCollectionInput {
    name: string;
    description?: string | null;
    /** Omitted preset means the Empty preset. */
    preset?: PresetId;
}

export type CreateCollectionResult =
    | { status: 'created'; collection: Collection }
    | { status: 'invalid-name' };

export type CellValue = string | number | boolean;

/** Non-empty cell values keyed by column id; an absent key is an empty cell. */
export type CellValues = Record<string, CellValue>;

export interface Entry {
    id: string;
    collectionId: string;
    createdAt: string;
}

export interface EntryRow {
    entry: Entry;
    values: CellValues;
}

export type CreateEntryResult =
    | { status: 'created'; row: EntryRow }
    | { status: 'empty' }
    | { status: 'collection-not-found' };

export type UpdateEntryResult =
    | { status: 'saved'; row: EntryRow }
    | { status: 'empty' }
    | { status: 'not-found' };

export type DeleteEntryResult =
    | { status: 'deleted' }
    | { status: 'not-found' };

export interface UpdateCollectionInput {
    name: string;
    description?: string | null;
}

export type UpdateCollectionResult =
    | { status: 'saved'; collection: Collection }
    | { status: 'invalid-name' }
    | { status: 'not-found' };

export type DeleteCollectionResult = { status: 'deleted' } | { status: 'not-found' };

export interface CreateColumnInput {
    label: string;
    dataType: ColumnCreateDataType;
    enumValues?: ColumnEnumValue[];
}

export type CreateColumnResult =
    | { status: 'created'; column: Column }
    | { status: 'invalid-label' }
    | { status: 'invalid-type' }
    | { status: 'invalid-enum-values' }
    | { status: 'collection-not-found' };

export interface UpdateColumnInput {
    label: string;
    enumValues?: ColumnEnumValue[];
}

export type UpdateColumnResult =
    | { status: 'saved'; column: Column }
    | { status: 'invalid-label' }
    | { status: 'invalid-enum-values' }
    | { status: 'not-found' };

export type DeleteColumnResult =
    | { status: 'deleted' }
    | { status: 'last-column' }
    | { status: 'not-found' };

export type ReorderColumnResult =
    | { status: 'reordered'; columns: Column[] }
    | { status: 'unchanged'; columns: Column[] }
    | { status: 'not-found' };
