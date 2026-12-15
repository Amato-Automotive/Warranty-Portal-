import { useCallback, useEffect, useMemo, useState } from "react";
import { useNavigate } from "react-router-dom";
import { Loader2, LogOut, PackageCheck, Truck, Store, Search, Phone, ArrowLeft, ChevronRight, CheckCircle2, Undo2, Clock, PackageOpen } from "lucide-react";
import type { LucideIcon } from "lucide-react";
import { Button } from "@/components/ui/button";
import { Input } from "@/components/ui/input";
import { Sheet, SheetContent, SheetHeader, SheetTitle } from "@/components/ui/sheet";
import { useAuth } from "@/contexts/AuthContext";
import { useToast } from "@/hooks/use-toast";
import api, { getErrorMessage } from "@/lib/api";
import { cn } from "@/lib/utils";
import {
    ACTIVITY, addActivity, distributorsOf, num, place, shortDate, taskKind, taskMonth, uniqueStores,
    type Activity, type DepotHomeData, type DepotTask, type NetDistributor, type NetStore,
} from "@/lib/depot";

/**
 * The depot portal, at /depot (16 Dec 2026). A depot comes here for one job:
 * send the sets head office approved to the right distributor, then mark
 * them sent. It can also look up its distributors and their stores.
 */

type Tab = "send" | "distributors" | "stores";

const DepotHome = () => {
    const { user, loading, logout, refreshUser } = useAuth();
    const navigate = useNavigate();
    const { toast } = useToast();
    const [tab, setTab] = useState<Tab>("send");
    const [data, setData] = useState<DepotHomeData | null>(null);
    const [error, setError] = useState("");
    const [store, setStore] = useState<string | null>(null);

    const load = useCallback(() => {
        api.get("/depot/home").then(r => { setData(r.data); setError(""); }).catch(e => setError(getErrorMessage(e, "Could not load your depot")));
    }, []);

    useEffect(() => { if (user?.role === "depot") load(); }, [user?.role, load]);
    useEffect(() => { if (!loading && user?.role !== "depot") navigate("/depot/login", { replace: true }); }, [user, loading, navigate]);
    // A login switched off is refused on its next request; re-check on focus.
    useEffect(() => {
        const recheck = () => { if (document.visibilityState === "visible") refreshUser(); };
        document.addEventListener("visibilitychange", recheck);
        return () => document.removeEventListener("visibilitychange", recheck);
        // eslint-disable-next-line react-hooks/exhaustive-deps
    }, []);

    const mark = async (t: DepotTask, done: boolean) => {
        try {
            await api.put(`/depot/tasks/${t.kind}/${t.ref_id}`, { done });
            toast({ title: done ? `Marked sent: ${t.sets} sets to ${t.distributor ?? t.store}` : "Moved back to To send" });
            load();
        } catch (e) {
            toast({ title: "Could not update", description: getErrorMessage(e, "Please try again"), variant: "destructive" });
        }
    };

    if (loading || user?.role !== "depot") {
        return <div className="flex h-screen bg-slate-50 items-center justify-center"><Loader2 className="h-8 w-8 animate-spin text-orange-500" /></div>;
    }
    const signOut = async () => { await logout(); navigate("/depot/login", { replace: true }); };
    const toSend = data?.tasks.filter(t => !t.done).length ?? 0;
    const tabs: { id: Tab; label: string; icon: LucideIcon; count?: number }[] = [
        { id: "send", label: "To send", icon: PackageCheck, count: toSend },
        { id: "distributors", label: "Distributors", icon: Truck },
        { id: "stores", label: "Stores", icon: Store },
    ];

    return (
        <div className="min-h-screen bg-slate-50">
            <header className="sticky top-0 z-30 bg-white border-b border-slate-200">
                <div className="max-w-5xl mx-auto px-4 h-16 flex items-center gap-4">
                    <img src="/autoform-logo.png" alt="Autoform" className="h-7 object-contain" />
                    <div className="h-8 w-px bg-slate-200" />
                    <div className="min-w-0 flex-1">
                        <p className="font-bold text-slate-900 truncate leading-tight">{data?.depot.name ?? "Depot"}</p>
                        {data && <p className="text-xs text-slate-500 truncate">{data.depot.user_name}{data.depot.city ? ` · ${data.depot.city}` : ""}</p>}
                    </div>
                    <Button variant="ghost" size="sm" onClick={signOut} className="text-slate-500 hover:text-red-600"><LogOut className="h-4 w-4 sm:mr-2" /><span className="hidden sm:inline">Sign out</span></Button>
                </div>
                <nav className="max-w-5xl mx-auto px-2 flex" aria-label="Depot portal">
                    {tabs.map(t => (
                        <button key={t.id} onClick={() => setTab(t.id)} aria-current={tab === t.id ? "page" : undefined}
                            className={cn("flex-1 sm:flex-none flex items-center justify-center gap-2 px-5 h-12 text-sm font-semibold border-b-[3px] whitespace-nowrap transition-colors",
                                tab === t.id ? "border-orange-500 text-slate-900" : "border-transparent text-slate-500 hover:text-slate-800")}>
                            <t.icon className={cn("h-4 w-4", tab === t.id && "text-orange-500")} />{t.label}
                            {!!t.count && <span className="min-w-5 h-5 px-1.5 rounded-full bg-orange-500 text-white text-xs font-bold grid place-items-center">{t.count}</span>}
                        </button>
                    ))}
                </nav>
            </header>
            <main className="max-w-5xl mx-auto px-4 py-6">
                {error && <p className="rounded-xl bg-red-50 text-red-700 p-4 text-sm">{error}</p>}
                {!data && !error && <div className="flex justify-center py-20"><Loader2 className="h-8 w-8 animate-spin text-orange-500" /></div>}
                {data && tab === "send" && <SendTab data={data} onMark={mark} />}
                {data && tab === "distributors" && <DistributorsTab data={data} onStore={setStore} />}
                {data && tab === "stores" && <StoresTab data={data} onStore={setStore} />}
            </main>
            {data && <StoreSheet data={data} storeId={store} onClose={() => setStore(null)} />}
        </div>
    );
};

/* ---------- To send ---------- */

const SendTab = ({ data, onMark }: { data: DepotHomeData; onMark: (t: DepotTask, done: boolean) => void }) => {
    const [showSent, setShowSent] = useState(false);
    const open = data.tasks.filter(x => !x.done), sent = data.tasks.filter(x => x.done);
    const distributor = (id: string | null) => data.distributors.find(d => d.id === id);
    return (
        <div className="space-y-8">
            <section>
                <h1 className="text-xl font-bold text-slate-900 mb-3">To send</h1>
                {open.length ? (
                    <div className="space-y-3">{open.map(t => <SendCard key={t.kind + t.ref_id} t={t} d={distributor(t.distributor_id)} onMark={onMark} />)}</div>
                ) : (
                    <div className="rounded-2xl border border-dashed border-slate-300 bg-white py-12 text-center">
                        <PackageOpen className="h-10 w-10 mx-auto text-slate-300" />
                        <p className="mt-3 font-semibold text-slate-700">Nothing to send</p>
                    </div>
                )}
            </section>

            {data.waiting.length > 0 && (
                <section>
                    <h2 className="font-bold text-slate-900">Waiting for head office approval</h2>
                    <div className="mt-3 rounded-2xl border border-slate-200 bg-white divide-y divide-slate-100">
                        {data.waiting.map((w, i) => {
                            const to = distributorsOf(data.distributors, w.store_id)[0]?.d;
                            return (
                                <div key={i} className="flex items-center gap-4 p-4">
                                    <SetsBox n={w.sets} muted />
                                    <div className="min-w-0 flex-1">
                                        <p className="font-semibold text-slate-900 truncate">{w.store}</p>
                                        <p className="text-sm text-slate-500 truncate">{[w.kind, w.month].filter(Boolean).join(" · ")}{to ? ` · send to ${to.name}` : ""}</p>
                                    </div>
                                    <span className="hidden sm:inline-flex items-center gap-1 text-xs text-slate-500"><Clock className="h-3.5 w-3.5" />Asked {shortDate(w.at)}</span>
                                </div>
                            );
                        })}
                    </div>
                </section>
            )}

            {sent.length > 0 && (
                <section>
                    <button onClick={() => setShowSent(!showSent)} className="flex items-center gap-2 font-bold text-slate-900">
                        <ChevronRight className={cn("h-4 w-4 transition-transform", showSent && "rotate-90")} />Sent ({sent.length})
                    </button>
                    {showSent && (
                        <div className="mt-3 rounded-2xl border border-slate-200 bg-white divide-y divide-slate-100">
                            {sent.map(t => (
                                <div key={t.kind + t.ref_id} className="flex items-center gap-4 p-4">
                                    <CheckCircle2 className="h-5 w-5 text-emerald-600 shrink-0" />
                                    <div className="min-w-0 flex-1">
                                        <p className="font-semibold text-slate-900 truncate">{t.sets} sets to {t.distributor ?? "—"}</p>
                                        <p className="text-sm text-slate-500 truncate">For {t.store} · sent {shortDate(t.done_at)}{t.done_by ? ` by ${t.done_by}` : ""}</p>
                                    </div>
                                    <Button variant="ghost" size="sm" className="text-slate-500" onClick={() => onMark(t, false)}><Undo2 className="h-4 w-4 mr-1" />Undo</Button>
                                </div>
                            ))}
                        </div>
                    )}
                </section>
            )}
        </div>
    );
};

const SetsBox = ({ n, muted }: { n: number; muted?: boolean }) => (
    <div className={cn("shrink-0 w-16 h-16 rounded-xl grid place-items-center text-center", muted ? "bg-slate-100 text-slate-600" : "bg-orange-50 text-orange-600")}>
        <div><p className="text-2xl font-black leading-none tabular-nums">{n}</p><p className="text-[11px] font-semibold mt-1">{n === 1 ? "set" : "sets"}</p></div>
    </div>
);

const SendCard = ({ t, d, onMark }: { t: DepotTask; d?: NetDistributor; onMark: (t: DepotTask, done: boolean) => void }) => (
    <div className="rounded-2xl border border-slate-200 bg-white p-4 sm:p-5 flex flex-col sm:flex-row sm:items-center gap-4">
        <div className="flex items-start gap-4 flex-1 min-w-0">
            <SetsBox n={t.sets} />
            <div className="min-w-0">
                <p className="text-xs font-semibold text-slate-500">Send to</p>
                <p className="text-lg font-bold text-slate-900 leading-snug">{t.distributor ?? "No distributor linked"}</p>
                <p className="text-sm text-slate-600">
                    {d ? place(d.city, d.state) : ""}
                    {d?.phone && <a href={`tel:${d.phone}`} className="inline-flex items-center gap-1 ml-2 text-orange-600 font-semibold"><Phone className="h-3.5 w-3.5" />{d.phone}</a>}
                </p>
                <p className="mt-2 text-sm text-slate-700">
                    For <span className="font-semibold">{t.store}</span>{t.store_code ? ` (${t.store_code})` : ""}{t.city ? `, ${t.city}` : ""}
                </p>
                <p className="text-xs text-slate-500 mt-0.5">{[taskKind(t.kind), taskMonth(t.what)].filter(Boolean).join(" · ")} · approved {shortDate(t.approved_at)}</p>
            </div>
        </div>
        <Button size="lg" className="bg-emerald-600 hover:bg-emerald-700 w-full sm:w-auto" onClick={() => onMark(t, true)}>
            <CheckCircle2 className="h-5 w-5 mr-2" />Mark as sent
        </Button>
    </div>
);

/* ---------- Distributors ---------- */

const Num = ({ v, label }: { v: number; label: string }) => (
    <div className="rounded-xl border border-slate-200 bg-white px-3 py-2">
        <p className="text-lg font-bold tabular-nums text-slate-900">{num(v)}</p>
        <p className="text-xs text-slate-500">{label}</p>
    </div>
);

const SearchBox = ({ q, setQ, placeholder }: { q: string; setQ: (v: string) => void; placeholder: string }) => (
    <div className="relative w-full sm:max-w-sm">
        <Search className="absolute left-3 top-1/2 -translate-y-1/2 h-4 w-4 text-slate-400" />
        <Input value={q} onChange={e => setQ(e.target.value)} placeholder={placeholder} className="pl-9 h-11 bg-white" />
    </div>
);

const has = (q: string, ...v: (string | null | undefined)[]) => !q || v.some(x => String(x ?? "").toLowerCase().includes(q));

const DistributorsTab = ({ data, onStore }: { data: DepotHomeData; onStore: (id: string) => void }) => {
    const [q, setQ] = useState("");
    const [openId, setOpenId] = useState<string | null>(null);
    const open = data.distributors.find(d => d.id === openId);
    if (open) return <DistributorPage d={open} days={data.days} onBack={() => setOpenId(null)} onStore={onStore} />;
    const k = q.trim().toLowerCase();
    const list = [...data.distributors].filter(d => has(k, d.name, d.city, d.state)).sort((a, b) => b.stores.length - a.stores.length);
    return (
        <div className="space-y-4">
            <div className="flex flex-col sm:flex-row sm:items-end justify-between gap-3">
                <div><h1 className="text-xl font-bold text-slate-900">Distributors</h1><p className="text-sm text-slate-500">{data.distributors.length} distributors · {uniqueStores(data.distributors).length} stores · numbers for the last {data.days} days</p></div>
                <SearchBox q={q} setQ={setQ} placeholder="Search distributor or city" />
            </div>
            <div className="grid gap-3 md:grid-cols-2">
                {list.map(d => {
                    const a = addActivity(d.stores);
                    return (
                        <button key={d.id} onClick={() => setOpenId(d.id)} className="text-left rounded-2xl border border-slate-200 bg-white p-4 hover:border-orange-300 hover:shadow-sm transition">
                            <div className="flex items-start justify-between gap-3">
                                <div className="min-w-0"><p className="font-bold text-slate-900 truncate">{d.name}</p><p className="text-sm text-slate-500 truncate">{place(d.city, d.state)}</p></div>
                                <ChevronRight className="h-5 w-5 text-slate-400 shrink-0" />
                            </div>
                            <div className="grid grid-cols-4 gap-2 mt-3">
                                <Num v={d.stores.length} label="Stores" />
                                <Num v={a.warranties} label="Warranties" />
                                <Num v={a.claims} label="Claims" />
                                <Num v={a.buy_more} label="Buy More bills" />
                            </div>
                        </button>
                    );
                })}
            </div>
            {!list.length && <p className="text-sm text-slate-500">No distributor matches.</p>}
        </div>
    );
};

const DistributorPage = ({ d, days, onBack, onStore }: { d: NetDistributor; days: number; onBack: () => void; onStore: (id: string) => void }) => {
    const a = addActivity(d.stores);
    return (
        <div className="space-y-4">
            <button onClick={onBack} className="inline-flex items-center gap-1 text-sm font-semibold text-slate-600 hover:text-slate-900"><ArrowLeft className="h-4 w-4" />All distributors</button>
            <div className="rounded-2xl border border-slate-200 bg-white p-5">
                <h1 className="text-xl font-bold text-slate-900">{d.name}</h1>
                <p className="text-sm text-slate-600">{place(d.city, d.state)}{d.phone && <a href={`tel:${d.phone}`} className="inline-flex items-center gap-1 ml-3 text-orange-600 font-semibold"><Phone className="h-3.5 w-3.5" />{d.phone}</a>}</p>
                <p className="text-xs text-slate-500 mt-4 mb-2">Last {days} days</p>
                <div className="grid grid-cols-2 sm:grid-cols-4 lg:grid-cols-7 gap-2">
                    <Num v={d.stores.length} label="Stores" />
                    {ACTIVITY.map(x => <Num key={x.key} v={a[x.key]} label={x.label} />)}
                </div>
            </div>
            <StoreTable stores={d.stores} onStore={onStore} />
        </div>
    );
};

const Cell = ({ v }: { v: number }) => <td className={cn("px-3 py-3 text-right tabular-nums", v ? "text-slate-900 font-semibold" : "text-slate-300")}>{num(v)}</td>;

const StoreTable = ({ stores, onStore, extra }: { stores: NetStore[]; onStore: (id: string) => void; extra?: (s: NetStore) => React.ReactNode }) => (
    <div className="rounded-2xl border border-slate-200 bg-white overflow-x-auto">
        <table className="w-full text-sm min-w-[640px]">
            <thead><tr className="text-left text-xs text-slate-500 bg-slate-50 border-b border-slate-200">
                <th className="px-4 py-2.5 font-semibold">Store</th>
                {extra && <th className="px-3 py-2.5 font-semibold">Distributor</th>}
                <th className="px-3 py-2.5 font-semibold">ASM</th>
                <th className="px-3 py-2.5 font-semibold text-right">Warranties</th>
                <th className="px-3 py-2.5 font-semibold text-right">Claims</th>
                <th className="px-3 py-2.5 font-semibold text-right">Buy More bills</th>
                <th className="w-8" />
            </tr></thead>
            <tbody className="divide-y divide-slate-100">
                {stores.map(s => (
                    <tr key={s.store_id} onClick={() => onStore(s.store_id)} className="cursor-pointer hover:bg-orange-50/60">
                        <td className="px-4 py-3">
                            <p className="font-semibold text-slate-900">{s.name}{!s.active && <span className="ml-2 text-xs font-normal text-slate-400">Inactive</span>}</p>
                            <p className="text-xs text-slate-500">{[s.code, s.city].filter(Boolean).join(" · ")}</p>
                        </td>
                        {extra && <td className="px-3 py-3 text-slate-700">{extra(s)}</td>}
                        <td className="px-3 py-3 text-slate-700">{s.asm ?? "—"}</td>
                        <Cell v={s.activity.warranties} /><Cell v={s.activity.claims} /><Cell v={s.activity.buy_more} />
                        <td className="pr-3"><ChevronRight className="h-4 w-4 text-slate-300" /></td>
                    </tr>
                ))}
            </tbody>
        </table>
        {!stores.length && <p className="p-4 text-sm text-slate-500">No stores.</p>}
    </div>
);

/* ---------- Stores ---------- */

const StoresTab = ({ data, onStore }: { data: DepotHomeData; onStore: (id: string) => void }) => {
    const [q, setQ] = useState("");
    const under = useMemo(() => {
        const m = new Map<string, string[]>();
        for (const d of data.distributors) for (const s of d.stores) m.set(s.store_id, [...(m.get(s.store_id) ?? []), d.name]);
        return m;
    }, [data.distributors]);
    const k = q.trim().toLowerCase();
    const rows = uniqueStores(data.distributors)
        .filter(s => has(k, s.name, s.code, s.city, s.asm, ...(under.get(s.store_id) ?? [])))
        .sort((a, b) => Number(b.active) - Number(a.active) || a.name.localeCompare(b.name));
    return (
        <div className="space-y-4">
            <div className="flex flex-col sm:flex-row sm:items-end justify-between gap-3">
                <div><h1 className="text-xl font-bold text-slate-900">Stores</h1><p className="text-sm text-slate-500">{rows.length} stores · numbers for the last {data.days} days</p></div>
                <SearchBox q={q} setQ={setQ} placeholder="Search store, code, city or distributor" />
            </div>
            <StoreTable stores={rows} onStore={onStore} extra={s => (under.get(s.store_id) ?? []).join(", ")} />
        </div>
    );
};

/* ---------- One store ---------- */

const StoreSheet = ({ data, storeId, onClose }: { data: DepotHomeData; storeId: string | null; onClose: () => void }) => {
    const links = storeId ? distributorsOf(data.distributors, storeId) : [];
    const s = links[0]?.s;
    const mine = new Set(links.map(l => l.d.name));
    const others = s ? s.also.filter(n => !mine.has(n)) : [];
    const a: Activity | undefined = s?.activity;
    return (
        <Sheet open={Boolean(s)} onOpenChange={o => { if (!o) onClose(); }}>
            <SheetContent className="w-full sm:max-w-md overflow-y-auto">
                {s && a && <>
                    <SheetHeader className="text-left">
                        <SheetTitle className="text-xl">{s.name}</SheetTitle>
                        <p className="text-sm text-slate-500">{[s.code, place(s.city, s.state)].filter(Boolean).join(" · ")}{!s.active && " · Inactive"}</p>
                    </SheetHeader>
                    <div className="mt-6 space-y-6">
                        <div>
                            <p className="text-xs font-semibold text-slate-500 mb-2">Distributors</p>
                            <div className="space-y-2">
                                {links.map(({ d, s: link }) => (
                                    <div key={d.id} className="rounded-xl border border-slate-200 p-3">
                                        <p className="font-semibold text-slate-900">{d.name}</p>
                                        <p className="text-xs text-slate-500">{link.own ? "Its own store" : link.seat_cover ? "Seat covers" : "Other items"}{d.phone ? ` · ${d.phone}` : ""}</p>
                                    </div>
                                ))}
                                {others.map(n => (
                                    <div key={n} className="rounded-xl border border-dashed border-slate-200 p-3">
                                        <p className="font-semibold text-slate-700">{n}</p>
                                        <p className="text-xs text-slate-500">Another depot</p>
                                    </div>
                                ))}
                            </div>
                        </div>
                        <div><p className="text-xs font-semibold text-slate-500 mb-1">ASM</p><p className="text-slate-900">{s.asm ?? "—"}</p></div>
                        <div>
                            <p className="text-xs font-semibold text-slate-500 mb-2">Last {data.days} days</p>
                            <div className="grid grid-cols-2 gap-2">{ACTIVITY.map(x => <Num key={x.key} v={a[x.key]} label={x.label} />)}</div>
                            <p className="text-xs text-slate-400 mt-2">Orders count only those through your distributors.</p>
                        </div>
                    </div>
                </>}
            </SheetContent>
        </Sheet>
    );
};

export default DepotHome;
