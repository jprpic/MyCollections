import { describe, expect, it } from 'vitest';

import { capitalizeFirstLetter } from './text.utils';

describe('capitalizeFirstLetter', () => {
    it('uppercases a lowercase first letter and keeps the rest unchanged', () => {
        expect(capitalizeFirstLetter('abbey road')).toBe('Abbey road');
        expect(capitalizeFirstLetter('dark side of the moon')).toBe('Dark side of the moon');
    });

    it('leaves text that already begins with a capital, digit, or symbol unchanged', () => {
        expect(capitalizeFirstLetter('Abbey Road')).toBe('Abbey Road');
        expect(capitalizeFirstLetter('1973')).toBe('1973');
        expect(capitalizeFirstLetter('VG+')).toBe('VG+');
    });

    it('preserves leading whitespace and capitalizes the first letter after it', () => {
        expect(capitalizeFirstLetter('  vinyls')).toBe('  Vinyls');
    });

    it('returns empty and whitespace-only values unchanged', () => {
        expect(capitalizeFirstLetter('')).toBe('');
        expect(capitalizeFirstLetter('   ')).toBe('   ');
    });
});
