import { useMemo, useState } from "react";
import { CheckCircle2, Clock, Search, SlidersHorizontal, XCircle } from "lucide-react";
import { Button } from "@/components/ui/button";
import { Input } from "@/components/ui/input";
import { useLanguage } from "@/contexts/LanguageContext";
import { cn } from "@/lib/utils";
import { SET_KINDS, type SetKind, type Sets } from "@/lib/buyMoreReader";
import { SET_LABEL, setsLine, shortDay, stampDay, type BuyMoreInvoice } from "@/lib/sellMore";
import { RejectionNote } from "./RejectionNote";
import { istDay, rangeKeyOf, rangeOf, type RangeKey } from "@/lib/dateRange";

/**
 * A store's Buy More invoices with filters: status (approved first), invoice
 * number, invoice dates, and a set kind; the shown invoices' sets add up at
 * the top. Stores and distributors (for one store) use it.
 */

type Status = BuyMoreInvoice["status"] | "all";
const PAGE = 20;
const setsTotal = (s: Sets) => SET_KINDS.reduce((n, k) => n + (s[k] || 0), 0);
/* Which date the range and order use: the invoice's own, when it was sent, or when head office approved or rejected it. */
type By = "invoice" | "sent" | "reviewed";
const dayOf = (i: BuyMoreInvoice, by: By) =>
    by === "invoice" ? i.invoice_date.slice(0, 10) : by === "sent" ? istDay(i.created_at) : i.reviewed_at && i.status !== "pending" ? istDay(i.reviewed_at) : "";

export function BuyMoreInvoices({ invoices, onSendAgain }: { invoices: BuyMoreInvoice[]; onSendAgain?: (i: BuyMoreInvoice) => void }) {
    const { tr, locale } = useLanguage();
    const count = (s: Status) => (s === "all" ? invoices.length : invoices.filter(i => i.status === s).length);
    const [status, setStatus] = useState<Status>(() => (invoices.some(i => i.status === "approved") ? "approved" : "all"));
    const [q, setQ] = useState("");
    const [from, setFrom] = useState("");
    const [to, setTo] = useState("");
    const [kind, setKind] = useState<SetKind | "">("");
    const [sort, setSort] = useState<"new" | "old">("new");
    const [by, setBy] = useState<By>("invoice");
    const [limit, setLimit] = useState(PAGE);
    const [filters, setFilters] = useState(false);

    const shown = useMemo(() => {
        const needle = q.trim().toLowerCase();
        return invoices
            .filter(i => (status === "all" || i.status === status)
                && (!needle || i.invoice_no.toLowerCase().includes(needle))
                && (by !== "reviewed" || i.status !== "pending")
                && (!from || dayOf(i, by) >= from)
                && (!to || dayOf(i, by) <= to)
                && (!kind || (i.sets[kind] || 0) > 0))
            .sort((a, b) => {
                const d = dayOf(a, by).localeCompare(dayOf(b, by)) || a.created_at.localeCompare(b.created_at);
                return sort === "new" ? -d : d;
            });
    }, [invoices, status, q, from, to, kind, sort, by]);

    const sums = useMemo(() => {
        const t = Object.fromEntries(SET_KINDS.map(k => [k, 0])) as Sets;
        for (const i of shown) for (const k of SET_KINDS) t[k] += i.sets[k] || 0;
        return t;
    }, [shown]);
    const filterCount = [from || to, kind, sort === "old", by !== "invoice"].filter(Boolean).length;
    const filtered = Boolean(q.trim() || from || to || kind);
    const clear = () => { setQ(""); setFrom(""); setTo(""); setKind(""); setLimit(PAGE); };
    const active = rangeKeyOf(from, to);
    const quick = (k: RangeKey) => { const r = active === k ? { from: "", to: "" } : rangeOf(k); setFrom(r.from); setTo(r.to); setLimit(PAGE); };
    const ranges: [RangeKey, string][] = [
        ["today", tr("Today", "आज")], ["yesterday", tr("Yesterday", "कल")], ["7d", tr("Last 7 days", "पिछले 7 दिन")],
        ["month", tr("This month", "इस महीने")], ["last_month", tr("Last month", "पिछले महीने")],
    ];

    const chips: [Status, string][] = [
        ["approved", tr("Approved", "मंज़ूर")], ["pending", tr("Waiting", "बाकी")], ["rejected", tr("Rejected", "अस्वीकृत")], ["all", tr("All", "सभी")],
    ];

    return (
        <div className="space-y-3">
            <div className="flex flex-wrap gap-2" role="group" aria-label={tr("Invoice status", "इनवॉइस की स्थिति")}>
                {chips.map(([v, text]) => (
                    <button key={v} type="button" aria-pressed={status === v} onClick={() => { setStatus(v); setLimit(PAGE); }}
                        className={cn("h-9 rounded-full border px-3.5 text-sm font-semibold", status === v ? "border-slate-900 bg-slate-900 text-white" : "border-slate-200 bg-white text-slate-700 hover:border-slate-300")}>
                        {text} <span className={cn("tabular-nums", status === v ? "text-slate-300" : "text-slate-400")}>{count(v)}</span>
                    </button>
                ))}
            </div>

            <div className="flex gap-2">
                <label className="relative block min-w-0 flex-1">
                    <span className="sr-only">{tr("Invoice number", "इनवॉइस नंबर")}</span>
                    <Search className="pointer-events-none absolute left-3 top-1/2 h-4 w-4 -translate-y-1/2 text-slate-400" />
                    <Input value={q} onChange={e => { setQ(e.target.value); setLimit(PAGE); }} placeholder={tr("Invoice number", "इनवॉइस नंबर")} className="h-10 pl-9" />
                </label>
                <Button type="button" variant="outline" className={cn("h-10 shrink-0 bg-white", filters && "border-slate-900")} aria-expanded={filters} onClick={() => setFilters(v => !v)}>
                    <SlidersHorizontal className="mr-1.5 h-4 w-4" />{tr("Filters", "फ़िल्टर")}{filterCount > 0 && <span className="ml-1.5 rounded-full bg-orange-500 px-1.5 text-xs font-bold text-white">{filterCount}</span>}
                </Button>
            </div>
            {filters && <div className="space-y-3 rounded-xl border border-slate-200 bg-white p-3">
                <div className="grid gap-2 sm:grid-cols-2 lg:grid-cols-4">
                    <label className="flex items-center gap-2 text-xs font-semibold text-slate-600">{tr("From", "से")}
                        <Input type="date" value={from} max={to || undefined} onChange={e => { setFrom(e.target.value); setLimit(PAGE); }} className="h-10 min-w-0 flex-1" />
                    </label>
                    <label className="flex items-center gap-2 text-xs font-semibold text-slate-600">{tr("To", "तक")}
                        <Input type="date" value={to} min={from || undefined} onChange={e => { setTo(e.target.value); setLimit(PAGE); }} className="h-10 min-w-0 flex-1" />
                    </label>
                    <select value={kind} onChange={e => { setKind(e.target.value as SetKind | ""); setLimit(PAGE); }} aria-label={tr("Has sets of", "इन सेट वाले")} className="h-10 rounded-md border border-input bg-white px-3 text-sm">
                        <option value="">{tr("All series", "सभी सीरीज़")}</option>
                        {SET_KINDS.map(k => <option key={k} value={k}>{k === "other" ? tr("Any other", "कोई अन्य") : SET_LABEL[k]}</option>)}
                    </select>
                    <select value={sort} onChange={e => setSort(e.target.value as "new" | "old")} aria-label={tr("Order", "क्रम")} className="h-10 rounded-md border border-input bg-white px-3 text-sm">
                        <option value="new">{tr("Newest first", "नया पहले")}</option>
                        <option value="old">{tr("Oldest first", "पुराना पहले")}</option>
                    </select>
                </div>

                <div className="flex flex-wrap items-center gap-1.5">
                    <select value={by} onChange={e => { setBy(e.target.value as By); setLimit(PAGE); }} aria-label={tr("Dates by", "तारीख़ किसकी")} className="h-8 rounded-full border border-slate-200 bg-white px-3 text-xs font-semibold text-slate-700">
                        <option value="invoice">{tr("By invoice date", "इनवॉइस की तारीख़ से")}</option>
                        <option value="sent">{tr("By date sent", "भेजने की तारीख़ से")}</option>
                        <option value="reviewed">{tr("By date approved / rejected", "मंज़ूर / अस्वीकृत होने की तारीख़ से")}</option>
                    </select>
                    {ranges.map(([k, text]) => (
                        <button key={k} type="button" aria-pressed={active === k} onClick={() => quick(k)}
                            className={cn("h-8 rounded-full border px-3 text-xs font-semibold", active === k ? "border-slate-900 bg-slate-900 text-white" : "border-slate-200 bg-white text-slate-600 hover:border-slate-300")}>{text}</button>
                    ))}
                </div>
            </div>}

            <div className="flex flex-wrap items-center justify-between gap-2 rounded-xl bg-slate-50 px-3 py-2.5 text-sm">
                <p className="text-slate-700">
                    <span className="font-bold text-slate-900">{shown.length} {shown.length === 1 ? tr("invoice", "इनवॉइस") : tr("invoices", "इनवॉइस")}</span>
                    {" · "}<span className="font-bold text-slate-900">{setsTotal(sums)} {tr("sets", "सेट")}</span>
                    {setsTotal(sums) > 0 && <span className="text-slate-600"> · {setsLine(sums, tr("Any other", "कोई अन्य"))}</span>}
                </p>
                {filtered && <button type="button" onClick={clear} className="text-sm font-semibold text-orange-700 underline">{tr("Clear filters", "फ़िल्टर हटाएँ")}</button>}
            </div>

            {shown.length ? (
                <ul className="divide-y divide-slate-100 rounded-xl border border-slate-200 bg-white">
                    {shown.slice(0, limit).map(i => (
                        <li key={i.id} className="space-y-1 px-4 py-3 text-sm">
                            <div className="flex flex-wrap items-start justify-between gap-2">
                                <div className="min-w-0">
                                    <p className="font-bold text-slate-900">{tr("Invoice", "इनवॉइस")} {i.invoice_no} · {shortDay(i.invoice_date, locale)}</p>
                                    <p className="text-xs text-slate-500">{tr("Sent", "भेजा")} {stampDay(i.created_at, locale)}{i.reviewed_at && i.status !== "pending" ? ` · ${i.status === "approved" ? tr("approved", "मंज़ूर") : tr("rejected", "अस्वीकृत")} ${stampDay(i.reviewed_at, locale)}` : ""}</p>
                                </div>
                                <div className="flex items-center gap-2">
                                    <span className="text-base font-black tabular-nums text-slate-900">{setsTotal(i.sets)}</span>
                                    <span className={cn("inline-flex items-center gap-1 rounded-full px-2.5 py-0.5 text-xs font-bold", i.status === "approved" ? "bg-emerald-100 text-emerald-800" : i.status === "rejected" ? "bg-rose-100 text-rose-800" : "bg-amber-100 text-amber-800")}>
                                        {i.status === "approved" ? <CheckCircle2 className="h-3.5 w-3.5" /> : i.status === "rejected" ? <XCircle className="h-3.5 w-3.5" /> : <Clock className="h-3.5 w-3.5" />}
                                        {i.status === "approved" ? tr("Approved", "मंज़ूर") : i.status === "rejected" ? tr("Rejected", "अस्वीकृत") : tr("Waiting for approval", "मंज़ूरी बाकी")}
                                    </span>
                                </div>
                            </div>
                            <p className="text-slate-600">{setsLine(i.sets, tr("Any other", "कोई अन्य"))}</p>
                            {i.review_note && <RejectionNote note={i.review_note} className={i.status === "rejected" ? "text-rose-700" : "text-slate-600"} />}
                            <p className="flex flex-wrap items-center gap-x-3 gap-y-1 text-xs">
                                {i.files.map(f => <a key={f.url} href={f.url} target="_blank" rel="noreferrer" className="font-medium text-orange-700 underline">{f.name}</a>)}
                                {i.status === "rejected" && onSendAgain && <Button size="sm" variant="outline" className="h-7 text-xs" onClick={() => onSendAgain(i)}>{tr("Send again", "फिर से भेजें")}</Button>}
                            </p>
                        </li>
                    ))}
                </ul>
            ) : <p className="rounded-xl border border-dashed border-slate-200 px-4 py-6 text-center text-sm text-slate-500">{invoices.length ? tr("No invoice matches these filters.", "इन फ़िल्टर में कोई इनवॉइस नहीं।") : tr("No invoices yet.", "अभी कोई इनवॉइस नहीं।")}</p>}

            {shown.length > limit && (
                <div className="flex justify-center"><Button variant="outline" onClick={() => setLimit(n => n + PAGE)}>{tr(`Show more (${shown.length - limit} left)`, `और दिखाएँ (${shown.length - limit} बाकी)`)}</Button></div>
            )}
        </div>
    );
}
