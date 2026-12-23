/**
 * Order chain rules (23 Dec 2026): franchise → distributor → depot → plant.
 *
 * Each order line moves on its own. This file is the rule book only — no
 * database: which stage a line is at, who holds it, what each button does to
 * it, and how a level's stock is shown to the level below. The database side
 * (holds, the stock record, the line history) is in orderChain.service.ts.
 */

export const STAGES = [
    'with_distributor', // placed; the distributor decides
    'at_depot',         // sent up to (or approved on to) the depot
    'at_plant',         // sent up to (or approved on to) the plant
    'being_made',       // the plant is making it
    'approved',         // the holder will supply it from its own stock (or passes on what it received)
    'dispatched',       // on its way, with a docket
    'received',         // the franchise has it
    'rejected',
    'cancelled',
] as const;
export type Stage = typeof STAGES[number];

export const OPEN_STAGES: readonly Stage[] = ['with_distributor', 'at_depot', 'at_plant', 'being_made', 'approved', 'dispatched'];
export const isOpen = (s: Stage) => OPEN_STAGES.includes(s);

export type Level = 'franchise' | 'distributor' | 'depot' | 'plant';
export type Holder = Exclude<Level, 'franchise'>;
/** normal = from stock; customised = made at the plant to the customer's form; ready = the plant's ready stock. */
export type LineKind = 'normal' | 'customised' | 'ready';
export type Action = 'approve' | 'send_up' | 'reject' | 'cancel' | 'dispatch' | 'receive';

/** The level that holds a line at each stage it can be acted on in. */
export const HOLDER_AT: Partial<Record<Stage, Holder>> = {
    with_distributor: 'distributor',
    at_depot: 'depot',
    at_plant: 'plant',
    being_made: 'plant',
};

const UP: Partial<Record<Holder, { holder: Holder; stage: Stage }>> = {
    distributor: { holder: 'depot', stage: 'at_depot' },
    depot: { holder: 'plant', stage: 'at_plant' },
};

export interface LineState { stage: Stage; holder: Holder | null; kind: LineKind }

export interface Step {
    stage: Stage;
    holder: Holder | null;
    /** Take the line's quantity out of the holder's own stock (its hold is used up). */
    stockOut?: Holder;
    /** Release any hold on the line. */
    releaseHold?: true;
    /** Take a new hold at this level (after a send up). */
    holdAt?: Holder;
    /** The button needs these filled. */
    needs?: ('docket' | 'reason')[];
}

export class ChainRuleError extends Error {}

/**
 * What a button does to a line. `by` is the level pressing it; for approve,
 * send up, reject and dispatch it must be the level holding the line.
 * Throws ChainRuleError with a plain reason when the button doesn't apply.
 */
export function nextStep(line: LineState, action: Action, by: Level): Step {
    const { stage, holder, kind } = line;
    const holds = holder !== null && by === holder;
    const no = (why: string): never => { throw new ChainRuleError(why); };
    if (!isOpen(stage)) no('This line is already closed.');

    switch (action) {
        case 'approve': {
            if (!holds) no('Only the level holding this line can approve it.');
            if (stage === 'approved' || stage === 'dispatched' || stage === 'being_made') no('This line is already approved.');
            if (kind === 'customised') {
                // Approve passes it up, in order: distributor, then depot; the plant's approval starts the making.
                if (holder === 'plant') return { stage: 'being_made', holder: 'plant' };
                const up = UP[holder!]!;
                return { stage: up.stage, holder: up.holder };
            }
            // Normal at the plant is made; ready stock comes off the plant's ready list.
            if (holder === 'plant' && kind === 'normal') return { stage: 'being_made', holder: 'plant', releaseHold: true };
            return { stage: 'approved', holder: holder!, stockOut: holder! };
        }
        case 'send_up': {
            if (!holds) no('Only the level holding this line can send it on.');
            if (kind === 'customised') no('A customised line moves up when it is approved.');
            const up = holder ? UP[holder] : undefined;
            if (!up || (stage !== 'with_distributor' && stage !== 'at_depot')) no('This line cannot be sent further up.');
            return { stage: up!.stage, holder: up!.holder, releaseHold: true, holdAt: up!.holder };
        }
        case 'reject': {
            if (!holds) no('Only the level holding this line can reject it.');
            if (stage === 'dispatched') no('A dispatched line cannot be rejected.');
            return { stage: 'rejected', holder, releaseHold: true, needs: ['reason'] };
        }
        case 'cancel': {
            if (by !== 'franchise') no('Only the franchise can cancel its line.');
            if (stage !== 'with_distributor') no('The line can be cancelled only before the distributor acts on it.');
            return { stage: 'cancelled', holder, releaseHold: true };
        }
        case 'dispatch': {
            if (!holds) no('Only the level holding this line can dispatch it.');
            if (stage !== 'approved' && stage !== 'being_made') no('Approve the line before dispatching it.');
            return { stage: 'dispatched', holder, needs: ['docket'] };
        }
        case 'receive': {
            if (stage !== 'dispatched') no('Only a dispatched line can be received.');
            // The franchise receiving closes the line; a distributor or depot receiving
            // goods sent to it for this line passes them on (no stock change).
            if (by === 'franchise') return { stage: 'received', holder };
            if (by === 'plant') no('The plant does not receive lines.');
            return { stage: 'approved', holder: by as Holder };
        }
    }
    return no('Unknown action.');
}

/** A line made before the chain existed has no stage: read it from its order's status. */
export function legacyStage(orderStatus: string | null | undefined): Stage {
    switch (orderStatus) {
        case 'processing': return 'approved';
        case 'shipped': return 'dispatched';
        case 'delivered': return 'received';
        case 'cancelled': return 'cancelled';
        default: return 'with_distributor';
    }
}

/** The order's own status, read from its lines, so the order screens and PDF keep working. */
export function orderStatusFromLines(stages: Stage[]): 'pending' | 'processing' | 'shipped' | 'delivered' | 'cancelled' {
    const live = stages.filter(s => s !== 'rejected' && s !== 'cancelled');
    if (!live.length) return 'cancelled';
    if (live.every(s => s === 'received')) return 'delivered';
    if (live.every(s => s === 'received' || s === 'dispatched')) return 'shipped';
    if (live.every(s => s === 'with_distributor')) return 'pending';
    return 'processing';
}

export type StockLabel = 'in_stock' | 'low' | 'out';

/** What the level below sees: never the number, only In stock / Low / Out. */
export function stockLabel(free: number, alertLevel: number | null | undefined): StockLabel {
    if (free <= 0) return 'out';
    if (alertLevel != null && free <= alertLevel) return 'low';
    return 'in_stock';
}

/** One key per car, the same however it was typed: "Hyundai | Creta | 2024 | 2024". */
export function carKey(car: { make?: string | null; model?: string | null; year_from?: number | null; year_to?: number | null } | null | undefined): string {
    if (!car || (!car.make && !car.model)) return '';
    const t = (v: unknown) => String(v ?? '').trim().replace(/\s+/g, ' ').toLowerCase();
    return [t(car.make), t(car.model), car.year_from ?? '', car.year_to ?? ''].join('|');
}

/** A whole number above 0, or null. */
export function wholeQty(v: unknown): number | null {
    const n = Number(v);
    return Number.isInteger(n) && n > 0 ? n : null;
}
