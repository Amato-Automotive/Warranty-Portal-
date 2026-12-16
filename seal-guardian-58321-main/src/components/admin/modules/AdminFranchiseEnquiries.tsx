import { useCallback, useEffect, useMemo, useState } from "react";
import * as XLSX from "xlsx";
import { CloudDownload, Columns3, Copy, Download, Loader2, Plus, RefreshCw, Search, Send, X } from "lucide-react";
import api, { getErrorMessage } from "@/lib/api";
import { useToast } from "@/hooks/use-toast";
import { useAuth } from "@/contexts/AuthContext";
import { cn } from "@/lib/utils";
import { Button } from "@/components/ui/button";
import { Input } from "@/components/ui/input";
import { Checkbox } from "@/components/ui/checkbox";
import { Popover, PopoverContent, PopoverTrigger } from "@/components/ui/popover";
import { Dialog, DialogContent, DialogDescription, DialogHeader, DialogTitle } from "@/components/ui/dialog";
import { ApplicationSummary, AssessmentSummary } from "@/components/franchise/ApplicationSummary";
import { StoreTypeTag } from "@/components/posm/StoreTypeTag";
import { NewEnquiryForm } from "@/components/franchise/NewEnquiry";
import {
    BRANDS, FEE_STATUS, OWNERSHIP_TYPES, PREMISES, SHOP_CATEGORIES, STATUSES,
    historyText, placeText, sentBy, sourceLabel, statusOf, when, type Enquiry, type EnquiryDetail, type SyncState,
} from "@/lib/franchiseEnquiries";
import { BUILT_IN, ENQUIRY_FIELDS, applicationStage, type FieldGroup } from "@/lib/franchiseEnquiryFields";

/**
 * Franchise Enquiries (1 Dec 2026): the website's franchise leads, for head
 * office. A lead goes to the ASM of its state; a state with no ASM stays here,
 * and so do the older ones with no place, unless given to an ASM.
 *
 * 16 Dec 2026: filters on every field the enquiry and its application carry,
 * extra columns from the application and the assessment, and an Excel / CSV
 * export of what the filters show, with every field.
 */

type Asm = { id: string; name: string; active: boolean };
const PAGE = 100;
const sel = "h-9 rounded-md border border-slate-300 bg-white px-2 text-sm";
const Pill = ({ s }: { s: string }) => { const st = statusOf(s); return <span className={cn("whitespace-nowrap rounded-full px-2 py-0.5 text-xs font-semibold ring-1", st.tone)}>{st.label}</span>; };

/** The filters besides status, ASM and the search box; "" is "any". */
const NO_FILTERS = {
    from: "", to: "", state: "", city: "", category: "", source: "", brand: "", stage: "", filledBy: "",
    assessed: "", fee: "", premises: "", ownership: "", shopCategory: "",
};
type Filters = typeof NO_FILTERS;
const NONE = "__none";

/** The India-time day of a timestamp, "2026-12-16", to compare with the date boxes. */
const dayOf = (iso: string | null | undefined) => {
    if (!iso) return "";
    const d = new Date(iso);
    return Number.isNaN(d.getTime()) ? "" : d.toLocaleDateString("en-CA", { timeZone: "Asia/Kolkata" });
};

/** A value matches a filter: any, "none" (blank), or equal. */
const fits = (want: string, have: string | null | undefined) => !want || (want === NONE ? !have : have === want);

const COLS_KEY = "franchise-enquiries-columns";
const GROUPS: FieldGroup[] = ["Enquiry", "Application", "Assessment"];

export function AdminFranchiseEnquiries() {
    const { toast } = useToast();
    const { hasPermission, user } = useAuth() as any;
    const canWrite = Boolean(user?.isSuperAdmin) || Boolean(hasPermission?.("franchise_enquiries", "write"));
    const [rows, setRows] = useState<Enquiry[] | null>(null);
    const [asms, setAsms] = useState<Asm[]>([]);
    const [sync, setSync] = useState<SyncState | null>(null);
    const [status, setStatus] = useState("");
    const [asm, setAsm] = useState("");
    const [q, setQ] = useState("");
    const [f, setF] = useState<Filters>(NO_FILTERS);
    const [page, setPage] = useState(0);
    const [openId, setOpenId] = useState<string | null>(null);
    const [adding, setAdding] = useState(false);
    const [extra, setExtra] = useState<string[]>(() => {
        try { const v = JSON.parse(localStorage.getItem(COLS_KEY) ?? "[]"); return Array.isArray(v) ? v.filter((x: unknown) => typeof x === "string") : []; } catch { return []; }
    });
    useEffect(() => { try { localStorage.setItem(COLS_KEY, JSON.stringify(extra)); } catch { /* private mode */ } }, [extra]);

    const load = useCallback(() => api.get("/franchise-enquiries/admin").then(r => { setRows(r.data.enquiries); setAsms(r.data.asms); setSync(r.data.sync); })
        .catch(e => toast({ title: "Could not load the enquiries", description: getErrorMessage(e, "Try again"), variant: "destructive" })), [toast]);
    useEffect(() => { load(); }, [load]);

    const set = (k: keyof Filters) => (v: string) => setF(x => ({ ...x, [k]: v, ...(k === "state" ? { city: "" } : {}) }));
    const opts = useMemo(() => {
        const list = rows ?? [];
        const uniq = (vals: (string | null | undefined)[]) => [...new Set(vals.filter((v): v is string => Boolean(v)))].sort((a, b) => a.localeCompare(b));
        return {
            states: uniq(list.map(e => e.state)),
            cities: uniq(list.filter(e => !f.state || e.state === f.state).map(e => e.city)),
            categories: uniq(list.map(e => e.category)),
            sources: uniq(list.map(e => e.source)),
        };
    }, [rows, f.state]);

    /* Everything but the status, so the status tiles count what the other filters leave. */
    const filtered = useMemo(() => {
        const t = q.trim().toLowerCase();
        return (rows ?? []).filter(e => {
            const app = e.application, as = e.assessment, day = dayOf(e.received_at);
            return (!asm || (asm === "none" ? !e.asm_id && !e.admin_only : asm === "ho" ? e.admin_only && !e.asm_id : e.asm_id === asm))
                && (!f.from || (day && day >= f.from)) && (!f.to || (day && day <= f.to))
                && fits(f.state, e.state) && fits(f.city, e.city) && fits(f.category, e.category) && fits(f.source, e.source)
                && fits(f.brand, app?.brand) && (!f.stage || applicationStage(e) === f.stage) && (!f.filledBy || e.filled_by === f.filledBy)
                && (!f.assessed || (f.assessed === "yes" ? Boolean(as) : !as))
                && fits(f.fee, as?.fee_status) && fits(f.premises, app?.premises) && fits(f.ownership, app?.ownership_type) && fits(f.shopCategory, as?.shop_category)
                && (!t || [e.name, e.mobile, e.email, e.store_name, e.location, e.city, e.state, e.pincode, e.enquiry_no, app?.client_name, app?.store_name, app?.gst_number, app?.address, app?.email]
                    .some(v => String(v ?? "").toLowerCase().includes(t)));
        });
    }, [rows, asm, f, q]);
    const shown = useMemo(() => filtered.filter(e => !status || e.status === status), [filtered, status]);
    useEffect(() => { setPage(0); }, [status, asm, q, f]);

    const active = Object.values(f).filter(Boolean).length + (asm ? 1 : 0) + (q.trim() ? 1 : 0) + (status ? 1 : 0);
    const clearAll = () => { setF(NO_FILTERS); setAsm(""); setQ(""); setStatus(""); };
    const extraFields = ENQUIRY_FIELDS.filter(x => extra.includes(x.id));

    /* What the filters show, every field, newest first. */
    const exportAs = (kind: "xlsx" | "csv") => {
        if (!shown.length) return;
        const header = ENQUIRY_FIELDS.map(x => x.label);
        const data = shown.map(e => Object.fromEntries(ENQUIRY_FIELDS.map(x => [x.label, x.get(e) ?? ""])));
        const ws = XLSX.utils.json_to_sheet(data, { header });
        ws["!cols"] = header.map(h => ({ wch: Math.min(40, Math.max(10, h.length + 2)) }));
        const wb = XLSX.utils.book_new();
        XLSX.utils.book_append_sheet(wb, ws, "Franchise enquiries");
        const day = new Date().toLocaleDateString("en-CA", { timeZone: "Asia/Kolkata" });
        XLSX.writeFile(wb, `franchise-enquiries_${day}.${kind}`, { bookType: kind });
    };

    if (!rows) return <div className="flex justify-center py-16"><Loader2 className="h-6 w-6 animate-spin text-orange-500" /></div>;
    const count = (s: string) => filtered.filter(e => e.status === s).length;
    const pageRows = shown.slice(page * PAGE, page * PAGE + PAGE);
    const cell = (v: string | number | null) => (v == null || v === "" ? <span className="text-slate-300">—</span>
        : typeof v === "string" && /^https?:\/\//.test(v) ? <a href={v.split("\n")[0]} target="_blank" rel="noreferrer" onClick={ev => ev.stopPropagation()} className="font-semibold text-orange-700">{v.includes("\n") ? `${v.split("\n").length} photos` : "Open"}</a>
        : v);

    return (
        <div className="space-y-4">
            <div className="flex flex-wrap items-end justify-between gap-3">
                <div>
                    <h1 className="text-2xl font-black text-slate-900">Franchise Enquiries</h1>
                    <p className="text-sm text-slate-500">From the website's Become a Franchise form, and added by hand</p>
                </div>
                <div className="flex flex-wrap gap-2">
                    <Button variant="outline" disabled={!shown.length} onClick={() => exportAs("xlsx")}><Download className="mr-1.5 h-4 w-4" />Excel</Button>
                    <Button variant="outline" disabled={!shown.length} onClick={() => exportAs("csv")}><Download className="mr-1.5 h-4 w-4" />CSV</Button>
                    {canWrite && <Button onClick={() => setAdding(true)} className="bg-orange-500 font-bold hover:bg-orange-600"><Plus className="mr-1.5 h-4 w-4" />Add enquiry</Button>}
                </div>
            </div>

            {sync && <SyncBar sync={sync} canWrite={canWrite} onChanged={load} />}

            <div className="flex flex-wrap gap-2">
                {[{ id: "", label: "All", n: filtered.length }, ...STATUSES.map(s => ({ id: s.id, label: s.label, n: count(s.id) }))].map(c => (
                    <button key={c.id} type="button" onClick={() => setStatus(c.id)}
                        className={cn("grid min-w-[92px] rounded-lg border px-3 py-1.5 text-left", status === c.id ? "border-orange-400 bg-orange-50" : "border-slate-200 bg-white")}>
                        <span className="text-xs text-slate-500">{c.label}</span><span className="text-lg font-black tabular-nums text-slate-900">{c.n}</span>
                    </button>
                ))}
            </div>

            <div className="grid gap-2 rounded-xl border border-slate-200 bg-white p-3">
                <div className="flex flex-wrap items-center gap-2">
                    <div className="relative min-w-[240px] flex-1"><Search className="absolute left-2.5 top-2.5 h-4 w-4 text-slate-400" />
                        <Input value={q} onChange={e => setQ(e.target.value)} placeholder="Name, mobile, email, store, GST, address, city, state or pincode" className="h-9 pl-8" aria-label="Search" /></div>
                    <select value={asm} onChange={e => setAsm(e.target.value)} className={sel} aria-label="ASM">
                        <option value="">All ASMs</option>
                        <option value="none">No ASM</option>
                        <option value="ho">Head office only (older leads)</option>
                        {asms.map(a => <option key={a.id} value={a.id}>{a.name}{a.active ? "" : " (inactive)"}</option>)}
                    </select>
                    <label className="flex items-center gap-1.5 text-sm text-slate-600">From
                        <Input type="date" value={f.from} max={f.to || undefined} onChange={e => set("from")(e.target.value)} className="h-9 w-[150px]" aria-label="Received from" /></label>
                    <label className="flex items-center gap-1.5 text-sm text-slate-600">To
                        <Input type="date" value={f.to} min={f.from || undefined} onChange={e => set("to")(e.target.value)} className="h-9 w-[150px]" aria-label="Received to" /></label>
                </div>
                <div className="flex flex-wrap items-center gap-2">
                    <Pick label="State" value={f.state} onChange={set("state")} options={opts.states} blank="No state" />
                    <Pick label="City" value={f.city} onChange={set("city")} options={opts.cities} blank="No city" />
                    <Pick label="Type" value={f.category} onChange={set("category")} options={opts.categories} />
                    <Pick label="Source" value={f.source} onChange={set("source")} options={opts.sources} labels={Object.fromEntries(opts.sources.map(s => [s, sourceLabel(s)]))} />
                    <Pick label="Application" value={f.stage} onChange={set("stage")} options={["not_sent", "sent", "filled"]} labels={{ not_sent: "Form not sent", sent: "Sent, not filled", filled: "Filled" }} />
                    <Pick label="Filled by" value={f.filledBy} onChange={set("filledBy")} options={["applicant", "asm"]} labels={{ applicant: "Applicant", asm: "ASM" }} />
                    <Pick label="Applying for" value={f.brand} onChange={set("brand")} options={BRANDS.map(b => b.id)} labels={Object.fromEntries(BRANDS.map(b => [b.id, b.label]))} blank="Not filled" />
                    <Pick label="Premises" value={f.premises} onChange={set("premises")} options={PREMISES} blank="Not given" />
                    <Pick label="Ownership" value={f.ownership} onChange={set("ownership")} options={OWNERSHIP_TYPES} blank="Not given" />
                    <Pick label="Assessment" value={f.assessed} onChange={set("assessed")} options={["yes", "no"]} labels={{ yes: "Assessed by ASM", no: "Not assessed" }} />
                    <Pick label="Shop category" value={f.shopCategory} onChange={set("shopCategory")} options={SHOP_CATEGORIES} blank="Not given" />
                    <Pick label="Franchise fee" value={f.fee} onChange={set("fee")} options={FEE_STATUS} blank="Not given" />
                    <span className="ml-auto flex items-center gap-2">
                        <ColumnPicker extra={extra} onChange={setExtra} />
                        {active > 0 && <Button variant="ghost" size="sm" onClick={clearAll}><X className="mr-1 h-3.5 w-3.5" />Clear filters ({active})</Button>}
                    </span>
                </div>
            </div>

            <div className="overflow-x-auto rounded-xl border border-slate-200 bg-white">
                <table className="w-full min-w-[980px] text-sm">
                    <thead className="bg-slate-50 text-left text-xs uppercase tracking-wide text-slate-500">
                        <tr>{[...["Received", "Applicant", "Place", "Store", "Type", "ASM", "Status", "Application"], ...extraFields.map(x => x.label)].map(h => <th key={h} className="whitespace-nowrap px-3 py-2.5 font-bold">{h}</th>)}</tr>
                    </thead>
                    <tbody className="divide-y divide-slate-100">
                        {pageRows.map(e => (
                            <tr key={e.id} onClick={() => setOpenId(e.id)} className="cursor-pointer align-top hover:bg-orange-50/40">
                                <td className="whitespace-nowrap px-3 py-2.5 tabular-nums">{when(e.received_at)}<span className="block text-xs text-slate-400">{e.enquiry_no}{e.source !== "website" && ` · ${sourceLabel(e.source)}`}</span></td>
                                <td className="px-3 py-2.5"><span className="font-semibold text-slate-900">{e.name || "—"}</span><span className="block text-xs tabular-nums text-slate-500">{e.mobile}</span></td>
                                <td className="max-w-[240px] px-3 py-2.5">{placeText(e) || "—"}{e.pincode && <span className="block text-xs tabular-nums text-slate-500">{e.pincode}</span>}</td>
                                <td className="px-3 py-2.5">{e.store_name || "—"}{e.store_area && <span className="block text-xs text-slate-500">{e.store_area} sq ft</span>}</td>
                                <td className="px-3 py-2.5 text-slate-600">{e.category}</td>
                                <td className="px-3 py-2.5">{e.asm_name ? e.asm_name : e.admin_only ? <span className="text-slate-500">Head office only</span> : <span className="font-semibold text-rose-600">No ASM</span>}</td>
                                <td className="px-3 py-2.5"><Pill s={e.status} /></td>
                                <td className="px-3 py-2.5 text-xs text-slate-500">{e.filled_at ? (e.filled_by === "asm" ? "By ASM" : "By applicant") : e.form_sent_at ? `Sent ${when(e.form_sent_at)}` : "—"}{e.applied_brand && <StoreTypeTag b={e.applied_brand} />}</td>
                                {extraFields.map(x => <td key={x.id} className="max-w-[260px] break-words px-3 py-2.5 text-slate-700">{cell(x.get(e))}</td>)}
                            </tr>
                        ))}
                        {!pageRows.length && <tr><td colSpan={8 + extraFields.length} className="px-4 py-10 text-center text-slate-500">{rows.length ? "No enquiry matches." : "No enquiries yet."}</td></tr>}
                    </tbody>
                </table>
            </div>
            <div className="flex items-center justify-between text-sm text-slate-600">
                <span>{shown.length ? `${page * PAGE + 1}–${Math.min(shown.length, page * PAGE + PAGE)} of ${shown.length}` : "0 enquiries"}</span>
                <span className="flex gap-1">
                    <Button variant="outline" size="sm" disabled={page === 0} onClick={() => setPage(p => p - 1)}>Previous</Button>
                    <Button variant="outline" size="sm" disabled={(page + 1) * PAGE >= shown.length} onClick={() => setPage(p => p + 1)}>Next</Button>
                </span>
            </div>

            {adding && (
                <Dialog open onOpenChange={v => { if (!v) setAdding(false); }}>
                    <DialogContent className="max-h-[92vh] max-w-[calc(100%-1.5rem)] overflow-y-auto rounded-2xl sm:max-w-lg">
                        <DialogHeader>
                            <DialogTitle className="text-xl font-black">New enquiry</DialogTitle>
                            <DialogDescription className="sr-only">Add a franchise enquiry</DialogDescription>
                        </DialogHeader>
                        <NewEnquiryForm base="/franchise-enquiries/admin" asms={asms} onOpen={id => { setAdding(false); load(); setOpenId(id); }} />
                    </DialogContent>
                </Dialog>
            )}
            {openId && <EnquiryDialog id={openId} asms={asms} contactName={sync?.contact?.name ?? null} canWrite={canWrite} onClose={() => setOpenId(null)} onChanged={load} />}
        </div>
    );
}

/** One filter dropdown: "All …", an optional "blank" choice, then the values. */
function Pick({ label, value, onChange, options, labels, blank }: { label: string; value: string; onChange: (v: string) => void; options: string[]; labels?: Record<string, string>; blank?: string }) {
    return (
        <select value={value} onChange={e => onChange(e.target.value)} aria-label={label}
            className={cn(sel, value && "border-orange-400 bg-orange-50 font-semibold text-orange-900")}>
            <option value="">{label}: all</option>
            {blank && <option value={NONE}>{blank}</option>}
            {options.map(o => <option key={o} value={o}>{labels?.[o] ?? o}</option>)}
        </select>
    );
}

/** Extra columns for the table, from every field the enquiry, its form and the assessment carry. */
function ColumnPicker({ extra, onChange }: { extra: string[]; onChange: (v: string[]) => void }) {
    const pickable = ENQUIRY_FIELDS.filter(x => !BUILT_IN.has(x.id));
    const toggle = (id: string, on: boolean) => onChange(on ? pickable.map(x => x.id).filter(x => x === id || extra.includes(x)) : extra.filter(x => x !== id));
    return (
        <Popover>
            <PopoverTrigger asChild>
                <Button variant="outline" size="sm"><Columns3 className="mr-1.5 h-3.5 w-3.5" />Columns{extra.length ? ` (${extra.length})` : ""}</Button>
            </PopoverTrigger>
            <PopoverContent align="end" className="max-h-[70vh] w-80 overflow-y-auto p-3">
                <div className="mb-2 flex items-center justify-between">
                    <span className="text-sm font-bold text-slate-900">Show more columns</span>
                    {extra.length > 0 && <button type="button" onClick={() => onChange([])} className="text-xs font-semibold text-orange-700">Clear</button>}
                </div>
                {GROUPS.map(g => (
                    <div key={g} className="mb-2">
                        <p className="mb-1 text-[11px] font-black uppercase tracking-wide text-slate-400">{g === "Enquiry" ? "Enquiry" : g === "Application" ? "Application form" : "ASM assessment"}</p>
                        {pickable.filter(x => x.group === g).map(x => (
                            <label key={x.id} className="flex cursor-pointer items-center gap-2 rounded px-1 py-1 text-sm hover:bg-slate-50">
                                <Checkbox checked={extra.includes(x.id)} onCheckedChange={v => toggle(x.id, v === true)} />{x.label}
                            </label>
                        ))}
                    </div>
                ))}
            </PopoverContent>
        </Popover>
    );
}

/** The website sync: off until head office has seen what the first run brings in. */
function SyncBar({ sync, canWrite, onChanged }: { sync: SyncState; canWrite: boolean; onChanged: () => void }) {
    const { toast } = useToast();
    const [busy, setBusy] = useState<string | null>(null);
    const [preview, setPreview] = useState<{ fetched: number; added: number; updated: number; to_asm: number; no_asm: number; admin_only: number } | null>(null);
    const run = async (key: string, fn: () => Promise<any>) => {
        setBusy(key);
        try { return await fn(); }
        catch (e) { toast({ title: "Could not do it", description: getErrorMessage(e, "Try again"), variant: "destructive" }); return null; }
        finally { setBusy(null); }
    };
    const last = sync.last_result;
    return (
        <div className="grid gap-2 rounded-xl border border-slate-200 bg-white px-4 py-3 text-sm">
            <div className="flex flex-wrap items-center gap-x-4 gap-y-2">
                <span className="inline-flex items-center gap-2 font-bold text-slate-900"><CloudDownload className="h-4 w-4 text-orange-500" />Website sync</span>
                {!sync.key_set ? <span className="font-semibold text-rose-600">The portal key is not set on the server</span> : (
                    <>
                        <span className={cn("rounded-full px-2 py-0.5 text-xs font-bold", sync.enabled ? "bg-emerald-50 text-emerald-700" : "bg-slate-100 text-slate-600")}>{sync.enabled ? "On · every 5 minutes" : "Off"}</span>
                        {sync.last_run_at && <span className="text-slate-500">Last run {when(sync.last_run_at)}{last?.ok === false ? ` · failed: ${last.error}` : last ? ` · ${last.added ?? 0} new, ${last.updated ?? 0} changed` : ""}</span>}
                        {canWrite && (
                            <span className="ml-auto flex flex-wrap gap-2">
                                {sync.enabled ? (
                                    <>
                                        <Button size="sm" variant="outline" disabled={!!busy} onClick={() => run("now", async () => { const r = await api.post("/franchise-enquiries/admin/sync/run"); toast({ title: `${r.data.result.added} new, ${r.data.result.updated} changed` }); onChanged(); })}>
                                            {busy === "now" ? <Loader2 className="mr-1.5 h-3.5 w-3.5 animate-spin" /> : <RefreshCw className="mr-1.5 h-3.5 w-3.5" />}Sync now</Button>
                                        <Button size="sm" variant="ghost" disabled={!!busy} onClick={() => run("off", async () => { await api.post("/franchise-enquiries/admin/sync", { on: false }); onChanged(); })}>Turn off</Button>
                                    </>
                                ) : (
                                    <Button size="sm" variant="outline" disabled={!!busy} onClick={() => run("preview", async () => { const r = await api.post("/franchise-enquiries/admin/sync/preview"); setPreview(r.data.preview); })}>
                                        {busy === "preview" && <Loader2 className="mr-1.5 h-3.5 w-3.5 animate-spin" />}Check what will come in</Button>
                                )}
                            </span>
                        )}
                    </>
                )}
            </div>
            <ContactLine contact={sync.contact ?? null} canWrite={canWrite} onChanged={onChanged} />
            {preview && !sync.enabled && (
                <div className="flex flex-wrap items-center gap-x-4 gap-y-2 rounded-lg bg-orange-50 px-3 py-2 text-orange-900">
                    <span><b className="tabular-nums">{preview.added}</b> new enquiries{preview.updated ? <>, <b className="tabular-nums">{preview.updated}</b> already here</> : null}:</span>
                    <span><b className="tabular-nums">{preview.to_asm}</b> to an ASM by state</span>
                    <span><b className="tabular-nums">{preview.no_asm}</b> with no ASM in the state</span>
                    <span><b className="tabular-nums">{preview.admin_only}</b> older, head office only</span>
                    <Button size="sm" className="ml-auto bg-orange-500 font-bold hover:bg-orange-600" disabled={!!busy}
                        onClick={() => run("on", async () => { const r = await api.post("/franchise-enquiries/admin/sync", { on: true }); setPreview(null); toast({ title: r.data.result?.error ? `Sync on; first run failed: ${r.data.result.error}` : `Sync on: ${r.data.result?.added ?? 0} enquiries brought in` }); onChanged(); })}>
                        {busy === "on" && <Loader2 className="mr-1.5 h-3.5 w-3.5 animate-spin" />}Bring them in and keep syncing</Button>
                </div>
            )}
        </div>
    );
}

/** Who the application form message names for a state with no ASM; without one, those applicants get no form. */
function ContactLine({ contact, canWrite, onChanged }: { contact: SyncState["contact"] | null; canWrite: boolean; onChanged: () => void }) {
    const { toast } = useToast();
    const [edit, setEdit] = useState<{ name: string; phone: string } | null>(null);
    const [busy, setBusy] = useState(false);
    const save = async () => {
        if (!edit) return;
        setBusy(true);
        try { await api.put("/franchise-enquiries/admin/contact", edit); toast({ title: "Contact saved" }); setEdit(null); onChanged(); }
        catch (e) { toast({ title: "Could not save", description: getErrorMessage(e, "Try again"), variant: "destructive" }); }
        finally { setBusy(false); }
    };
    return (
        <div className="flex flex-wrap items-center gap-x-3 gap-y-2 border-t border-slate-100 pt-2">
            <span className="font-semibold text-slate-700">Form contact for states with no ASM</span>
            {edit ? (
                <>
                    <Input value={edit.name} onChange={e => setEdit({ ...edit, name: e.target.value })} placeholder="Name" aria-label="Contact name" maxLength={80} className="h-9 w-44" />
                    <Input value={edit.phone} onChange={e => setEdit({ ...edit, phone: e.target.value.replace(/\D/g, "").slice(0, 10) })} placeholder="10-digit mobile" aria-label="Contact mobile" inputMode="numeric" className="h-9 w-40 tabular-nums" />
                    <Button size="sm" disabled={busy} onClick={save}>{busy && <Loader2 className="mr-1.5 h-3.5 w-3.5 animate-spin" />}Save</Button>
                    <Button size="sm" variant="ghost" disabled={busy} onClick={() => setEdit(null)}>Cancel</Button>
                </>
            ) : (
                <>
                    {contact ? <span className="text-slate-900">{contact.name} · <span className="tabular-nums">{contact.phone}</span></span> : <span className="font-semibold text-rose-600">Not set: the form is not sent to them</span>}
                    {canWrite && <Button size="sm" variant="outline" onClick={() => setEdit({ name: contact?.name ?? "", phone: contact?.phone ?? "" })}>{contact ? "Change" : "Add"}</Button>}
                </>
            )}
        </div>
    );
}

function EnquiryDialog({ id, asms, contactName, canWrite, onClose, onChanged }: { id: string; asms: Asm[]; contactName: string | null; canWrite: boolean; onClose: () => void; onChanged: () => void }) {
    const { toast } = useToast();
    const [d, setD] = useState<EnquiryDetail | null>(null);
    const [note, setNote] = useState("");
    const [busy, setBusy] = useState(false);
    const [sending, setSending] = useState<"confirm" | "send" | "link" | null>(null);
    useEffect(() => { api.get(`/franchise-enquiries/admin/${id}`).then(r => setD(r.data.enquiry)).catch(e => { toast({ title: "Could not open it", description: getErrorMessage(e, "Try again"), variant: "destructive" }); onClose(); }); }, [id, toast, onClose]);
    const save = async (body: Record<string, unknown>, ok: string) => {
        setBusy(true);
        try { const r = await api.put(`/franchise-enquiries/admin/${id}`, body); setD(r.data.enquiry); toast({ title: ok }); onChanged(); return true; }
        catch (e) { toast({ title: "Could not save", description: getErrorMessage(e, "Try again"), variant: "destructive" }); return false; }
        finally { setBusy(false); }
    };
    const sendForm = async () => {
        setSending("send");
        try { const r = await api.post(`/franchise-enquiries/admin/${id}/send-form`); setD(r.data.enquiry); toast({ title: "Form sent on WhatsApp" }); onChanged(); setSending(null); }
        catch (e) { toast({ title: "Could not send", description: getErrorMessage(e, "Try again"), variant: "destructive" }); setSending("confirm"); }
    };
    const copyLink = async () => {
        setSending("link");
        try {
            const link = (await api.post(`/franchise-enquiries/admin/${id}/link`)).data.link as string;
            try { await navigator.clipboard.writeText(link); toast({ title: "Form link copied" }); } catch { window.prompt("Copy the form link", link); }
        } catch (e) { toast({ title: "Could not make the link", description: getErrorMessage(e, "Try again"), variant: "destructive" }); }
        finally { setSending(null); }
    };
    return (
        <Dialog open onOpenChange={v => { if (!v) onClose(); }}>
            <DialogContent className="max-h-[92vh] max-w-[calc(100%-1.5rem)] overflow-y-auto rounded-2xl sm:max-w-4xl">
                {!d ? <div className="flex justify-center py-16"><Loader2 className="h-6 w-6 animate-spin text-orange-500" /></div> : (
                    <>
                        <DialogHeader>
                            <DialogTitle className="flex flex-wrap items-center gap-2 pr-8 text-xl font-black">{d.name || "No name"}<Pill s={d.status} /></DialogTitle>
                            <DialogDescription>{[d.enquiry_no, sourceLabel(d.source), when(d.received_at), d.site_status && `Website status: ${d.site_status}`].filter(Boolean).join(" · ")}</DialogDescription>
                        </DialogHeader>
                        <div className="flex flex-wrap items-center gap-3 rounded-xl bg-slate-50 px-3 py-2.5 text-sm">
                            <label className="flex items-center gap-2 font-semibold text-slate-700">ASM
                                <select value={d.asm_id ?? ""} disabled={!canWrite || busy} onChange={e => save({ asm_id: e.target.value || null }, e.target.value ? "ASM changed" : "ASM removed")} className={sel}>
                                    <option value="">{d.admin_only ? "Head office only" : "No ASM"}</option>
                                    {asms.filter(a => a.active || a.id === d.asm_id).map(a => <option key={a.id} value={a.id}>{a.name}</option>)}
                                </select>
                            </label>
                            <label className="flex items-center gap-2 font-semibold text-slate-700">Status
                                <select value={d.status} disabled={!canWrite || busy} onChange={e => save({ status: e.target.value }, "Status saved")} className={sel}>
                                    {STATUSES.map(s => <option key={s.id} value={s.id}>{s.label}</option>)}
                                </select>
                            </label>
                            {d.asm_by && d.asm_name && <span className="text-xs text-slate-500">{d.asm_by === "state" ? `Given by state: ${d.state ?? ""}` : d.asm_by === "pincode" ? `Given by pincode ${d.pincode}` : d.asm_by === "asm" ? "Added by the ASM" : "Given by head office"}</span>}
                        </div>
                        {canWrite && !d.filled_at && (
                            <div className="flex flex-wrap items-center gap-2 rounded-xl border border-slate-200 px-3 py-2.5 text-sm">
                                <span className="font-semibold text-slate-700">Application form</span>
                                {d.form_sent_at && <span className="text-xs text-slate-500">Sent {when(d.form_sent_at)}{sentBy(d.form_sent_by)}</span>}
                                <span className="ml-auto flex flex-wrap items-center gap-2">
                                    {sending === "confirm" || sending === "send" ? (
                                        <>
                                            <span className="text-slate-700">Send to <b className="tabular-nums">{d.mobile}</b>{d.asm_name ?? contactName ? <> as from <b>{d.asm_name ?? contactName}</b></> : null}?</span>
                                            <Button size="sm" className="bg-green-600 font-bold hover:bg-green-700" disabled={sending === "send"} onClick={sendForm}>
                                                {sending === "send" ? <Loader2 className="mr-1.5 h-3.5 w-3.5 animate-spin" /> : <Send className="mr-1.5 h-3.5 w-3.5" />}Send</Button>
                                            <Button size="sm" variant="ghost" disabled={sending === "send"} onClick={() => setSending(null)}>Cancel</Button>
                                        </>
                                    ) : (
                                        <>
                                            <Button size="sm" className="bg-green-600 font-bold hover:bg-green-700" disabled={!d.mobile || !!sending} onClick={() => setSending("confirm")}>
                                                <Send className="mr-1.5 h-3.5 w-3.5" />{d.form_sent_at ? "Send again on WhatsApp" : "Send form on WhatsApp"}</Button>
                                            <Button size="sm" variant="outline" disabled={!!sending} onClick={copyLink}>
                                                {sending === "link" ? <Loader2 className="mr-1.5 h-3.5 w-3.5 animate-spin" /> : <Copy className="mr-1.5 h-3.5 w-3.5" />}Copy link</Button>
                                        </>
                                    )}
                                </span>
                            </div>
                        )}
                        <div className="grid gap-4 md:grid-cols-[minmax(0,1.3fr)_minmax(0,1fr)]">
                            <div className="grid content-start gap-4">
                                <section className="grid gap-2">
                                    <h3 className="text-sm font-black uppercase tracking-wide text-slate-500">{d.source === "website" ? "From the website" : "Enquiry"}</h3>
                                    <dl className="grid grid-cols-[8.5rem_minmax(0,1fr)] gap-x-3 gap-y-2 text-sm">
                                        {([["Mobile", d.mobile], ["Email", d.email], ["City", d.city ?? null], ["State", d.state ?? null], ["Place", d.city && d.state && d.location === `${d.city}, ${d.state}` ? null : d.location], ["Pincode", d.pincode], ["Proposed store", d.store_name], ["Store area", d.store_area && `${d.store_area} sq ft`], ["Type", d.category]] as [string, string | null][])
                                            .filter(([, v]) => v).map(([k, v]) => <div key={k} className="contents"><dt className="text-slate-500">{k}</dt><dd className="break-words text-slate-900">{v}</dd></div>)}
                                    </dl>
                                </section>
                                <section className="grid gap-2">
                                    <h3 className="text-sm font-black uppercase tracking-wide text-slate-500">Application{d.filled_at && <span className="ml-2 font-semibold normal-case tracking-normal text-slate-400">{d.filled_by === "asm" ? `filled by ${d.filled_by_name ?? "the ASM"}` : "filled by the applicant"} · {when(d.filled_at)}</span>}</h3>
                                    {d.application ? <ApplicationSummary app={d.application} /> : <p className="text-sm text-slate-500">{d.form_sent_at ? `Form sent ${when(d.form_sent_at)}${sentBy(d.form_sent_by)}; not filled yet.` : "Not filled yet."}</p>}
                                </section>
                                {d.assessment && (
                                    <section className="grid gap-2">
                                        <h3 className="text-sm font-black uppercase tracking-wide text-slate-500">ASM assessment</h3>
                                        <AssessmentSummary a={d.assessment} />
                                    </section>
                                )}
                            </div>
                            <section className="grid content-start gap-3 rounded-xl border border-slate-200 p-3">
                                <h3 className="text-sm font-black uppercase tracking-wide text-slate-500">History</h3>
                                <ol className="grid gap-2.5">
                                    {[...d.history].reverse().map((h, i) => (
                                        <li key={i} className="grid grid-cols-[10px_minmax(0,1fr)] gap-2.5 text-sm">
                                            <span className="mt-1.5 h-2 w-2 rounded-full bg-orange-400" />
                                            <span className="min-w-0"><span className="break-words">{historyText(h)}</span><span className="block text-xs text-slate-400">{when(h.at)}{h.by ? ` · ${h.by}` : ""}</span></span>
                                        </li>
                                    ))}
                                </ol>
                                {canWrite && (
                                    <div className="grid gap-2">
                                        <textarea value={note} onChange={e => setNote(e.target.value)} rows={2} placeholder="Note for this enquiry" aria-label="Note" className="rounded-md border border-slate-300 px-3 py-2 text-sm" />
                                        <Button size="sm" variant="outline" disabled={!note.trim() || busy} onClick={async () => { if (await save({ note }, "Note saved")) setNote(""); }}>Save note</Button>
                                    </div>
                                )}
                            </section>
                        </div>
                    </>
                )}
            </DialogContent>
        </Dialog>
    );
}
