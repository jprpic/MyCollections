import {
  ApplicationConfig,
  inject,
  isDevMode,
  provideAppInitializer,
  provideBrowserGlobalErrorListeners,
} from '@angular/core';
import { provideRouter } from '@angular/router';
import { provideServiceWorker } from '@angular/service-worker';

import { routes } from './app.routes';
import { AppUpdateService } from './services/app-update.service';
import { LimitsService } from './services/limits.service';

export const appConfig: ApplicationConfig = {
  providers: [
    provideBrowserGlobalErrorListeners(),
    provideRouter(routes),
    provideServiceWorker('ngsw-worker.js', {
      enabled: !isDevMode(),
      // Register right away instead of racing app stability against a 30 s fallback.
      registrationStrategy: 'registerImmediately',
    }),
    // Begin update monitoring and the limits config read at launch, before any screen mounts.
    provideAppInitializer(() => {
      inject(AppUpdateService);
      inject(LimitsService);
    }),
  ],
};
