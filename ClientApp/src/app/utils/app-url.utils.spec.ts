import { describe, expect, it } from 'vitest';

import { buildAppUrl } from './app-url.utils';

describe('buildAppUrl', () => {
    it('keeps the production app base path when resolving a route', () => {
        expect(buildAppUrl('/collections/collection-1', 'https://example.github.io/MyCollections/'))
            .toBe('https://example.github.io/MyCollections/collections/collection-1');
    });

    it('keeps query parameters on the app base path', () => {
        expect(buildAppUrl('/?from=share', 'https://example.github.io/MyCollections/'))
            .toBe('https://example.github.io/MyCollections/?from=share');
    });
});
