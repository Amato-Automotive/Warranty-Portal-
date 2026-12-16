import { SET_KINDS, type SetKind, type Sets } from "./buyMoreReader";
import { eligibility as standing } from "../../../server/src/services/sellMoreEarnMore";

/** Sell More Earn More: this one scheme is hardcoded (see the server's services/sellMoreEarnMore.ts). */
export const SELL_MORE_SCHEME_ID = "22dc9530-8c7e-4438-9230-4f7aa31d3e3d";
/** The programme's three schemes, each its own card and page for admin, stores and distributors (16 Dec 2026). */
export type ProgramPart = "option1" | "option2" | "thailand";
export const PART_TITLE: Record<ProgramPart, string> = { option1: "Sell More Earn More", option2: "Buy More Get More", thailand: "Thailand Trip 2027" };

export interface MonthReward { status: "requested" | "sent"; note: string | null; requested_at: string; sent_at: string | null; sets?: number }
export interface RewardSlab { slab: number; points: number; to_next: number; sets: number; label: string; text: string }
export interface SellMoreDay { date: string; warranties: number; points: number; no_series?: number; store_points?: number; category_points?: number }
export interface SeriesEarned { name: string; warranties: number; points: number; category_points?: number }
/** `points` are the store's warranty points; `category_points` the same at its category (Big Daddy ×2…), which the target is in. */
export interface SellMoreMonth { key: string; label: string; warranties: number; points: number; category: { name: string; times: number } | null; category_points: number; future: boolean; can_request: boolean; target: number | null; pct: number | null; series: SeriesEarned[]; days: SellMoreDay[]; reward: MonthReward | null; reward_slab: RewardSlab | null; rewards_claimed: number }

/** What a store sees: its choice, its warranty points and its category points (`category_total`, each month at its own category). */
export interface StoreSellMore {
    option: "sell_more" | "buy_more" | null; opted_at: string | null;
    total: number; category_total?: number; warranties: number; months: SellMoreMonth[];
    buy_more?: StoreBuyMore | null;
    /** Whether the store can send a Thailand invoice now. Missing from an older server. */
    can_add_thailand?: boolean;
    /** The Thailand scheme, for a store with invoices in it. */
    thailand?: StoreThailand | null;
    /* A distributor gets just this option, with no choice between the two. */
    only_option?: "buy_more" | null;
    assigned?: boolean;
}

/* ─── Option 2: Buy More Get More ─────────────────────────────────────────── */

export const SET_LABEL: Record<SetKind, string> = { velora: "Velora", doble: "Doble", signature: "Signature", emporio: "Emporio", other: "Any other" };

export interface BuyEligibility {
    total: number;
    /* 12+1 on its own. have / more / ready: towards the first free set. count: free sets if all sets went to it; next_have: towards the one after (0–11). */
    offer1: { have: number; more: number; ready: boolean; count: number; next_have: number };
    offer2: { kind: Exclude<SetKind, "other">; have: number; need: number; more: number; next_have: number }[];
    offer2_ready: boolean;
    /* Whole 7+1 mixes the sets make now, a costlier set filling a cheaper place. */
    offer2_count: number;
    /* The free sets ready with no set counted twice: 7+1 first, then 12+1 from the sets left; the rest carries forward. */
    split: { mixes: number; twelve: number; free: number; left: number; carry: Sets };
}
/** "7+1 × 5 · 12+1 × 2": the free sets ready now, or "" for none. */
export const readyText = (e: BuyEligibility) => pickShort({ offer1: e.split.twelve, offer2: e.split.mixes });
/** "3 free sets" / "1 free set". */
export const freeSets = (n: number) => `${n} free ${n === 1 ? "set" : "sets"}`;
export type Offer = "offer1" | "offer2";
/* The offers go by what they are, not by number: the scheme's poster numbers them its own way. */
export const OFFER_LABEL: Record<Offer, string> = { offer1: "Any 12 + 1 free", offer2: "Premium mix 7 + 1 free" };
export interface BuyMoreInvoice {
    id: string; invoice_no: string; invoice_date: string; files: { name: string; url: string }[]; sets: Sets; read_sets: Sets | null;
    status: "pending" | "approved" | "rejected"; review_note: string | null; reviewed_at: string | null; created_at: string;
}
/** Free sets of each offer in one request. */
export interface OfferPick { offer1: number; offer2: number }
/** "7+1 × 2 · 12+1 × 1". */
export const pickShort = (p: OfferPick) => [p.offer2 && `7+1 × ${p.offer2}`, p.offer1 && `12+1 × ${p.offer1}`].filter(Boolean).join(" · ");
/** The same, or the offer's full name when it is one of one offer. */
export function pickLabel(p: OfferPick): string {
    if (p.offer1 + p.offer2 === 1) return OFFER_LABEL[p.offer1 ? "offer1" : "offer2"];
    return pickShort(p);
}
/** A request's pick, from its row; a row from before picks gave one of its offer. */
export const pickOf = (c: { offer: Offer; offer1_qty?: number; offer2_qty?: number }): OfferPick =>
    c.offer1_qty === undefined && c.offer2_qty === undefined
        ? { offer1: c.offer === "offer2" ? 0 : 1, offer2: c.offer === "offer2" ? 1 : 0 }
        : { offer1: Number(c.offer1_qty) || 0, offer2: Number(c.offer2_qty) || 0 };
export interface FreeSet { id: string; offer: Offer; offer1_qty?: number; offer2_qty?: number; used: Sets | null; status: "requested" | "approved" | "rejected"; note: string | null; requested_at: string; sent_at: string | null }
export interface StoreBuyMore {
    invoices: BuyMoreInvoice[]; approved: Sets; used: Sets; available: Sets; eligibility: BuyEligibility; rewards: number;
    waiting_sets: number; claims: FreeSet[]; products: string[];
}
/* ─── The Thailand scheme, as a store and its distributors see it ─────────── */
export interface ThailandInvoiceRow {
    id: string; invoice_no: string; invoice_date: string; status: "pending" | "approved" | "rejected"; review_note: string | null; created_at: string;
    files: { name: string; url: string }[]; thailand_sets: { sportz: number; any: number } | null;
}
export interface ThailandReward { id: string; status: "requested" | "approved" | "rejected"; qualifications: number; trips: number; amaze: number; note: string | null; requested_at: string; reviewed_at: string | null }
/** `left`, `trips_left` and `amaze_left`: what it has not chosen a reward for yet. */
export interface StoreThailand {
    sportz: number; any: number; option1: number; option2: number; qualifications: number; amaze: number;
    left: number; trips_left: number; amaze_left: number; invoices: ThailandInvoiceRow[]; claims: ThailandReward[];
}
/** A store with no Thailand invoice yet. */
export const NO_THAILAND: StoreThailand = { sportz: 0, any: 0, option1: 0, option2: 0, qualifications: 0, amaze: 0, left: 0, trips_left: 0, amaze_left: 0, invoices: [], claims: [] };
/** A reward request as head office sees it; `max_amaze` is the most the store's approved invoices allow for it. */
export interface AdminThailandReward extends ThailandReward { store_id: string; store_name: string; store_code: string | null; city: string | null; reviewed_by_name: string | null; sportz: number; any: number; option1: number; option2: number; max_amaze: number }

export interface AdminBuyMoreInvoice extends BuyMoreInvoice {
    /** A Thailand scheme invoice: the Sportz series and any other series sets head office counted. */
    thailand_sets?: { sportz: number; any: number } | null; store_id: string; store_name: string; city: string | null; added_by?: string | null; added_by_admin?: string | null }
/** The fewest sets to a store's first FOC set, and which; null once one is ready. */
export function closestReward(e: BuyEligibility, tr: (en: string, hi: string) => string): { more: number; text: string } | null {
    if (e.split.free) return null;
    const mix = e.offer2.reduce((n, r) => n + r.more, 0);
    return e.offer1.more <= mix
        ? { more: e.offer1.more, text: e.offer1.more === 1 ? tr("1 more set of any series", "किसी भी सीरीज़ का 1 सेट और") : tr(`${e.offer1.more} more sets of any series`, `किसी भी सीरीज़ के ${e.offer1.more} सेट और`) }
        : { more: mix, text: `${e.offer2.filter(r => r.more).map(r => `${r.more} ${SET_LABEL[r.kind]}`).join(", ")} ${tr("more", "और")}` };
}
/** FOC sets from one scheme: approved by head office, asked for, and ready but not asked for. */
export interface FocSource { approved: number; waiting: number; ready: number; total: number }
/**
 * A store's FOC 2-row Amaze sets and the scheme each came from. No set is in two
 * places: a waiting Buy More request's sets are still in split.free, and an
 * approved Thailand reward counts what head office approved, not the rule's most.
 */
export function focTotals(b: { eligibility: { split: { free: number } } } & Pick<StoreBuyMore, "rewards" | "claims">, t?: { amaze_left: number; claims: Pick<ThailandReward, "status" | "amaze">[] } | null) {
    const source = (approved: number, waiting: number, ready: number): FocSource => ({ approved, waiting, ready, total: approved + waiting + ready });
    const free = b.eligibility.split.free;
    const asked = Math.min(free, b.claims.filter(c => c.status === "requested").reduce((n, c) => { const p = pickOf(c); return n + p.offer1 + p.offer2; }, 0));
    const amaze = (status: ThailandReward["status"]) => (t?.claims ?? []).filter(c => c.status === status).reduce((n, c) => n + c.amaze, 0);
    const buyMore = source(b.rewards, asked, free - asked);
    const thailand = source(amaze("approved"), amaze("requested"), t?.amaze_left ?? 0);
    return { buyMore, thailand, total: buyMore.total + thailand.total };
}
export interface AdminFreeSet extends FreeSet { store_id: string; store_name: string; city: string | null; used: Sets; available: Sets; pick: OfferPick; limits: OfferPick }
export interface AdminBuyMoreStore {
    store_id: string; store_name: string; store_code: string | null; city: string | null; state: string | null; brand: string;
    opted_at: string; approved: Sets; used: Sets; available: Sets; eligibility: BuyEligibility; rewards: number; waiting_sets: number; requests: number;
    distributors?: string[]; distributor_list?: { id: string; name: string }[];
    /** Its Thailand FOC Amaze sets, given through Buy More (16 Dec 2026); null with no Thailand invoice. Missing from an older server. */
    thailand?: { amaze_left: number; claims: Pick<ThailandReward, "status" | "amaze">[] } | null;
}
export interface AdminBuyMoreDistributor {
    id: string; name: string; city: string | null; stores: number; shown: number; can_add: boolean;
    /** The distributor is also a franchise (Partner Portal, 9 Dec 2026). */
    also_franchise?: boolean; stores_active: number; approved_sets: number; waiting_sets: number;
    available_sets: number; ready: number; free_sets: number; invoices_added: number; invoices_by_stores: number;
    /* Its stores in the scheme, and those of them shown to it (the totals count only these). Missing from an older server. */
    store_ids?: string[]; shown_ids?: string[];
}
export interface AdminBuyMore { products?: string[]; stores: AdminBuyMoreStore[]; invoices: AdminBuyMoreInvoice[]; free_sets: AdminFreeSet[]; distributors?: AdminBuyMoreDistributor[] }

/** A distributor's own view: its stores in the scheme, each with its sets and invoices. */
export interface DistributorBuyMoreStore {
    store_id: string; store_name: string; store_code: string | null; city: string | null; state: string | null;
    approved: Sets; used: Sets; available: Sets; eligibility: BuyEligibility; rewards: number; waiting_sets: number; invoices: BuyMoreInvoice[]; thailand?: StoreThailand | null;
}
export interface DistributorBuyMore {
    distributor: string; scheme: { id: string; title: string; starts_on: string; ends_on: string; status: string; state?: string; terms?: string | null; banner_url?: string | null }; can_add: boolean; can_add_thailand?: boolean;
    stores: DistributorBuyMoreStore[]; products: string[];
    /** Its Sell More stores, here for the Thailand scheme only. Missing from an older server. */
    thailand_stores?: DistributorThailandStore[];
    /** Its Sell More stores' points, target and reward, read only (15 Dec 2026). */
    sell_more?: DistributorSellMoreView | null;
    /** Each part's creative (16 Dec 2026): Sell More and Buy More fall back to the programme poster; Thailand only its own. */
    banners?: { sell_more: string | null; buy_more: string | null; thailand: string | null };
}
export interface DistributorSellMoreView {
    month: { key: string; label: string } | null;
    stores: { store_id: string; store_name: string; city: string | null; target: number | null; points: number; warranties: number; due_sets: number; reward: string | null; reward_sets: number | null;
        history: { key: string; label: string; target: number | null; points: number; reward: string | null }[] }[];
}
export type DistributorThailandStore = Pick<DistributorBuyMoreStore, "store_id" | "store_name" | "store_code" | "city" | "state" | "thailand">;

/** The short version on the scheme's cards. */
export interface SellMoreCard { opted: boolean; option: "sell_more" | "buy_more" | null; total: number; month_label: string | null; month_points: number; free_sets: number; approved_sets: number;
    thailand?: { sets: number; qualifications: number; left: number; waiting: number } | null; can_add_thailand?: boolean }

export interface AdminMonthDetail { key: string; label: string; points: number; store_points: number; warranties: number; no_series: number; series: SeriesEarned[]; days: SellMoreDay[]; reward: MonthReward | null }
export interface AdminSellMoreStore {
    store_id: string; store_name: string; store_code: string | null; city: string | null; state: string | null; brand: string; opted_at: string;
    months: Record<string, { tier: string | null; target: number | null; calculated: number; store_points: number; warranties: number; no_series: number; reward: "requested" | "sent" | null; reward_sets?: number | null; due_sets?: number }>;
}
export interface AdminSellMore {
    months: { key: string; label: string }[];
    tiers: { id: string; name: string }[];
    stores: AdminSellMoreStore[];
}
export type AudienceGroup = "AF" | "AC" | "AFAC" | "distributors";
export type AssignedOption = "sell_more" | "buy_more";
export interface Audience { groups: Record<AudienceGroup, boolean>; include: string[]; exclude: string[]; assignments: Record<string, AssignedOption> }
export interface ProgramStore { id: string; name: string; code: string | null; city: string | null; state: string | null; group: AudienceGroup; option: string | null; assignment?: AssignedOption | null }
export interface ProgramOverview {
    live: boolean; preview_stores: string[]; audience: Audience; stores: ProgramStore[];
    month_label: string; franchises: number; option1: number; option2: number;
    not_chosen: { id: string; name: string; code: string | null; city: string | null; state: string | null }[];
    invoices_waiting: number; oldest_invoice: string | null; thailand_waiting?: number; oldest_thailand?: string | null; redeem_waiting: number; free_given: number;
    reward_waiting: number; rewards_sent: number; no_target: number; month_points: number; no_series: number; sets_approved: number;
}

/** Sets in words, leaving out the kinds with none. */
export const setsLine = (s: Sets, other: string) => SET_KINDS.filter(k => s[k]).map(k => `${k === "other" ? other : SET_LABEL[k]} × ${s[k]}`).join(", ");

/** What a store would have, and could redeem, with these sets added. */
export function readyAfter(available: Sets, add: Sets) {
    const t = Object.fromEntries(SET_KINDS.map(k => [k, available[k] + (add[k] || 0)])) as Sets;
    const e = standing(t);
    return { total: e.total, ready: readyText(e) };
}

export interface ActivityRow {
    id: string; kind: "invoice" | "reward"; at: string; title: string; sets: Sets | null; balance: number | null;
    status: string; state: "waiting" | "good" | "bad"; note: string | null; invoice?: BuyMoreInvoice;
}

/**
 * Invoices and rewards as one list, newest first. The balance shows what the
 * store had once each approved row counted; rows waiting or rejected change nothing.
 */
export function buildActivity(invoices: BuyMoreInvoice[], claims: FreeSet[]): ActivityRow[] {
    const rows: ActivityRow[] = [
        ...invoices.map(i => ({
            id: i.id, kind: "invoice" as const, at: i.reviewed_at ?? i.created_at, title: i.invoice_no, sets: i.sets, balance: null,
            status: i.status === "approved" ? "Approved" : i.status === "rejected" ? "Rejected" : "Waiting",
            state: (i.status === "approved" ? "good" : i.status === "rejected" ? "bad" : "waiting") as ActivityRow["state"], note: i.review_note, invoice: i,
        })),
        ...claims.map(c => ({
            id: c.id, kind: "reward" as const, at: c.sent_at ?? c.requested_at, title: pickLabel(pickOf(c)), sets: c.used, balance: null,
            status: c.status === "approved" ? "Reward approved" : c.status === "rejected" ? "Rejected" : "Requested",
            state: (c.status === "approved" ? "good" : c.status === "rejected" ? "bad" : "waiting") as ActivityRow["state"], note: c.note,
        })),
    ].sort((a, b) => new Date(a.at).getTime() - new Date(b.at).getTime());
    let balance = 0;
    for (const r of rows as ActivityRow[]) {
        if (r.state !== "good" || !r.sets) continue;
        const n = SET_KINDS.reduce((t, k) => t + r.sets![k], 0);
        balance += r.kind === "invoice" ? n : -n;
        r.balance = Math.max(0, balance);
    }
    return (rows as ActivityRow[]).reverse();
}

export const points = (n: number) => n.toLocaleString("en-IN", { maximumFractionDigits: 2 });
export const shortDay = (d: string, locale = "en-IN") =>
    new Date(`${d.slice(0, 10)}T00:00:00Z`).toLocaleDateString(locale, { day: "numeric", month: "short", year: "numeric", timeZone: "UTC" });
/** A timestamp as an IST day. */
export const stampDay = (v: string, locale = "en-IN") =>
    new Date(v).toLocaleDateString(locale, { day: "numeric", month: "short", year: "numeric", timeZone: "Asia/Kolkata" });
