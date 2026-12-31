/** Depot level (16 Dec 2026): depot → distributor → store. Shapes of /api/depot. */

export interface Activity { warranties: number; claims: number; posm: number; buy_more: number; scheme_entries: number; orders: number }
export const ACTIVITY: { key: keyof Activity; label: string; one: string }[] = [
    { key: "warranties", label: "Warranties", one: "warranty" },
    { key: "claims", label: "Claims", one: "claim" },
    { key: "posm", label: "POSM requests", one: "POSM request" },
    { key: "buy_more", label: "Buy More bills", one: "Buy More bill" },
    { key: "scheme_entries", label: "Scheme entries", one: "scheme entry" },
    { key: "orders", label: "Orders", one: "order" },
];
/** A store's warranties, all of them, by status (30 Dec 2026); `recent` = the last `days` of the network. */
export interface WarrantyCounts { total: number; approved: number; pending: number; pending_store: number; rejected: number; this_month: number; recent: number }
export const addWarranties = (list: { warranty?: WarrantyCounts }[]): WarrantyCounts => {
    const t: WarrantyCounts = { total: 0, approved: 0, pending: 0, pending_store: 0, rejected: 0, this_month: 0, recent: 0 };
    for (const x of list) for (const k of Object.keys(t) as (keyof WarrantyCounts)[]) t[k] += x.warranty?.[k] ?? 0;
    return t;
};
export const emptyActivity = (): Activity => ({ warranties: 0, claims: 0, posm: 0, buy_more: 0, scheme_entries: 0, orders: 0 });
export const addActivity = (list: { activity: Activity }[]): Activity => {
    const t = emptyActivity();
    for (const x of list) for (const a of ACTIVITY) t[a.key] += x.activity?.[a.key] ?? 0;
    return t;
};
export const activityText = (a: Activity) =>
    ACTIVITY.filter(x => a[x.key]).map(x => `${a[x.key].toLocaleString("en-IN")} ${a[x.key] === 1 ? x.one : x.label.toLowerCase().replace("posm", "POSM").replace("buy more", "Buy More")}`).join(" · ") || "No activity";

export interface NetStore {
    store_id: string; user_id: string; code: string | null; name: string; city: string | null; state: string | null;
    brands: string | null; asm_id: string | null; asm: string | null; active: boolean;
    own: boolean; seat_cover: boolean; scope: string; also: string[]; activity: Activity; warranty?: WarrantyCounts;
    /** The other lines ticked on this link (EV / PPF, …); seat covers are seat_cover. */
    lines?: string[];
}
export interface NetDistributor {
    id: string; name: string; city: string | null; state: string | null; brands: string | null; login: boolean;
    phone: string | null; depot_id: string | null; stores: NetStore[];
}
export interface DepotLogin { id: string; name: string; phone: string; email: string; active: boolean }
export interface Depot { id: string; name: string; city: string | null; logins: DepotLogin[] }
export interface LooseStore {
    store_id: string; code: string | null; name: string; city: string | null; state: string | null; pincode: string | null;
    brands: string | null; asm_id: string | null; asm: string | null; email: string | null; phone: string | null; active: boolean; activity: Activity;
}
export interface Network { days: number; depots: Depot[]; distributors: NetDistributor[]; needs_details: LooseStore[]; asms: { id: string; name: string }[];
    /** Every line head office can tick on a store-distributor link: seat covers first. */
    lines?: { key: string; label: string }[] }

export interface DepotTask {
    kind: "sell_more" | "buy_more"; ref_id: string; depot_id: string | null; depot: string | null;
    store_id: string; store: string; store_code: string | null; city: string | null;
    distributor_id: string | null; distributor: string | null;
    sets: number; what: string; approved_at: string | null;
    done: boolean; done_at: string | null; done_by: string | null; note: string | null;
}
export interface Waiting { kind: string; store_id: string; store: string; sets: number; month: string | null; title: string; at: string | null }
export interface DepotHomeData {
    depot: { id: string; name: string; city: string | null; user_name: string };
    days: number; distributors: NetDistributor[]; tasks: DepotTask[]; waiting: Waiting[];
}

/** A store counted once, however many of the list's distributors it is under. */
export const uniqueStores = (ds: NetDistributor[]) => {
    const m = new Map<string, NetStore>();
    for (const d of ds) for (const s of d.stores) m.set(s.store_id, s);
    return [...m.values()];
};

export const shortDate = (iso: string | null) =>
    iso ? new Date(iso).toLocaleDateString("en-IN", { day: "numeric", month: "short", year: "numeric", timeZone: "Asia/Kolkata" }) : "";

export const num = (n: number) => n.toLocaleString("en-IN");
export const place = (...v: (string | null | undefined)[]) => v.map(x => (x ?? "").trim()).filter(Boolean).join(", ");
export const taskKind = (k: DepotTask["kind"]) => (k === "sell_more" ? "Sell More reward" : "Buy More free sets");
/** The month inside a task's description ("… · November 2026 · slab 1"), if any. */
export const taskMonth = (what: string) => what.split(" · ").find(p => /^[A-Z][a-z]+ \d{4}$/.test(p.trim())) ?? "";

/** Every distributor of a store in this list, seat cover one first. */
export const distributorsOf = (ds: NetDistributor[], storeId: string) =>
    ds.flatMap(d => d.stores.filter(s => s.store_id === storeId).map(s => ({ d, s })))
        .sort((a, b) => Number(b.s.seat_cover) - Number(a.s.seat_cover) || a.d.name.localeCompare(b.d.name));
