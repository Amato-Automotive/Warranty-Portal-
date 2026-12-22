/**
 * Warranty and alteration claims, as the screens read them. The rules live in
 * the server's claimFlow; the lists here mirror its words.
 *
 * Customer → store (verifies) → plant (decides, plans, dispatches) → store
 * (confirms fitted). Distributors and the plant's viewers only watch.
 */

import { useEffect, useState } from "react";
import api from "@/lib/api";

export type ClaimStatus = 'verify' | 'review' | 'on_hold' | 'consent' | 'repair' | 'plan' | 'production' | 'ready' | 'dispatched' | 'closed' | 'rejected' | 'declined';
export type ClaimAction = 'verify' | 'ask_more' | 'hold' | 'approve' | 'reject' | 'consent' | 'decline' | 'plan' | 'ready' | 'dispatch' | 'fitted'
    | 'change' | 'resend' | 'ask_change' | 'change_ok' | 'change_no' | 'redecide' | 'dispatch_info' | 'edit' | 'undo';
export type ClaimKind = 'warranty' | 'alteration';
export type PlantRight = 'decide' | 'plan' | 'dispatch' | 'edit';

export interface ClaimHistory {
    action: string; status: ClaimStatus; text: string; note?: string | null; changes?: string[]; at: string;
    by_role: 'customer' | 'vendor' | 'admin'; by_name?: string | null; undone?: boolean;
}

export interface Vehicle { material?: string | null; component?: string | null; component_remarks?: string | null; perforation?: string | null; make: string; model: string; year?: number | null; airbags: 'with' | 'sab' | 'without' | null; major_colour?: string | null; minor_colour?: string | null; photo?: string | null }

/**
 * What the store asked for (7 Dec 2026): a warranty claim (the plant decides
 * the charge), a chargeable request (the customer pays), or a claim with no
 * warranty on the portal (the bill is the proof). Mirrors the server.
 */
export type RequestType = 'warranty' | 'chargeable' | 'unregistered';
export const REQUEST_TYPES: Record<RequestType, { label: string; hint: string; tag: string }> = {
    warranty: { label: 'Warranty claim', hint: 'The plant decides free of cost or chargeable', tag: 'bg-emerald-100 text-emerald-800' },
    chargeable: { label: 'Chargeable', hint: 'The customer will pay. Any issue, also out of warranty', tag: 'bg-orange-100 text-orange-800' },
    unregistered: { label: 'Not registered', hint: 'No warranty on the portal. The bill is the proof', tag: 'bg-amber-100 text-amber-800' },
};

/**
 * Kinds the store and the ASM may not raise for now (paused 9 Dec 2026).
 * Head office still raises every kind, and claims already raised keep theirs.
 * Mirrors the server; empty both lists to bring them back.
 */
export const PAUSED_REQUEST_TYPES: RequestType[] = []; // 22 Dec 2026: Chargeable and Not registered live again for store and ASM

export interface Claim {
    id: number;
    claim_no: string;
    kind: ClaimKind;
    request_type?: RequestType | null;
    /** The bill / invoice photo the store added, and its number for a claim with no registered warranty. */
    bill?: { photo: string; number: string | null } | null;
    /** A chargeable request: the customer agreed to pay when it was raised. */
    charge_agreed?: { at: string; by: string | null } | null;
    warranty_uid: string;
    store_id: string | null;
    store_name?: string | null;
    store_city?: string | null;
    store_phone?: string | null;
    raised_by_role: 'customer' | 'vendor' | 'admin';
    raised_via: string;
    /** The brands of its design, its linked store or distributor, and its depot (admin list and detail). */
    product_brand?: 'AF' | 'AC' | 'AFAC' | null;
    store_brand?: 'AF' | 'AC' | 'AFAC' | null;
    depot_brand?: 'AF' | 'AC' | 'AFAC' | null;
    problem: string;
    problem_text: string;
    description: string | null;
    vehicle: Vehicle | null;
    media: string[] | null;
    snapshot: {
        customer_email?: string | null; product_type: string; product_name: string; customer_name: string; customer_phone: string;
        car: string | null; registration_number: string | null; warranty_type: string; cover_start: string | null; cover_end: string | null; fitted_store: string | null;
        /** A row brought in from the plant's production sheet: its depot, row and FOC note. */
        source?: string; depot?: string | null; sheet_row?: number; foc_note?: string | null; mode?: string | null;
        /** No registered warranty: the date and number on the bill. */
        bill_date?: string | null; bill_no?: string | null;
    } | null;
    status: ClaimStatus;
    status_text: string;
    waiting_on: string | null;
    verification: { remarks: string | null; corrections: string[]; photos: string[]; at: string } | null;
    hold: { reason: string; note: string | null; at: string } | null;
    decision: {
        outcome: 'repair_store' | 'send_material' | 'reject'; charge: 'foc' | 'chargeable' | null;
        item: string | null; source: 'plant' | 'distributor' | null; old_part: 'return' | 'scrap' | null;
        reason: string | null; remarks: string | null; at: string;
    } | null;
    consent: { agreed: boolean; by: 'customer' | 'store'; note: string | null; at: string } | null;
    plan: { edd: string | null; alteration_no: string | null; at: string } | null;
    dispatch: { date: string; docket: string; courier: string | null; at: string } | null;
    fitted: { note: string | null; photos: string[]; at: string } | null;
    /** A change the store or customer asked for after approval, waiting for the plant. */
    change_request?: { by: 'customer' | 'vendor' | 'admin'; changes: string[]; photos: string[]; note: string; at: string } | null;
    history: ClaimHistory[] | null;
    actions: ClaimAction[];
    /** A distributor's view of a store's claim: nothing to do, only to watch. */
    watching?: boolean;
    trail_length?: number;
    counts?: { on_warranty: number; approved_before: number; rejected_before: number; customer_total: number };
    /** The warranty as registered, for the store and the plant to compare with. */
    registration?: Registration | null;
    created_at: string;
    updated_at: string;
}

export interface Registration {
    uid: string; status: string; product_type: string; product_name: string;
    rolls: { serial: string; sqft: number; area: string }[] | null;
    customer_name: string; customer_phone: string; customer_email: string | null; customer_address: string | null;
    car: string | null; car_colour: string | null; registration_number: string | null; warranty_type: string;
    fitted_on: string | null; registered_on: string; approved_on: string | null; cover_start: string | null; cover_end: string | null;
    fitted_store: string | null; fitted_city: string | null; installer: string | null;
    photos: { label: string; url: string }[];
    checks: { tone: 'ok' | 'warn' | 'info'; text: string }[];
    fraud_score?: number | null;
    remarks?: { admin_name: string; remark: string; created_at: string }[];
    row?: any;
}

/** A warranty as the claim screens list it. */
export interface ClaimWarranty {
    uid: string; product_type: string; product_name: string; customer_name: string; customer_phone: string; customer_email?: string | null;
    car: string | null; registration_number: string | null; warranty_type: string; cover_start: string | null; cover_end: string | null;
    fitted_store: string | null; status: string; store_id: string | null; covered: boolean; why: string | null;
    /** Approved: something can be raised on it (out of warranty, only an alteration). */
    claimable: boolean;
    problems: string[];
    asks_airbags: boolean;
    /** An old (pre-portal) warranty of this store. */
    old?: boolean;
    /** Which old portal an old warranty came from: Autoform's (AF) or Autocruze's (AC). */
    brand?: 'AF' | 'AC';
    /** Old warranty with no cover type recorded: head office confirms the cover. */
    cover_unknown?: boolean;
    purchase_date?: string | null;
}

/** The issues: the plant's alteration-sheet reasons, merged and grouped. Mirrors the server. */
export const PROBLEMS: Record<string, { label: string; hint: string; group: string }> = {
    // Peel and PU
    peel_off: { label: 'Peel off', hint: 'Surface or PU is peeling', group: 'Peel and PU' },
    pu_tear: { label: 'PU tear', hint: 'The PU has torn', group: 'Peel and PU' },
    pu_crack: { label: 'PU crack', hint: 'The PU has cracked', group: 'Peel and PU' },
    perfo_issue: { label: 'Perfo tear / perfo issue', hint: 'Perforated panel torn or faulty', group: 'Peel and PU' },
    wrinkles: { label: 'Wrinkles', hint: 'Cover has wrinkled', group: 'Peel and PU' },
    // Stitching
    stitch_issue: { label: 'Stitch issue', hint: 'Thread or seam has come open', group: 'Stitching' },
    tear_stitch: { label: 'Tear at the stitch', hint: 'Torn along a seam', group: 'Stitching' },
    // Damage and marks
    cut_mark: { label: 'Cut / hook mark', hint: 'A cut or hook mark on the cover', group: 'Damage and marks' },
    hole: { label: 'Hole', hint: 'A hole in the cover', group: 'Damage and marks' },
    mark: { label: 'Mark (ink, tape, wire)', hint: 'A mark on the cover', group: 'Damage and marks' },
    damaged: { label: 'Physical damage', hint: 'Damaged in use', group: 'Damage and marks' },
    transit_damage: { label: 'Damaged in transport', hint: 'Arrived damaged', group: 'Damage and marks' },
    colour_issue: { label: 'Colour issue / colour difference', hint: 'Colour bleeding, fading or a mismatch in a new set', group: 'Damage and marks' },
    // Fitting and size
    fitting_issue: { label: 'Fitting issue / loose fitting', hint: 'Does not sit right', group: 'Fitting and size' },
    size_issue: { label: 'Size issue', hint: 'Wrong size', group: 'Fitting and size' },
    short: { label: 'Short', hint: 'A piece is too short (e.g. rear arm rest)', group: 'Fitting and size' },
    airbag_fitting: { label: 'Airbag fitting issue', hint: 'Airbag opening wrong, one-sided or with a gap', group: 'Fitting and size' },
    chain_defect: { label: 'Chain / zip defect', hint: 'Chain or zip faulty', group: 'Fitting and size' },
    // Wrong or missing
    missing: { label: 'Missing part', hint: 'A part (e.g. head rest kit) is missing from the set', group: 'Wrong or missing' },
    wrong_received: { label: 'Wrong item received', hint: 'Different design, colour or item', group: 'Wrong or missing' },
    model_wrong: { label: 'Wrong model', hint: 'Made for a different car model', group: 'Wrong or missing' },
    // Other
    manufacturing_defect: { label: 'Manufacturing defect', hint: 'Describe what is wrong', group: 'Other' },
    alteration: { label: 'Alteration needed', hint: 'Describe what needs to change', group: 'Other' },
    other: { label: 'Other', hint: 'Describe the problem', group: 'Other' },
};
export const NEEDS_DESCRIPTION = ['manufacturing_defect', 'alteration', 'other'];

/** Why a claim is not approved, from the T&C's exclusions. */
export const REJECT_REASONS: Record<string, string> = {
    sharp_object: 'Torn or cut by a sharp object',
    fading: 'Fading from sun exposure or chemicals',
    spill_stain: 'Oil or chemical spill, dirt or food stains',
    cleaning: 'Cleaned with prohibited products',
    commercial: 'Commercial, fleet or rental use',
    altered: 'Altered or repaired after sale',
    disaster: 'Fire, flood or natural disaster',
    installation: 'Physical damage during or after installation',
    expired: 'Warranty period is over',
    wrong_info: 'Information found incorrect or incomplete',
    other: 'Other',
};

export const HOLD_REASONS: Record<string, string> = {
    model: 'Model or model year to confirm',
    airbags: 'With or without airbag to confirm',
    design_colour: 'Design or colour to confirm',
    details: 'Waiting for more photos or details',
    party: "Waiting for the store's confirmation",
    component: 'Component not available',
    checking: 'Checking with production',
    other: 'Other',
};

export const NOT_COVERED_LINE = 'Not covered as per T&C: tears or cuts from sharp objects, sun fading, stains, oil or chemical spills, cleaning with prohibited products, commercial use.';

/** The status in each person's words, with its colour. */
export const STATUS: Record<ClaimStatus, { admin: string; store: string; customer: string; tone: string }> = {
    verify: { admin: 'With store', store: 'To verify', customer: 'Store is checking', tone: 'bg-amber-100 text-amber-800' },
    review: { admin: 'To decide', store: 'With the plant', customer: 'Being reviewed', tone: 'bg-orange-100 text-orange-800' },
    on_hold: { admin: 'On hold', store: 'On hold at the plant', customer: 'On hold', tone: 'bg-yellow-100 text-yellow-800' },
    consent: { admin: 'Customer to agree', store: 'Customer to agree', customer: 'Please agree to the charge', tone: 'bg-purple-100 text-purple-800' },
    repair: { admin: 'Store to repair', store: 'To repair', customer: 'Approved: repair at store', tone: 'bg-blue-100 text-blue-800' },
    plan: { admin: 'To set alteration no.', store: 'Approved', customer: 'Approved', tone: 'bg-blue-100 text-blue-800' },
    production: { admin: 'WIP', store: 'Being prepared', customer: 'Being prepared', tone: 'bg-indigo-100 text-indigo-800' },
    ready: { admin: 'Ready to dispatch', store: 'Ready to dispatch', customer: 'Ready to dispatch', tone: 'bg-violet-100 text-violet-800' },
    dispatched: { admin: 'Dispatched', store: 'Dispatched: confirm when fitted', customer: 'On the way', tone: 'bg-sky-100 text-sky-800' },
    closed: { admin: 'Closed', store: 'Fitted', customer: 'Done', tone: 'bg-emerald-100 text-emerald-800' },
    rejected: { admin: 'Rejected', store: 'Not approved', customer: 'Not approved', tone: 'bg-red-100 text-red-800' },
    declined: { admin: 'Charge declined', store: 'Customer declined', customer: 'You declined the charge', tone: 'bg-gray-100 text-gray-700' },
};

/** The steps of a claim, for the tracker everyone sees; reachedAt: the statuses that mean the step is done. */
export function trackerSteps(c: Claim): { label: string; short: string; at?: string | null; edd?: string | null; done: boolean; current: boolean; detail?: string }[] {
    const repair = c.decision?.outcome === 'repair_store';
    const ready = [...(c.history ?? [])].reverse().find(h => h.action === 'ready' && !h.undone);
    const steps: { label: string; short: string; at?: string | null; edd?: string | null; reachedAt: ClaimStatus[]; detail?: string }[] = [
        { label: 'Claim requested', short: 'Requested', at: c.created_at, reachedAt: [] },
        { label: 'Verified by the store', short: 'Verified', at: c.verification?.at, reachedAt: ['review', 'on_hold'] },
        { label: 'Approved by the plant', short: 'Approved', at: c.decision?.at, reachedAt: ['consent', 'repair', 'plan'], detail: c.decision && c.decision.outcome !== 'reject' ? (c.decision.charge === 'chargeable' ? 'Chargeable' : 'Free of cost') : undefined },
    ];
    if (c.decision?.charge === 'chargeable') steps.push({ label: 'Customer agreed to the charge', short: 'Agreed', at: c.consent?.at, reachedAt: repair ? ['repair'] : ['plan'] });
    if (!repair) {
        steps.push({ label: 'Being prepared', short: 'Being prepared', at: c.plan?.at, edd: c.plan?.edd, reachedAt: ['ready'], detail: c.plan?.edd ? `Expected by ${day(c.plan.edd)}` : undefined });
        steps.push({ label: 'Ready to dispatch', short: 'Ready', at: ready?.at, reachedAt: ['dispatched'] });
        steps.push({ label: 'Dispatched', short: 'Dispatched', at: c.dispatch?.date, reachedAt: ['dispatched'], detail: c.dispatch ? `${day(c.dispatch.date)} · docket ${c.dispatch.docket}` : undefined });
    }
    steps.push({ label: repair ? 'Repaired at the store' : 'Reached the store and fitted', short: repair ? 'Repaired' : 'Fitted', at: c.fitted?.at, reachedAt: ['closed'] });

    // A step is done once the claim has reached any status that comes after it;
    // the first step not yet done is the one it is on.
    const order: ClaimStatus[] = ['verify', 'review', 'on_hold', 'consent', 'repair', 'plan', 'production', 'ready', 'dispatched', 'closed'];
    const pos = order.indexOf(c.status);
    const done = steps.map((s, i) => i === 0 || c.status === 'closed' || s.reachedAt.some(st => order.indexOf(st) <= pos));
    const current = done.indexOf(false);
    return steps.map((s, i) => ({ label: s.label, short: s.short, at: s.at, edd: s.edd, done: done[i], current: i === current, detail: s.detail }));
}

/** Whether claims are open to franchises and customers; read once a page. Off until it is known. */
let liveOnce: Promise<boolean> | null = null;
export function useClaimsLive(): boolean {
    const [live, setLive] = useState(false);
    useEffect(() => {
        liveOnce ??= api.get('/settings/public/claims_live').then(r => r.data?.value === 'true').catch(() => false);
        let alive = true;
        liveOnce.then(v => alive && setLive(v));
        return () => { alive = false; };
    }, []);
    return live;
}
/** After the plant switches it, the next read asks again. */
export const forgetClaimsLive = () => { liveOnce = null; };

/** A list of names the admin keeps, as saved. */
export function parseNames(value: unknown): string[] {
    try {
        const list = JSON.parse(String(value ?? '[]'));
        return Array.isArray(list) ? list.map(x => String(x).trim()).filter(Boolean) : [];
    } catch {
        return [];
    }
}

/** The materials to choose from, read fresh for each form, and again when `refresh` changes. */
export function useClaimMaterials(refresh?: unknown): string[] {
    const [list, setList] = useState<string[]>([]);
    useEffect(() => {
        let alive = true;
        api.get('/settings/public/claim_materials').then(r => { if (alive) setList(parseNames(r.data?.value)); }).catch(() => {});
        return () => { alive = false; };
    }, [refresh]);
    return list;
}

export interface ComponentGroup { name: string; items: string[] }

/** The admin's components as groups; an older flat list is one group with no heading. */
export function parseComponentGroups(value: unknown): ComponentGroup[] {
    try {
        const raw = typeof value === 'string' ? JSON.parse(value) : value;
        const entries: [string, unknown][] = Array.isArray(raw) ? [['', raw]] : raw && typeof raw === 'object' ? Object.entries(raw as Record<string, unknown>) : [];
        return entries
            .map(([name, items]) => ({ name: String(name).trim(), items: Array.isArray(items) ? items.map(x => String(x).trim()).filter(Boolean) : [] }))
            .filter(g => g.items.length);
    } catch {
        return [];
    }
}

/** The components a seat cover claim is raised for, from the admin's list (empty until one is saved). */
export function useClaimComponents(refresh?: unknown): ComponentGroup[] {
    const [list, setList] = useState<ComponentGroup[]>([]);
    useEffect(() => {
        let alive = true;
        api.get('/settings/public/claim_components').then(r => { if (alive) setList(parseComponentGroups(r.data?.value)); }).catch(() => {});
        return () => { alive = false; };
    }, [refresh]);
    return list;
}

/** The perforations until the admin saves a list of their own (30 Nov). */
export const DEFAULT_PERFORATIONS = ['A1 Perfo', 'A4 Perfo', 'TNT (Through N Through)', 'Volt Perfo'] as const;

/** The perforations a seat cover claim may name (optional), read again when `refresh` changes; the defaults until a list is saved. */
export function useClaimPerforations(refresh?: unknown): string[] {
    const [list, setList] = useState<string[]>([...DEFAULT_PERFORATIONS]);
    useEffect(() => {
        let alive = true;
        api.get('/settings/public/claim_perforations').then(r => { const saved = parseNames(r.data?.value); if (alive) setList(saved.length ? saved : [...DEFAULT_PERFORATIONS]); }).catch(() => {});
        return () => { alive = false; };
    }, [refresh]);
    return list;
}

/** The components on a claim one by one: kept as one text joined with ", ". */
export const splitComponents = (v: string | null | undefined) => [...new Set(String(v ?? '').split(',').map(x => x.trim()).filter(Boolean))];

/** The couriers until the admin saves a list of their own. */
export const DEFAULT_COURIERS = ['TRACKON COURIER', 'SHREE MARUTI COURIER', 'SHREE MAHAVIR COURIER', 'JETLINE COURIER'] as const;

/** The couriers and transporters to choose from, read again when `refresh` changes. */
export function useClaimCouriers(refresh?: unknown): string[] {
    const [list, setList] = useState<string[]>([...DEFAULT_COURIERS]);
    useEffect(() => {
        let alive = true;
        api.get('/settings/public/claim_couriers').then(r => { if (alive) setList(parseNames(r.data?.value)); }).catch(() => {});
        return () => { alive = false; };
    }, [refresh]);
    return list;
}

/** The material a design's name mentions: D5 (Signature) is Signature. The longest name wins; none, and it is left to choose. */
export function guessMaterial(design: string | null | undefined, list: string[]): string {
    const name = String(design ?? '').toLowerCase();
    return [...list].sort((a, b) => b.length - a.length).find(m => name.includes(m.toLowerCase())) ?? '';
}

export const isPhoto = (url: string) => /\.(jpe?g|png|webp|heic|heif|svg)(\?|$)/i.test(url);
export const isVideo = (url: string) => /\.(mp4|mov|webm|3gp|m4v)(\?|$)/i.test(url);
export const day = (iso: string | null | undefined) => iso ? new Date(iso).toLocaleDateString('en-GB', { day: 'numeric', month: 'short', year: 'numeric' }) : '';
export const AIRBAGS = { with: 'With airbags', sab: 'SAB', without: 'Without airbags' } as const;
export const vehicleText = (v: Vehicle | null | undefined) => v ? [v.make, v.model, v.year || null, v.airbags ? AIRBAGS[v.airbags] : null,
    [v.major_colour, v.minor_colour].filter(Boolean).join(' / ') || null].filter(Boolean).join(' · ') : null;

/** What the plant decided, in one line. */
export function decisionText(c: Claim): string | null {
    const d = c.decision;
    if (!d) return null;
    if (d.outcome === 'reject') return `Not approved: ${REJECT_REASONS[d.reason ?? ''] ?? 'see note'}`;
    const what = d.outcome === 'repair_store' ? 'Repair at the store'
        : `Material${d.item ? ` (${d.item})` : ''} from the ${d.source === 'distributor' ? 'distributor' : 'plant'}`;
    return `${what} · ${d.charge === 'chargeable' ? 'Chargeable' : 'Free of cost'}`;
}
