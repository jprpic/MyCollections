import { Injectable, inject } from '@angular/core';

import { GUEST_OWNER_ID } from '../models/sync.model';
import { SyncEngine } from './sync-engine';
import {
    GuestClaimResult,
    NewEntity,
    RepositoryChangeSet,
    SyncRepository,
} from './sync-repository';

/**
 * Owns the local write operations that must schedule sync. Each method awaits the
 * repository commit, then triggers the sync engine fire-and-forget for non-guest
 * owners. Repository failures propagate unchanged and never schedule sync.
 */
@Injectable({ providedIn: 'root' })
export class SyncWrites {
    private readonly repository = inject(SyncRepository);
    private readonly syncEngine = inject(SyncEngine);

    async create(ownerId: string, entities: NewEntity[]): Promise<void> {
        if (entities.length === 0) return;
        await this.repository.create(ownerId, entities);
        this.schedule(ownerId);
    }

    async apply(ownerId: string, changeSet: RepositoryChangeSet): Promise<void> {
        if (!this.hasChanges(changeSet)) return;
        await this.repository.apply(ownerId, changeSet);
        this.schedule(ownerId);
    }

    async claimScope(guestOwnerId: string, accountOwnerId: string): Promise<GuestClaimResult> {
        const outcome = await this.repository.claimScope(guestOwnerId, accountOwnerId);
        this.schedule(accountOwnerId);
        return outcome;
    }

    private hasChanges(changeSet: RepositoryChangeSet): boolean {
        return (changeSet.creates?.length ?? 0) > 0
            || (changeSet.patches?.length ?? 0) > 0
            || (changeSet.deletes?.length ?? 0) > 0;
    }

    private schedule(ownerId: string): void {
        if (ownerId === GUEST_OWNER_ID) return;
        try {
            void this.syncEngine.requestSync(ownerId).catch(() => undefined);
        } catch {
            // Sync scheduling is fire-and-forget and never fails a committed write.
        }
    }
}
