import { describe, expect, it } from 'vitest';

import {
    COLLECTION_PRESETS,
    DEFAULT_PRESET_ID,
    getCollectionPreset,
} from './presets.utils';

describe('presets.utils', () => {
    it('defines Empty as a single Name text column with no enum values', () => {
        const empty = getCollectionPreset('empty');
        expect(empty.id).toBe('empty');
        expect(empty.label).toBe('Empty');
        expect(empty.columns).toEqual([
            { label: 'Name', dataType: 'text', enumValues: null },
        ]);
    });

    it('defines Vinyls with the five starter columns in order', () => {
        const vinyls = getCollectionPreset('vinyls');
        expect(vinyls.id).toBe('vinyls');
        expect(vinyls.label).toBe('Vinyls');
        expect(vinyls.columns.map((column) => column.label))
            .toEqual(['Name', 'Artist', 'Condition', 'Year', 'Notes']);
        expect(vinyls.columns.map((column) => column.dataType))
            .toEqual(['text', 'text', 'enum', 'number', 'text']);
        expect(vinyls.columns.filter((column) => column.dataType !== 'enum')
            .every((column) => column.enumValues === null)).toBe(true);
    });

    it('defines Condition enum values as M..P in order with unique non-blank ids', () => {
        const condition = getCollectionPreset('vinyls').columns[2];
        const values = condition.enumValues!;
        expect(values.map((value) => value.label))
            .toEqual(['M', 'NM', 'VG+', 'VG', 'G+', 'G', 'F', 'P']);
        expect(values.every((value) => value.id.trim() !== '')).toBe(true);
        expect(new Set(values.map((value) => value.id)).size).toBe(values.length);
    });

    it('gives every preset column a non-blank label', () => {
        for (const preset of COLLECTION_PRESETS) {
            expect(preset.columns.length).toBeGreaterThan(0);
            expect(preset.columns.every((column) => column.label.trim() !== '')).toBe(true);
        }
    });

    it('offers Empty first as the default and labels the presets Empty and Vinyls', () => {
        expect(DEFAULT_PRESET_ID).toBe('empty');
        expect(COLLECTION_PRESETS.map((preset) => preset.id)).toEqual(['empty', 'vinyls']);
        expect(COLLECTION_PRESETS.map((preset) => preset.label)).toEqual(['Empty', 'Vinyls']);
    });

    it('falls back to Empty for an undefined or unrecognized preset id', () => {
        expect(getCollectionPreset(undefined)).toBe(getCollectionPreset('empty'));
        expect(getCollectionPreset('unknown')).toBe(getCollectionPreset('empty'));
    });
});
