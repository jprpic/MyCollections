import type { AppLimitRow } from '../utils/limits.utils';
import type { LimitsSource } from './limits-source';

export type FakeLimitsHandler = () => Promise<AppLimitRow[]> | AppLimitRow[];

/** Configurable in-memory limits source double for tests. */
export class FakeLimitsSource implements LimitsSource {
    rows: AppLimitRow[] = [];
    handler: FakeLimitsHandler | null = null;
    requests = 0;

    async readLimits(): Promise<AppLimitRow[]> {
        this.requests++;
        if (this.handler) return this.handler();
        return this.rows.map((row) => ({ ...row }));
    }
}
