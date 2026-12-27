import { describe, expect, it } from 'vitest';

import { CELL_ID_NAMESPACE, cellValueId, uuidV5 } from './cell-id.utils';

const uuidPattern = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/;

describe('cell ids', () => {
    it('matches the standard UUIDv5 test vector for the DNS namespace', () => {
        expect(uuidV5(CELL_ID_NAMESPACE, 'www.example.com'))
            .toBe('2ed6657d-e927-568b-95e1-2665a8aea6a2');
    });

    it('returns the same UUIDv5 for the same entry and column pair', () => {
        expect(cellValueId('entry-1', 'column-1')).toBe(cellValueId('entry-1', 'column-1'));
    });

    it('returns a different id for a different entry or column', () => {
        const baseline = cellValueId('entry-1', 'column-1');
        expect(cellValueId('entry-2', 'column-1')).not.toBe(baseline);
        expect(cellValueId('entry-1', 'column-2')).not.toBe(baseline);
    });

    it('formats a version 5, RFC 4122 variant UUID', () => {
        const id = cellValueId('entry-1', 'column-1');
        expect(id).toMatch(uuidPattern);
        expect(id[14]).toBe('5');
        expect(['8', '9', 'a', 'b']).toContain(id[19]);
    });
});
