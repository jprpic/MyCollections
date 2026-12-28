import { Injectable, InjectionToken, inject } from '@angular/core';

import type { AppLimitRow } from '../utils/limits.utils';
import { AuthService } from './auth.service';

export interface LimitsSource {
    readLimits(): Promise<AppLimitRow[]>;
}

function toError(error: unknown): Error {
    if (error instanceof Error) return error;
    if (typeof error === 'object' && error !== null) {
        const message = (error as { message?: unknown }).message;
        if (typeof message === 'string') return new Error(message);
    }
    return new Error('Could not read app limits.');
}

@Injectable({ providedIn: 'root' })
export class SupabaseLimitsSource implements LimitsSource {
    private readonly auth = inject(AuthService);

    async readLimits(): Promise<AppLimitRow[]> {
        const { data, error } = await this.auth.client.from('app_limits').select('key, value');
        if (error) throw toError(error);
        if (!Array.isArray(data)) return [];
        return data
            .filter((row) => typeof row === 'object' && row !== null)
            .map((row) => {
                const record = row as Record<string, unknown>;
                return {
                    key: typeof record['key'] === 'string' ? record['key'] : '',
                    value: record['value'],
                };
            });
    }
}

export const APP_LIMITS_SOURCE = new InjectionToken<LimitsSource>('APP_LIMITS_SOURCE', {
    providedIn: 'root',
    factory: () => inject(SupabaseLimitsSource),
});
