import { useEffect, useMemo, useState } from "react";
import { ChevronRight, ClipboardList, Loader2, Package, Search, ShieldCheck, Store, Wrench, X } from "lucide-react";
import { Input } from "@/components/ui/input";
import { Sheet, SheetContent, SheetHeader, SheetTitle } from "@/components/ui/sheet";
import { StoreTypeTag } from "@/components/posm/StoreTypeTag";
import api, { getErrorMessage } from "@/lib/api";
import { useLanguage } from "@/contexts/LanguageContext";
import { useIsMobile } from "@/hooks/use-mobile";
import { cn, formatToIST } from "@/lib/utils";
import { PROBLEMS, STATUS as CLAIM_STATUS, type ClaimStatus } from "@/lib/claims";
import { STATUS_LABEL as POSM_LABEL } from "@/lib/posm";

/**
 * My Stores (16 Dec 2026): a distributor's stores as a list, each with its
 * activity, built for the phone first. Warranties and claims show only for the
 * lines head office mapped this distributor to supply each store (seat covers,
 * EV / PPF, …; the server decides); POSM and orders follow their own pages.
 * The store sees the same mapping from its side on My Suppliers.
 */
interface Counts { total: number; open?: number; month?: number; pending?: number }
interface StoreRow {
    store_id: string; store_name: string; store_code: string | null; city: string | null; brands: string; seat_covers: boolean;
    lines?: { key: string; label: string }[];
    warranties: Counts | null; claims: Counts | null; posm: Counts; orders: Counts; last_activity: string | null;
}
type Kind = "warranty" | "claim" | "posm" | "order";
interface Activity { kind: Kind; at: string; ref: string | null; title: string | null; status: string }

type Filter = "all" | "month" | "attention" | "quiet";
const DAY = 864e5;
const day = (v: string | null | undefined) => (v ? formatToIST(v).split(",")[0] : "");
const attention = (s: StoreRow) => (s.warranties?.pending ?? 0) + (s.claims?.open ?? 0) + (s.posm.open ?? 0) + (s.orders.open ?? 0);
const quiet = (s: StoreRow) => !s.last_activity || Date.now() - Date.parse(s.last_activity) > 30 * DAY;

const W_STATUS: Record<string, { label: string; tone: string }> = {
    validated: { label: "Approved", tone: "bg-emerald-50 text-emerald-700" },
    pending: { label: "Pending", tone: "bg-amber-50 text-amber-700" },
    rejected: { label: "Rejected", tone: "bg-rose-50 text-rose-700" },
};
const ORDER_LABEL: Record<string, string> = { pending: "Pending", processing: "Processing", shipped: "Shipped", delivered: "Delivered", cancelled: "Cancelled" };
const KIND: Record<Kind, { icon: typeof ShieldCheck; tone: string }> = {
    warranty: { icon: ShieldCheck, tone: "bg-emerald-50 text-emerald-600" },
    claim: { icon: Wrench, tone: "bg-rose-50 text-rose-600" },
    posm: { icon: ClipboardList, tone: "bg-sky-50 text-sky-600" },
    order: { icon: Package, tone: "bg-orange-50 text-orange-600" },
};

function statusOf(a: Activity): { label: string; tone: string } {
    if (a.kind === "warranty") return W_STATUS[a.status] ?? { label: a.status, tone: "bg-slate-100 text-slate-600" };
    if (a.kind === "claim") { const s = CLAIM_STATUS[a.status as ClaimStatus]; return { label: s?.store ?? a.status, tone: s?.tone ?? "bg-slate-100 text-slate-600" }; }
    if (a.kind === "posm") return { label: POSM_LABEL[a.status] ?? a.status, tone: "bg-slate-100 text-slate-700" };
    return { label: ORDER_LABEL[a.status] ?? a.status, tone: "bg-slate-100 text-slate-700" };
}

/** One number with its name, in the card's row of four. */
function Stat({ label, value, sub, warn }: { label: string; value: number | string; sub?: string; warn?: boolean }) {
    return (
        <div className="min-w-0 rounded-xl bg-slate-50 px-2 py-2 text-center">
            <div className={cn("text-lg font-black tabular-nums leading-6", warn ? "text-orange-600" : "text-slate-900")}>{value}</div>
            <div className="truncate text-[11px] font-semibold text-slate-500">{label}</div>
            {sub && <div className="truncate text-[10px] text-slate-400">{sub}</div>}
        </div>
    );
}

/** What head office has mapped this distributor to supply the store: its warranties and claims follow these. */
function Supplies({ lines }: { lines?: { key: string; label: string }[] }) {
    const { tr } = useLanguage();
    return (
        <div className="flex flex-wrap items-center gap-1.5 text-xs">
            <span className="text-slate-500">{tr("You supply", "आप देते हैं")}</span>
            {(lines ?? []).map(l => <span key={l.key} className="rounded-full bg-emerald-50 px-2 py-0.5 font-semibold text-emerald-700">{l.label}</span>)}
            {!(lines ?? []).length && <span className="rounded-full bg-slate-100 px-2 py-0.5 font-semibold text-slate-500">{tr("No warranty line mapped", "कोई वारंटी लाइन तय नहीं")}</span>}
        </div>
    );
}

export function DistributorMyStores() {
    const { tr } = useLanguage();
    const isMobile = useIsMobile();
    const [stores, setStores] = useState<StoreRow[] | null>(null);
    const [error, setError] = useState("");
    const [typed, setTyped] = useState("");
    const [filter, setFilter] = useState<Filter>("all");
    const [sort, setSort] = useState<"recent" | "name">("recent");
    const [open, setOpen] = useState<StoreRow | null>(null);

    useEffect(() => {
        let alive = true;
        api.get("/orders/distributor/my-stores")
            .then(r => { if (alive) setStores(r.data.stores ?? []); })
            .catch(e => { if (alive) setError(getErrorMessage(e)); });
        return () => { alive = false; };
    }, []);

    const counts = useMemo(() => {
        const s = stores ?? [];
        return { all: s.length, month: s.filter(x => (x.warranties?.month ?? 0) > 0).length, attention: s.filter(x => attention(x) > 0).length, quiet: s.filter(quiet).length };
    }, [stores]);

    const shown = useMemo(() => {
        const q = typed.trim().toLowerCase();
        return (stores ?? [])
            .filter(s => filter === "all" || (filter === "month" ? (s.warranties?.month ?? 0) > 0 : filter === "attention" ? attention(s) > 0 : quiet(s)))
            .filter(s => !q || [s.store_name, s.store_code, s.city].some(v => String(v ?? "").toLowerCase().includes(q)))
            .sort((a, b) => sort === "name" ? a.store_name.localeCompare(b.store_name) : (b.last_activity ?? "").localeCompare(a.last_activity ?? "") || a.store_name.localeCompare(b.store_name));
    }, [stores, typed, filter, sort]);

    const filters: [Filter, string, number][] = [
        ["all", tr("All", "सभी"), counts.all],
        ["month", tr("Active this month", "इस महीने चालू"), counts.month],
        ["attention", tr("Needs attention", "ध्यान दें"), counts.attention],
        ["quiet", tr("No activity 30 days", "30 दिन से कुछ नहीं"), counts.quiet],
    ];

    if (error) return <p className="rounded-xl border border-rose-200 bg-rose-50 px-4 py-3 text-sm text-rose-700">{error}</p>;
    if (!stores) return <div className="flex justify-center py-16"><Loader2 className="h-6 w-6 animate-spin text-orange-500" /></div>;

    return (
        <div className="flex flex-col gap-3 pb-6">
            {/* Search and filters stay at the top while the list scrolls. */}
            <div className="sticky top-0 z-10 -mx-1 flex flex-col gap-2 bg-slate-50/95 px-1 pb-2 pt-1 backdrop-blur">
                <div className="relative">
                    <Search className="absolute left-3 top-1/2 h-4 w-4 -translate-y-1/2 text-slate-400" />
                    <Input value={typed} onChange={e => setTyped(e.target.value)} className="h-11 rounded-xl bg-white pl-9 pr-9 text-base"
                        placeholder={tr("Search store, code or city", "स्टोर, कोड या शहर खोजें")} />
                    {typed && (
                        <button type="button" onClick={() => setTyped("")} aria-label={tr("Clear", "हटाएं")} className="absolute right-2 top-1/2 flex h-8 w-8 -translate-y-1/2 items-center justify-center rounded-full text-slate-400 hover:bg-slate-100">
                            <X className="h-4 w-4" />
                        </button>
                    )}
                </div>
                <div className="-mx-1 flex gap-2 overflow-x-auto px-1 pb-1 [scrollbar-width:none]">
                    {filters.map(([v, label, n]) => (
                        <button key={v} type="button" onClick={() => setFilter(v)} aria-pressed={filter === v}
                            className={cn("h-9 shrink-0 whitespace-nowrap rounded-full border px-3 text-sm font-semibold",
                                filter === v ? "border-orange-300 bg-orange-50 text-orange-700" : "border-slate-200 bg-white text-slate-600")}>
                            {label} <span className="tabular-nums text-slate-400">{n}</span>
                        </button>
                    ))}
                </div>
                <div className="flex items-center justify-between text-sm text-slate-500">
                    <span className="tabular-nums">{tr(`${shown.length} stores`, `${shown.length} स्टोर`)}</span>
                    <div className="inline-flex rounded-lg bg-slate-100 p-0.5" role="group">
                        {([["recent", tr("Latest", "नया")], ["name", "A–Z"]] as const).map(([v, label]) => (
                            <button key={v} type="button" onClick={() => setSort(v)} aria-pressed={sort === v}
                                className={cn("h-8 rounded-md px-3 text-xs font-semibold", sort === v ? "bg-white text-orange-700 shadow-sm" : "text-slate-600")}>{label}</button>
                        ))}
                    </div>
                </div>
            </div>

            {!stores.length && <p className="rounded-2xl border border-slate-200 bg-white px-4 py-10 text-center text-slate-500">{tr("No stores are mapped to you yet.", "अभी आपसे कोई स्टोर जुड़ा नहीं है।")}</p>}
            {stores.length > 0 && !shown.length && <p className="px-4 py-10 text-center text-slate-500">{tr("No stores match.", "कोई स्टोर नहीं मिला।")}</p>}

            <div className="grid grid-cols-1 gap-3 md:grid-cols-2 2xl:grid-cols-3">
                {shown.map(s => (
                    <button key={s.store_id} type="button" onClick={() => setOpen(s)}
                        className="flex w-full flex-col gap-3 rounded-2xl border border-slate-200 bg-white p-4 text-left shadow-sm active:bg-orange-50/50 md:hover:border-orange-200">
                        <div className="flex items-start gap-3">
                            <div className="flex h-10 w-10 shrink-0 items-center justify-center rounded-xl bg-orange-50 text-orange-600"><Store className="h-5 w-5" /></div>
                            <div className="min-w-0 flex-1">
                                <div className="flex items-center">
                                    <span className="truncate text-[15px] font-bold text-slate-900">{s.store_name}</span>
                                    <StoreTypeTag b={s.brands} />
                                </div>
                                <div className="truncate text-xs text-slate-500">{[s.store_code, s.city].filter(Boolean).join(" · ")}</div>
                            </div>
                            <ChevronRight className="mt-2 h-5 w-5 shrink-0 text-slate-300" />
                        </div>
                        <div className="grid grid-cols-4 gap-1.5">
                            {s.warranties
                                ? <Stat label={tr("Warranties", "वारंटी")} value={s.warranties.month ?? 0} sub={tr(`this month · ${s.warranties.total}`, `इस महीने · ${s.warranties.total}`)} />
                                : <Stat label={tr("Warranties", "वारंटी")} value="–" />}
                            {s.claims
                                ? <Stat label={tr("Open claims", "चालू क्लेम")} value={s.claims.open ?? 0} warn={(s.claims.open ?? 0) > 0} />
                                : <Stat label={tr("Open claims", "चालू क्लेम")} value="–" />}
                            <Stat label="POSM" value={s.posm.open ?? 0} sub={tr("open", "चालू")} warn={(s.posm.open ?? 0) > 0} />
                            <Stat label={tr("Orders", "ऑर्डर")} value={s.orders.open ?? 0} sub={tr("open", "चालू")} warn={(s.orders.open ?? 0) > 0} />
                        </div>
                        <div className="flex items-center justify-between gap-2 text-xs">
                            <span className="text-slate-500">{s.last_activity ? tr(`Last activity ${day(s.last_activity)}`, `आखिरी गतिविधि ${day(s.last_activity)}`) : tr("No activity yet", "अभी कोई गतिविधि नहीं")}</span>
                            {(s.warranties?.pending ?? 0) > 0 && <span className="rounded-full bg-amber-50 px-2 py-0.5 font-semibold text-amber-700">{tr(`${s.warranties!.pending} pending`, `${s.warranties!.pending} बाकी`)}</span>}
                        </div>
                        <Supplies lines={s.lines} />
                    </button>
                ))}
            </div>

            <Sheet open={Boolean(open)} onOpenChange={v => { if (!v) setOpen(null); }}>
                <SheetContent side={isMobile ? "bottom" : "right"}
                    className={cn("flex flex-col gap-0 p-0", isMobile ? "h-[88vh] rounded-t-3xl" : "w-full sm:max-w-md")}>
                    {open && <StoreActivity store={open} />}
                </SheetContent>
            </Sheet>
        </div>
    );
}

/** One store's latest activity, newest first, grouped by day. */
function StoreActivity({ store }: { store: StoreRow }) {
    const { tr } = useLanguage();
    const [items, setItems] = useState<Activity[] | null>(null);
    const [error, setError] = useState("");
    const [kind, setKind] = useState<Kind | "all">("all");

    useEffect(() => {
        let alive = true;
        setItems(null); setError("");
        api.get(`/orders/distributor/my-stores/${store.store_id}/activity`)
            .then(r => { if (alive) setItems(r.data.items ?? []); })
            .catch(e => { if (alive) setError(getErrorMessage(e)); });
        return () => { alive = false; };
    }, [store.store_id]);

    const kinds: [Kind | "all", string][] = [
        ["all", tr("All", "सभी")],
        ...((store.lines?.length ?? 0) > 0 ? [["warranty", tr("Warranties", "वारंटी")], ["claim", tr("Claims", "क्लेम")]] as [Kind, string][] : []),
        ["posm", "POSM"], ["order", tr("Orders", "ऑर्डर")],
    ];
    const shown = (items ?? []).filter(a => kind === "all" || a.kind === kind);
    const days = shown.reduce<[string, Activity[]][]>((acc, a) => {
        const d = day(a.at); const last = acc.at(-1);
        if (last && last[0] === d) last[1].push(a); else acc.push([d, [a]]);
        return acc;
    }, []);

    return (
        <>
            <SheetHeader className="border-b border-slate-100 px-5 pb-4 pt-5 text-left">
                <SheetTitle className="flex items-center pr-8 text-lg">
                    <span className="truncate">{store.store_name}</span><StoreTypeTag b={store.brands} />
                </SheetTitle>
                <p className="text-sm text-slate-500">{[store.store_code, store.city].filter(Boolean).join(" · ")}</p>
                <div className="grid grid-cols-4 gap-1.5 pt-2">
                    <Stat label={tr("Warranties", "वारंटी")} value={store.warranties?.total ?? "–"} />
                    <Stat label={tr("Claims", "क्लेम")} value={store.claims?.total ?? "–"} />
                    <Stat label="POSM" value={store.posm.total} />
                    <Stat label={tr("Orders", "ऑर्डर")} value={store.orders.total} />
                </div>
                <div className="pt-2"><Supplies lines={store.lines} /></div>
            </SheetHeader>

            <div className="flex gap-2 overflow-x-auto border-b border-slate-100 px-5 py-3 [scrollbar-width:none]">
                {kinds.map(([v, label]) => (
                    <button key={v} type="button" onClick={() => setKind(v)} aria-pressed={kind === v}
                        className={cn("h-8 shrink-0 rounded-full border px-3 text-xs font-semibold", kind === v ? "border-orange-300 bg-orange-50 text-orange-700" : "border-slate-200 text-slate-600")}>
                        {label}
                    </button>
                ))}
            </div>

            <div className="flex-1 overflow-y-auto px-5 py-4">
                {error && <p className="rounded-xl border border-rose-200 bg-rose-50 px-4 py-3 text-sm text-rose-700">{error}</p>}
                {!items && !error && <div className="flex justify-center py-10"><Loader2 className="h-6 w-6 animate-spin text-orange-500" /></div>}
                {items && !shown.length && <p className="py-10 text-center text-sm text-slate-500">{tr("No activity yet.", "अभी कोई गतिविधि नहीं।")}</p>}
                <div className="flex flex-col gap-5">
                    {days.map(([d, list]) => (
                        <section key={d}>
                            <h4 className="mb-2 text-xs font-bold uppercase tracking-wide text-slate-400">{d}</h4>
                            <ul className="flex flex-col gap-2">
                                {list.map((a, i) => {
                                    const K = KIND[a.kind]; const st = statusOf(a); const Icon = K.icon;
                                    const name = a.kind === "warranty" ? tr("Warranty", "वारंटी") : a.kind === "claim" ? tr("Claim", "क्लेम") : a.kind === "posm" ? "POSM" : tr("Order", "ऑर्डर");
                                    const detail = a.kind === "claim" ? (PROBLEMS[a.title ?? ""]?.label ?? a.title) : a.kind === "order" ? (a.title ? `₹${Number(a.title).toLocaleString("en-IN")}` : null) : a.title;
                                    return (
                                        <li key={`${a.kind}-${a.ref}-${i}`} className="flex items-center gap-3 rounded-xl border border-slate-100 bg-white p-3">
                                            <div className={cn("flex h-9 w-9 shrink-0 items-center justify-center rounded-lg", K.tone)}><Icon className="h-4 w-4" /></div>
                                            <div className="min-w-0 flex-1">
                                                <div className="truncate text-sm font-semibold text-slate-900">{name}{detail ? ` · ${detail}` : ""}</div>
                                                {a.ref && <div className="truncate font-mono text-xs text-slate-500">{a.ref}</div>}
                                            </div>
                                            <span className={cn("shrink-0 rounded-full px-2 py-0.5 text-[11px] font-semibold", st.tone)}>{st.label}</span>
                                        </li>
                                    );
                                })}
                            </ul>
                        </section>
                    ))}
                </div>
            </div>
        </>
    );
}
