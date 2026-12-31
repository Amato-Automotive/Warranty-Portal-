import { useCallback, useEffect, useMemo, useState } from "react";
import { Loader2, Search, ChevronRight, Phone, Plus, Copy, Warehouse, Store, KeyRound, PackageCheck } from "lucide-react";
import type { LucideIcon } from "lucide-react";
import { Button } from "@/components/ui/button";
import { Input } from "@/components/ui/input";
import { Combobox } from "@/components/ui/combobox";
import { Dialog, DialogContent, DialogFooter, DialogHeader, DialogTitle } from "@/components/ui/dialog";
import { Sheet, SheetContent, SheetHeader, SheetTitle } from "@/components/ui/sheet";
import { useToast } from "@/hooks/use-toast";
import api, { getErrorMessage } from "@/lib/api";
import { cn } from "@/lib/utils";
import {
    ACTIVITY, addActivity, addWarranties, num, place, shortDate, taskKind, uniqueStores, type WarrantyCounts,
    type Depot, type DepotTask, type LooseStore, type NetDistributor, type Network,
} from "@/lib/depot";

/**
 * Admin › Network (16 Dec 2026): depot → distributor → store.
 * Depots: which distributor sits under which depot. Stores to fix: stores
 * with no distributor. Depot logins. Sets to send: what depots have sent.
 */

type Tab = "depots" | "fix" | "logins" | "sets";
type Done = { onSaved: (t: string) => void; onFail: (e: unknown) => void };
const has = (q: string, ...v: (string | null | undefined)[]) => !q || v.some(x => String(x ?? "").toLowerCase().includes(q));

export const AdminNetwork = () => {
    const { toast } = useToast();
    const [tab, setTab] = useState<Tab>("depots");
    const [net, setNet] = useState<Network | null>(null);
    const [tasks, setTasks] = useState<DepotTask[] | null>(null);
    const [error, setError] = useState("");

    const load = useCallback(() => {
        api.get("/depot/admin/network").then(r => { setNet(r.data); setError(""); }).catch(e => setError(getErrorMessage(e, "Could not load the network")));
        api.get("/depot/admin/tasks").then(r => setTasks(r.data.tasks)).catch(() => setTasks([]));
    }, []);
    useEffect(load, [load]);

    const done: Done = {
        onSaved: (title: string) => { toast({ title }); load(); },
        onFail: (e: unknown) => toast({ title: "Not saved", description: getErrorMessage(e, "Please try again"), variant: "destructive" }),
    };

    if (error) return <p className="rounded-xl bg-red-50 text-red-700 p-4 text-sm">{error}</p>;
    if (!net) return <div className="flex justify-center py-20"><Loader2 className="h-8 w-8 animate-spin text-slate-400" /></div>;

    const atDepot = (tasks ?? []).filter(t => !t.done).length;
    const logins = net.depots.reduce((n, d) => n + d.logins.length, 0);
    const tabs: { id: Tab; label: string; icon: LucideIcon; count?: number; alert?: boolean }[] = [
        { id: "depots", label: "Depots", icon: Warehouse },
        { id: "fix", label: "Stores without a distributor", icon: Store, count: net.needs_details.length, alert: true },
        { id: "logins", label: "Depot logins", icon: KeyRound, count: logins },
        { id: "sets", label: "Sets to send", icon: PackageCheck, count: atDepot, alert: true },
    ];

    return (
        <div className="space-y-5">
            <div className="flex gap-1 overflow-x-auto border-b border-slate-200">
                {tabs.map(t => (
                    <button key={t.id} onClick={() => setTab(t.id)} aria-current={tab === t.id ? "page" : undefined}
                        className={cn("flex items-center gap-2 px-4 h-11 text-sm font-semibold border-b-[3px] -mb-px whitespace-nowrap",
                            tab === t.id ? "border-orange-500 text-slate-900" : "border-transparent text-slate-500 hover:text-slate-800")}>
                        <t.icon className={cn("h-4 w-4", tab === t.id && "text-orange-500")} />{t.label}
                        {t.count !== undefined && <span className={cn("min-w-5 h-5 px-1.5 rounded-full text-xs font-bold grid place-items-center",
                            t.alert && t.count ? "bg-orange-100 text-orange-700" : "bg-slate-100 text-slate-600")}>{t.count}</span>}
                    </button>
                ))}
            </div>
            {tab === "depots" && <DepotsTab net={net} {...done} />}
            {tab === "fix" && <FixTab net={net} {...done} />}
            {tab === "logins" && <LoginsTab net={net} {...done} />}
            {tab === "sets" && <SetsTab tasks={tasks} />}
        </div>
    );
};

const SearchBox = ({ q, setQ, placeholder }: { q: string; setQ: (v: string) => void; placeholder: string }) => (
    <div className="relative w-full sm:w-80">
        <Search className="absolute left-3 top-1/2 -translate-y-1/2 h-4 w-4 text-slate-400" />
        <Input value={q} onChange={e => setQ(e.target.value)} placeholder={placeholder} className="pl-9 h-10 bg-white" />
    </div>
);

const Num = ({ v, label }: { v: number; label: string }) => (
    <div className="rounded-lg border border-slate-200 bg-white px-3 py-2">
        <p className="text-lg font-bold tabular-nums text-slate-900">{num(v)}</p>
        <p className="text-xs text-slate-500">{label}</p>
    </div>
);

/** Warranties of these stores (30 Dec 2026): all registered, by status, with this month and the network's last days. */
const WarrantyStats = ({ w, days }: { w: WarrantyCounts; days: number }) => {
    const share = (v: number) => (w.total ? `${Math.round((v / w.total) * 1000) / 10}%` : "");
    const parts: { label: string; v: number; tone: string }[] = [
        { label: "Approved", v: w.approved, tone: "text-emerald-700" },
        { label: "Pending (head office)", v: w.pending, tone: "text-amber-700" },
        { label: "Pending (store)", v: w.pending_store, tone: "text-amber-700" },
        { label: "Rejected", v: w.rejected, tone: "text-rose-700" },
    ];
    return (
        <div className="mt-3 rounded-lg border border-slate-200 bg-slate-50/60 p-3">
            <div className="flex flex-wrap items-baseline justify-between gap-2">
                <p className="text-sm text-slate-600"><span className="text-2xl font-bold tabular-nums text-slate-900">{num(w.total)}</span> warranties registered</p>
                <p className="text-xs text-slate-500 tabular-nums">This month {num(w.this_month)} · Last {days} days {num(w.recent)}</p>
            </div>
            {w.total > 0 && (
                <div className="mt-2 flex h-2 overflow-hidden rounded-full bg-slate-200" aria-hidden>
                    <div className="bg-emerald-500" style={{ width: share(w.approved) }} />
                    <div className="bg-amber-400" style={{ width: share(w.pending + w.pending_store) }} />
                    <div className="bg-rose-500" style={{ width: share(w.rejected) }} />
                </div>
            )}
            <div className="mt-2 grid grid-cols-2 gap-x-4 gap-y-1 sm:grid-cols-4">
                {parts.map(p => (
                    <div key={p.label}>
                        <p className={cn("text-base font-bold tabular-nums", p.v ? p.tone : "text-slate-300")}>{num(p.v)}</p>
                        <p className="text-[11px] text-slate-500">{p.label}{p.v ? ` · ${share(p.v)}` : ""}</p>
                    </div>
                ))}
            </div>
        </div>
    );
};

const selectCls = "h-9 rounded-md border border-slate-200 bg-white px-2 text-sm";

/* ---------- Depots ---------- */

const DepotsTab = ({ net, onSaved, onFail }: { net: Network } & Done) => {
    const [q, setQ] = useState("");
    const [openId, setOpenId] = useState<string | null>(null);
    const k = q.trim().toLowerCase();
    const setDepot = async (d: NetDistributor, depot: string) => {
        try {
            await api.put(`/depot/admin/distributors/${d.id}/depot`, { depot_id: depot || null });
            onSaved(depot ? `${d.name} moved to ${net.depots.find(x => x.id === depot)?.name}` : `${d.name} taken out of its depot`);
        } catch (e) { onFail(e); }
    };
    /* Who supplies a store what: one tick per line on the link (16 Dec 2026). */
    const setLine = async (d: NetDistributor, s: NetDistributor["stores"][number], line: { key: string; label: string }, on: boolean) => {
        try {
            await api.put(`/depot/admin/distributors/${d.id}/stores/${s.store_id}/line`, { line: line.key, on });
            onSaved(`${line.label} ${on ? "on" : "off"} for ${s.name} from ${d.name}`);
        } catch (e) { onFail(e); }
    };
    const shown = (d: NetDistributor) => has(k, d.name, d.city, d.state) || d.stores.some(s => has(k, s.name, s.code, s.city));
    const columns = net.depots.map(d => ({ id: d.id as string | null, name: d.name, city: d.city }));
    const none = net.distributors.filter(d => !d.depot_id && shown(d));
    return (
        <div className="space-y-4">
            <div className="flex flex-col sm:flex-row sm:items-center justify-between gap-3">
                <p className="text-sm text-slate-500">Click a distributor to see its stores or change its depot. Numbers are for the last {net.days} days.</p>
                <SearchBox q={q} setQ={setQ} placeholder="Find a distributor or store" />
            </div>
            {none.length > 0 && (
                <section className="rounded-xl border border-amber-300 bg-amber-50">
                    <h2 className="px-4 pt-3 font-bold text-amber-900">Not in a depot yet ({none.length})</h2>
                    <div className="divide-y divide-amber-200">
                        {none.map(d => (
                            <div key={d.id} className="flex flex-wrap items-center gap-3 px-4 py-3">
                                <button onClick={() => setOpenId(d.id)} className="min-w-0 flex-1 text-left">
                                    <p className="font-semibold text-slate-900">{d.name}</p>
                                    <p className="text-xs text-slate-600">{place(d.city, d.state)} · {d.stores.length} {d.stores.length === 1 ? "store" : "stores"}</p>
                                </button>
                                <select aria-label={`Depot for ${d.name}`} className={selectCls} value="" onChange={e => setDepot(d, e.target.value)}>
                                    <option value="">Put in a depot…</option>
                                    {net.depots.map(x => <option key={x.id} value={x.id}>{x.name}</option>)}
                                </select>
                            </div>
                        ))}
                    </div>
                </section>
            )}
            <div className="grid gap-4 lg:grid-cols-2">
                {columns.map(c => {
                    const all = net.distributors.filter(d => (d.depot_id ?? null) === c.id);
                    const list = all.filter(shown).sort((a, b) => b.stores.length - a.stores.length);
                    return (
                        <section key={c.id} className="rounded-xl border border-slate-200 bg-white">
                            <div className="p-4 border-b border-slate-100">
                                <h2 className="text-lg font-bold text-slate-900">{c.name}</h2>
                                {c.city && <p className="text-sm text-slate-500">{c.city}</p>}
                                <div className="grid grid-cols-2 gap-2 mt-3">
                                    <Num v={all.length} label="Distributors" />
                                    <Num v={uniqueStores(all).length} label="Stores" />
                                </div>
                                <WarrantyStats w={addWarranties(uniqueStores(all))} days={net.days} />
                            </div>
                            <div className="divide-y divide-slate-100">
                                {list.map(d => (
                                    <div key={d.id} className="flex items-center gap-2 px-4 py-3 hover:bg-slate-50">
                                        <button onClick={() => setOpenId(d.id)} className="flex-1 min-w-0 text-left flex items-center gap-3">
                                            <div className="min-w-0 flex-1">
                                                <p className="font-semibold text-slate-900 truncate">{d.name}</p>
                                                <p className="text-xs text-slate-500 truncate">{place(d.city, d.state)}</p>
                                            </div>
                                            <span className="text-sm text-slate-600 tabular-nums whitespace-nowrap">{d.stores.length} {d.stores.length === 1 ? "store" : "stores"}</span>
                                            <ChevronRight className="h-4 w-4 text-slate-300" />
                                        </button>
                                    </div>
                                ))}
                                {!list.length && <p className="px-4 py-3 text-sm text-slate-400">{all.length ? "No match" : "No distributors yet"}</p>}
                            </div>
                        </section>
                    );
                })}
            </div>
            <DistributorSheet net={net} d={net.distributors.find(d => d.id === openId)} onClose={() => setOpenId(null)} onDepot={setDepot} onLine={setLine} />
        </div>
    );
};

type LineSet = (d: NetDistributor, s: NetDistributor["stores"][number], line: { key: string; label: string }, on: boolean) => void;
const DistributorSheet = ({ net, d, onClose, onDepot, onLine }: { net: Network; d?: NetDistributor; onClose: () => void; onDepot: (d: NetDistributor, depot: string) => void; onLine: LineSet }) => {
    const lines = net.lines ?? [{ key: "seat-cover", label: "Seat covers" }];
    const a = d ? addActivity(d.stores) : null;
    return (
        <Sheet open={Boolean(d)} onOpenChange={o => { if (!o) onClose(); }}>
            <SheetContent className="w-full sm:max-w-2xl overflow-y-auto">
                {d && a && <>
                    <SheetHeader className="text-left">
                        <SheetTitle className="text-xl">{d.name}</SheetTitle>
                        <p className="text-sm text-slate-500">
                            {place(d.city, d.state)}
                            {d.phone && <span className="inline-flex items-center gap-1 ml-3"><Phone className="h-3.5 w-3.5" />{d.phone}</span>}
                            {!d.login && <span className="ml-3 text-amber-700">No portal login</span>}
                        </p>
                    </SheetHeader>
                    <div className="mt-5 flex items-center gap-3">
                        <label htmlFor="dist-depot" className="text-sm font-semibold text-slate-700">Depot</label>
                        <select id="dist-depot" className={selectCls} value={d.depot_id ?? ""} onChange={e => onDepot(d, e.target.value)}>
                            <option value="">No depot</option>
                            {net.depots.map(x => <option key={x.id} value={x.id}>{x.name}</option>)}
                        </select>
                    </div>
                    <WarrantyStats w={addWarranties(d.stores)} days={net.days} />
                    <p className="text-xs text-slate-500 mt-5 mb-2">Last {net.days} days</p>
                    <div className="grid grid-cols-3 sm:grid-cols-4 gap-2">
                        <Num v={d.stores.length} label="Stores" />
                        {ACTIVITY.map(x => <Num key={x.key} v={a[x.key]} label={x.label} />)}
                    </div>
                    <h3 className="font-semibold text-slate-900 mt-6 mb-2">Stores</h3>
                    <div className="rounded-lg border border-slate-200 overflow-x-auto">
                        <table className="w-full text-sm">
                            <thead><tr className="text-left text-xs text-slate-500 bg-slate-50 border-b">
                                <th className="px-3 py-2 font-semibold">Store</th><th className="px-3 py-2 font-semibold">Supplies</th><th className="px-3 py-2 font-semibold">ASM</th>
                                <th className="px-3 py-2 font-semibold text-right">Warranties (all)</th><th className="px-3 py-2 font-semibold text-right">Pending</th><th className="px-3 py-2 font-semibold text-right">Claims, {net.days} days</th>
                            </tr></thead>
                            <tbody className="divide-y divide-slate-100">
                                {d.stores.map(s => (
                                    <tr key={s.store_id} className="align-top">
                                        <td className="px-3 py-2">
                                            <p className="font-medium text-slate-900">{s.name}{!s.active && <span className="ml-2 text-xs font-normal text-slate-400">Inactive</span>}</p>
                                            <p className="text-xs text-slate-500">
                                                {[s.code ?? "No code", s.city].filter(Boolean).join(" · ")}
                                                {s.own && " · its own store"}
                                                {s.also.length > 0 && ` · also ${s.also.join(", ")}`}
                                            </p>
                                        </td>
                                        <td className="px-3 py-2">
                                            {s.own ? <span className="text-xs text-slate-400">—</span> : (
                                                <div className="flex flex-wrap gap-1">
                                                    {lines.map(l => {
                                                        const on = l.key === "seat-cover" ? s.seat_cover : (s.lines ?? []).includes(l.key);
                                                        return (
                                                            <button key={l.key} type="button" aria-pressed={on} onClick={() => onLine(d, s, l, !on)}
                                                                title={on ? `${d.name} supplies ${l.label} to ${s.name}. Tap to turn off.` : `Tap if ${d.name} supplies ${l.label} to ${s.name}`}
                                                                className={cn("rounded-full border px-2 py-0.5 text-[11px] font-semibold whitespace-nowrap",
                                                                    on ? "border-emerald-300 bg-emerald-50 text-emerald-700" : "border-slate-200 text-slate-400 hover:border-slate-300")}>
                                                                {on ? "✓ " : ""}{l.label}
                                                            </button>
                                                        );
                                                    })}
                                                </div>
                                            )}
                                        </td>
                                        <td className="px-3 py-2">{s.asm ?? <span className="text-amber-700 font-medium">No ASM</span>}</td>
                                        <td className={cn("px-3 py-2 text-right tabular-nums", !s.warranty?.total && "text-slate-300")}>{num(s.warranty?.total ?? 0)}</td>
                                        <td className={cn("px-3 py-2 text-right tabular-nums", (s.warranty?.pending ?? 0) + (s.warranty?.pending_store ?? 0) ? "text-amber-700" : "text-slate-300")}>{num((s.warranty?.pending ?? 0) + (s.warranty?.pending_store ?? 0))}</td>
                                        <td className={cn("px-3 py-2 text-right tabular-nums", !s.activity.claims && "text-slate-300")}>{num(s.activity.claims)}</td>
                                    </tr>
                                ))}
                            </tbody>
                        </table>
                        {!d.stores.length && <p className="p-3 text-sm text-slate-400">No stores linked.</p>}
                    </div>
                </>}
            </SheetContent>
        </Sheet>
    );
};

/* ---------- Stores without a distributor ---------- */

const FixTab = ({ net, onSaved, onFail }: { net: Network } & Done) => {
    const [q, setQ] = useState("");
    const [editing, setEditing] = useState<LooseStore | null>(null);
    const k = q.trim().toLowerCase();
    const rows = net.needs_details.filter(s => has(k, s.name, s.code, s.city, s.state))
        .sort((a, b) => Number(b.active) - Number(a.active) || b.activity.warranties - a.activity.warranties || a.name.localeCompare(b.name));
    if (!net.needs_details.length) return <p className="rounded-xl border bg-white p-8 text-center text-slate-600">Every store has a distributor.</p>;
    return (
        <div className="space-y-4">
            <div className="flex flex-col sm:flex-row sm:items-center justify-between gap-3">
                <p className="text-sm text-slate-500">These stores are not under any distributor, so no depot sees them. Busiest first.</p>
                <SearchBox q={q} setQ={setQ} placeholder="Find a store" />
            </div>
            <div className="rounded-xl border border-slate-200 bg-white overflow-x-auto">
                <table className="w-full text-sm min-w-[680px]">
                    <thead><tr className="text-left text-xs text-slate-500 bg-slate-50 border-b">
                        <th className="px-4 py-2.5 font-semibold">Store</th>
                        <th className="px-3 py-2.5 font-semibold">Missing</th>
                        <th className="px-3 py-2.5 font-semibold text-right">Warranties, {net.days} days</th>
                        <th className="px-4 py-2.5" />
                    </tr></thead>
                    <tbody className="divide-y divide-slate-100">
                        {rows.map(s => (
                            <tr key={s.store_id} className={cn(!s.active && "text-slate-400")}>
                                <td className="px-4 py-3">
                                    <p className={cn("font-semibold", s.active ? "text-slate-900" : "text-slate-400")}>{s.name}{!s.active && <span className="ml-2 text-xs font-normal">Inactive</span>}</p>
                                    <p className="text-xs text-slate-500">{[s.code, place(s.city, s.state)].filter(Boolean).join(" · ")}</p>
                                </td>
                                <td className="px-3 py-3">
                                    <div className="flex flex-wrap gap-1">
                                        <Chip>Distributor</Chip>
                                        {!s.code && <Chip>Store code</Chip>}
                                        {!s.asm_id && <Chip>ASM</Chip>}
                                    </div>
                                </td>
                                <td className={cn("px-3 py-3 text-right tabular-nums", s.activity.warranties ? "font-semibold text-slate-900" : "text-slate-300")}>{num(s.activity.warranties)}</td>
                                <td className="px-4 py-3 text-right"><Button size="sm" onClick={() => setEditing(s)}>Fill in</Button></td>
                            </tr>
                        ))}
                    </tbody>
                </table>
                {!rows.length && <p className="p-4 text-sm text-slate-400">No store matches.</p>}
            </div>
            {editing && <FixDialog s={editing} net={net} onClose={() => setEditing(null)} onSaved={t => { setEditing(null); onSaved(t); }} onFail={onFail} />}
        </div>
    );
};

const Chip = ({ children }: { children: React.ReactNode }) => <span className="rounded-full bg-amber-50 border border-amber-200 px-2 py-0.5 text-xs font-medium text-amber-800">{children}</span>;

const Field = ({ label, children, hint }: { label: string; children: React.ReactNode; hint?: string }) => (
    <div className="space-y-1.5">
        <p className="text-sm font-semibold text-slate-700">{label}</p>
        {children}
        {hint && <p className="text-xs text-slate-500">{hint}</p>}
    </div>
);

const FixDialog = ({ s, net, onClose, onSaved, onFail }: { s: LooseStore; net: Network; onClose: () => void } & Done) => {
    const [code, setCode] = useState(s.code ?? "");
    const [asm, setAsm] = useState(s.asm_id ?? "");
    const [seat, setSeat] = useState("");
    const [other, setOther] = useState("");
    const [busy, setBusy] = useState(false);
    const dists = useMemo(() => [...net.distributors].sort((a, b) => a.name.localeCompare(b.name)).map(d => ({ value: d.id, label: `${d.name}${d.city ? ` · ${d.city}` : ""}` })), [net.distributors]);
    const depotOf = (id: string) => {
        const d = net.distributors.find(x => x.id === id);
        return d ? (net.depots.find(x => x.id === d.depot_id)?.name ?? "This distributor has no depot yet") : "";
    };
    const save = async () => {
        setBusy(true);
        try {
            await api.put(`/depot/admin/stores/${s.store_id}`, { code, asm_id: asm, seat_cover_distributor_id: seat, other_distributor_id: other });
            onSaved(`${s.name} saved`);
        } catch (e) { onFail(e); } finally { setBusy(false); }
    };
    return (
        <Dialog open onOpenChange={o => { if (!o) onClose(); }}>
            <DialogContent className="sm:max-w-lg">
                <DialogHeader>
                    <DialogTitle>{s.name}</DialogTitle>
                    <p className="text-sm text-slate-500">{[place(s.city, s.state), s.pincode].filter(Boolean).join(" ")}{s.phone ? ` · ${s.phone}` : ""}</p>
                </DialogHeader>
                <div className="space-y-4">
                    <Field label="Seat cover distributor" hint={seat ? `Depot: ${depotOf(seat)}` : undefined}>
                        <Combobox options={dists} value={seat} onChange={setSeat} placeholder="Choose distributor" searchPlaceholder="Search distributor" />
                    </Field>
                    <Field label="Other items distributor (if different)">
                        <Combobox options={[{ value: "", label: "None" }, ...dists.filter(d => d.value !== seat)]} value={other} onChange={setOther} placeholder="None" searchPlaceholder="Search distributor" />
                    </Field>
                    <div className="grid grid-cols-2 gap-3">
                        <Field label="Store code">
                            <Input value={code} onChange={e => setCode(e.target.value.toUpperCase().replace(/\s/g, ""))} placeholder="e.g. FAB123" />
                        </Field>
                        <Field label="ASM">
                            <Combobox options={net.asms.map(a => ({ value: a.id, label: a.name }))} value={asm} onChange={setAsm} placeholder="Choose ASM" searchPlaceholder="Search ASM" />
                        </Field>
                    </div>
                </div>
                <DialogFooter>
                    <Button variant="outline" onClick={onClose}>Cancel</Button>
                    <Button onClick={save} disabled={busy || (!code && !asm && !seat && !other) || (Boolean(other) && !seat)}>
                        {busy && <Loader2 className="h-4 w-4 mr-2 animate-spin" />}Save
                    </Button>
                </DialogFooter>
            </DialogContent>
        </Dialog>
    );
};

/* ---------- Depot logins ---------- */

const LoginsTab = ({ net, onSaved, onFail }: { net: Network } & Done) => {
    const [adding, setAdding] = useState<Depot | null>(null);
    const { toast } = useToast();
    const link = `${window.location.origin}/depot/login`;
    const toggle = async (id: string, active: boolean) => {
        try { await api.put(`/depot/admin/logins/${id}`, { active }); onSaved(active ? "Login turned on" : "Login turned off"); } catch (e) { onFail(e); }
    };
    return (
        <div className="space-y-4">
            <div className="flex flex-wrap items-center gap-2 text-sm text-slate-600">
                Depot staff sign in at <code className="rounded bg-slate-100 px-2 py-1 text-slate-900">{link}</code>
                <Button variant="ghost" size="sm" onClick={() => { navigator.clipboard?.writeText(link); toast({ title: "Link copied" }); }}><Copy className="h-4 w-4 mr-1" />Copy</Button>
            </div>
            <div className="grid gap-4 lg:grid-cols-2">
                {net.depots.map(d => (
                    <section key={d.id} className="rounded-xl border border-slate-200 bg-white">
                        <div className="flex items-center justify-between gap-3 p-4 border-b border-slate-100">
                            <div><h2 className="text-lg font-bold text-slate-900">{d.name}</h2>{d.city && <p className="text-sm text-slate-500">{d.city}</p>}</div>
                            <Button size="sm" onClick={() => setAdding(d)}><Plus className="h-4 w-4 mr-1" />Add login</Button>
                        </div>
                        {d.logins.length ? (
                            <div className="divide-y divide-slate-100">
                                {d.logins.map(l => (
                                    <div key={l.id} className="flex items-center gap-3 px-4 py-3">
                                        <div className="min-w-0 flex-1">
                                            <p className={cn("font-semibold", l.active ? "text-slate-900" : "text-slate-400")}>{l.name}</p>
                                            <p className="text-xs text-slate-500 truncate">{l.phone} · {l.email}</p>
                                        </div>
                                        <span className={cn("text-xs font-semibold rounded-full px-2 py-0.5", l.active ? "bg-emerald-50 text-emerald-700" : "bg-slate-100 text-slate-500")}>{l.active ? "Active" : "Off"}</span>
                                        <Button size="sm" variant="outline" onClick={() => toggle(l.id, !l.active)}>{l.active ? "Turn off" : "Turn on"}</Button>
                                    </div>
                                ))}
                            </div>
                        ) : <p className="px-4 py-6 text-sm text-slate-400 text-center">No logins yet</p>}
                    </section>
                ))}
            </div>
            {adding && <AddLoginDialog d={adding} onClose={() => setAdding(null)} onSaved={t => { setAdding(null); onSaved(t); }} onFail={onFail} />}
        </div>
    );
};

const AddLoginDialog = ({ d, onClose, onSaved, onFail }: { d: Depot; onClose: () => void } & Done) => {
    const [f, setF] = useState({ name: "", phone: "", email: "" });
    const [busy, setBusy] = useState(false);
    const add = async () => {
        setBusy(true);
        try { await api.post(`/depot/admin/depots/${d.id}/logins`, f); onSaved(`Login added for ${d.name}`); } catch (e) { onFail(e); } finally { setBusy(false); }
    };
    return (
        <Dialog open onOpenChange={o => { if (!o) onClose(); }}>
            <DialogContent className="sm:max-w-md">
                <DialogHeader><DialogTitle>Add a login for {d.name}</DialogTitle></DialogHeader>
                <div className="space-y-4">
                    <Field label="Name"><Input value={f.name} onChange={e => setF({ ...f, name: e.target.value })} /></Field>
                    <Field label="Mobile number" hint="The sign-in code is sent to this number on WhatsApp.">
                        <Input inputMode="tel" value={f.phone} onChange={e => setF({ ...f, phone: e.target.value.replace(/\D/g, "").slice(0, 10) })} placeholder="10 digits" />
                    </Field>
                    <Field label="Email"><Input type="email" value={f.email} onChange={e => setF({ ...f, email: e.target.value.trim() })} /></Field>
                </div>
                <DialogFooter>
                    <Button variant="outline" onClick={onClose}>Cancel</Button>
                    <Button onClick={add} disabled={busy || !f.name.trim() || f.phone.length !== 10 || !f.email.includes("@")}>{busy && <Loader2 className="h-4 w-4 mr-2 animate-spin" />}Add login</Button>
                </DialogFooter>
            </DialogContent>
        </Dialog>
    );
};

/* ---------- Sets to send ---------- */

const SetsTab = ({ tasks }: { tasks: DepotTask[] | null }) => {
    const [show, setShow] = useState<"open" | "sent">("open");
    if (!tasks) return <div className="flex justify-center py-10"><Loader2 className="h-6 w-6 animate-spin text-slate-400" /></div>;
    const open = tasks.filter(t => !t.done), sent = tasks.filter(t => t.done);
    const rows = show === "open" ? open : sent;
    return (
        <div className="space-y-4">
            <p className="text-sm text-slate-500">When a Sell More reward or Buy More free sets are approved, the sets go to the store's seat cover distributor's depot. The depot marks them sent.</p>
            <div className="inline-flex rounded-lg bg-slate-100 p-1">
                {([["open", `At the depot (${open.length})`], ["sent", `Sent (${sent.length})`]] as const).map(([id, label]) => (
                    <button key={id} onClick={() => setShow(id)} className={cn("px-4 h-9 rounded-md text-sm font-semibold", show === id ? "bg-white shadow-sm text-slate-900" : "text-slate-500")}>{label}</button>
                ))}
            </div>
            {rows.length ? (
                <div className="rounded-xl border border-slate-200 bg-white overflow-x-auto">
                    <table className="w-full text-sm min-w-[760px]">
                        <thead><tr className="text-left text-xs text-slate-500 bg-slate-50 border-b">
                            <th className="px-4 py-2.5 font-semibold">Store</th><th className="px-3 py-2.5 font-semibold text-right">Sets</th>
                            <th className="px-3 py-2.5 font-semibold">Send to</th><th className="px-3 py-2.5 font-semibold">Depot</th>
                            <th className="px-3 py-2.5 font-semibold">Approved</th><th className="px-4 py-2.5 font-semibold">{show === "open" ? "Status" : "Sent"}</th>
                        </tr></thead>
                        <tbody className="divide-y divide-slate-100">
                            {rows.map(t => (
                                <tr key={t.kind + t.ref_id}>
                                    <td className="px-4 py-3"><p className="font-semibold text-slate-900">{t.store}</p><p className="text-xs text-slate-500">{[t.store_code, t.city, taskKind(t.kind)].filter(Boolean).join(" · ")}</p></td>
                                    <td className="px-3 py-3 text-right font-bold tabular-nums">{t.sets}</td>
                                    <td className="px-3 py-3">{t.distributor ?? <Chip>No seat cover distributor</Chip>}</td>
                                    <td className="px-3 py-3">{t.depot ?? <Chip>No depot</Chip>}</td>
                                    <td className="px-3 py-3 whitespace-nowrap">{shortDate(t.approved_at)}</td>
                                    <td className="px-4 py-3">{t.done
                                        ? <span className="text-emerald-700">{shortDate(t.done_at)}{t.done_by ? ` · ${t.done_by}` : ""}</span>
                                        : <span className="text-amber-700 font-medium">Not sent yet</span>}</td>
                                </tr>
                            ))}
                        </tbody>
                    </table>
                </div>
            ) : <p className="rounded-xl border bg-white p-8 text-center text-slate-500">{show === "open" ? "Nothing waiting at a depot." : "Nothing sent yet."}</p>}
        </div>
    );
};

export default AdminNetwork;
