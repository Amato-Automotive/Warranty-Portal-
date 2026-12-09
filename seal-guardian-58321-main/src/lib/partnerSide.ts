/**
 * Which side a partner signed in as (9 Dec 2026). A store that is both a
 * franchise and a distributor uses one mobile number and picks a side on the
 * Partner Portal sign-in; the dashboard then shows that side only. Kept per
 * user in this browser and cleared on sign-out, so switching = sign in again.
 */
export type PartnerSide = 'franchise' | 'distributor';

const key = (userId: string) => `partnerSide.${userId}`;

export function getPartnerSide(userId: string | null | undefined): PartnerSide | null {
    if (!userId) return null;
    try {
        const v = localStorage.getItem(key(userId));
        return v === 'franchise' || v === 'distributor' ? v : null;
    } catch {
        return null;
    }
}

export function setPartnerSide(userId: string, side: PartnerSide) {
    try { localStorage.setItem(key(userId), side); } catch { /* private mode: the chooser asks again */ }
}

export function clearPartnerSide(userId: string | null | undefined) {
    if (!userId) return;
    try { localStorage.removeItem(key(userId)); } catch { /* nothing kept */ }
}

/** What the store really is, from its vendor details. */
export function partnerKinds(profile: any): { distributor: boolean; franchise: boolean } {
    return {
        distributor: Boolean(profile?.is_distributor),
        franchise: profile?.is_franchise === undefined ? true : Boolean(profile.is_franchise),
    };
}
