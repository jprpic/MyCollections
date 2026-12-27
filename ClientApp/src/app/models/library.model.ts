export type CollectionVisibility = 'private' | 'public';

export type ColumnDataType = 'text' | 'number' | 'decimal' | 'enum' | 'date' | 'bool';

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
}

export type CreateCollectionResult =
    | { status: 'created'; collection: Collection }
    | { status: 'invalid-name' };
