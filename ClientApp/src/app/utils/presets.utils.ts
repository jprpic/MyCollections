import { ColumnCreateDataType, ColumnEnumValue } from '../models/library.model';

export type PresetId = 'empty' | 'vinyls';

export interface PresetColumn {
    label: string;
    dataType: ColumnCreateDataType;
    /** Non-null only for enum columns. */
    enumValues: ColumnEnumValue[] | null;
}

export interface CollectionPreset {
    id: PresetId;
    /** Option text shown in the create-collection form. */
    label: string;
    /** Array order is the starter column position 1..n. */
    columns: PresetColumn[];
}

const vinylConditionValues: ColumnEnumValue[] = [
    { id: 'vinyls-condition-m', label: 'M' },
    { id: 'vinyls-condition-nm', label: 'NM' },
    { id: 'vinyls-condition-vg-plus', label: 'VG+' },
    { id: 'vinyls-condition-vg', label: 'VG' },
    { id: 'vinyls-condition-g-plus', label: 'G+' },
    { id: 'vinyls-condition-g', label: 'G' },
    { id: 'vinyls-condition-f', label: 'F' },
    { id: 'vinyls-condition-p', label: 'P' },
];

/** The fixed starter-column catalogue offered by "Start from" when creating a collection. */
export const COLLECTION_PRESETS: readonly CollectionPreset[] = [
    {
        id: 'empty',
        label: 'Empty',
        columns: [
            { label: 'Name', dataType: 'text', enumValues: null },
        ],
    },
    {
        id: 'vinyls',
        label: 'Vinyls',
        columns: [
            { label: 'Name', dataType: 'text', enumValues: null },
            { label: 'Artist', dataType: 'text', enumValues: null },
            { label: 'Condition', dataType: 'enum', enumValues: vinylConditionValues },
            { label: 'Year', dataType: 'number', enumValues: null },
            { label: 'Notes', dataType: 'text', enumValues: null },
        ],
    },
];

export const DEFAULT_PRESET_ID: PresetId = 'empty';

/** Resolves a preset id; undefined or an unrecognized runtime value falls back to Empty. */
export function getCollectionPreset(presetId: PresetId | undefined | string): CollectionPreset {
    return COLLECTION_PRESETS.find((preset) => preset.id === presetId)
        ?? COLLECTION_PRESETS.find((preset) => preset.id === DEFAULT_PRESET_ID)!;
}
