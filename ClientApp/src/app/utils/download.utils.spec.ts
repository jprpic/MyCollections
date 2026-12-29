import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';

import { downloadBlob } from './download.utils';

describe('downloadBlob', () => {
    let createObjectURL: ReturnType<typeof vi.fn>;
    let revokeObjectURL: ReturnType<typeof vi.fn>;
    let clickSpy: ReturnType<typeof vi.spyOn>;

    beforeEach(() => {
        createObjectURL = vi.fn(() => 'blob:download');
        revokeObjectURL = vi.fn();
        Object.defineProperty(URL, 'createObjectURL', {
            configurable: true,
            value: createObjectURL,
        });
        Object.defineProperty(URL, 'revokeObjectURL', {
            configurable: true,
            value: revokeObjectURL,
        });
        clickSpy = vi.spyOn(HTMLAnchorElement.prototype, 'click').mockImplementation(() => {});
    });

    afterEach(() => {
        vi.restoreAllMocks();
    });

    it('clicks a hidden anchor with the object URL and file name, then cleans up', () => {
        const blob = new Blob(['pdf'], { type: 'application/pdf' });
        let clicked: HTMLAnchorElement | null = null;
        clickSpy.mockImplementation(function (this: HTMLAnchorElement) {
            clicked = this;
        });

        downloadBlob(blob, 'Vinyls_2026-12-29.pdf');

        expect(createObjectURL).toHaveBeenCalledWith(blob);
        expect(clicked).not.toBeNull();
        expect(clicked!.href).toBe('blob:download');
        expect(clicked!.download).toBe('Vinyls_2026-12-29.pdf');
        expect(clicked!.style.display).toBe('none');
        expect(document.body.contains(clicked!)).toBe(false);
        expect(revokeObjectURL).toHaveBeenCalledWith('blob:download');
    });

    it('revokes the object URL when the click throws', () => {
        clickSpy.mockImplementation(() => {
            throw new Error('blocked');
        });

        expect(() => downloadBlob(new Blob(['pdf']), 'file.pdf')).toThrow('blocked');
        expect(revokeObjectURL).toHaveBeenCalledWith('blob:download');
        expect(document.body.querySelector('a[download]')).toBeNull();
    });
});
