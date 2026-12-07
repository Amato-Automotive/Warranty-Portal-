/**
 * Approvals (phase 1, 7 Dec 2026): an admin's action that needs sign-off
 * becomes an approval request; an approver of that kind decides it, and only
 * an approval puts the action into effect.
 *
 *   waiting  → approve (all), approve part, reject, put on hold, ask for more
 *   on_hold  → the same decisions, when the approver comes back to it
 *   asked    → the requester answers and it waits again (the approver may
 *              still decide without the answer)
 *   approved / part / rejected / cancelled (by the requester) are final
 *
 * One approver's decision is enough; nobody decides their own request. A kind
 * with no approver goes to the super admins. Free of any database import, so
 * it is tested directly.
 */

export type ApprovalType = 'limit_raise' | 'plant_order';

/**
 * The kinds of approval the code knows. Each is listed in Approvals ›
 * Settings, where a super admin switches it on or off, names it and ticks its
 * approvers. A new feature that needs sign-off adds its kind here and
 * registers an applier (approvalEngine.registerApplier).
 */
export const APPROVAL_TYPES: Record<ApprovalType, { label: string; description: string; off: string }> = {
    limit_raise: {
        label: 'POSM limit raise',
        description: "An admin raises one item's POSM limit for one franchise store (POSM › Limit raiser).",
        off: 'The raise takes effect as soon as it is saved.',
    },
    plant_order: {
        label: 'Plant order over limit',
        description: 'An FRP / Sample Jacket order to the plant that takes a store past its limit (POSM › Plant).',
        off: 'The order goes to the depot straight away.',
    },
};
export const readApprovalType = (v: unknown): ApprovalType | null => (typeof v === 'string' && v in APPROVAL_TYPES ? v as ApprovalType : null);

export type ApprovalStatus = 'waiting' | 'on_hold' | 'asked' | 'approved' | 'part' | 'rejected' | 'cancelled';
export const OPEN_STATUSES: ApprovalStatus[] = ['waiting', 'on_hold', 'asked'];
export const STATUS_LABEL: Record<ApprovalStatus, string> = {
    waiting: 'Waiting', on_hold: 'On hold', asked: 'Asked for more', approved: 'Approved', part: 'Part approved', rejected: 'Rejected', cancelled: 'Cancelled',
};
export const isOpen = (s: string) => OPEN_STATUSES.includes(s as ApprovalStatus);

/**
 * What can be approved in part: each a quantity the requester asked for. A
 * part approval gives each one a value from `min` (nothing of it) up to what
 * was asked. Plant order: one per line, min 0. Limit raise: one per raised
 * ceiling, min the Item builder's normal limit.
 */
export interface ApprovalPart { key: string; label: string; asked: number; min: number }

export interface ApprovalEvent { what: string; who: string | null; note: string | null; at: string }

export interface ApprovalDecision {
    action: 'approve' | 'part' | 'reject';
    values: Record<string, number> | null;
    note: string | null;
    by: string | null;
    by_name: string | null;
    at: string;
}

export interface FlowRequest {
    status: ApprovalStatus;
    parts: ApprovalPart[];
    requested_by: string | null;
}

export type DecisionAction = 'approve' | 'part' | 'reject' | 'hold' | 'ask';
export const DECISION_ACTIONS: DecisionAction[] = ['approve', 'part', 'reject', 'hold', 'ask'];

const DAY = /^\d{4}-\d{2}-\d{2}$/;
const clean = (v: unknown, max: number) => String(v ?? '').trim().slice(0, max);

export interface DecisionResult {
    status: ApprovalStatus;
    note: string | null;
    hold_until: string | null;
    /** What is approved: every part's value (all of it for approve, the chosen for part, min for reject). */
    values: Record<string, number> | null;
    event: string;
}

/**
 * One decision on a request by an approver. The note is needed whenever the
 * request is not simply approved: the requester (and for a plant order the
 * store) is told why.
 */
export function readDecision(r: FlowRequest, actionIn: unknown, input: Record<string, unknown>, deciderId: string | null, today: string): DecisionResult | { error: string } {
    const action = DECISION_ACTIONS.includes(actionIn as DecisionAction) ? actionIn as DecisionAction : null;
    if (!action) return { error: 'Choose a decision' };
    if (!isOpen(r.status)) return { error: 'This request is already decided' };
    if (deciderId && r.requested_by && deciderId === r.requested_by) return { error: 'You cannot decide your own request' };
    const note = clean(input.note, 1000) || null;
    if (action !== 'approve' && (!note || note.length < 3)) {
        return { error: action === 'ask' ? 'Write what you need to know' : action === 'hold' ? 'Write why it is on hold' : 'Write the reason: the requester sees it' };
    }
    const all = Object.fromEntries(r.parts.map(p => [p.key, p.asked]));
    switch (action) {
        case 'approve':
            return { status: 'approved', note, hold_until: null, values: all, event: 'Approved' };
        case 'reject':
            return { status: 'rejected', note, hold_until: null, values: Object.fromEntries(r.parts.map(p => [p.key, p.min])), event: 'Rejected' };
        case 'hold': {
            const until = clean(input.hold_until, 10);
            if (until && (!DAY.test(until) || until < today)) return { error: 'Pick a date from today on to come back to it' };
            return { status: 'on_hold', note, hold_until: until || null, values: null, event: until ? `Put on hold till ${until}` : 'Put on hold' };
        }
        case 'ask':
            return { status: 'asked', note, hold_until: null, values: null, event: 'Asked for more' };
        case 'part': {
            if (!r.parts.length) return { error: 'This request cannot be approved in part' };
            const raw = (input.values ?? {}) as Record<string, unknown>;
            const values: Record<string, number> = {};
            for (const p of r.parts) {
                const n = raw[p.key] === undefined || raw[p.key] === '' ? p.asked : Math.floor(Number(raw[p.key]));
                if (!Number.isFinite(n) || n < p.min || n > p.asked) return { error: `${p.label}: approve from ${p.min} to ${p.asked}` };
                values[p.key] = n;
            }
            if (r.parts.every(p => values[p.key] === p.asked)) return { error: 'That is all of it: choose Approve all' };
            if (r.parts.every(p => values[p.key] === p.min)) return { error: 'That is none of it: choose Reject' };
            const text = r.parts.filter(p => values[p.key] !== p.asked).map(p => `${p.label} ${values[p.key]} of ${p.asked}`).join(', ');
            return { status: 'part', note, hold_until: null, values, event: `Part approved: ${text}` };
        }
    }
}

/** The requester answers a question: the request waits for the approver again. */
export function readAnswer(r: FlowRequest, input: Record<string, unknown>, userId: string | null): { note: string } | { error: string } {
    if (r.status !== 'asked') return { error: 'Nothing was asked on this request' };
    if (!userId || userId !== r.requested_by) return { error: 'Only whoever asked for the approval can answer' };
    const note = clean(input.note, 1000);
    if (note.length < 2) return { error: 'Write your answer' };
    return { note };
}

/** The requester takes the request back while it is open. */
export function mayCancel(r: FlowRequest, userId: string | null): string | null {
    if (!isOpen(r.status)) return 'This request is already decided';
    if (!userId || userId !== r.requested_by) return 'Only whoever asked for the approval can cancel it';
    return null;
}

/**
 * Who decides one request (7 Dec 2026): an item can have its own approvers
 * (Approvals › Settings › By item). A request for items that have them goes
 * to those (all of them, for a request with several such items); otherwise to
 * the kind's approvers; nobody ticked at all → [] and the super admins decide.
 */
export function approverIdsFor(setting: { approvers: string[]; item_approvers: Record<string, string[]> }, scope: string[]): string[] {
    const byItem = [...new Set(scope.flatMap(k => setting.item_approvers[k] ?? []))];
    return byItem.length ? byItem : setting.approvers;
}
