import '@angular/compiler';
import { Location } from '@angular/common';
import { Component } from '@angular/core';
import { TestBed } from '@angular/core/testing';
import { provideRouter, Router } from '@angular/router';
import { beforeEach, describe, expect, it, vi } from 'vitest';

import { BackNavigationService } from './back-navigation.service';

@Component({
    selector: 'app-test-back-page',
    standalone: true,
    template: '<p>page</p>',
})
class TestBackPageComponent {}

describe('BackNavigationService', () => {
    let router: Router;
    let location: Location;
    let service: BackNavigationService;

    beforeEach(() => {
        TestBed.resetTestingModule();
        TestBed.configureTestingModule({
            providers: [
                provideRouter([
                    { path: '', component: TestBackPageComponent },
                    { path: 'a', component: TestBackPageComponent },
                    { path: 'b', component: TestBackPageComponent },
                ]),
            ],
        });
        router = TestBed.inject(Router);
        location = TestBed.inject(Location);
        service = TestBed.inject(BackNavigationService);
    });

    it('falls back to the supplied route when the screen was opened directly', async () => {
        await router.navigateByUrl('/a');
        const back = vi.spyOn(location, 'back').mockImplementation(() => undefined);

        expect(service.canGoBack()).toBe(false);
        service.goBack('/');
        await vi.waitFor(() => {
            expect(router.url).toBe('/');
        });
        expect(back).not.toHaveBeenCalled();
    });

    it('goes back to the previous in-app screen once an earlier screen was visited', async () => {
        await router.navigateByUrl('/a');
        await router.navigateByUrl('/b');
        const back = vi.spyOn(location, 'back').mockImplementation(() => undefined);

        expect(service.canGoBack()).toBe(true);
        service.goBack('/');
        expect(back).toHaveBeenCalledTimes(1);
        expect(router.url).toBe('/b');
    });

    it('does not add a history entry when a navigation replaces the current screen', async () => {
        await router.navigateByUrl('/a');
        await router.navigateByUrl('/b', { replaceUrl: true });
        const back = vi.spyOn(location, 'back').mockImplementation(() => undefined);

        expect(service.canGoBack()).toBe(false);
        service.goBack('/');
        expect(back).not.toHaveBeenCalled();
    });

    it('keeps earlier screens when a later navigation replaces the current one', async () => {
        await router.navigateByUrl('/a');
        await router.navigateByUrl('/b');
        await router.navigateByUrl('/', { replaceUrl: true });
        const back = vi.spyOn(location, 'back').mockImplementation(() => undefined);

        expect(service.canGoBack()).toBe(true);
        service.goBack('/');
        expect(back).toHaveBeenCalledTimes(1);
    });
});
