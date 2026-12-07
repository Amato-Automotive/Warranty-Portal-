import { useEffect, useMemo, useState } from "react";
import api, { getErrorMessage } from "@/lib/api";
import { cn, formatToIST } from "@/lib/utils";
import { useToast } from "@/hooks/use-toast";
import { useAuth } from "@/contexts/AuthContext";
import { Button } from "@/components/ui/button";
import { Input } from "@/components/ui/input";
import { Textarea } from "@/components/ui/textarea";
import { Dialog, DialogContent, DialogDescription, DialogFooter, DialogHeader, DialogTitle } from "@/components/ui/dialog";
import { Loader2, RefreshCw, Search, TrendingUp } from "lucide-react";
import { BRAND_LABEL, type Brand } from "@/lib/posm";

/*
 * Limit raiser (POSM → Limit raiser): head office raises one item's limit for
 * one franchise store, with a reason. Every other store stays on the Item
 * builder's limits. The server (posmLimits.controller, services/posmLimitRaise)
 * holds the rules; the checks here only give the admin an answer as they type.
 */

type Key = "max_request" | "max_month" | "max_year";
type Limits = Record<Key, number | null>;
const KEYS: [Key, string, string][] = [["max_request", "Per request", "request"], ["max_month", "Per month", "month"], ["max_year", "Per year", "year"]];
const STORE_BRAND: Record<string, string> = { AF: "Autoform", AC: "Autocruze", AFAC: "Autoform + Autocruze" };

interface StoreRow { id: string; store_name: string; store_code: string | null; city: string | null; brand: string; raises: number }
interface Raise extends Limits { ends_on: string | null; reason: string; by: string | null; at: string | null }
interface ItemRow { id: string; name: string; brands: Brand[]; raisable: boolean; normal: Limits; limits: Limits; raise: Raise | null; used: { month: number; year: number } }
/** A raise sent for approval (since 7 Dec 2026): the store keeps its normal limit until it is approved. */
interface WaitingRaise { ref: string; status: string; item_id: string; item_name: string; title: string; asked_by: string | null; at: string }
interface StoreView { store: Omit<StoreRow, "raises">; items: ItemRow[]; waiting?: WaitingRaise[]; needs_approval?: boolean }
interface RaiseRow {
    store_id: string; store_name: string; store_code: string | null; item_id: string; item_name: string; item_missing: boolean;
    normal: Limits; raised: Limits; ends_on: string | null; reason: string; by: string | null; at: string;
}

const limitText = (l: Limits) => KEYS.filter(([k]) => l[k] != null).map(([k, , w]) => `${l[k]}/${w}`).join(" · ");
const dateText = (d: string | null) => d ? new Date(`${d}T00:00:00`).toLocaleDateString("en-IN", { day: "numeric", month: "short", year: "numeric" }) : "";
const todayLocal = () => { const d = new Date(); return `${d.getFullYear()}-${String(d.getMonth() + 1).padStart(2, "0")}-${String(d.getDate()).padStart(2, "0")}`; };

/** How many more the store can order now, this month and this year, under these limits. */
function left(l: Limits, used: ItemRow["used"]) {
    const month = l.max_month != null ? Math.max(0, l.max_month - used.month) : null;
    const year = l.max_year != null ? Math.max(0, l.max_year - used.year) : null;
    const all = [month, year, l.max_request].filter((v): v is number => v != null);
    return { month, year, now: all.length ? Math.min(...all) : null };
}

/** The same checks as the server's readRaise, so the admin sees the problem before saving. */
function checkRaise(item: ItemRow, v: Record<Key, string>, reason: string, endsOn: string): { error: string } | { merged: Limits } {
    const merged: Limits = { ...item.normal };
    let changed = false;
    for (const [k, label] of KEYS) {
        const base = item.normal[k];
        if (base == null || v[k] === "") continue;
        const n = Number(v[k]);
        if (!Number.isInteger(n) || n < 1 || n > 100000) return { error: `${label}: enter a whole number from 1 to 1,00,000.` };
        if (n < base) return { error: `${label}: ${n} is lower than the normal ${base}. Lower limits are set in the Item builder.` };
        if (n > base) { merged[k] = n; changed = true; }
    }
    if (!changed) return { error: "Raise at least one limit above the normal value." };
    if (merged.max_request != null && merged.max_month != null && merged.max_request > merged.max_month) return { error: "Per request can't be more than per month." };
    if (merged.max_month != null && merged.max_year != null && merged.max_month > merged.max_year) return { error: "Per month can't be more than per year." };
    if (merged.max_request != null && merged.max_year != null && merged.max_request > merged.max_year) return { error: "Per request can't be more than per year." };
    if (reason.trim().length < 10) return { error: "Write a reason of at least 10 characters." };
    if (endsOn && endsOn < todayLocal()) return { error: "The end date has passed. Pick a later date or leave it blank." };
    return { merged };
}

export function POSMLimitRaiser() {
    const { toast } = useToast();
    const { user, hasPermission } = useAuth();
    const canEdit = Boolean((user as any)?.isSuperAdmin) || hasPermission("posm_limits", "write");

    const [stores, setStores] = useState<StoreRow[] | null>(null);
    const [search, setSearch] = useState("");
    const [storeId, setStoreId] = useState<string | null>(null);
    const [view, setView] = useState<StoreView | null>(null);
    const [loadingStore, setLoadingStore] = useState(false);
    const [reload, setReload] = useState(0);
    const [raises, setRaises] = useState<RaiseRow[] | null>(null);

    // The raise dialog, and the remove dialog
    const [editing, setEditing] = useState<ItemRow | null>(null);
    const [values, setValues] = useState<Record<Key, string>>({ max_request: "", max_month: "", max_year: "" });
    const [reason, setReason] = useState("");
    const [endsOn, setEndsOn] = useState("");
    const [removing, setRemoving] = useState<{ storeId: string; storeName: string; itemId: string; itemName: string; normal: Limits } | null>(null);
    const [removeReason, setRemoveReason] = useState("");
    const [saving, setSaving] = useState(false);

    const loadStores = () => api.get("/posm/admin/limits/stores").then(r => setStores(r.data.data))
        .catch(e => toast({ variant: "destructive", title: "Could not load the stores", description: getErrorMessage(e, "Try again.") }));
    const loadRaises = () => api.get("/posm/admin/limits").then(r => setRaises(r.data.data))
        .catch(e => toast({ variant: "destructive", title: "Could not load the raised limits", description: getErrorMessage(e, "Try again.") }));
    useEffect(() => { loadStores(); loadRaises(); }, []); // eslint-disable-line react-hooks/exhaustive-deps

    useEffect(() => {
        if (!storeId) { setView(null); return; }
        setLoadingStore(true);
        api.get(`/posm/admin/limits/stores/${encodeURIComponent(storeId)}`).then(r => setView(r.data.data))
            .catch(e => toast({ variant: "destructive", title: "Could not load the store", description: getErrorMessage(e, "Try again.") }))
            .finally(() => setLoadingStore(false));
    }, [storeId, reload]); // eslint-disable-line react-hooks/exhaustive-deps

    const shown = useMemo(() => {
        const q = search.trim().toLowerCase();
        const list = stores ?? [];
        return (q ? list.filter(s => [s.store_name, s.store_code, s.city].some(v => (v || "").toLowerCase().includes(q))) : list).slice(0, 60);
    }, [stores, search]);

    /** After a save or removal: the store's items from the answer, and the lists refreshed. */
    const afterChange = (data: StoreView | undefined, message: string) => {
        if (data && data.store.id === storeId) setView(data);
        loadRaises(); loadStores();
        toast({ title: message });
    };

    const openRaise = (it: ItemRow) => {
        setEditing(it);
        setValues(Object.fromEntries(KEYS.map(([k]) => [k, String(it.raise?.[k] ?? it.normal[k] ?? "")])) as Record<Key, string>);
        setReason(it.raise?.reason ?? "");
        setEndsOn(it.raise?.ends_on ?? "");
    };
    const check = editing ? checkRaise(editing, values, reason, endsOn) : null;
    const saveRaise = async () => {
        if (!editing || !view || !check || "error" in check) return;
        setSaving(true);
        try {
            const body = { ...Object.fromEntries(KEYS.map(([k]) => [k, values[k] === "" ? null : Number(values[k])])), reason: reason.trim(), ends_on: endsOn || null };
            const r = await api.put(`/posm/admin/limits/stores/${encodeURIComponent(view.store.id)}/items/${encodeURIComponent(editing.id)}`, body);
            setEditing(null);
            afterChange(r.data.data, r.data.message);
        } catch (e) {
            toast({ variant: "destructive", title: "Could not save the raise", description: getErrorMessage(e, "Try again.") });
        } finally { setSaving(false); }
    };
    const removeRaise = async () => {
        if (!removing || removeReason.trim().length < 10) return;
        setSaving(true);
        try {
            const r = await api.delete(`/posm/admin/limits/stores/${encodeURIComponent(removing.storeId)}/items/${encodeURIComponent(removing.itemId)}`, { data: { reason: removeReason.trim() } });
            setRemoving(null);
            afterChange(r.data.data, r.data.message);
        } catch (e) {
            toast({ variant: "destructive", title: "Could not remove the raise", description: getErrorMessage(e, "Try again.") });
        } finally { setSaving(false); }
    };

    return (
        <div className="space-y-4">
            <div className="flex flex-wrap items-center justify-between gap-3 rounded-2xl border border-orange-50 bg-white p-4">
                <div>
                    <p className="font-black text-slate-800">Limit raiser</p>
                    <p className="text-xs text-slate-500">Raise one item's limit for one franchise store, with a reason. Every other store stays on the Item builder limits.</p>
                </div>
                <Button variant="outline" size="icon" className="rounded-xl border-orange-100" aria-label="Refresh" onClick={() => { loadStores(); loadRaises(); setReload(n => n + 1); }}>
                    <RefreshCw className="h-4 w-4" />
                </Button>
            </div>

            <div className="grid lg:grid-cols-[minmax(0,320px)_minmax(0,1fr)] gap-4 items-start">
                {/* The stores */}
                <div className="rounded-2xl border border-orange-50 bg-white p-3 space-y-2">
                    <div className="relative">
                        <Search className="absolute left-3 top-1/2 -translate-y-1/2 h-4 w-4 text-slate-400" />
                        <Input value={search} onChange={e => setSearch(e.target.value)} placeholder="Search by name, code or city" className="pl-9 rounded-xl" aria-label="Search franchise stores" />
                    </div>
                    {!stores ? <div className="flex justify-center p-8"><Loader2 className="h-6 w-6 animate-spin text-orange-500" /></div> : (
                        <div className="max-h-[460px] overflow-y-auto space-y-1">
                            {shown.map(s => (
                                <button key={s.id} type="button" onClick={() => setStoreId(s.id)}
                                    className={cn("w-full text-left rounded-xl border px-3 py-2 transition-colors", s.id === storeId ? "border-orange-400 bg-orange-50" : "border-transparent hover:bg-slate-50")}>
                                    <span className="flex items-center gap-2 font-semibold text-slate-800 text-sm">
                                        <span className="truncate">{s.store_name}</span>
                                        {s.raises > 0 && <span className="shrink-0 rounded-full bg-blue-50 px-2 py-0.5 text-[10px] font-bold text-blue-700">Raised</span>}
                                    </span>
                                    <span className="block text-xs text-slate-500 truncate">{[s.store_code, s.city, STORE_BRAND[s.brand] ?? s.brand].filter(Boolean).join(" · ")}</span>
                                </button>
                            ))}
                            {!shown.length && <p className="p-6 text-center text-sm text-slate-400">No store matches.</p>}
                        </div>
                    )}
                    <p className="text-[11px] text-slate-400 px-1">Approved franchise stores only. Distributors are not listed.</p>
                </div>

                {/* The store's items */}
                <div className="rounded-2xl border border-orange-50 bg-white p-4 min-w-0">
                    {!storeId ? (
                        <div className="py-16 text-center text-slate-400">
                            <TrendingUp className="h-8 w-8 mx-auto mb-2 text-orange-300" />
                            <p className="font-semibold text-slate-600">Pick a store</p>
                            <p className="text-sm">Its items and their limits show here.</p>
                        </div>
                    ) : loadingStore || !view ? <div className="flex justify-center p-12"><Loader2 className="h-7 w-7 animate-spin text-orange-500" /></div> : (
                        <div className="space-y-3">
                            <div>
                                <p className="font-black text-slate-800">Items {view.store.store_name} can order</p>
                                <p className="text-xs text-slate-500">{[view.store.store_code, STORE_BRAND[view.store.brand] ?? view.store.brand].filter(Boolean).join(" · ")}. Only items switched on in the Item builder for this store's brand.</p>
                            </div>
                            {!view.items.length && <p className="py-8 text-center text-sm text-slate-400">This store can't order any item right now.</p>}
                            {view.items.map(it => {
                                if (!it.raisable) return (
                                    <div key={it.id} className="rounded-xl border border-slate-100 p-3 opacity-70">
                                        <p className="font-semibold text-slate-700">{it.name}</p>
                                        <p className="text-xs text-slate-500">No limit set in the Item builder, so there is nothing to raise.</p>
                                    </div>
                                );
                                const l = left(it.limits, it.used);
                                const full = l.now === 0;
                                const waiting = view.waiting?.find(w => w.item_id === it.id);
                                return (
                                    <div key={it.id} className={cn("rounded-xl border p-3 grid sm:grid-cols-[minmax(0,1fr)_auto] gap-2 items-start", it.raise ? "border-blue-200" : "border-slate-100")}>
                                        <div className="min-w-0 space-y-1">
                                            <p className="flex flex-wrap items-center gap-1.5 font-semibold text-slate-800">
                                                {it.name}
                                                {it.raise && <span className="rounded-full bg-blue-50 px-2 py-0.5 text-[10px] font-bold text-blue-700">Raised</span>}
                                                {waiting && <span className="rounded-full bg-amber-50 px-2 py-0.5 text-[10px] font-bold text-amber-800">Waiting for approval · {waiting.ref}</span>}
                                                {full && <span className="rounded-full bg-red-50 px-2 py-0.5 text-[10px] font-bold text-red-700">Limit reached</span>}
                                                {it.brands.length === 1 && <span className="rounded-full border border-slate-200 px-2 py-0.5 text-[10px] font-bold text-slate-500">{BRAND_LABEL[it.brands[0]]} only</span>}
                                            </p>
                                            <p className="text-xs text-slate-500">
                                                {it.raise ? <>Normal <s>{limitText(it.normal)}</s> · Now <b className="text-blue-700">{limitText(it.limits)}</b></> : <>Normal {limitText(it.normal)}</>}
                                            </p>
                                            <p className="text-xs text-slate-500">Used: {it.used.month} this month · {it.used.year} this year</p>
                                            {it.raise && (
                                                <p className="text-xs rounded-lg bg-blue-50 px-2.5 py-1.5 text-slate-700">
                                                    “{it.raise.reason}” <span className="text-slate-500">· {[it.raise.by, it.raise.at ? formatToIST(it.raise.at) : null, it.raise.ends_on ? `until ${dateText(it.raise.ends_on)}` : null].filter(Boolean).join(" · ")}</span>
                                                </p>
                                            )}
                                            <p className="text-[11px] text-slate-400">
                                                The store sees: {full ? `"${it.name}: none left${l.month === 0 ? " this month" : l.year === 0 ? " this year" : ""}"` : `"you can ask for ${l.now ?? "any"} more"`}
                                            </p>
                                        </div>
                                        {canEdit && !waiting && (
                                            <div className="flex flex-wrap gap-2 sm:justify-end">
                                                {it.raise ? <>
                                                    <Button variant="outline" size="sm" className="rounded-xl" onClick={() => openRaise(it)}>Edit</Button>
                                                    <Button variant="outline" size="sm" className="rounded-xl text-red-600" onClick={() => { setRemoveReason(""); setRemoving({ storeId: view.store.id, storeName: view.store.store_name, itemId: it.id, itemName: it.name, normal: it.normal }); }}>Remove</Button>
                                                </> : <Button size="sm" className="rounded-xl bg-orange-600 hover:bg-orange-700" onClick={() => openRaise(it)}>Raise limit</Button>}
                                            </div>
                                        )}
                                    </div>
                                );
                            })}
                        </div>
                    )}
                </div>
            </div>

            {/* Every raise in force */}
            <div className="rounded-2xl border border-orange-50 bg-white p-4">
                <p className="font-black text-slate-800 mb-2">Raises in force{raises ? ` (${raises.length})` : ""}</p>
                {!raises ? <div className="flex justify-center p-6"><Loader2 className="h-6 w-6 animate-spin text-orange-500" /></div>
                    : !raises.length ? <p className="py-6 text-center text-sm text-slate-400">No store has a raised limit. Every store follows the Item builder.</p> : (
                        <div className="overflow-x-auto">
                            <table className="w-full text-sm">
                                <thead><tr className="text-left text-xs text-slate-500 border-b border-slate-100">
                                    <th className="py-2 pr-3 font-semibold">Store</th><th className="py-2 pr-3 font-semibold">Item</th><th className="py-2 pr-3 font-semibold">Normal</th>
                                    <th className="py-2 pr-3 font-semibold">Raised to</th><th className="py-2 pr-3 font-semibold">Reason</th><th className="py-2 pr-3 font-semibold">Until</th>
                                    <th className="py-2 pr-3 font-semibold">By</th>{canEdit && <th />}
                                </tr></thead>
                                <tbody>
                                    {raises.map(r => (
                                        <tr key={`${r.store_id}|${r.item_id}`} className="border-b border-slate-50 align-top">
                                            <td className="py-2 pr-3"><button type="button" className="font-semibold text-slate-800 hover:underline text-left" onClick={() => setStoreId(r.store_id)}>{r.store_name}</button><span className="block text-xs text-slate-400">{r.store_code}</span></td>
                                            <td className="py-2 pr-3">{r.item_name}{r.item_missing && <span className="block text-xs text-amber-600">No longer in the Item builder</span>}</td>
                                            <td className="py-2 pr-3 whitespace-nowrap text-slate-500">{limitText(r.normal)}</td>
                                            <td className="py-2 pr-3 whitespace-nowrap font-semibold text-blue-700">{limitText(r.raised)}</td>
                                            <td className="py-2 pr-3 min-w-[180px]">{r.reason}</td>
                                            <td className="py-2 pr-3 whitespace-nowrap">{r.ends_on ? dateText(r.ends_on) : "Until removed"}</td>
                                            <td className="py-2 pr-3">{r.by}<span className="block text-xs text-slate-400">{formatToIST(r.at)}</span></td>
                                            {canEdit && <td className="py-2"><Button variant="outline" size="sm" className="rounded-xl text-red-600" onClick={() => { setRemoveReason(""); setRemoving({ storeId: r.store_id, storeName: r.store_name, itemId: r.item_id, itemName: r.item_name, normal: r.normal }); }}>Remove</Button></td>}
                                        </tr>
                                    ))}
                                </tbody>
                            </table>
                        </div>
                    )}
            </div>

            {/* Raise / change */}
            <Dialog open={!!editing} onOpenChange={o => { if (!o) setEditing(null); }}>
                <DialogContent className="max-w-lg">
                    <DialogHeader>
                        <DialogTitle>{editing?.raise ? "Change the raise" : "Raise the limit"}: {editing?.name}</DialogTitle>
                        <DialogDescription>For {view?.store.store_name} only. Leave a limit as it is to keep the normal one.</DialogDescription>
                    </DialogHeader>
                    {editing && (
                        <div className="space-y-4">
                            <div className="grid grid-cols-[minmax(0,1fr)_80px_110px] gap-2 items-center text-sm">
                                <span /><span className="text-xs text-slate-500 text-right">Normal</span><span className="text-xs text-slate-500 text-right">New limit</span>
                                {KEYS.map(([k, label]) => (
                                    <div key={k} className="contents">
                                        <label htmlFor={`raise-${k}`} className="font-semibold text-slate-700">{label}</label>
                                        <span className="text-right text-slate-500">{editing.normal[k] ?? "No limit"}</span>
                                        {editing.normal[k] == null ? <span className="text-right text-xs text-slate-400">Not raisable</span>
                                            : <Input id={`raise-${k}`} type="number" inputMode="numeric" min={1} value={values[k]} className="text-right rounded-xl"
                                                onChange={e => setValues(v => ({ ...v, [k]: e.target.value }))} />}
                                    </div>
                                ))}
                            </div>
                            <div className="space-y-1.5">
                                <label htmlFor="raise-reason" className="text-sm font-semibold text-slate-700">Reason (required)</label>
                                <Textarea id="raise-reason" rows={2} maxLength={500} value={reason} onChange={e => setReason(e.target.value)} placeholder="Why this store needs more, e.g. opening a second display wall" />
                            </div>
                            <div className="space-y-1.5">
                                <label htmlFor="raise-ends" className="text-sm font-semibold text-slate-700">Ends on (optional)</label>
                                <Input id="raise-ends" type="date" min={todayLocal()} value={endsOn} onChange={e => setEndsOn(e.target.value)} className="rounded-xl" />
                                <p className="text-xs text-slate-400">Blank: lasts until someone removes it.</p>
                            </div>
                            {check && ("error" in check
                                ? <p className="rounded-lg bg-red-50 px-3 py-2 text-sm text-red-700">{check.error}</p>
                                : (() => { const l = left(check.merged, editing.used); return <p className="rounded-lg bg-green-50 px-3 py-2 text-sm text-slate-700">{view?.needs_approval === false ? "After this" : "Once approved"}, {view?.store.store_name} can order {l.month != null ? `${l.month} more this month` : "any amount this month"}{l.year != null ? ` and ${l.year} more this year` : ""}.</p>; })())}
                        </div>
                    )}
                    <DialogFooter>
                        <Button variant="outline" onClick={() => setEditing(null)}>Cancel</Button>
                        <Button className="bg-orange-600 hover:bg-orange-700" disabled={saving || !check || "error" in check} onClick={saveRaise}>
                            {saving && <Loader2 className="h-4 w-4 animate-spin mr-1.5" />}{view?.needs_approval === false ? (editing?.raise ? "Save changes" : "Raise limit") : "Send for approval"}
                        </Button>
                    </DialogFooter>
                </DialogContent>
            </Dialog>

            {/* Remove */}
            <Dialog open={!!removing} onOpenChange={o => { if (!o) setRemoving(null); }}>
                <DialogContent className="max-w-md">
                    <DialogHeader>
                        <DialogTitle>Remove the raise: {removing?.itemName}</DialogTitle>
                        <DialogDescription>{removing?.storeName} goes back to the normal limit{removing ? `, ${limitText(removing.normal)}` : ""}. Requests already raised stay as they are.</DialogDescription>
                    </DialogHeader>
                    <div className="space-y-1.5">
                        <label htmlFor="remove-reason" className="text-sm font-semibold text-slate-700">Reason (required)</label>
                        <Textarea id="remove-reason" rows={2} maxLength={500} value={removeReason} onChange={e => setRemoveReason(e.target.value)} placeholder="e.g. Display wall cancelled" />
                        {removeReason.length > 0 && removeReason.trim().length < 10 && <p className="text-xs text-red-600">Write a reason of at least 10 characters.</p>}
                    </div>
                    <DialogFooter>
                        <Button variant="outline" onClick={() => setRemoving(null)}>Cancel</Button>
                        <Button variant="destructive" disabled={saving || removeReason.trim().length < 10} onClick={removeRaise}>
                            {saving && <Loader2 className="h-4 w-4 animate-spin mr-1.5" />}Remove raise
                        </Button>
                    </DialogFooter>
                </DialogContent>
            </Dialog>
        </div>
    );
}
