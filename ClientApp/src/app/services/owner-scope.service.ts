import { Injectable, Signal, signal } from '@angular/core';

export const GUEST_OWNER_ID = 'guest';

/**
 * Owns the active owner scope. Every library read and write resolves the owner id at
 * call time. The sign-in ticket replaces the source with the signed-in account id
 * without changing any caller.
 */
@Injectable({ providedIn: 'root' })
export class OwnerScopeService {
    private readonly ownerId = signal(GUEST_OWNER_ID);
    readonly activeOwnerId: Signal<string> = this.ownerId.asReadonly();
}
