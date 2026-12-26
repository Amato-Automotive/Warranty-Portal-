import { storeMatches } from "@/lib/storeSearch";
import { DistributorTag } from "@/components/ui/DistributorTag";
import { Fragment, useCallback, useEffect, useMemo, useState } from "react";
import { ChevronDown, ChevronLeft, ChevronRight, Download, ExternalLink, Loader2, Plus, Search, X } from "lucide-react";
import api, { getErrorMessage } from "@/lib/api";
import { useToast } from "@/hooks/use-toast";
import { Button } from "@/components/ui/button";
import { Input } from "@/components/ui/input";
import { Switch } from "@/components/ui/switch";
import { Dialog, DialogContent, DialogDescription, DialogFooter, DialogHeader, DialogTitle } from "@/components/ui/dialog";
import { cn, downloadCSV } from "@/lib/utils";
import { istDay, rangeKeyOf, rangeOf, type RangeKey } from "@/lib/dateRange";
import { SET_KINDS, type Sets } from "@/lib/buyMoreReader";
import { REJECTION_REASONS, rejectionLetter } from "@/lib/rejectionReasons";
import { RejectionNote } from "@/components/fms/RejectionNote";
import { HowCounted, InvoiceForm } from "@/components/fms/BuyMoreView";
import { approvalProblem, pickLimits, setsForPick } from "../../../../../server/src/services/sellMoreEarnMore";
import { focTotals, readyText, buildActivity, freeSets, pickLabel, pickOf, readyAfter, setsLine, shortDay, stampDay, type AdminBuyMore, type AdminBuyMoreDistributor, type AdminBuyMoreInvoice, type AdminBuyMoreStore, type AdminFreeSet, type OfferPick } from "@/lib/sellMore";

/**
 * Option 2, Buy More Get More, for the admin: invoices reviewed one at a time,
 * oldest first, beside what the reader found and what the store said; each
 * store's balance and what it is ready for; and its redeem requests. Approving
 * a request uses the sets, which the admin can change; the rest carry forward.
 */

const label = (k: (typeof SET_KINDS)[number]) => (k === "other" ? "Other" : k[0].toUpperCase() + k.slice(1));
const total = (s: Sets) => SET_KINDS.reduce((n, k) => n + (s[k] || 0), 0);
const clampSet = (v: string) => Math.max(0, Math.min(500, Math.floor(Number(v) || 0)));

/** One file of an invoice: a photo or the PDF itself, with a way to open it full size. */
function Preview({ files }: { files: AdminBuyMoreInvoice["files"] }) {
    const [i, setI] = useState(0);
    const f = files[Math.min(i, files.length - 1)];
    if (!f) return <div className="grid h-96 place-items-center rounded-lg bg-slate-100 text-sm text-slate-500">No file</div>;
    const pdf = /\.pdf($|\?)/i.test(f.url) || /\.pdf$/i.test(f.name);
    return (
        <div className="space-y-2">
            <div className="h-[28rem] overflow-auto rounded-lg border border-slate-200 bg-slate-100">
                {pdf ? <iframe key={f.url} src={`${f.url}#view=FitH`} title={f.name} className="h-full w-full bg-white" />
                    : <img src={f.url} alt={f.name} className="mx-auto w-full object-contain" />}
            </div>
            <div className="flex flex-wrap items-center justify-between gap-2 text-xs text-slate-500">
                <span className="min-w-0 truncate">{f.name}{files.length > 1 ? ` · ${i + 1} of ${files.length}` : ""}</span>
                <span className="flex items-center gap-2">
                    {files.length > 1 && <>
                        <button type="button" className="rounded p-1 hover:text-orange-600 disabled:opacity-30" disabled={i === 0} aria-label="Previous file" onClick={() => setI(n => n - 1)}><ChevronLeft className="h-4 w-4" /></button>
                        <button type="button" className="rounded p-1 hover:text-orange-600 disabled:opacity-30" disabled={i >= files.length - 1} aria-label="Next file" onClick={() => setI(n => n + 1)}><ChevronRight className="h-4 w-4" /></button>
                    </>}
                    <a href={f.url} target="_blank" rel="noreferrer" className="inline-flex items-center gap-1 font-medium text-orange-700 hover:underline">Open <ExternalLink className="h-3 w-3" /></a>
                </span>
            </div>
        </div>
    );
}

/** Which of a distributor's Buy More stores it sees, and whether it may add invoices. Nothing is shown until the admin switches stores on. */
function ManageStores({ schemeId, dist, onClose, onSaved }: { schemeId: string; dist: AdminBuyMoreDistributor; onClose: () => void; onSaved: () => void }) {
    const { toast } = useToast();
    const [rows, setRows] = useState<{ store_id: string; store_name: string; store_code: string | null; city: string | null; shown: boolean; sam: boolean; others: string[] }[] | null>(null);
    const [canAdd, setCanAdd] = useState(true);
    const [saving, setSaving] = useState(false);
    useEffect(() => {
        api.get(`/schemes/admin/${schemeId}/buy-more/distributors/${dist.id}`).then(r => { setRows(r.data.stores); setCanAdd(r.data.can_add); })
            .catch(e => { toast({ title: "Could not load the stores", description: getErrorMessage(e, "Try again"), variant: "destructive" }); onClose(); });
    }, [schemeId, dist.id, toast, onClose]);
    const flip = (id: string, on: boolean) => setRows(rs => (rs ?? []).map(r => (r.store_id === id ? { ...r, shown: on } : r)));
    const all = (on: boolean) => setRows(rs => (rs ?? []).map(r => ({ ...r, shown: on })));
    const save = async () => {
        setSaving(true);
        try {
            await api.put(`/schemes/admin/${schemeId}/buy-more/distributors/${dist.id}`, { store_ids: (rows ?? []).filter(r => r.shown).map(r => r.store_id), can_add: canAdd });
            toast({ title: "Saved" });
            onSaved();
            onClose();
        } catch (e) {
            toast({ title: "Could not save", description: getErrorMessage(e, "Try again"), variant: "destructive" });
        } finally { setSaving(false); }
    };
    const on = (rows ?? []).filter(r => r.shown).length;
    return (
        <Dialog open onOpenChange={v => { if (!v && !saving) onClose(); }}>
            <DialogContent className="max-h-[90vh] max-w-[calc(100%-2rem)] overflow-y-auto rounded-2xl sm:max-w-lg">
                <DialogHeader>
                    <DialogTitle className="text-lg font-black">{dist.name} · stores in the scheme</DialogTitle>
                    <DialogDescription>Only the stores switched on show to this distributor.</DialogDescription>
                </DialogHeader>
                {!rows ? <div className="flex justify-center py-10"><Loader2 className="h-5 w-5 animate-spin text-orange-500" /></div> : (
                    <div className="space-y-4">
                        <label className="flex items-center justify-between gap-3 rounded-xl border border-slate-200 px-3 py-3">
                            <span><span className="block text-sm font-semibold text-slate-900">Let this distributor add invoices</span><span className="block text-xs text-slate-500">When off, it can see its stores but cannot add an invoice</span></span>
                            <Switch checked={canAdd} onCheckedChange={setCanAdd} aria-label="Let this distributor add invoices" />
                        </label>
                        <div className="flex items-center justify-between gap-2">
                            <p className="text-sm font-bold text-slate-800">{rows.length} stores · {on} switched on</p>
                            <span className="flex gap-2"><Button size="sm" variant="outline" onClick={() => all(true)}>Select all</Button><Button size="sm" variant="outline" onClick={() => all(false)}>Clear all</Button></span>
                        </div>
                        <ul className="max-h-80 divide-y divide-slate-100 overflow-y-auto rounded-xl border border-slate-200">
                            {rows.map(r => (
                                <li key={r.store_id} className="flex items-center gap-3 px-3 py-2.5">
                                    <Switch checked={r.shown} onCheckedChange={v => flip(r.store_id, v)} aria-label={`${r.store_name} takes part`} />
                                    <span className="min-w-0 text-sm"><span className="block font-semibold text-slate-900">{r.store_name}</span><span className="block text-xs text-slate-500">{[r.store_code, r.city].filter(Boolean).join(" · ")}</span>
                                        {(!r.sam || r.others.length > 0) && (
                                            <span className="mt-1 flex flex-wrap gap-1">
                                                {!r.sam && <span className="rounded bg-violet-100 px-1.5 py-0.5 text-[11px] font-semibold text-violet-800" title="This distributor does not supply this store's seat covers (admin Network)">Doesn't supply seat covers</span>}
                                                {r.others.length > 0 && <span className="rounded bg-slate-100 px-1.5 py-0.5 text-[11px] font-semibold text-slate-700" title={`Also: ${r.others.join(", ")}`}>{r.others.length + 1} distributors</span>}
                                            </span>
                                        )}
                                    </span>
                                </li>
                            ))}
                            {!rows.length && <li className="px-3 py-8 text-center text-sm text-slate-500">None of this distributor's stores are on Buy More Get More.</li>}
                        </ul>
                    </div>
                )}
                <DialogFooter className="gap-2">
                    <Button variant="outline" disabled={saving} onClick={onClose}>Cancel</Button>
                    <Button className="bg-orange-500 font-bold hover:bg-orange-600" disabled={saving || !rows} onClick={save}>{saving && <Loader2 className="mr-1.5 h-4 w-4 animate-spin" />}Save</Button>
                </DialogFooter>
            </DialogContent>
        </Dialog>
    );
}

/** Distributors ranked by the sets their stores have approved, to compare and to see who has idle stores. */
function DistributorsRanking({ rows, stores, schemeId, onChanged }: { rows: AdminBuyMoreDistributor[]; stores: AdminBuyMoreStore[]; schemeId: string; onChanged: () => void }) {
    const [managing, setManaging] = useState<AdminBuyMoreDistributor | null>(null);
    const [open, setOpen] = useState<string | null>(null);
    const storeById = useMemo(() => new Map(stores.map(s => [s.store_id, s])), [stores]);
    /* A distributor's stores, most approved sets first; those not shown to it last. */
    const storesOf = (r: AdminBuyMoreDistributor) => (r.store_ids ?? [])
        .map(id => ({ s: storeById.get(id), shown: (r.shown_ids ?? []).includes(id) }))
        .filter((x): x is { s: AdminBuyMoreStore; shown: boolean } => Boolean(x.s))
        .sort((a, b) => Number(b.shown) - Number(a.shown) || total(b.s.approved) - total(a.s.approved) || a.s.store_name.localeCompare(b.s.store_name));
    const exportStores = () => downloadCSV(sorted.flatMap(r => storesOf(r).map(({ s, shown }) => ({
        "Distributor": r.name, "Store": s.store_name, "Code": s.store_code ?? "", "City": s.city ?? "", "State": s.state ?? "", "Shown to distributor": shown ? "Yes" : "No",
        ...Object.fromEntries(SET_KINDS.map(k => [`Approved ${k === "other" ? "Any other" : k[0].toUpperCase() + k.slice(1)}`, s.approved[k]])),
        "Approved sets": total(s.approved), "Used sets": total(s.used), "Available sets": s.eligibility.total, "Waiting sets": s.waiting_sets,
        "Ready for": readyText(s.eligibility), "Free sets given": s.rewards,
    }))), "buy_more_distributor_stores.csv");
    const [by, setBy] = useState<"approved_sets" | "waiting_sets" | "ready" | "free_sets">("approved_sets");
    const sorted = useMemo(() => [...rows].sort((a, b) => b[by] - a[by] || a.name.localeCompare(b.name)), [rows, by]);
    const sum = (k: keyof AdminBuyMoreDistributor) => rows.reduce((n, r) => n + (Number(r[k]) || 0), 0);
    const exportRows = () => downloadCSV(sorted.map((r, i) => ({
        "Rank": i + 1, "Distributor": r.name, "City": r.city ?? "", "Stores in scheme": r.stores, "Shown to distributor": r.shown, "Stores with an approved invoice": r.stores_active,
        "Approved sets": r.approved_sets, "Waiting sets": r.waiting_sets, "Available sets": r.available_sets, "Stores ready to redeem": r.ready,
        "Free sets given": r.free_sets, "Invoices added by distributor": r.invoices_added, "Invoices sent by stores": r.invoices_by_stores,
    })), "buy_more_distributors.csv");
    const head = (k: typeof by, text: string) => (
        <th className="px-3 py-2.5 text-right font-semibold"><button type="button" onClick={() => setBy(k)} className={cn("font-semibold", by === k ? "text-orange-700 underline" : "hover:text-slate-800")}>{text}</button></th>
    );
    return (
        <>
            <div className="grid grid-cols-2 gap-px overflow-hidden rounded-xl border border-slate-200 bg-slate-200 sm:grid-cols-4 [&>div]:bg-white [&>div]:px-4 [&>div]:py-3">
                <div><p className="text-xs text-slate-500">Distributors with stores in</p><p className="text-2xl font-bold tabular-nums">{rows.length}</p></div>
                <div><p className="text-xs text-slate-500">Approved sets</p><p className="text-2xl font-bold tabular-nums">{sum("approved_sets")}</p></div>
                <div><p className="text-xs text-slate-500">Invoices added by distributors</p><p className="text-2xl font-bold tabular-nums">{sum("invoices_added")}</p></div>
                <div><p className="text-xs text-slate-500">Free sets given</p><p className="text-2xl font-bold tabular-nums">{sum("free_sets")}</p></div>
            </div>
            <div className="flex flex-wrap justify-end gap-2">
                <Button variant="outline" size="sm" className="h-9" onClick={exportRows} disabled={!rows.length}><Download className="mr-1.5 h-4 w-4" /> Export</Button>
                <Button variant="outline" size="sm" className="h-9" onClick={exportStores} disabled={!rows.length}><Download className="mr-1.5 h-4 w-4" /> Export store-wise</Button>
            </div>
            <div className="overflow-x-auto rounded-xl border border-slate-200 bg-white">
                <table className="w-full min-w-[900px] text-sm">
                    <thead className="bg-slate-50 text-left text-xs text-slate-500">
                        <tr>
                            <th className="w-8 px-2 py-2.5" />
                            <th className="w-10 px-3 py-2.5 font-semibold">#</th>
                            <th className="px-3 py-2.5 font-semibold">Distributor</th>
                            <th className="px-3 py-2.5 text-right font-semibold">Stores in scheme</th>
                            <th className="px-3 py-2.5 text-right font-semibold">Shown to it</th>
                            <th className="px-3 py-2.5 text-right font-semibold">With an approved invoice</th>
                            {head("approved_sets", "Approved sets")}
                            {head("waiting_sets", "Waiting sets")}
                            <th className="px-3 py-2.5 text-right font-semibold">Available</th>
                            {head("ready", "Ready to redeem")}
                            {head("free_sets", "Free given")}
                            <th className="px-3 py-2.5 font-semibold">Invoices added by</th>
                            <th className="px-3 py-2.5" />
                        </tr>
                    </thead>
                    <tbody className="divide-y divide-slate-100">
                        {sorted.map((r, i) => (
                            <Fragment key={r.id}>
                            <tr className={cn("hover:bg-orange-50/40", open === r.id && "bg-orange-50/60")}>
                                <td className="px-2 py-2">
                                    <button type="button" className="rounded p-1 text-slate-400 hover:text-orange-600" aria-expanded={open === r.id} aria-label={`Stores of ${r.name}`} onClick={() => setOpen(o => (o === r.id ? null : r.id))}>
                                        {open === r.id ? <ChevronDown className="h-4 w-4" /> : <ChevronRight className="h-4 w-4" />}
                                    </button>
                                </td>
                                <td className="px-3 py-2 font-bold tabular-nums text-slate-500">{i + 1}</td>
                                <td className="px-3 py-2"><p className="font-semibold text-slate-900">{r.name}</p><DistributorTag alsoFranchise={Boolean(r.also_franchise)} className="mt-0.5 text-[9px]" />{r.city && <p className="text-xs text-slate-500">{r.city}</p>}</td>
                                <td className="px-3 py-2 text-right tabular-nums">{r.stores}</td>
                                <td className={cn("px-3 py-2 text-right tabular-nums", !r.shown && "text-slate-300")}>{r.shown}</td>
                                <td className="px-3 py-2 text-right tabular-nums">{r.stores_active}<span className="text-xs text-slate-400"> / {r.stores}</span></td>
                                <td className="px-3 py-2 text-right font-bold tabular-nums">{r.approved_sets}</td>
                                <td className={cn("px-3 py-2 text-right tabular-nums", r.waiting_sets ? "font-semibold text-amber-700" : "text-slate-300")}>{r.waiting_sets}</td>
                                <td className="px-3 py-2 text-right tabular-nums">{r.available_sets}</td>
                                <td className="px-3 py-2 text-right tabular-nums">{r.ready}</td>
                                <td className="px-3 py-2 text-right font-bold tabular-nums">{r.free_sets}</td>
                                <td className="px-3 py-2 text-xs text-slate-600">Distributor {r.invoices_added} · Stores {r.invoices_by_stores}</td>
                                <td className="px-3 py-2 text-right"><Button size="sm" variant="outline" className="h-8" onClick={() => setManaging(r)}>Manage stores</Button></td>
                            </tr>
                            {open === r.id && (
                                <tr className="bg-slate-50">
                                    <td colSpan={13} className="px-4 py-3">
                                        {r.store_ids ? (
                                            <div className="overflow-x-auto rounded-lg border border-slate-200 bg-white">
                                                <table className="w-full text-sm">
                                                    <thead className="bg-slate-100 text-left text-xs text-slate-600">
                                                        <tr>
                                                            <th className="px-3 py-2 font-semibold">Store</th>
                                                            {SET_KINDS.map(k => <th key={k} className="px-2 py-2 text-right font-semibold">{k === "other" ? "Any other" : k[0].toUpperCase() + k.slice(1)}</th>)}
                                                            <th className="px-3 py-2 text-right font-semibold">Approved</th>
                                                            <th className="px-3 py-2 text-right font-semibold">Used</th>
                                                            <th className="px-3 py-2 text-right font-semibold">Available</th>
                                                            <th className="px-3 py-2 text-right font-semibold">Waiting</th>
                                                            <th className="px-3 py-2 font-semibold">Ready for</th>
                                                            <th className="px-3 py-2 text-right font-semibold">Free given</th>
                                                        </tr>
                                                    </thead>
                                                    <tbody className="divide-y divide-slate-100">
                                                        {storesOf(r).map(({ s, shown }) => (
                                                            <tr key={s.store_id} className={cn(!shown && "text-slate-400")}>
                                                                <td className="px-3 py-2">
                                                                    <p className={cn("font-semibold", shown ? "text-slate-900" : "text-slate-500")}>{s.store_name}</p>
                                                                    <p className="text-xs text-slate-500">{[s.city, s.state].filter(Boolean).join(", ")}{!shown && " · not shown to this distributor"}</p>
                                                                </td>
                                                                {SET_KINDS.map(k => <td key={k} className={cn("px-2 py-2 text-right tabular-nums", !s.approved[k] && "text-slate-300")}>{s.approved[k]}</td>)}
                                                                <td className="px-3 py-2 text-right font-bold tabular-nums">{total(s.approved)}</td>
                                                                <td className="px-3 py-2 text-right tabular-nums">{total(s.used)}</td>
                                                                <td className="px-3 py-2 text-right tabular-nums">{s.eligibility.total}</td>
                                                                <td className={cn("px-3 py-2 text-right tabular-nums", s.waiting_sets ? "font-semibold text-amber-700" : "text-slate-300")}>{s.waiting_sets}</td>
                                                                <td className="px-3 py-2 text-xs">{readyText(s.eligibility) ? <span className="rounded-full bg-emerald-100 px-2 py-0.5 font-bold text-emerald-800">{readyText(s.eligibility)}</span> : <span className="text-slate-400">—</span>}</td>
                                                                <td className="px-3 py-2 text-right tabular-nums">{s.rewards}</td>
                                                            </tr>
                                                        ))}
                                                    </tbody>
                                                </table>
                                            </div>
                                        ) : <p className="text-sm text-slate-500">Refresh the page to see this distributor's stores.</p>}
                                    </td>
                                </tr>
                            )}
                            </Fragment>
                        ))}
                        {!rows.length && <tr><td colSpan={13} className="px-4 py-10 text-center text-sm text-slate-500">No store in the scheme has a distributor yet.</td></tr>}
                    </tbody>
                </table>
            </div>
            {managing && <ManageStores schemeId={schemeId} dist={managing} onClose={() => setManaging(null)} onSaved={onChanged} />}
        </>
    );
}

/**
 * Head office adds an invoice for a store on Option 2: one the store sent on
 * WhatsApp or by email, or one a distributor handed in. The same reader fills
 * in the sets; the admin picks the store, who it came from, and whether it is
 * approved now or goes to the review queue.
 */
/** Head office adds an invoice for a store; `thailand` puts it straight in the Thailand scheme instead of Buy More (7 Dec 2026). */
export function AdminAddInvoice({ schemeId, stores, products, preset, onClose, onDone, thailand = false }: { schemeId: string; stores: AdminBuyMoreStore[]; products: string[]; preset: string | null; onClose: () => void; onDone: () => Promise<unknown>; thailand?: boolean }) {
    const [storeId, setStoreId] = useState<string | null>(preset);
    const [find, setFind] = useState("");
    const [from, setFrom] = useState("");
    const [approve, setApprove] = useState(true);
    const store = stores.find(s => s.store_id === storeId) ?? null;
    const dists = store?.distributor_list ?? [];
    const matches = useMemo(() => {
        const term = find.trim().toLowerCase();
        return stores.filter(s => storeMatches(term, [s.store_name, s.store_code, s.city, s.state]))
            .sort((a, b) => a.store_name.localeCompare(b.store_name)).slice(0, 8);
    }, [stores, find]);
    const pick = (id: string | null) => { setStoreId(id); setFrom(""); setFind(""); };

    const submit = async (form: FormData) => {
        form.append("store_id", storeId!);
        if (from) form.append("distributor_id", from);
        form.append("approve", approve ? "1" : "0");
        await api.post(`/schemes/admin/${schemeId}/${thailand ? "thailand" : "buy-more"}/invoices`, form, { headers: { "Content-Type": "multipart/form-data" } });
        const where = thailand ? " in the Thailand scheme" : "";
        return approve ? `Added and approved for ${store?.store_name}${where}` : `Added${where} to review for ${store?.store_name}`;
    };

    const extra = (
        <div className="space-y-3 rounded-xl border border-slate-200 bg-slate-50/60 p-3">
            <div className="space-y-1.5">
                <span className="block text-sm font-semibold text-slate-800">Store</span>
                {store ? (
                    <div className="flex items-start justify-between gap-2 rounded-lg bg-white px-3 py-2">
                        <span className="min-w-0 text-sm">
                            <span className="block font-semibold text-slate-900">{store.store_name}</span>
                            <span className="block text-xs text-slate-500">{[store.store_code, store.city, store.state].filter(Boolean).join(" · ")}</span>
                            {!thailand && <span className="block text-xs text-slate-600">Available now {store.eligibility.total} · waiting {store.waiting_sets}</span>}
                        </span>
                        <button type="button" className="shrink-0 text-xs font-semibold text-orange-700 hover:underline" onClick={() => pick(null)}>Change</button>
                    </div>
                ) : (
                    <div className="space-y-1">
                        <div className="relative">
                            <Search className="absolute left-2.5 top-3 h-4 w-4 text-slate-400" />
                            <Input value={find} onChange={e => setFind(e.target.value)} placeholder="Search store, code, city or state" className="h-10 bg-white pl-8" aria-label="Search the store" autoFocus />
                        </div>
                        <ul className="max-h-56 divide-y divide-slate-100 overflow-y-auto rounded-lg border border-slate-200 bg-white">
                            {matches.map(s => (
                                <li key={s.store_id}>
                                    <button type="button" onClick={() => pick(s.store_id)} className="w-full px-3 py-2 text-left text-sm hover:bg-orange-50">
                                        <span className="block font-semibold text-slate-900">{s.store_name}</span>
                                        <span className="block text-xs text-slate-500">{[s.store_code, s.city, s.state].filter(Boolean).join(" · ")}</span>
                                    </button>
                                </li>
                            ))}
                            {!matches.length && <li className="px-3 py-4 text-center text-sm text-slate-500">No store on Buy More Get More matches.</li>}
                        </ul>
                    </div>
                )}
            </div>
            {store && (
                <label className="block space-y-1.5">
                    <span className="block text-sm font-semibold text-slate-800">Received from</span>
                    <select value={from} onChange={e => setFrom(e.target.value)} className="h-10 w-full rounded-md border border-slate-300 bg-white px-3 text-sm" aria-label="Received from">
                        <option value="">The store</option>
                        {dists.map(d => <option key={d.id} value={d.id}>Distributor: {d.name}</option>)}
                    </select>
                </label>
            )}
            <label className="flex items-center justify-between gap-3">
                <span><span className="block text-sm font-semibold text-slate-900">Approve now</span><span className="block text-xs text-slate-500">{thailand ? (approve ? "Approved in the Thailand scheme" : "Waits in the Thailand tab to be checked") : approve ? "The sets count straight away" : "It goes to Invoices to review"}</span></span>
                <Switch checked={approve} onCheckedChange={setApprove} aria-label="Approve now" />
            </label>
        </div>
    );

    return (
        <InvoiceForm open schemeId={schemeId} products={products} again={null} onClose={onClose} onDone={onDone} thailand={thailand}
            title={thailand ? (store ? `Add a Thailand scheme invoice for ${store.store_name}` : "Add a Thailand scheme invoice") : store ? `Add an invoice for ${store.store_name}` : "Add an invoice for a store"}
            extra={extra} extraReady={Boolean(store)} submit={submit} sendLabel={approve ? "Add and approve" : "Add to review"} />
    );
}

/** `thai`: a Thailand scheme invoice approved with the Sportz series and any other series sets head office counted. */
export type ThaiSets = { sportz: number; any: number };
export type Review = (inv: AdminBuyMoreInvoice, status: "approved" | "rejected" | "pending", sets: Sets, note: string, thai?: ThaiSets) => Promise<boolean>;
/** Head office corrects an invoice's number and date; the status and sets stay. */
export type EditDetails = (inv: AdminBuyMoreInvoice, invoice_no: string, invoice_date: string) => Promise<boolean>;

/** The invoice number and date, with Change for head office to correct either. */
function InvoiceNoDate({ inv, onEdit, className }: { inv: AdminBuyMoreInvoice; onEdit?: EditDetails; className?: string }) {
    const [editing, setEditing] = useState(false);
    const [no, setNo] = useState(inv.invoice_no);
    const [date, setDate] = useState(String(inv.invoice_date ?? "").slice(0, 10));
    const [busy, setBusy] = useState(false);
    if (!editing) return (
        <span className={className}>
            Invoice <b className="font-semibold text-slate-700">{inv.invoice_no}</b> · dated {shortDay(inv.invoice_date)}
            {onEdit && <button type="button" className="ml-2 font-semibold text-orange-700 underline hover:text-orange-800" onClick={() => { setNo(inv.invoice_no); setDate(String(inv.invoice_date ?? "").slice(0, 10)); setEditing(true); }}>Change</button>}
        </span>
    );
    const save = async () => {
        if (!onEdit) return;
        setBusy(true);
        try { if (await onEdit(inv, no.trim(), date)) setEditing(false); } finally { setBusy(false); }
    };
    return (
        <span className="flex flex-wrap items-end gap-2 rounded-lg border border-orange-200 bg-orange-50/50 p-2">
            <label className="space-y-1"><span className="block text-xs font-semibold text-slate-600">Invoice number</span>
                <Input value={no} onChange={e => setNo(e.target.value)} maxLength={60} className="h-9 w-44 bg-white" aria-label="Invoice number" autoFocus /></label>
            <label className="space-y-1"><span className="block text-xs font-semibold text-slate-600">Invoice date</span>
                <input type="date" value={date} onChange={e => setDate(e.target.value)} className="h-9 rounded-md border border-slate-300 bg-white px-2 text-sm" aria-label="Invoice date" /></label>
            <Button size="sm" className="h-9 bg-orange-500 font-bold hover:bg-orange-600" disabled={busy || !no.trim() || !date} onClick={save}>{busy && <Loader2 className="mr-1.5 h-4 w-4 animate-spin" />}Save</Button>
            <Button size="sm" variant="ghost" className="h-9" disabled={busy} onClick={() => setEditing(false)}>Cancel</Button>
        </span>
    );
}

/** The invoice being reviewed: the file on one side, the sets and the decision on the other. */
/* ---------- sorting and a date range for the invoice lists ---------- */

/* What happened to an invoice, and so which of its dates the range and order use. */
type InvoiceBy = "sent" | "invoice" | "approved" | "rejected" | "reviewed";
type InvoiceView = { newest: boolean; by: InvoiceBy; from: string; to: string };
const INVOICE_VIEW: InvoiceView = { newest: true, by: "sent", from: "", to: "" };
const BY_LABEL: Record<InvoiceBy, string> = { sent: "Sent", approved: "Approved", rejected: "Rejected", reviewed: "Approved or rejected", invoice: "Invoice date" };
const reviewedBy = (by: InvoiceBy) => by === "approved" || by === "rejected" || by === "reviewed";
/** The day of the activity (India's date) or the invoice's own date, as YYYY-MM-DD; "" when it hasn't happened. */
const dayOf = (inv: AdminBuyMoreInvoice, by: InvoiceBy) =>
    by === "invoice" ? String(inv.invoice_date ?? "").slice(0, 10)
        : reviewedBy(by) ? (inv.reviewed_at && inv.status !== "pending" ? istDay(inv.reviewed_at) : "")
            : inv.created_at ? istDay(inv.created_at) : "";
function arrange(list: AdminBuyMoreInvoice[], v: InvoiceView) {
    const at = (inv: AdminBuyMoreInvoice) => (v.by === "invoice" ? `${dayOf(inv, "invoice")} ${inv.created_at}` : reviewedBy(v.by) ? String(inv.reviewed_at ?? inv.created_at) : inv.created_at);
    return list
        .filter(inv => (v.by === "approved" ? inv.status === "approved" : v.by === "rejected" ? inv.status === "rejected" : v.by === "reviewed" ? inv.status !== "pending" : true))
        .filter(inv => { const d = dayOf(inv, v.by); return (!v.from || d >= v.from) && (!v.to || d <= v.to); })
        .sort((a, b) => (v.newest ? at(b).localeCompare(at(a)) : at(a).localeCompare(at(b))));
}

const RANGES: [RangeKey, string][] = [["today", "Today"], ["yesterday", "Yesterday"], ["7d", "Last 7 days"], ["30d", "Last 30 days"], ["month", "This month"], ["last_month", "Last month"]];

function InvoiceViewBar({ v, onChange, shown, total, queue = false }: { v: InvoiceView; onChange: (v: InvoiceView) => void; shown: number; total: number; queue?: boolean }) {
    const ranged = Boolean(v.from || v.to);
    const active = rangeKeyOf(v.from, v.to);
    const field = "h-9 rounded-md border border-slate-300 bg-white px-2 text-sm";
    /* The review queue holds only invoices still waiting, so only their sent and invoice dates apply. */
    const options: InvoiceBy[] = queue ? ["sent", "invoice"] : ["sent", "approved", "rejected", "reviewed", "invoice"];
    return (
        <div className="space-y-2 rounded-xl border border-slate-200 bg-slate-50 p-2.5">
            <div className="flex flex-wrap items-end gap-2">
                <label className="space-y-1"><span className="block text-xs font-semibold text-slate-600">{queue ? "Dates by" : "Activity"}</span>
                    <select value={v.by} onChange={e => onChange({ ...v, by: e.target.value as InvoiceBy })} className={field} aria-label={queue ? "Dates by" : "Activity"}>
                        {options.map(o => <option key={o} value={o}>{o === "invoice" ? "Invoice date" : queue ? "Date sent" : `${BY_LABEL[o]} on`}</option>)}
                    </select></label>
                <label className="space-y-1"><span className="block text-xs font-semibold text-slate-600">From</span>
                    <input type="date" value={v.from} max={v.to || undefined} onChange={e => onChange({ ...v, from: e.target.value })} className={field} aria-label="From date" /></label>
                <label className="space-y-1"><span className="block text-xs font-semibold text-slate-600">To</span>
                    <input type="date" value={v.to} min={v.from || undefined} onChange={e => onChange({ ...v, to: e.target.value })} className={field} aria-label="To date" /></label>
                <label className="space-y-1"><span className="block text-xs font-semibold text-slate-600">Sort</span>
                    <select value={v.newest ? "new" : "old"} onChange={e => onChange({ ...v, newest: e.target.value === "new" })} className={field} aria-label="Sort">
                        <option value="new">Newest first</option><option value="old">Oldest first</option>
                    </select></label>
                {ranged && <Button variant="ghost" size="sm" className="h-9 text-slate-500" onClick={() => onChange({ ...v, from: "", to: "" })}>Clear dates</Button>}
                <span className="ml-auto self-center text-xs text-slate-500">{shown === total ? total : `${shown} of ${total}`} invoice{total === 1 ? "" : "s"}</span>
            </div>
            <div className="flex flex-wrap gap-1.5" role="group" aria-label="Quick dates">
                {RANGES.map(([k, text]) => (
                    <button key={k} type="button" aria-pressed={active === k} onClick={() => onChange({ ...v, ...(active === k ? { from: "", to: "" } : rangeOf(k)) })}
                        className={cn("h-8 rounded-full border px-3 text-xs font-semibold", active === k ? "border-slate-900 bg-slate-900 text-white" : "border-slate-200 bg-white text-slate-600 hover:border-slate-300")}>{text}</button>
                ))}
            </div>
        </div>
    );
}

function ReviewPanel({ inv, store, onReview, onEdit, thailand = false }: { inv: AdminBuyMoreInvoice; store: AdminBuyMoreStore | undefined; onReview: Review; onEdit?: EditDetails; thailand?: boolean }) {
    const [sets, setSets] = useState<Sets>(inv.sets);
    const [thai, setThai] = useState<ThaiSets>(inv.thailand_sets ?? { sportz: 0, any: 0 });
    const [note, setNote] = useState("");
    const [reason, setReason] = useState<string>(""); // "" nothing yet, "0".."3" a standard reason, "other" written by hand
    const [rejecting, setRejecting] = useState(false);
    const [busy, setBusy] = useState(false);
    const rejectNote = reason === "other" ? note.trim() : reason === "" ? "" : rejectionLetter(Number(reason));
    const go = async (status: "approved" | "rejected") => {
        setBusy(true);
        try { await onReview(inv, status, sets, status === "rejected" ? rejectNote : "", thailand ? thai : undefined); } finally { setBusy(false); }
    };
    const changed = inv.read_sets && SET_KINDS.filter(k => inv.read_sets![k] !== inv.sets[k]);
    const who = inv.added_by_admin ? "The admin" : inv.added_by ? "The distributor" : "The store";
    const after = store ? readyAfter(store.available, sets) : null;
    return (
        <div className="grid gap-4 lg:grid-cols-2">
            <Preview files={inv.files} />
            <div className="space-y-3">
                <div>
                    <p className="font-semibold text-slate-900">{inv.store_name}{inv.city ? ` · ${inv.city}` : ""}</p>
                    <div className="text-xs text-slate-500"><InvoiceNoDate key={`${inv.invoice_no}|${inv.invoice_date}`} inv={inv} onEdit={onEdit} />
                        <p>sent {stampDay(inv.created_at)}{inv.added_by_admin ? ` · added by ${inv.added_by_admin} (admin)${inv.added_by ? `, from distributor ${inv.added_by}` : ""}` : inv.added_by ? ` · added by distributor ${inv.added_by}` : ""}</p></div>
                </div>
                {thailand ? (
                    <div className="space-y-2 rounded-xl border border-orange-100 bg-orange-50/40 p-3">
                        <p className="text-sm font-semibold text-slate-800">Count the seat covers on this invoice</p>
                        <ThaiFields inv={inv} value={thai} onChange={setThai} />
                    </div>
                ) : (<>
                {inv.read_sets === null && <p className="rounded-lg bg-amber-50 px-3 py-2 text-sm font-medium text-amber-800">{who} filled these in by hand. The reader didn't read this invoice.</p>}
                {changed && changed.length > 0 && <p className="rounded-lg bg-amber-50 px-3 py-2 text-sm font-medium text-amber-800">{who} changed what the reader found: {changed.map(k => `${label(k)} ${inv.read_sets![k]} to ${inv.sets[k]}`).join(", ")}.</p>}
                <table className="w-full text-sm">
                    <thead className="text-left text-xs text-slate-500">
                        <tr><th className="py-1.5 font-semibold">Kind</th><th className="py-1.5 text-right font-semibold">Reader found</th><th className="py-1.5 text-right font-semibold">Sent as</th><th className="py-1.5 text-right font-semibold">Approve</th></tr>
                    </thead>
                    <tbody className="divide-y divide-slate-100">
                        {SET_KINDS.map(k => (
                            <tr key={k}>
                                <td className="py-1.5 font-medium text-slate-800">{label(k)}</td>
                                <td className="py-1.5 text-right tabular-nums text-slate-500">{inv.read_sets ? inv.read_sets[k] : "—"}</td>
                                <td className="py-1.5 text-right tabular-nums">{inv.sets[k]}</td>
                                <td className="py-1.5 text-right">
                                    <Input type="number" min={0} max={500} value={sets[k] || ""} placeholder="0" className="ml-auto h-8 w-20 text-right" aria-label={`${label(k)} sets to approve`}
                                        onChange={e => setSets(s => ({ ...s, [k]: clampSet(e.target.value) }))} />
                                </td>
                            </tr>
                        ))}
                        <tr><td className="py-1.5 font-bold">Total</td><td /><td className="py-1.5 text-right font-semibold tabular-nums">{total(inv.sets)}</td><td className="py-1.5 text-right font-bold tabular-nums">{total(sets)}</td></tr>
                    </tbody>
                </table>
                </>)}
                {after && !thailand && <p className="text-sm text-slate-600">After approval this store has <b className="tabular-nums">{after.total}</b> available{after.ready ? ` and can redeem ${after.ready}` : ""}.</p>}
                {rejecting ? (
                    <div className="space-y-2">
                        <select value={reason} onChange={e => setReason(e.target.value)} aria-label="Rejection reason" className="h-10 w-full rounded-md border border-slate-300 bg-white px-3 text-sm">
                            <option value="">Choose a reason</option>
                            {REJECTION_REASONS.map((r, i) => <option key={r.label} value={String(i)}>{r.label}</option>)}
                            <option value="other">Other (write your own)</option>
                        </select>
                        {reason === "other" && <Input value={note} onChange={e => setNote(e.target.value)} placeholder="Why it is rejected. The store sees this." className="h-10" aria-label="Your own rejection reason" />}
                        {reason !== "" && reason !== "other" && <RejectionNote note={rejectNote} className="rounded-lg bg-rose-50 px-3 py-2 text-sm text-rose-800" />}
                        <div className="flex gap-2">
                            <Button variant="destructive" disabled={busy || !rejectNote} onClick={() => go("rejected")}>Reject and next</Button>
                            <Button variant="ghost" onClick={() => setRejecting(false)}>Cancel</Button>
                        </div>
                    </div>
                ) : (
                    <div className="flex flex-wrap gap-2">
                        <Button className="bg-emerald-600 font-bold hover:bg-emerald-700" disabled={busy || (thailand ? thai.sportz + thai.any <= 0 : total(sets) <= 0)} onClick={() => go("approved")}>{busy && <Loader2 className="mr-1.5 h-4 w-4 animate-spin" />}Approve and next</Button>
                        <Button variant="outline" className="text-rose-600" disabled={busy} onClick={() => setRejecting(true)}>Reject with reason</Button>
                    </div>
                )}
            </div>
        </div>
    );
}

/**
 * One store's invoices in a large window: waiting ones first (oldest first) to
 * approve or reject beside the file, then the decided ones to look at or undo.
 * Approving moves on to the store's next waiting invoice.
 */
/** The store in the window's heading; a Buy More store also shows its balance (the Thailand tab has none). */
type StoreHead = Pick<AdminBuyMoreStore, "store_name" | "store_code" | "city"> & Partial<AdminBuyMoreStore>;
export function StoreInvoices({ store, invoices, startId, onReview, onEdit, onClose, thailand = false }: { store: StoreHead; invoices: AdminBuyMoreInvoice[]; startId: string | null; onReview: Review; onEdit?: EditDetails; onClose: () => void; thailand?: boolean }) {
    const order = useMemo(() => [
        ...invoices.filter(i => i.status === "pending").sort((a, b) => a.created_at.localeCompare(b.created_at)),
        ...invoices.filter(i => i.status !== "pending").sort((a, b) => b.created_at.localeCompare(a.created_at)),
    ], [invoices]);
    const [curId, setCurId] = useState<string | null>(startId ?? order[0]?.id ?? null);
    const [busy, setBusy] = useState(false);
    const inv = order.find(i => i.id === curId) ?? order[0];
    const at = inv ? order.indexOf(inv) : -1;
    const waiting = order.filter(i => i.status === "pending").length;

    /* After a decision, go to the next waiting invoice; if none is left, stay on this one. */
    const decide: Review = async (i, status, sets, note, thai) => {
        const ok = await onReview(i, status, sets, note, thai);
        if (ok && status !== "pending") {
            const next = order.find(x => x.id !== i.id && x.status === "pending");
            if (next) setCurId(next.id);
        }
        return ok;
    };
    const undo = async () => { if (!inv) return; setBusy(true); try { await onReview(inv, "pending", inv.sets, ""); } finally { setBusy(false); } };

    return (
        <Dialog open onOpenChange={v => { if (!v) onClose(); }}>
            <DialogContent className="max-h-[94vh] max-w-[calc(100%-1.5rem)] overflow-y-auto rounded-2xl lg:max-w-6xl">
                <DialogHeader>
                    <DialogTitle className="pr-8 text-lg font-black">{store.store_name}</DialogTitle>
                    <DialogDescription>
                        {[store.store_code, store.city, store.eligibility ? `available ${store.eligibility.total}` : null].filter(Boolean).join(" · ")} · {waiting ? `${waiting} invoice${waiting === 1 ? "" : "s"} waiting` : "nothing waiting"}
                    </DialogDescription>
                </DialogHeader>
                {!inv ? <p className="py-10 text-center text-sm text-slate-500">No invoices yet.</p> : (
                    <div className="space-y-3">
                        <div className="flex items-center justify-between gap-2 text-sm">
                            <p className="font-semibold text-slate-700">{at + 1} of {order.length} · {inv.status === "pending" ? "waiting" : inv.status}</p>
                            <span className="flex gap-1">
                                <Button variant="outline" size="icon" className="h-8 w-8" disabled={at <= 0} aria-label="Previous invoice" onClick={() => setCurId(order[at - 1].id)}><ChevronLeft className="h-4 w-4" /></Button>
                                <Button variant="outline" size="icon" className="h-8 w-8" disabled={at >= order.length - 1} aria-label="Next invoice" onClick={() => setCurId(order[at + 1].id)}><ChevronRight className="h-4 w-4" /></Button>
                            </span>
                        </div>
                        {inv.status === "pending" ? <ReviewPanel key={inv.id} inv={inv} store={store.available ? store as AdminBuyMoreStore : undefined} onReview={decide} onEdit={onEdit} thailand={thailand} /> : (
                            <div className="grid gap-4 lg:grid-cols-2">
                                <Preview key={inv.id} files={inv.files} />
                                <div className="space-y-3">
                                    <div>
                                        <InvoiceNoDate key={`${inv.id}|${inv.invoice_no}|${inv.invoice_date}`} inv={inv} onEdit={onEdit} className="text-sm text-slate-600" />
                                        <p className="text-xs text-slate-500">sent {stampDay(inv.created_at)}{inv.reviewed_at ? ` · ${inv.status} ${stampDay(inv.reviewed_at)}` : ""}
                                            {inv.added_by_admin ? ` · added by ${inv.added_by_admin} (admin)` : inv.added_by ? ` · added by distributor ${inv.added_by}` : ""}</p>
                                    </div>
                                    <span className={cn("inline-block rounded-full px-2.5 py-0.5 text-xs font-bold", inv.status === "approved" ? "bg-emerald-100 text-emerald-800" : "bg-rose-100 text-rose-800")}>{inv.status === "approved" ? "Approved" : "Rejected"}</span>
                                    {thailand && inv.status === "approved" ? <ThaiCount key={inv.id} inv={inv} onSave={thai => onReview(inv, "approved", inv.sets, "", thai)} /> : thailand ? (
                                        <table className="w-full text-sm"><tbody className="divide-y divide-slate-100">
                                            <tr><td className="py-1.5 font-medium text-slate-800">Sportz series</td><td className="py-1.5 text-right tabular-nums">{inv.thailand_sets ? inv.thailand_sets.sportz : "—"}</td></tr>
                                            <tr><td className="py-1.5 font-medium text-slate-800">Any other series</td><td className="py-1.5 text-right tabular-nums">{inv.thailand_sets ? inv.thailand_sets.any : "—"}</td></tr>
                                            <tr><td className="py-1.5 font-bold">Total</td><td className="py-1.5 text-right font-bold tabular-nums">{inv.thailand_sets ? inv.thailand_sets.sportz + inv.thailand_sets.any : "—"}</td></tr>
                                        </tbody></table>
                                    ) : (
                                    <table className="w-full text-sm">
                                        <thead className="text-left text-xs text-slate-500"><tr><th className="py-1.5 font-semibold">Kind</th><th className="py-1.5 text-right font-semibold">Reader found</th><th className="py-1.5 text-right font-semibold">{inv.status === "approved" ? "Approved" : "Sent as"}</th></tr></thead>
                                        <tbody className="divide-y divide-slate-100">
                                            {SET_KINDS.map(k => (
                                                <tr key={k}><td className="py-1.5 font-medium text-slate-800">{label(k)}</td><td className="py-1.5 text-right tabular-nums text-slate-500">{inv.read_sets ? inv.read_sets[k] : "—"}</td><td className="py-1.5 text-right tabular-nums">{inv.sets[k]}</td></tr>
                                            ))}
                                            <tr><td className="py-1.5 font-bold">Total</td><td /><td className="py-1.5 text-right font-bold tabular-nums">{total(inv.sets)}</td></tr>
                                        </tbody>
                                    </table>
                                    )}
                                    {inv.review_note && <RejectionNote note={inv.review_note} className="rounded-lg bg-rose-50 px-3 py-2 text-sm text-rose-800" />}
                                    <Button variant="outline" disabled={busy} onClick={undo}>{busy && <Loader2 className="mr-1.5 h-4 w-4 animate-spin" />}Undo, move back to waiting</Button>
                                </div>
                            </div>
                        )}
                    </div>
                )}
            </DialogContent>
        </Dialog>
    );
}

/**
 * Sportz series and any other series sets of a Thailand invoice. Each set type
 * on record (the Buy More kinds it was sent with) can be moved into Sportz or
 * Any with one tap; the two totals follow. The boxes can still be typed in.
 */
function ThaiFields({ inv, value, onChange }: { inv: AdminBuyMoreInvoice; value: ThaiSets; onChange: (v: ThaiSets) => void }) {
    type Into = "sportz" | "any";
    const kinds = SET_KINDS.filter(k => (inv.sets[k] || 0) > 0);
    const [into, setInto] = useState<Partial<Record<(typeof SET_KINDS)[number], Into>>>({});
    const n = (v: string) => Math.max(0, Math.min(2000, Math.floor(Number(v) || 0)));
    const pick = (k: (typeof SET_KINDS)[number], to: Into) => {
        const next = { ...into, [k]: to };
        setInto(next);
        const add = (t: Into) => kinds.reduce((sum, kk) => sum + (next[kk] === t ? inv.sets[kk] || 0 : 0), 0);
        onChange({ sportz: add("sportz"), any: add("any") });
    };
    const btn = (on: boolean) => cn("h-8 rounded-md px-2.5 text-xs font-semibold", on ? "bg-orange-500 text-white" : "border border-slate-200 bg-white text-slate-600 hover:border-orange-300");
    return (
        <div className="space-y-2">
            {kinds.length > 0 && (
                <div className="rounded-lg bg-white px-3 py-2">
                    <p className="mb-1 text-xs font-semibold text-slate-500">On record: {total(inv.sets)} sets. Move each into Sportz or Any</p>
                    {kinds.map(k => (
                        <div key={k} className="flex items-center justify-between gap-2 py-1">
                            <span className="text-sm text-slate-700">{label(k)} <b className="tabular-nums">{inv.sets[k]}</b></span>
                            <span className="flex gap-1" role="group" aria-label={`${label(k)} goes into`}>
                                <button type="button" aria-pressed={into[k] === "sportz"} className={btn(into[k] === "sportz")} onClick={() => pick(k, "sportz")}>Sportz</button>
                                <button type="button" aria-pressed={into[k] === "any"} className={btn(into[k] === "any")} onClick={() => pick(k, "any")}>Any</button>
                            </span>
                        </div>
                    ))}
                </div>
            )}
            <label className="flex items-center justify-between gap-3">
                <span className="text-sm text-slate-700">Sportz series</span>
                <Input type="number" min={0} max={2000} value={value.sportz || ""} placeholder="0" className="h-9 w-24 text-right" aria-label="Sportz series"
                    onChange={e => onChange({ ...value, sportz: n(e.target.value) })} />
            </label>
            <label className="flex items-center justify-between gap-3">
                <span className="text-sm text-slate-700">Any other series</span>
                <Input type="number" min={0} max={2000} value={value.any || ""} placeholder="0" className="h-9 w-24 text-right" aria-label="Any other series"
                    onChange={e => onChange({ ...value, any: n(e.target.value) })} />
            </label>
            <p className="text-right text-sm font-bold text-slate-900">Total: <span className="tabular-nums">{value.sportz + value.any}</span></p>
        </div>
    );
}

/** An approved Thailand invoice: head office enters or corrects the Sportz series and any other series sets; it stays approved. */
function ThaiCount({ inv, onSave }: { inv: AdminBuyMoreInvoice; onSave: (thai: ThaiSets) => Promise<boolean> }) {
    const [thai, setThai] = useState<ThaiSets>(inv.thailand_sets ?? { sportz: 0, any: 0 });
    const [busy, setBusy] = useState(false);
    const same = inv.thailand_sets && inv.thailand_sets.sportz === thai.sportz && inv.thailand_sets.any === thai.any;
    return (
        <div className="space-y-2 rounded-xl border border-orange-100 bg-orange-50/40 p-3">
            <p className="text-sm font-semibold text-slate-800">{inv.thailand_sets ? "Seat covers counted" : "Count the seat covers on this invoice"}</p>
            <ThaiFields inv={inv} value={thai} onChange={setThai} />
            <div className="flex items-center justify-end gap-2">
                <Button size="sm" className="bg-orange-500 font-bold hover:bg-orange-600" disabled={busy || same || thai.sportz + thai.any <= 0}
                    onClick={async () => { setBusy(true); try { await onSave(thai); } finally { setBusy(false); } }}>
                    {busy && <Loader2 className="mr-1.5 h-4 w-4 animate-spin" />}Save
                </Button>
            </div>
        </div>
    );
}

function RedeemRow({ c, onSet }: { c: AdminFreeSet; onSet: (c: AdminFreeSet, status: "approved" | "rejected" | "requested", used: Sets, note: string, pick: OfferPick) => Promise<unknown> }) {
    const [used, setUsed] = useState<Sets>(c.used);
    /* The free sets of each offer this request gives, as the store chose; the sets to use follow them. */
    const [pick, setPick] = useState<OfferPick>(c.pick ?? pickOf(c));
    /* The server refuses the same: sets the store does not have, the wrong number, or sets that do not make the 7+1. */
    const problem = approvalProblem(used, c.available, pick);
    const limits = pickLimits(c.available, pick);
    const changePick = (offer: keyof OfferPick, v: string) => {
        const next = { ...pick, [offer]: Math.max(0, Math.min(limits[offer], Math.floor(Number(v) || 0))) };
        setPick(next); setUsed(setsForPick(c.available, next));
    };
    const [note, setNote] = useState("");
    const [rejecting, setRejecting] = useState(false);
    const [busy, setBusy] = useState(false);
    const go = async (status: "approved" | "rejected" | "requested") => { setBusy(true); try { await onSet(c, status, used, note, pick); } finally { setBusy(false); } };
    const left = Object.fromEntries(SET_KINDS.map(k => [k, Math.max(0, c.available[k] - (used[k] || 0))])) as Sets;
    return (
        <li className="space-y-3 px-4 py-4">
            <div className="flex flex-wrap items-start justify-between gap-2">
                <div className="min-w-0 text-sm">
                    <p className="font-semibold text-slate-900">{c.store_name}{c.city ? ` · ${c.city}` : ""}</p>
                    <p className="text-xs text-slate-500">{pickLabel(c.status === "requested" ? pick : c.pick)} · {freeSets(c.status === "requested" ? pick.offer1 + pick.offer2 : c.pick.offer1 + c.pick.offer2)} · asked {stampDay(c.requested_at)}{c.sent_at ? ` · approved ${stampDay(c.sent_at)}` : ""}</p>
                </div>
                <span className={cn("rounded-full px-2.5 py-0.5 text-xs font-bold", c.status === "approved" ? "bg-emerald-100 text-emerald-800" : c.status === "rejected" ? "bg-rose-100 text-rose-800" : "bg-amber-100 text-amber-800")}>
                    {c.status === "approved" ? "Approved" : c.status === "rejected" ? "Rejected" : "Waiting"}
                </span>
            </div>
            {c.status === "requested" ? (
                <>
                    <p className="text-xs text-slate-500">Available: {setsLine(c.available, "Other") || "none"} · makes up to 7+1 × {c.limits.offer2} or 12+1 × {c.limits.offer1}</p>
                    <div className="flex flex-wrap items-end gap-2">
                        {(["offer2", "offer1"] as const).map(o => (
                            <label key={o} className="space-y-1"><span className="block text-xs font-semibold text-slate-700">{o === "offer1" ? "12+1 free" : "7+1 free"}</span>
                                <Input type="number" min={0} max={limits[o]} value={pick[o]} className="h-9 w-20 text-right font-bold" aria-label={`${o === "offer1" ? "12+1" : "7+1"} free sets to give ${c.store_name}`}
                                    onChange={e => changePick(o, e.target.value)} /></label>
                        ))}
                        {SET_KINDS.map(k => (
                            <label key={k} className="space-y-1"><span className="block text-xs text-slate-500">Use {label(k)}</span>
                                <Input type="number" min={0} max={500} value={used[k] || ""} placeholder="0" className="h-9 w-20 text-right" aria-label={`${label(k)} sets to use for ${c.store_name}`}
                                    onChange={e => setUsed(s => ({ ...s, [k]: clampSet(e.target.value) }))} /></label>
                        ))}
                        <p className="pb-2 text-sm font-bold tabular-nums">Total {total(used)}</p>
                    </div>
                    {problem && <p className="text-sm font-semibold text-rose-700">{problem}</p>}
                    <p className="text-sm font-semibold text-slate-800">After approval: {setsLine(left, "Other") || "nothing left"}</p>
                    <div className="flex flex-col gap-2 sm:flex-row">
                        <Input value={note} onChange={e => setNote(e.target.value)} placeholder={rejecting ? "Why it is rejected. The store sees this." : "What was sent"} className="h-9" aria-label={rejecting ? "Rejection reason" : "What was sent"} />
                        {rejecting ? (
                            <>
                                <Button size="sm" variant="destructive" className="h-9" disabled={busy || !note.trim()} onClick={() => go("rejected")}>Reject</Button>
                                <Button size="sm" variant="ghost" className="h-9" onClick={() => setRejecting(false)}>Cancel</Button>
                            </>
                        ) : (
                            <>
                                <Button size="sm" className="h-9 shrink-0 bg-emerald-600 hover:bg-emerald-700" disabled={busy || Boolean(problem)} onClick={() => go("approved")}>Approve {freeSets(pick.offer1 + pick.offer2)}</Button>
                                <Button size="sm" variant="outline" className="h-9 shrink-0 text-rose-600" disabled={busy} onClick={() => setRejecting(true)}>Reject</Button>
                            </>
                        )}
                    </div>
                </>
            ) : (
                <div className="flex flex-wrap items-center justify-between gap-2 text-sm">
                    <span className="text-slate-700">{c.status === "approved" ? `${freeSets(c.pick.offer1 + c.pick.offer2)} · Used: ${setsLine(c.used, "Other")}` : ""}{c.note ? `${c.status === "approved" ? " · " : ""}${c.note}` : ""}</span>
                    <button type="button" className="text-xs text-slate-400 hover:text-orange-600" disabled={busy} onClick={() => go("requested")}>Undo</button>
                </div>
            )}
        </li>
    );
}

/** A store's FOC 2-row Amaze sets, Buy More and Thailand, counted as the store sees them (16 Dec 2026). */
const focOf = (s: AdminBuyMoreStore, claims: AdminFreeSet[]) =>
    focTotals({ eligibility: s.eligibility, rewards: s.rewards, claims: claims.filter(c => c.store_id === s.store_id) }, s.thailand ?? null);

/** The FOC sets line above a store's counting: the same total the store sees. */
function FocLine({ f }: { f: ReturnType<typeof focTotals> }) {
    const part = (name: string, x: ReturnType<typeof focTotals>["buyMore"]) =>
        `${name} ${x.total}${x.total ? ` (${[x.approved && `${x.approved} given`, x.waiting && `${x.waiting} asked`, x.ready && `${x.ready} not asked yet`].filter(Boolean).join(", ")})` : ""}`;
    return (
        <div className="flex flex-wrap items-center gap-x-4 gap-y-1 rounded-lg border border-slate-200 bg-white px-3 py-2 text-sm">
            <span className="font-bold text-slate-900">FOC 2-row Amaze sets: {f.total}</span>
            <span className="text-slate-600">{part("Buy More", f.buyMore)}</span>
            {f.thailand.total > 0 && <span className="text-slate-600">{part("Thailand, given through Buy More", f.thailand)}</span>}
        </div>
    );
}

/** What a store still needs for its closest offer, for the table. */
function ReadyCell({ s }: { s: AdminBuyMoreStore }) {
    const e = s.eligibility;
    const ready = readyText(e);
    if (ready) return <span className="rounded-full bg-emerald-100 px-2 py-0.5 text-xs font-bold text-emerald-800">{ready}</span>;
    return <span className="text-xs text-slate-500">{e.offer1.more} sets to a 12+1</span>;
}

/**
 * Pick one store by typing part of its name (3 letters or more), spelled
 * loosely; the matches show with their invoice counts.
 */
function StorePicker({ stores, counts, value, onChange, listAll = false, placeholder = "Store name (3 letters)", unit = "inv." }: { stores: AdminBuyMoreStore[]; counts: Map<string, number>; value: string | null; onChange: (id: string | null) => void; listAll?: boolean; placeholder?: string; unit?: string }) {
    const [typed, setTyped] = useState("");
    const [open, setOpen] = useState(false);
    const chosen = value ? stores.find(s => s.store_id === value) : null;
    const term = typed.trim();
    /* `listAll`: a short list (stores with waiting invoices) shows in full before anything is typed. */
    const listing = term.length >= 3 || (listAll && !term);
    const matches = listing
        ? stores.filter(s => !term || storeMatches(term, [s.store_name, s.store_code, s.city]))
            .sort((a, b) => (counts.get(b.store_id) ?? 0) - (counts.get(a.store_id) ?? 0) || a.store_name.localeCompare(b.store_name)).slice(0, listAll ? 200 : 8)
        : [];
    if (chosen) return (
        <span className="inline-flex h-9 items-center gap-2 rounded-full border border-orange-300 bg-orange-50 pl-3.5 pr-1 text-sm font-semibold text-orange-900">
            {chosen.store_name}{chosen.city ? <span className="font-normal text-orange-800/80">· {chosen.city}</span> : null}
            <button type="button" onClick={() => { onChange(null); setTyped(""); }} aria-label={`Clear store ${chosen.store_name}`} className="rounded-full p-1.5 text-orange-700 hover:bg-orange-100"><X className="h-3.5 w-3.5" /></button>
        </span>
    );
    return (
        <div className="relative w-72">
            <Search className="absolute left-2.5 top-2.5 h-4 w-4 text-slate-400" />
            <Input value={typed} onChange={e => { setTyped(e.target.value); setOpen(true); }} onFocus={() => setOpen(true)} onBlur={() => setTimeout(() => setOpen(false), 150)}
                onKeyDown={e => { if (e.key === "Enter" && matches[0]) { onChange(matches[0].store_id); setOpen(false); } if (e.key === "Escape") setOpen(false); }}
                placeholder={placeholder} className="h-9 pl-8" aria-label="Store name" aria-expanded={open && listing} aria-controls="store-picker-list" />
            {open && listing && (
                <ul id="store-picker-list" className="absolute left-0 right-0 top-10 z-20 max-h-72 overflow-y-auto rounded-lg border border-slate-200 bg-white py-1 shadow-lg">
                    {matches.length ? matches.map(s => (
                        <li key={s.store_id}>
                            <button type="button" onMouseDown={e => e.preventDefault()} onClick={() => { onChange(s.store_id); setOpen(false); }}
                                className="flex w-full items-center justify-between gap-2 px-3 py-2 text-left text-sm hover:bg-orange-50">
                                <span className="min-w-0"><span className="block truncate font-semibold text-slate-900">{s.store_name}</span><span className="block truncate text-xs text-slate-500">{[s.store_code, s.city, s.state].filter(Boolean).join(" · ")}</span></span>
                                <span className="shrink-0 text-xs tabular-nums text-slate-500">{counts.get(s.store_id) ?? 0} {unit}</span>
                            </button>
                        </li>
                    )) : <li className="px-3 py-2 text-sm text-slate-500">{term ? `No store matches “${term}”.` : "No stores."}</li>}
                </ul>
            )}
        </div>
    );
}

export function BuyMoreTab({ schemeId, refreshKey }: { schemeId: string; refreshKey: number }) {
    const { toast } = useToast();
    const [d, setD] = useState<AdminBuyMore | null>(null);
    const [q, setQ] = useState("");
    const [view, setView] = useState<"review" | "redeem" | "stores" | "distributors" | "history">("review");
    const [at, setAt] = useState(0);
    const [open, setOpen] = useState<string | null>(null);
    /* The admin adding an invoice: null closed, "" for any store, or the store it is for. */
    const [adding, setAdding] = useState<string | null>(null);
    /* One store's invoices open in the review window, at this invoice (null: its oldest waiting one). */
    const [viewing, setViewing] = useState<{ store: string; id: string | null } | null>(null);
    /* Sort and date range, shared by the review queue and All invoices. */
    const [invView, setInvView] = useState<InvoiceView>(INVOICE_VIEW);
    const changeView = (v: InvoiceView) => { setInvView(v); setAt(0); };
    /* All invoices only: status, who added it, and a search. */
    const [hStatus, setHStatus] = useState<"all" | "pending" | "approved" | "rejected">("all");
    const [hAdded, setHAdded] = useState<"all" | "store" | "distributor" | "admin">("all");
    const [hq, setHq] = useState("");
    const [hStore, setHStore] = useState<string | null>(null);
    /* Invoices to review only: one store's waiting invoices, and an invoice number search. */
    const [qStore, setQStore] = useState<string | null>(null);
    const [qq, setQq] = useState("");
    /* The review queue can't use approved/rejected dates; it keeps the sent date then. */
    const queueView: InvoiceView = reviewedBy(invView.by) ? { ...invView, by: "sent" } : invView;

    const load = useCallback(() => api.get(`/schemes/admin/${schemeId}/buy-more`).then(r => setD(r.data))
        .catch(e => toast({ title: "Could not load the invoices", description: getErrorMessage(e, "Try again"), variant: "destructive" })), [schemeId, toast]);
    useEffect(() => { load(); }, [load, refreshKey]);

    const stores = useMemo(() => {
        const term = q.trim().toLowerCase();
        return (d?.stores ?? []).filter(s => storeMatches(term, [s.store_name, s.store_code, s.city, s.state]))
            .sort((a, b) => b.requests - a.requests || b.eligibility.total - a.eligibility.total || a.store_name.localeCompare(b.store_name));
    }, [d, q]);

    if (!d) return <div className="flex justify-center py-16"><Loader2 className="h-6 w-6 animate-spin text-orange-500" /></div>;

    const pending = d.invoices.filter(i => i.status === "pending");
    const qTerm = qq.trim().toLowerCase();
    const queue = arrange(pending, queueView).filter(i => (!qStore || i.store_id === qStore) && (!qTerm || String(i.invoice_no ?? "").toLowerCase().includes(qTerm)));
    const pendingCounts = new Map<string, number>();
    for (const i of pending) pendingCounts.set(i.store_id, (pendingCounts.get(i.store_id) ?? 0) + 1);
    const pendingStores = d.stores.filter(s => pendingCounts.has(s.store_id));
    const addedKind = (i: AdminBuyMoreInvoice) => (i.added_by_admin ? "admin" : i.added_by ? "distributor" : "store");
    const hTerm = hq.trim().toLowerCase();
    const dated = arrange(d.invoices, invView);
    const invoiceCounts = new Map<string, number>();
    for (const i of d.invoices) invoiceCounts.set(i.store_id, (invoiceCounts.get(i.store_id) ?? 0) + 1);
    const history = dated.filter(i => (!hStore || i.store_id === hStore) && (hStatus === "all" || i.status === hStatus) && (hAdded === "all" || addedKind(i) === hAdded)
        && (!hTerm || [i.store_name, i.city, i.invoice_no, i.added_by, i.added_by_admin].some(x => String(x ?? "").toLowerCase().includes(hTerm))));
    const hSets = history.reduce((n, i) => n + total(i.sets), 0);
    const statusCount = (st: typeof hStatus) => dated.filter(i => (!hStore || i.store_id === hStore) && (st === "all" || i.status === st)).length;
    const exportHistory = () => downloadCSV(history.map(i => ({
        "Sent": stampDay(i.created_at), "Store": i.store_name, "City": i.city ?? "", "Invoice": i.invoice_no, "Invoice date": shortDay(i.invoice_date),
        "Added by": i.added_by_admin ? `Admin: ${i.added_by_admin}` : i.added_by ? `Distributor: ${i.added_by}` : "Store",
        ...Object.fromEntries(SET_KINDS.map(k => [label(k), i.sets[k]])), "Total sets": total(i.sets),
        "Status": i.status === "approved" ? "Approved" : i.status === "rejected" ? "Rejected" : "Waiting",
        "Approved / rejected on": i.status !== "pending" && i.reviewed_at ? stampDay(i.reviewed_at) : "", "Note": i.review_note ?? "",
    })), "buy_more_invoices.csv");
    const current = queue[Math.min(at, queue.length - 1)];
    const requests = d.free_sets.filter(c => c.status === "requested");
    const given = d.free_sets.filter(c => c.status === "approved").reduce((n, c) => n + c.pick.offer1 + c.pick.offer2, 0);
    const foc = (s: AdminBuyMoreStore) => focOf(s, d.free_sets);
    const thaiGiven = d.stores.reduce((n, s) => n + foc(s).thailand.approved, 0);

    const review: Review = async (inv, status, sets, note) => {
        try {
            await api.put(`/schemes/admin/${schemeId}/buy-more/invoices/${inv.id}`, { status, sets, note });
            await load();
            toast({ title: status === "approved" ? "Approved" : status === "rejected" ? "Rejected" : "Moved back to waiting" });
            return true;
        } catch (e) {
            toast({ title: "Could not update the invoice", description: getErrorMessage(e, "Try again"), variant: "destructive" });
            return false;
        }
    };
    const editDetails: EditDetails = async (inv, invoice_no, invoice_date) => {
        try {
            await api.put(`/schemes/admin/${schemeId}/buy-more/invoices/${inv.id}/details`, { invoice_no, invoice_date });
            await load();
            toast({ title: "Invoice changed" });
            return true;
        } catch (e) {
            toast({ title: "Could not change the invoice", description: getErrorMessage(e, "Try again"), variant: "destructive" });
            return false;
        }
    };
    const setRedeem = async (c: AdminFreeSet, status: "approved" | "rejected" | "requested", used: Sets, note: string, pick: OfferPick) => {
        try {
            await api.put(`/schemes/admin/${schemeId}/buy-more/free-sets/${c.id}`, { status, used, note, offer1: pick.offer1, offer2: pick.offer2 });
            await load();
            toast({ title: status === "approved" ? "Approved. The sets are used." : status === "rejected" ? "Rejected" : "Undone" });
        } catch (e) {
            toast({ title: "Could not update the request", description: getErrorMessage(e, "Try again"), variant: "destructive" });
        }
    };

    const exportRows = () => downloadCSV(stores.map(s => ({
        "Store": s.store_name, "Code": s.store_code ?? "", "City": s.city ?? "", "State": s.state ?? "", "Brand": s.brand, "Distributor": (s.distributors ?? []).join(", "), "Opted on": stampDay(s.opted_at),
        ...Object.fromEntries(SET_KINDS.map(k => [`${label(k)} available`, s.available[k]])),
        "Approved sets": total(s.approved), "Used sets": total(s.used), "Available sets": s.eligibility.total, "Waiting sets": s.waiting_sets,
        "7+1 free sets ready": s.eligibility.split.mixes, "12+1 free sets ready": s.eligibility.split.twelve, "Free sets given": s.rewards,
        "Thailand FOC given": focOf(s, d.free_sets).thailand.approved, "Thailand FOC asked": focOf(s, d.free_sets).thailand.waiting, "Thailand FOC not asked yet": focOf(s, d.free_sets).thailand.ready,
    })), "buy_more_get_more.csv");

    const tabs = [["review", `Invoices to review (${pending.length})`], ["redeem", `Redeem requests (${requests.length})`], ["stores", `Stores (${d.stores.length})`], ["distributors", `Distributors (${(d.distributors ?? []).length})`], ["history", "All invoices"]] as const;

    return (
        <div className="space-y-4">
            <div className="grid grid-cols-2 gap-px overflow-hidden rounded-xl border border-slate-200 bg-slate-200 sm:grid-cols-4 [&>div]:bg-white [&>div]:px-4 [&>div]:py-3">
                <div><p className="text-xs text-slate-500">Stores on Buy More</p><p className="text-2xl font-bold tabular-nums">{d.stores.length}</p></div>
                <div><p className="text-xs text-slate-500">Invoices waiting</p><p className={cn("text-2xl font-bold tabular-nums", pending.length && "text-amber-700")}>{pending.length}</p></div>
                <div><p className="text-xs text-slate-500">FOC requests waiting</p><p className={cn("text-2xl font-bold tabular-nums", requests.length && "text-amber-700")}>{requests.length}</p></div>
                <div><p className="text-xs text-slate-500">FOC sets given</p><p className="text-2xl font-bold tabular-nums">{given + thaiGiven}</p>{thaiGiven > 0 && <p className="text-xs text-slate-500">Buy More {given} · Thailand {thaiGiven}</p>}</div>
            </div>

            <div className="flex flex-wrap items-center gap-2">
                <div className="flex flex-1 flex-wrap gap-1 rounded-lg border border-slate-200 bg-slate-50 p-1 text-sm font-semibold">
                    {tabs.map(([v, text]) => (
                        <button key={v} type="button" onClick={() => setView(v)} aria-pressed={view === v}
                            className={cn("rounded-md px-3 py-1.5", view === v ? "bg-white text-slate-900 shadow-sm" : "text-slate-500 hover:text-slate-800")}>{text}</button>
                    ))}
                </div>
                <Button className="h-10 bg-orange-500 font-bold hover:bg-orange-600" disabled={!d.stores.length} onClick={() => setAdding("")}><Plus className="mr-1.5 h-4 w-4" /> Add invoice</Button>
            </div>
            {adding !== null && <AdminAddInvoice key={adding || "any"} schemeId={schemeId} stores={d.stores} products={d.products ?? []} preset={adding || null} onClose={() => setAdding(null)} onDone={load} />}
            {viewing && (() => { const vs = d.stores.find(x => x.store_id === viewing.store); return vs ? <StoreInvoices key={viewing.store} store={vs} invoices={d.invoices.filter(i => i.store_id === vs.store_id)} startId={viewing.id} onReview={review} onEdit={editDetails} onClose={() => setViewing(null)} /> : null; })()}

            {(view === "review" || view === "history") && (
                <InvoiceViewBar v={view === "review" ? queueView : invView} onChange={changeView} queue={view === "review"} shown={view === "review" ? queue.length : history.length} total={view === "review" ? pending.length : d.invoices.length} />
            )}

            {view === "review" && (
                <div className="flex flex-wrap items-center gap-2">
                    <StorePicker stores={pendingStores} counts={pendingCounts} value={qStore} onChange={v => { setQStore(v); setAt(0); }} listAll placeholder={`Store (${pendingStores.length} with invoices waiting)`} unit="waiting" />
                    <div className="relative min-w-56 flex-1">
                        <Search className="absolute left-2.5 top-2.5 h-4 w-4 text-slate-400" />
                        <Input value={qq} onChange={e => { setQq(e.target.value); setAt(0); }} placeholder="Invoice no." className="h-9 pl-8" aria-label="Search waiting invoices by number" />
                    </div>
                    {qStore && <Button variant="outline" size="sm" className="h-9" onClick={() => setViewing({ store: qStore, id: null })}>Open this store's invoices</Button>}
                </div>
            )}

            {view === "review" && (
                <section className="rounded-xl border border-slate-200 bg-white p-4">
                    {current ? (
                        <div className="space-y-3">
                            <div className="flex items-center justify-between gap-2 text-sm">
                                <p className="font-semibold text-slate-700">{Math.min(at, queue.length - 1) + 1} of {queue.length}, {invView.newest ? "newest" : "oldest"} first</p>
                                <span className="flex gap-1">
                                    <Button variant="outline" size="icon" className="h-8 w-8" disabled={at <= 0} aria-label="Previous invoice" onClick={() => setAt(n => n - 1)}><ChevronLeft className="h-4 w-4" /></Button>
                                    <Button variant="outline" size="icon" className="h-8 w-8" disabled={at >= queue.length - 1} aria-label="Next invoice" onClick={() => setAt(n => n + 1)}><ChevronRight className="h-4 w-4" /></Button>
                                </span>
                            </div>
                            <ReviewPanel key={current.id} inv={current} store={d.stores.find(s => s.store_id === current.store_id)} onReview={review} onEdit={editDetails} />
                        </div>
                    ) : <p className="py-10 text-center text-sm text-slate-500">{!pending.length ? "No invoices waiting." : qStore || qTerm ? "No waiting invoices match." : "No invoices waiting in these dates."}</p>}
                </section>
            )}

            {view === "redeem" && (
                <section className="rounded-xl border border-slate-200 bg-white">
                    {d.free_sets.length
                        ? <ul className="divide-y divide-slate-100">{d.free_sets.map(c => <RedeemRow key={`${c.id}-${c.status}`} c={c} onSet={setRedeem} />)}</ul>
                        : <p className="px-4 py-10 text-center text-sm text-slate-500">No redeem requests yet.</p>}
                </section>
            )}

            {view === "history" && (
                <div className="flex flex-wrap items-center gap-2">
                    <div className="flex flex-wrap gap-1.5" role="group" aria-label="Status">
                        {([["all", "All"], ["approved", "Approved"], ["pending", "Waiting"], ["rejected", "Rejected"]] as const).map(([v, text]) => (
                            <button key={v} type="button" aria-pressed={hStatus === v} onClick={() => setHStatus(v)}
                                className={cn("h-9 rounded-full border px-3.5 text-sm font-semibold", hStatus === v ? "border-slate-900 bg-slate-900 text-white" : "border-slate-200 bg-white text-slate-700 hover:border-slate-300")}>
                                {text} <span className={cn("tabular-nums", hStatus === v ? "text-slate-300" : "text-slate-400")}>{statusCount(v)}</span>
                            </button>
                        ))}
                    </div>
                    <select value={hAdded} onChange={e => setHAdded(e.target.value as typeof hAdded)} aria-label="Added by" className="h-9 rounded-md border border-slate-300 bg-white px-2 text-sm">
                        <option value="all">Added by anyone</option><option value="store">Added by the store</option><option value="distributor">Added by a distributor</option><option value="admin">Added by admin</option>
                    </select>
                    <StorePicker stores={d.stores} counts={invoiceCounts} value={hStore} onChange={setHStore} />
                    <div className="relative min-w-56 flex-1">
                        <Search className="absolute left-2.5 top-2.5 h-4 w-4 text-slate-400" />
                        <Input value={hq} onChange={e => setHq(e.target.value)} placeholder="Invoice no., city or distributor" className="h-9 pl-8" aria-label="Search invoices" />
                    </div>
                    <span className="text-sm text-slate-600"><span className="font-bold text-slate-900">{history.length}</span> invoices · <span className="font-bold text-slate-900">{hSets}</span> sets</span>
                    <Button variant="outline" size="sm" className="h-9" onClick={exportHistory} disabled={!history.length}><Download className="mr-1.5 h-4 w-4" /> Export</Button>
                </div>
            )}

            {view === "history" && (
                <section className="overflow-x-auto rounded-xl border border-slate-200 bg-white">
                    <table className="w-full min-w-[720px] text-sm">
                        <thead className="bg-slate-50 text-left text-xs text-slate-500"><tr><th className="px-3 py-2.5 font-semibold">Sent</th><th className="px-3 py-2.5 font-semibold">Store</th><th className="px-3 py-2.5 font-semibold">Invoice</th><th className="px-3 py-2.5 font-semibold">Added by</th><th className="px-3 py-2.5 font-semibold">Sets</th><th className="px-3 py-2.5 font-semibold">Status</th><th className="px-3 py-2.5 font-semibold">Approved / rejected on</th><th className="px-3 py-2.5" /></tr></thead>
                        <tbody className="divide-y divide-slate-100">
                            {history.map(inv => (
                                <tr key={inv.id}>
                                    <td className="whitespace-nowrap px-3 py-2 text-xs text-slate-600">{stampDay(inv.created_at)}</td>
                                    <td className="px-3 py-2 font-medium text-slate-900">{inv.store_name}</td>
                                    <td className="px-3 py-2">{inv.invoice_no}<span className="block text-xs text-slate-500">{shortDay(inv.invoice_date)} · {inv.files.map(f => <a key={f.url} href={f.url} target="_blank" rel="noreferrer" className="mr-2 text-orange-700 underline">{f.name}</a>)}</span></td>
                                    <td className="px-3 py-2 text-xs text-slate-600">{inv.added_by_admin ? `Admin: ${inv.added_by_admin}${inv.added_by ? ` · from ${inv.added_by}` : ""}` : inv.added_by ? `Distributor: ${inv.added_by}` : "Store"}</td>
                                    <td className="px-3 py-2 text-slate-700">{setsLine(inv.sets, "Other")}</td>
                                    <td className="whitespace-nowrap px-3 py-2"><span className={cn("rounded-full px-2 py-0.5 text-xs font-bold", inv.status === "approved" ? "bg-emerald-100 text-emerald-800" : inv.status === "rejected" ? "bg-rose-100 text-rose-800" : "bg-amber-100 text-amber-800")}>{inv.status === "approved" ? "Approved" : inv.status === "rejected" ? "Rejected" : "Waiting"}</span>{inv.review_note && <RejectionNote note={inv.review_note} className="text-xs text-slate-500" />}</td>
                                    <td className="whitespace-nowrap px-3 py-2 text-xs text-slate-600">{inv.status !== "pending" && inv.reviewed_at ? stampDay(inv.reviewed_at) : "—"}</td>
                                    <td className="whitespace-nowrap px-3 py-2 text-right">
                                        <button type="button" className="text-xs font-semibold text-orange-700 hover:text-orange-800" onClick={() => setViewing({ store: inv.store_id, id: inv.id })}>Open</button>
                                        {inv.status !== "pending" && <button type="button" className="ml-3 text-xs text-slate-400 hover:text-orange-600" onClick={() => review(inv, "pending", inv.sets, "")}>Undo</button>}
                                    </td>
                                </tr>
                            ))}
                            {!history.length && <tr><td colSpan={8} className="px-4 py-10 text-center text-sm text-slate-500">{d.invoices.length ? "No invoices match these filters." : "No invoices yet."}</td></tr>}
                        </tbody>
                    </table>
                </section>
            )}

            {view === "distributors" && <DistributorsRanking rows={d.distributors ?? []} stores={d.stores} schemeId={schemeId} onChanged={load} />}

            {view === "stores" && (
                <>
                    <div className="flex flex-col gap-2 sm:flex-row sm:items-center">
                        <div className="relative flex-1">
                            <Search className="absolute left-2.5 top-2.5 h-4 w-4 text-slate-400" />
                            <Input value={q} onChange={e => setQ(e.target.value)} placeholder="Search store, code, city or state" className="h-9 pl-8" aria-label="Search stores" />
                        </div>
                        <Button variant="outline" size="sm" className="h-9" onClick={exportRows} disabled={!stores.length}><Download className="mr-1.5 h-4 w-4" /> Export</Button>
                    </div>
                    <div className="overflow-x-auto rounded-xl border border-slate-200 bg-white">
                        <table className="w-full min-w-[760px] text-sm">
                            <thead className="bg-slate-50 text-left text-xs text-slate-500">
                                <tr>
                                    <th className="w-8 px-2 py-2.5" />
                                    <th className="px-3 py-2.5 font-semibold">Store</th>
                                    <th className="px-3 py-2.5 font-semibold">Available</th>
                                    <th className="px-3 py-2.5 text-right font-semibold">Approved / used</th>
                                    <th className="px-3 py-2.5 font-semibold">Waiting</th>
                                    <th className="px-3 py-2.5 font-semibold">Ready for</th>
                                    <th className="px-3 py-2.5 text-right font-semibold">FOC given</th>
                                    <th className="w-10 px-2 py-2.5" />
                                </tr>
                            </thead>
                            <tbody className="divide-y divide-slate-100">
                                {stores.map(s => {
                                    const mine = d.invoices.filter(i => i.store_id === s.store_id);
                                    const claims = d.free_sets.filter(c => c.store_id === s.store_id);
                                    const waitingCount = mine.filter(i => i.status === "pending").length;
                                    return (
                                        <Fragment key={s.store_id}>
                                            <tr className="hover:bg-orange-50/40">
                                                <td className="px-2 py-2">
                                                    <button type="button" onClick={() => setOpen(o => (o === s.store_id ? null : s.store_id))} className="rounded p-1 text-slate-400 hover:text-orange-600" aria-label={`Activity for ${s.store_name}`} aria-expanded={open === s.store_id}>
                                                        {open === s.store_id ? <ChevronDown className="h-4 w-4" /> : <ChevronRight className="h-4 w-4" />}
                                                    </button>
                                                </td>
                                                <td className="max-w-[260px] px-3 py-2">
                                                    <p className="font-semibold text-slate-900">{s.store_name}</p>
                                                    <p className="text-xs text-slate-500">{[s.store_code, s.city, s.state, s.brand === "AFAC" ? "AF+AC" : s.brand].filter(Boolean).join(" · ")}</p>
                                                    {s.distributors?.length ? <p className="text-xs text-violet-700">{s.distributors.join(", ")}</p> : null}
                                                </td>
                                                <td className="px-3 py-2">
                                                    <p className="font-bold tabular-nums">{s.eligibility.total}</p>
                                                    {s.eligibility.total > 0 && <p className="text-xs text-slate-500">{setsLine(s.available, "Other")}</p>}
                                                </td>
                                                <td className="px-3 py-2 text-right tabular-nums">{total(s.approved)}<span className="text-slate-400"> / {total(s.used)}</span></td>
                                                <td className="px-3 py-2">
                                                    {waitingCount ? (
                                                        <button type="button" onClick={() => setViewing({ store: s.store_id, id: null })} className="rounded-lg bg-amber-50 px-2.5 py-1 text-left text-xs font-semibold text-amber-800 ring-1 ring-amber-200 hover:bg-amber-100">
                                                            <span className="block tabular-nums">{s.waiting_sets} sets</span>
                                                            <span className="block font-normal">{waitingCount} invoice{waitingCount === 1 ? "" : "s"} · Review</span>
                                                        </button>
                                                    ) : <span className="text-slate-300">0</span>}
                                                </td>
                                                <td className="whitespace-nowrap px-3 py-2"><ReadyCell s={s} /></td>
                                                <td className="px-3 py-2 text-right">
                                                    <p className="font-bold tabular-nums">{s.rewards + foc(s).thailand.approved}</p>
                                                    {foc(s).thailand.total > 0 && <p className="whitespace-nowrap text-xs text-slate-500">BM {s.rewards} · TH {foc(s).thailand.approved}</p>}
                                                </td>
                                                <td className="px-2 py-2 text-right">
                                                    <Button size="icon" variant="outline" className="h-8 w-8" onClick={() => setAdding(s.store_id)} aria-label={`Add an invoice for ${s.store_name}`} title="Add an invoice"><Plus className="h-4 w-4" /></Button>
                                                </td>
                                            </tr>
                                            {open === s.store_id && (
                                                <tr className="bg-slate-50">
                                                    <td colSpan={8} className="space-y-3 px-3 py-3 sm:px-4">
                                                        <FocLine f={foc(s)} />
                                                        <HowCounted available={s.available} e={s.eligibility} />
                                                        {mine.length || claims.length ? (
                                                            <ul className="divide-y divide-slate-100 rounded-lg bg-white text-xs">
                                                                {buildActivity(mine, claims.map(c => ({ ...c, used: c.status === "approved" ? c.used : null }))).map(a => (
                                                                    <li key={a.id} className="flex flex-wrap items-center gap-x-4 gap-y-1 px-3 py-2">
                                                                        <span className="w-24 shrink-0 text-slate-500">{stampDay(a.at)}</span>
                                                                        <span className="min-w-[140px] flex-1">
                                                                            <span className="block font-semibold text-slate-800">{a.kind === "invoice" ? `Invoice ${a.title}` : a.title}</span>
                                                                            <span className="block text-slate-600">{a.sets ? `${a.kind === "invoice" ? "+" : "−"} ${setsLine(a.sets, "Other")}` : "—"}{a.balance !== null ? ` · balance ${a.balance}` : ""}</span>
                                                                        </span>
                                                                        <span className={cn("rounded-full px-2 py-0.5 font-bold", a.state === "good" ? "bg-emerald-100 text-emerald-800" : a.state === "bad" ? "bg-rose-100 text-rose-800" : "bg-amber-100 text-amber-800")}>{a.status}</span>
                                                                        <span className="w-20 text-right">
                                                                            {a.kind === "invoice" && (a.state === "waiting"
                                                                                ? <Button size="sm" className="h-7 bg-orange-500 px-3 text-xs font-bold hover:bg-orange-600" onClick={() => setViewing({ store: s.store_id, id: a.id })}>Review</Button>
                                                                                : <Button size="sm" variant="outline" className="h-7 px-3 text-xs" onClick={() => setViewing({ store: s.store_id, id: a.id })}>View</Button>)}
                                                                        </span>
                                                                    </li>
                                                                ))}
                                                            </ul>
                                                        ) : <p className="text-sm text-slate-500">No activity yet.</p>}
                                                    </td>
                                                </tr>
                                            )}
                                        </Fragment>
                                    );
                                })}
                                {!stores.length && <tr><td colSpan={8} className="px-4 py-10 text-center text-sm text-slate-500">{d.stores.length ? "No store matches." : "No store has opted yet."}</td></tr>}
                            </tbody>
                        </table>
                    </div>
                </>
            )}
        </div>
    );
}
