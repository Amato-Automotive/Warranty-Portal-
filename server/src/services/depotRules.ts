/**
 * Pure rules of the depot level (16 Dec 2026), free of any database import so
 * they are tested directly.
 */

/** Activity on depot and network screens covers this many days. */
export const activityDays = () => 90;

/**
 * Depot tasks start with approvals made from this day on; rewards approved
 * before the depot level existed were handled the old way. DEPOT_TASKS_FROM
 * (YYYY-MM-DD) moves it.
 */
export const depotTasksFrom = (env: Record<string, string | undefined> = process.env): string => {
    const v = String(env.DEPOT_TASKS_FROM ?? '').trim();
    return /^\d{4}-\d{2}-\d{2}$/.test(v) ? v : '2026-12-16';
};

export interface TaskSource {
    kind: 'sell_more' | 'buy_more'; ref_id: string; store_id: string; sets: number; what: string; approved_at: string | Date | null;
}

export interface StoreLink { distributor_id: string | null; distributor: string | null; seat_cover: boolean; depot_id: string | null; depot: string | null }

/**
 * Who sends a store's reward sets: its seat cover distributor, and that
 * distributor's depot. A store with no seat cover link falls back to its only
 * distributor; with several and none for seat covers, nobody is guessed.
 */
export function rewardTaskOf(links: StoreLink[]): StoreLink | null {
    const real = links.filter(l => l.distributor_id);
    const seat = real.filter(l => l.seat_cover);
    if (seat.length) return [...seat].sort((a, b) => String(a.distributor).localeCompare(String(b.distributor)))[0];
    return real.length === 1 ? real[0] : null;
}

const MONTHS = ['January', 'February', 'March', 'April', 'May', 'June', 'July', 'August', 'September', 'October', 'November', 'December'];
/** "2026-11" → "November 2026"; anything else as it is. */
export const monthName = (m: unknown): string => {
    const v = String(m ?? '');
    const x = /^(\d{4})-(\d{2})$/.exec(v);
    return x && +x[2] >= 1 && +x[2] <= 12 ? `${MONTHS[+x[2] - 1]} ${x[1]}` : v;
};

