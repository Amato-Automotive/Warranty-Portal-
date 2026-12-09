import { useCallback, useEffect, useMemo, useState } from "react";
import { Download, Loader2, Plus, Search } from "lucide-react";
import { Input } from "@/components/ui/input";
import { Button } from "@/components/ui/button";
import { Textarea } from "@/components/ui/textarea";
import { Dialog, DialogContent, DialogDescription, DialogFooter, DialogHeader, DialogTitle } from "@/components/ui/dialog";
import api, { getErrorMessage } from "@/lib/api";
import { useToast } from "@/hooks/use-toast";
import { cn, downloadCSV } from "@/lib/utils";
import { SET_KINDS, type Sets } from "@/lib/buyMoreReader";
import { SET_LABEL, setsLine, shortDay, stampDay, type AdminBuyMore, type AdminBuyMoreInvoice, type BuyMoreInvoice } from "@/lib/sellMore";
import { AdminAddInvoice, StoreInvoices, type Review } from "./BuyMoreTab";

/*
 * The Thailand scheme (invoices dated 24 Nov 2026). They all count in Buy More
 * Get More until the admin moves them here, one invoice or a whole store at a
 * time; a moved invoice leaves the store's Buy More balance. Moves can be undone.
 * Since 7 Dec 2026 the admin also checks (approves / rejects) the invoices here
 * and adds a Thailand invoice for a store directly.
 */

type Track = "thailand" | "buy_more";
interface ThailandInvoice extends BuyMoreInvoice {
    store_id: string; store_name: string; store_code: string | null; city: string | null; state: string | null; brand: string;
    track: Track; track_note: string | null; track_by_name: string | null; track_at: string | null;
    added_by: string | null; added_by_admin_name: string | null; buy_more_requests: number;
    /* What head office counted on the invoice (9 Dec 2026); null until entered. */
    thailand_sets: ThailandSets | null; thailand_sets_by: string | null; thailand_sets_at: string | null;
}
interface ThailandSets { sportz: number; any: number }

/* The scheme's rules: Option 1 = 24 Sportz series sets, Option 2 = 36 sets of any series.
   As many qualifications as the sets allow; of equal counts, more Option 2 (as the server counts). */
const qualify = (s: ThailandSets) => {
    const all = s.sportz + s.any;
    let best = { option1: 0, option2: Math.floor(all / 36) };
    for (let a = 1; a * 24 <= s.sportz; a++) {
        const b = Math.floor((all - a * 24) / 36);
        if (a + b > best.option1 + best.option2) best = { option1: a, option2: b };
    }
    return best;
};
/* Approved invoices with quantities entered, added up. */
const counted = (list: ThailandInvoice[]) => list.filter(i => i.status === "approved" && i.thailand_sets)
    .reduce((t, i) => ({ sportz: t.sportz + i.thailand_sets!.sportz, any: t.any + i.thailand_sets!.any }), { sportz: 0, any: 0 });
interface ThailandData { scheme: { name: string; invoice_date: string }; invoices: ThailandInvoice[] }

const total = (s: Sets) => SET_KINDS.reduce((n, k) => n + (s[k] || 0), 0);
const sum = (list: ThailandInvoice[]) => Object.fromEntries(SET_KINDS.map(k => [k, list.reduce((n, i) => n + (i.sets[k] || 0), 0)])) as Sets;
const STATUS: Record<string, string> = { approved: "Approved", pending: "Waiting", rejected: "Rejected" };
const STATUS_TONE: Record<string, string> = { approved: "bg-emerald-50 text-emerald-700", pending: "bg-amber-50 text-amber-700", rejected: "bg-rose-50 text-rose-700" };
const sentBy = (i: ThailandInvoice) => i.added_by_admin_name ? `Head office (${i.added_by_admin_name})` : i.added_by ? `Distributor: ${i.added_by}` : "Store";

export function ThailandTab({ schemeId, refreshKey }: { schemeId: string; refreshKey: number }) {
    const { toast } = useToast();
    const [d, setD] = useState<ThailandData | null>(null);
    const [view, setView] = useState<Track>("buy_more");
    const [q, setQ] = useState("");
    const [status, setStatus] = useState<"all" | "approved" | "pending" | "rejected">("all");
    const [move, setMove] = useState<{ ids: string[]; to: Track; title: string } | null>(null);
    const [note, setNote] = useState("");
    const [busy, setBusy] = useState(false);
    /* Adding an invoice: the Buy More stores and products, fetched when the form opens. */
    const [adding, setAdding] = useState(false);
    const [bm, setBm] = useState<AdminBuyMore | null>(null);
    /* One store's invoices open to check, at this invoice (null: its oldest waiting one). */
    const [checking, setChecking] = useState<{ store: string; id: string | null } | null>(null);
    /* The invoice whose Sportz / any series quantities are being entered. */
    const [qty, setQty] = useState<ThailandInvoice | null>(null);

    const load = useCallback(() => {
        return api.get(`/schemes/admin/${schemeId}/thailand`).then(r => setD(r.data))
            .catch(e => toast({ title: "Could not load the Thailand scheme", description: getErrorMessage(e, "Try again"), variant: "destructive" }));
    }, [schemeId, toast]);
    useEffect(() => { load(); }, [load, refreshKey]);

    const inView = useMemo(() => (d?.invoices ?? []).filter(i => i.track === view), [d, view]);
    const shown = useMemo(() => {
        const n = q.trim().toLowerCase();
        return inView.filter(i => (status === "all" || i.status === status)
            && (!n || [i.store_name, i.store_code, i.city, i.state, i.invoice_no, i.added_by].some(v => String(v ?? "").toLowerCase().includes(n))));
    }, [inView, q, status]);
    const stores = useMemo(() => {
        const m = new Map<string, ThailandInvoice[]>();
        for (const i of shown) m.set(i.store_id, [...(m.get(i.store_id) ?? []), i]);
        return [...m.values()];
    }, [shown]);

    const openAdd = () => {
        setAdding(true);
        if (!bm) api.get(`/schemes/admin/${schemeId}/buy-more`).then(r => setBm(r.data))
            .catch(e => { setAdding(false); toast({ title: "Could not load the stores", description: getErrorMessage(e, "Try again"), variant: "destructive" }); });
    };
    const review: Review = async (inv, st, sets, note) => {
        try {
            await api.put(`/schemes/admin/${schemeId}/buy-more/invoices/${inv.id}`, { status: st, sets, note });
            await load();
            toast({ title: st === "approved" ? "Approved" : st === "rejected" ? "Rejected" : "Moved back to waiting" });
            return true;
        } catch (e) {
            toast({ title: "Could not update the invoice", description: getErrorMessage(e, "Try again"), variant: "destructive" });
            return false;
        }
    };
    /* The review window reads the Buy More invoice shape. */
    const asReview = (i: ThailandInvoice): AdminBuyMoreInvoice => ({ ...i, added_by_admin: i.added_by_admin_name });

    if (!d) return <div className="flex justify-center py-16"><Loader2 className="h-6 w-6 animate-spin text-orange-500" /></div>;

    const thailand = d.invoices.filter(i => i.track === "thailand");
    const inBuyMore = d.invoices.filter(i => i.track === "buy_more");
    const storesIn = (list: ThailandInvoice[]) => new Set(list.map(i => i.store_id)).size;
    const approvedSets = sum(thailand.filter(i => i.status === "approved"));

    const doMove = async () => {
        if (!move) return;
        setBusy(true);
        try {
            await api.post(`/schemes/admin/${schemeId}/thailand/move`, { invoice_ids: move.ids, to: move.to, note: note.trim() || null });
            toast({ title: move.to === "thailand" ? "Moved to the Thailand scheme" : "Moved back to Buy More Get More", description: `${move.ids.length} invoice${move.ids.length === 1 ? "" : "s"}` });
            setMove(null); setNote("");
            load();
        } catch (e) {
            toast({ title: "Could not move", description: getErrorMessage(e, "Try again"), variant: "destructive" });
        } finally { setBusy(false); }
    };

    const exportRows = () => downloadCSV(shown.map(i => ({
        Store: i.store_name, "Store code": i.store_code ?? "", City: i.city ?? "", State: i.state ?? "", Brand: i.brand,
        "Invoice no": i.invoice_no, "Invoice date": shortDay(i.invoice_date), "Sent on": stampDay(String(i.created_at)), "Sent by": sentBy(i),
        ...Object.fromEntries(SET_KINDS.map(k => [SET_LABEL[k], i.sets[k] || 0])), "Total sets": total(i.sets),
        "Sportz (counted)": i.thailand_sets?.sportz ?? "", "Any other (counted)": i.thailand_sets?.any ?? "", "Counted by": i.thailand_sets_by ?? "",
        Status: STATUS[i.status] ?? i.status, Scheme: i.track === "thailand" ? d.scheme.name : "Buy More Get More",
        "Moved by": i.track_by_name ?? "", "Moved on": i.track_at ? stampDay(i.track_at) : "", Note: i.track_note ?? "",
        Files: i.files.map(f => f.url).join(" "),
    })), `thailand-scheme-${view === "thailand" ? "moved-to-thailand" : "in-buy-more"}-${new Date().toISOString().slice(0, 10)}.csv`);

    return (
        <div className="space-y-4">
            <div className="grid grid-cols-2 gap-2.5 sm:grid-cols-4">
                {[
                    { label: "24 Nov invoices", value: d.invoices.length, sub: `${storesIn(d.invoices)} stores` },
                    { label: "Still in Buy More", value: inBuyMore.length, sub: `${storesIn(inBuyMore)} stores` },
                    { label: "Moved to Thailand", value: thailand.length, sub: `${storesIn(thailand)} stores` },
                    { label: "Approved sets moved", value: total(approvedSets), sub: setsLine(approvedSets, "Other") || undefined },
                ].map(t => (
                    <div key={t.label} className="rounded-2xl border border-slate-100 bg-white p-3.5">
                        <p className="text-[10px] font-black uppercase tracking-widest text-slate-400">{t.label}</p>
                        <p className="mt-0.5 text-2xl font-black tabular-nums text-slate-800">{t.value}</p>
                        {t.sub && <p className="text-[11px] text-slate-500">{t.sub}</p>}
                    </div>
                ))}
            </div>

            <div className="flex flex-wrap items-center gap-2 rounded-2xl border border-slate-100 bg-white p-3">
                <div className="flex rounded-lg border border-slate-200 p-0.5 text-xs font-semibold">
                    {([["buy_more", `Still in Buy More (${inBuyMore.length})`], ["thailand", `Moved to Thailand (${thailand.length})`]] as const).map(([k, l]) => (
                        <button key={k} type="button" onClick={() => setView(k)} aria-pressed={view === k}
                            className={cn("rounded-md px-3 py-1.5", view === k ? "bg-slate-800 text-white" : "text-slate-500 hover:text-slate-800")}>{l}</button>
                    ))}
                </div>
                <div className="relative min-w-[200px] flex-1">
                    <Search className="absolute left-3 top-1/2 h-4 w-4 -translate-y-1/2 text-slate-400" />
                    <Input value={q} onChange={e => setQ(e.target.value)} placeholder="Store, city, invoice no or distributor" className="h-9 pl-9 text-sm" />
                </div>
                <select value={status} onChange={e => setStatus(e.target.value as typeof status)} className="h-9 rounded-lg border border-slate-200 bg-white px-2 text-sm">
                    <option value="all">All statuses</option>
                    <option value="approved">Approved</option>
                    <option value="pending">Waiting</option>
                    <option value="rejected">Rejected</option>
                </select>
                <Button variant="outline" size="sm" onClick={exportRows} disabled={!shown.length}><Download className="mr-1.5 h-4 w-4" />Export</Button>
                <Button size="sm" className="bg-orange-500 font-bold hover:bg-orange-600" onClick={openAdd}><Plus className="mr-1 h-4 w-4" />Add invoice</Button>
            </div>

            {!stores.length ? (
                <p className="rounded-2xl border border-slate-100 bg-white py-10 text-center text-sm text-slate-400">No invoices</p>
            ) : stores.map(list => {
                const s = list[0];
                const storeSets = sum(list);
                const to: Track = view === "buy_more" ? "thailand" : "buy_more";
                const waiting = list.filter(i => i.status === "pending").length;
                return (
                    <div key={s.store_id} className="overflow-hidden rounded-2xl border border-slate-100 bg-white">
                        <div className="flex flex-wrap items-center gap-x-3 gap-y-1 border-b border-slate-100 bg-slate-50/60 px-4 py-2.5">
                            <div className="min-w-0">
                                <p className="font-semibold text-slate-800">{s.store_name}<span className="ml-2 rounded bg-slate-200 px-1.5 py-0.5 text-[10px] font-bold text-slate-600">{s.brand}</span></p>
                                <p className="text-xs text-slate-500">{[s.store_code, s.city, s.state].filter(Boolean).join(" · ")}</p>
                            </div>
                            <p className="text-xs text-slate-600">{list.length} invoice{list.length === 1 ? "" : "s"} · {total(storeSets)} sets · {setsLine(storeSets, "Other")}</p>
                            {view === "thailand" && (() => {
                                const c = counted(list), qf = qualify(c);
                                const notCounted = list.filter(i => i.status !== "rejected" && !i.thailand_sets).length;
                                return (
                                    <p className="text-xs">
                                        <span className="font-semibold text-slate-800">Counted: Sportz {c.sportz} · Any {c.any}</span>
                                        <span className="ml-2 rounded-full bg-orange-50 px-2 py-0.5 font-semibold text-orange-700">Option 1 × {qf.option1} · Option 2 × {qf.option2}</span>
                                        {notCounted > 0 && <span className="ml-2 rounded-full bg-amber-50 px-2 py-0.5 font-semibold text-amber-700">{notCounted} not counted yet</span>}
                                    </p>
                                );
                            })()}
                            {s.buy_more_requests > 0 && view === "buy_more" && (
                                <span className="rounded-full bg-amber-50 px-2 py-0.5 text-[11px] font-semibold text-amber-700">Has a Buy More redeem request</span>
                            )}
                            <Button size="sm" className={cn("ml-auto h-8 text-xs", waiting ? "bg-emerald-600 hover:bg-emerald-700" : "")} variant={waiting ? "default" : "outline"}
                                onClick={() => setChecking({ store: s.store_id, id: null })}>
                                {waiting ? `Check invoices (${waiting} waiting)` : "View invoices"}
                            </Button>
                            <Button size="sm" variant="outline" className="h-8 text-xs"
                                onClick={() => setMove({ ids: list.map(i => i.id), to, title: `${s.store_name}: ${list.length} invoice${list.length === 1 ? "" : "s"}` })}>
                                {to === "thailand" ? "Move store to Thailand" : "Move store back to Buy More"}
                            </Button>
                        </div>
                        <table className="w-full text-sm">
                            <thead><tr className="text-left text-[11px] uppercase tracking-wider text-slate-400">
                                <th className="px-4 py-2 font-semibold">Invoice</th><th className="px-3 py-2 font-semibold">Sets</th>
                                {view === "thailand" && <th className="px-3 py-2 font-semibold">Sportz / Any</th>}
                                <th className="px-3 py-2 font-semibold">Status</th><th className="px-3 py-2 font-semibold">Sent</th><th className="px-3 py-2" />
                            </tr></thead>
                            <tbody>{list.map(i => (
                                <tr key={i.id} className="border-t border-slate-100 align-top">
                                    <td className="px-4 py-2">
                                        <span className="font-medium text-slate-800">{i.invoice_no}</span>
                                        <span className="block text-xs text-slate-500">{shortDay(i.invoice_date)} · {i.files.map(f => <a key={f.url} href={f.url} target="_blank" rel="noreferrer" className="mr-2 text-orange-700 underline">{f.name}</a>)}</span>
                                    </td>
                                    <td className="px-3 py-2"><span className="font-semibold tabular-nums">{total(i.sets)}</span><span className="block text-xs text-slate-500">{setsLine(i.sets, "Other")}</span></td>
                                    {view === "thailand" && (
                                        <td className="px-3 py-2">
                                            {i.thailand_sets ? (
                                                <button type="button" onClick={() => setQty(i)} className="text-left hover:underline" title="Change the quantities">
                                                    <span className="font-semibold tabular-nums text-slate-800">{i.thailand_sets.sportz} / {i.thailand_sets.any}</span>
                                                    <span className="block text-xs text-slate-500">{i.thailand_sets.sportz + i.thailand_sets.any} sets{i.thailand_sets_by ? ` · ${i.thailand_sets_by}` : ""}</span>
                                                </button>
                                            ) : (
                                                <Button size="sm" variant="outline" className="h-7 border-orange-200 text-xs text-orange-700" onClick={() => setQty(i)}>Enter quantities</Button>
                                            )}
                                        </td>
                                    )}
                                    <td className="px-3 py-2">
                                        <button type="button" onClick={() => setChecking({ store: s.store_id, id: i.id })} title={i.status === "pending" ? "Check this invoice" : "Open this invoice"}
                                            className={cn("rounded-full px-2 py-0.5 text-[11px] font-semibold hover:ring-1 hover:ring-slate-300", STATUS_TONE[i.status])}>{STATUS[i.status] ?? i.status}</button>
                                        {i.status === "pending" && <button type="button" onClick={() => setChecking({ store: s.store_id, id: i.id })} className="ml-1.5 text-[11px] font-semibold text-emerald-700 hover:underline">Check</button>}
                                    </td>
                                    <td className="px-3 py-2 text-xs text-slate-600">{stampDay(String(i.created_at))}<span className="block text-slate-500">{sentBy(i)}</span>
                                        {i.track_at && <span className="block text-slate-500">Moved {stampDay(i.track_at)}{i.track_by_name ? ` by ${i.track_by_name}` : ""}{i.track_note ? `: ${i.track_note}` : ""}</span>}
                                    </td>
                                    <td className="px-3 py-2 text-right">
                                        <Button size="sm" variant="ghost" className="h-7 text-xs text-orange-700"
                                            onClick={() => setMove({ ids: [i.id], to, title: `${s.store_name}: invoice ${i.invoice_no}` })}>
                                            {to === "thailand" ? "Move to Thailand" : "Move back to Buy More"}
                                        </Button>
                                    </td>
                                </tr>
                            ))}</tbody>
                        </table>
                    </div>
                );
            })}

            {checking && (() => {
                const list = d.invoices.filter(i => i.store_id === checking.store && i.track === view);
                if (!list.length) return null;
                return <StoreInvoices key={checking.store} store={list[0]} invoices={list.map(asReview)} startId={checking.id} onReview={review} onClose={() => setChecking(null)} />;
            })()}
            {adding && (bm
                ? <AdminAddInvoice thailand schemeId={schemeId} stores={bm.stores} products={bm.products ?? []} preset={null}
                    onClose={() => setAdding(false)} onDone={async () => { setView("thailand"); await load(); }} />
                : <div className="fixed inset-0 z-50 flex items-center justify-center bg-black/20"><Loader2 className="h-6 w-6 animate-spin text-white" /></div>)}

            {qty && <QuantitiesDialog schemeId={schemeId} invoice={qty} onClose={() => setQty(null)} onSaved={async () => { setQty(null); await load(); }} />}

            <Dialog open={!!move} onOpenChange={o => { if (!o) { setMove(null); setNote(""); } }}>
                <DialogContent>
                    <DialogHeader>
                        <DialogTitle>{move?.to === "thailand" ? `Move to the ${d.scheme.name}?` : "Move back to Buy More Get More?"}</DialogTitle>
                        <DialogDescription>{move?.title}</DialogDescription>
                    </DialogHeader>
                    <p className="text-sm text-slate-600">
                        {move?.to === "thailand"
                            ? "These invoices leave the store's Buy More Get More: their sets come off its balance."
                            : "These invoices count in the store's Buy More Get More again, with their status as it is."}
                    </p>
                    <Textarea value={note} onChange={e => setNote(e.target.value)} placeholder="Note (optional)" rows={2} />
                    <DialogFooter>
                        <Button variant="outline" onClick={() => { setMove(null); setNote(""); }}>Cancel</Button>
                        <Button onClick={doMove} disabled={busy} className="bg-orange-500 hover:bg-orange-600">{busy && <Loader2 className="mr-1.5 h-4 w-4 animate-spin" />}Move</Button>
                    </DialogFooter>
                </DialogContent>
            </Dialog>
        </div>
    );
}

/** Head office counts the seat covers on one Thailand invoice: Sportz series, and any other series. */
function QuantitiesDialog({ schemeId, invoice, onClose, onSaved }: { schemeId: string; invoice: ThailandInvoice; onClose: () => void; onSaved: () => void }) {
    const { toast } = useToast();
    const [sportz, setSportz] = useState(invoice.thailand_sets ? String(invoice.thailand_sets.sportz) : "");
    const [any, setAny] = useState(invoice.thailand_sets ? String(invoice.thailand_sets.any) : "");
    const [busy, setBusy] = useState(false);
    const whole = (v: string) => /^\d{1,4}$/.test(v.trim());
    const ok = whole(sportz) && whole(any);
    const sum = ok ? Number(sportz) + Number(any) : null;
    const save = async (clear = false) => {
        setBusy(true);
        try {
            await api.put(`/schemes/admin/${schemeId}/thailand/invoices/${invoice.id}/quantities`, clear ? { clear: true } : { sportz: Number(sportz), any: Number(any) });
            toast({ title: clear ? "Quantities cleared" : "Quantities saved", description: `${invoice.store_name}: invoice ${invoice.invoice_no}` });
            onSaved();
        } catch (e) {
            toast({ title: "Could not save", description: getErrorMessage(e, "Try again"), variant: "destructive" });
        } finally { setBusy(false); }
    };
    return (
        <Dialog open onOpenChange={o => { if (!o) onClose(); }}>
            <DialogContent className="sm:max-w-md">
                <DialogHeader>
                    <DialogTitle>Count the seat covers</DialogTitle>
                    <DialogDescription>{invoice.store_name} · invoice {invoice.invoice_no} · {shortDay(invoice.invoice_date)}</DialogDescription>
                </DialogHeader>
                <div className="space-y-4">
                    <div className="rounded-xl bg-slate-50 px-3 py-2 text-sm">
                        <p className="text-xs font-semibold uppercase tracking-wider text-slate-400">Invoice</p>
                        <div className="mt-1 flex flex-wrap gap-x-3 gap-y-1">
                            {invoice.files.map(f => <a key={f.url} href={f.url} target="_blank" rel="noreferrer" className="text-orange-700 underline">{f.name}</a>)}
                        </div>
                        <p className="mt-1 text-xs text-slate-500">Sets on record: {total(invoice.sets)} ({setsLine(invoice.sets, "Other")})</p>
                    </div>
                    <div className="grid grid-cols-2 gap-3">
                        <label className="space-y-1.5">
                            <span className="block text-sm font-semibold text-slate-800">Sportz series</span>
                            <Input inputMode="numeric" value={sportz} onChange={e => setSportz(e.target.value)} placeholder="0" className="h-11 text-lg tabular-nums" autoFocus />
                        </label>
                        <label className="space-y-1.5">
                            <span className="block text-sm font-semibold text-slate-800">Any other series</span>
                            <Input inputMode="numeric" value={any} onChange={e => setAny(e.target.value)} placeholder="0" className="h-11 text-lg tabular-nums" />
                        </label>
                    </div>
                    <p className="text-sm text-slate-600">Total: <span className="font-semibold tabular-nums text-slate-900">{sum ?? "—"}</span> sets</p>
                </div>
                <DialogFooter className="gap-2">
                    {invoice.thailand_sets && <Button variant="ghost" className="mr-auto text-rose-600" disabled={busy} onClick={() => save(true)}>Clear</Button>}
                    <Button variant="outline" onClick={onClose}>Cancel</Button>
                    <Button onClick={() => save()} disabled={busy || !ok} className="bg-orange-500 hover:bg-orange-600">{busy && <Loader2 className="mr-1.5 h-4 w-4 animate-spin" />}Save</Button>
                </DialogFooter>
            </DialogContent>
        </Dialog>
    );
}
