import { Injectable, Signal, inject, signal } from '@angular/core';

import {
    AppLimitRow,
    AppLimits,
    LIMIT_KEYS,
    parseAppLimits,
} from '../utils/limits.utils';
import { APP_LIMITS_SOURCE } from './limits-source';
import { SyncRepository } from './sync-repository';

function rowsFromLimits(limits: AppLimits): AppLimitRow[] {
    const rows: AppLimitRow[] = [];
    for (const key of LIMIT_KEYS) {
        const value = limits[key];
        if (value !== undefined) rows.push({ key, value });
    }
    return rows;
}

/**
 * Reads the app_limits config table at startup, caches it in IndexedDB, and exposes
 * the parsed values. Reading is fire-and-forget, never rejects, and only values
 * parsed from the table enforce a limit (missing keys fail open).
 */
@Injectable({ providedIn: 'root' })
export class LimitsService {
    private readonly source = inject(APP_LIMITS_SOURCE);
    private readonly repository = inject(SyncRepository);
    private readonly limitsSignal = signal<AppLimits>({});
    readonly limits: Signal<AppLimits> = this.limitsSignal.asReadonly();
    private initialization: Promise<void> | null = null;

    constructor() {
        void this.initialize();
    }

    /** Shared, idempotent, and never rejecting. */
    initialize(): Promise<void> {
        if (!this.initialization) {
            this.initialization = this.runInitialize();
        }
        return this.initialization;
    }

    private async runInitialize(): Promise<void> {
        try {
            const cached = await this.repository.readAppLimits();
            if (cached) {
                const parsed = parseAppLimits(cached);
                if (Object.keys(parsed).length > 0) {
                    this.limitsSignal.set(parsed);
                }
            }
        } catch {
            // A cache read failure leaves the limits empty and fail-open.
        }

        try {
            const rows = await this.source.readLimits();
            const parsed = parseAppLimits(rows);
            this.limitsSignal.set(parsed);
            try {
                await this.repository.saveAppLimits(rowsFromLimits(parsed));
            } catch {
                // Persisting the cache is best-effort and never alters memory.
            }
        } catch {
            // A source failure leaves the cached or in-memory values untouched.
        }
    }
}
