import { Fragment, useEffect, useMemo, useRef, useState } from "react";
import { ArrowLeft, ChevronDown, ChevronRight, Download, ExternalLink, Loader2, RefreshCw, Search } from "lucide-react";
import api, { getErrorMessage } from "@/lib/api";
import { Button } from "@/components/ui/button";
import { Input } from "@/components/ui/input";
import { Dialog, DialogContent, DialogDescription, DialogHeader, DialogTitle } from "@/components/ui/dialog";
import { cn, downloadCSV } from "@/lib/utils";
import { filterStores } from "@/lib/storeSearch";
import { PART_TITLE, shortDay, stampDay, type ProgramPart } from "@/lib/sellMore";
import type { Sets } from "@/lib/buyMoreReader";
import { saveProgram, setProgramFileTag, when, type Row, type SheetPart } from "./programWorkbook";
import { forMonth, reportMonths } from "./programMonth";

/**
 * The detailed view of the Sell More Earn More program (11 Dec 2026): read
 * only, opened from its own button so the working tabs stay as they are.
 * Who did what, how it is counted and what each store receives, for all three
 * parts: Sell More, Buy More (old rule and live value rule side by side) and
 * the Thailand scheme, plus every invoice and a leaderboard.
 */

export interface StoreInfo { store_id: string; store_name: string; store_code: string | null; city: string | null; state: string | null; type: string | null; option: "sell_more" | "buy_more" | null; distributors: string[]; asm: string | null }
export interface SellMonth { tier: string | null; target: number | null; calculated: number; store_points: number; warranties: number; no_series: number; reward: "requested" | "sent" | null; reward_sets: number | null; due_sets: number; earned_sets: number; claimed_sets: number; sent_sets?: number }
export interface Foc { approved: number; waiting: number; ready: number; total: number }
/** Sets of one product in one scheme: sold, the part that earned FOC sets, and its share of those FOC sets. */
export interface SoldLine { scheme: "sell_more" | "buy_more" | "thailand"; series: string; product: string | null; sold: number; used: number; foc: number }
export interface Chosen { trips: number; covers: number }
export interface SellStore { foc: Foc; sold: SoldLine[]; store_id: string; store_name: string; store_code: string | null; city: string | null; state: string | null; months: Record<string, SellMonth> }
export interface Split { mixes: number; twelve: number; free: number; carry: Sets; stood_in: { set: string; place: string; n: number }[]; how: string[] }
export interface BuyStore extends StoreInfo { sent: number; approved_invoices: number; waiting: number; rejected: number; approved: Sets; used: Sets; available: Sets; old: Split; new: Split; requested: number; given: number; foc: Foc; sold: SoldLine[] }
export interface ThaiStore extends StoreInfo { sent: number; approved_invoices: number; waiting: number; rejected: number; sportz: number; any: number; option1: number; option2: number; qualifications: number; amaze: number; buy_more_invoices: number; left: number; approved_reward: Chosen; waiting_reward: Chosen; foc: Foc; sold: SoldLine[] }
export interface Invoice extends StoreInfo { id: string; track: "buy_more" | "thailand"; invoice_no: string; invoice_date: string; status: "pending" | "approved" | "rejected"; sets: Sets; thailand_sets: { sportz: number; any: number } | null; review_note: string | null; reviewed_at: string | null; reviewed_by: string | null; created_at: string; files: { name: string; url: string }[]; added_by: string }
export interface Report {
    generated_at: string;
    sell: { months: { key: string; label: string }[]; tiers: { id: string; name: string }[]; stores: SellStore[];
        products: { store_id: string; month: string; series: string | null; product: string; warranties: number; points: number }[];
        requests: { store_id: string; month: string; sets: number; points: number; status: string; note: string | null; requested_at: string | null; sent_at: string | null }[] };
    free_requests: { store_id: string; offer1: number; offer2: number; used: Sets | null; status: string; note: string | null; requested_at: string; sent_at: string | null }[];
    thailand_requests: { store_id: string; status: string; qualifications: number; trips: number; amaze: number; note: string | null; requested_at: string; reviewed_at: string | null; reviewed_by_name: string | null }[];
    buy: BuyStore[]; thailand: ThaiStore[]; invoices: Invoice[]; stores: StoreInfo[];
}

type Tab = "summary" | "compare" | "sell" | "buy" | "thailand" | "leaders" | "invoices" | "who";
const TABS: [Tab, string][] = [["summary", "Summary"], ["compare", "Sold vs FOC"], ["sell", "Sell More Earn More"], ["buy", "Buy More Get More"], ["thailand", "Thailand Trip 2027"], ["leaders", "Leaderboard"], ["invoices", "Invoices"], ["who", "Who is in what"]];

const K = ["velora", "doble", "signature", "emporio", "other"] as const;
const AB: Record<string, string> = { velora: "V", doble: "D", signature: "S", emporio: "E", other: "O" };
const NM: Record<string, string> = { velora: "Velora", doble: "Doble", signature: "Signature", emporio: "Emporio", other: "Other" };
const tot = (s: Sets) => K.reduce((n, k) => n + (s[k] || 0), 0);
const short = (s: Sets) => K.filter(k => s[k]).map(k => `${s[k]}${AB[k]}`).join(" ") || "0";
const pct = (a: number, b: number | null) => (b ? `${Math.round((a / b) * 100)}%` : "–");
const num = (n: number) => n.toLocaleString("en-IN", { maximumFractionDigits: 2 });
const place = (s: StoreInfo) => [s.store_code, s.city, s.state].filter(Boolean).join(" · ");
const OPTION: Record<string, string> = { sell_more: "Sell More Earn More", buy_more: "Buy More Get More" };
const receives = (x: Split) => {
    const p = [x.mixes && `${x.mixes} on 7+1`, x.twelve && `${x.twelve} on 12+1`].filter(Boolean).join(" + ");
    return (p ? `${p} = ${x.free} free` : "Nothing yet") + (tot(x.carry) ? `; ${tot(x.carry)} carry forward` : "");
};
const stood = (x: Split) => x.stood_in.map(s => `${s.n} ${NM[s.set]} as ${NM[s.place]}`).join(", ");

/* ─── small parts ─── */
const Th = ({ children, className }: { children?: React.ReactNode; className?: string }) => <th className={cn("whitespace-nowrap border-b border-slate-200 bg-slate-50 px-2 py-2 text-left text-xs font-bold text-slate-700", className)}>{children}</th>;
const Td = ({ children, className, ...p }: React.TdHTMLAttributes<HTMLTableCellElement>) => <td {...p} className={cn("border-b border-slate-100 px-2 py-1.5 align-top text-sm", className)}>{children}</td>;
const N = ({ children, className }: { children: React.ReactNode; className?: string }) => <Td className={cn("text-right tabular-nums", className)}>{children}</Td>;
// eslint-disable-next-line @typescript-eslint/no-explicit-any
const Chips = ({ value, set, items }: { value: string; set: (v: any) => void; items: [string, string][] }) => (
    <div className="flex flex-wrap gap-1 rounded-lg border border-slate-200 bg-slate-50 p-1 text-sm font-semibold">
        {items.map(([k, l]) => <button key={k} type="button" aria-pressed={value === k} onClick={() => set(k)} className={cn("rounded-md px-3 py-1.5", value === k ? "bg-white text-orange-700 shadow-sm" : "text-slate-600 hover:text-slate-900")}>{l}</button>)}
    </div>
);
const Rule = ({ title, children }: { title: string; children: React.ReactNode }) => (
    <section className="rounded-xl border border-slate-200 bg-white p-4"><h3 className="mb-2 text-sm font-bold text-slate-900">{title}</h3><div className="space-y-1 text-sm text-slate-700">{children}</div></section>
);
const Figs = ({ rows }: { rows: [string, React.ReactNode, React.ReactNode?][] }) => (
    <table className="w-full text-sm"><tbody>{rows.map(([l, v, n]) => <tr key={l} className="border-b border-slate-100 last:border-0"><td className="py-1.5 pr-2 text-slate-700">{l}{n && <span className="block text-xs text-slate-500">{n}</span>}</td><td className="py-1.5 text-right align-top font-bold tabular-nums">{v}</td></tr>)}</tbody></table>
);
const StoreName = ({ s, open }: { s: StoreInfo | SellStore; open: (id: string) => void }) => (
    <button type="button" onClick={() => open(s.store_id)} className="text-left">
        <span className="block font-semibold text-slate-900 hover:text-orange-700 hover:underline">{s.store_name}</span>
        <span className="block text-xs text-slate-500">{place(s as StoreInfo)}</span>
    </button>
);
const Status = ({ s }: { s: Invoice["status"] }) => <span className={cn("rounded px-1.5 py-0.5 text-xs font-semibold", s === "approved" ? "bg-emerald-50 text-emerald-700" : s === "rejected" ? "bg-rose-50 text-rose-700" : "bg-amber-50 text-amber-800")}>{s === "pending" ? "Waiting" : s === "approved" ? "Approved" : "Rejected"}</span>;
const invSets = (i: Invoice) => (i.track === "thailand" ? (i.thailand_sets ? `${i.thailand_sets.sportz} Sportz + ${i.thailand_sets.any} any` : "Not counted") : short(i.sets));
const isImage = (f: { name: string; url: string }) => /\.(jpe?g|png|webp|gif)$/i.test(f.url || f.name);
const isPdf = (f: { name: string; url: string }) => /\.pdf$/i.test(f.url || f.name);
/** The line of a rejection that says why, not the greeting. */
const why = (n: string) => n.split("\n").map(l => l.trim()).find(l => /reason|not valid|already|not covered|old dealer price|eligible/i.test(l)) ?? n.slice(0, 140);
/** An invoice's files: a small preview of a photo, a labelled box for a PDF; each opens in a new tab. */
const Files = ({ i }: { i: Invoice }) => (
    <div className="flex flex-wrap gap-1.5">
        {i.files.map((f, n) => (
            <a key={f.url} href={f.url} target="_blank" rel="noreferrer" title={`Open ${f.name}`} className="group text-xs font-semibold text-orange-700 hover:underline">
                {isImage(f)
                    ? <img src={f.url} alt={`Invoice ${i.invoice_no}, file ${n + 1}`} loading="lazy" className="h-12 w-12 rounded border border-slate-200 object-cover group-hover:border-orange-400" />
                    : <span className="flex h-12 items-center gap-1 rounded border border-slate-200 px-2 group-hover:border-orange-400"><ExternalLink className="h-3 w-3" />{isPdf(f) ? "PDF" : "File"} {n + 1}</span>}
            </a>
        ))}
        {!i.files.length && <span className="text-xs text-slate-400">No file</span>}
    </div>
);

/** A store's invoices with their files, shown under every row that has invoices. */
function InvoiceList({ list, scheme = true }: { list: Invoice[]; scheme?: boolean }) {
    if (!list.length) return <p className="py-2 text-sm text-slate-500">No invoices.</p>;
    return (
        <div className="overflow-x-auto rounded-lg border border-slate-200 bg-white">
            <table className="w-full min-w-[760px]">
                <thead><tr><Th>Invoice</Th>{scheme && <Th>Scheme</Th>}<Th>Sets</Th><Th>Status</Th><Th>Sent · added by</Th><Th>Files</Th></tr></thead>
                <tbody>
                    {[...list].sort((a, b) => b.invoice_date.localeCompare(a.invoice_date)).map(i => (
                        <tr key={i.id}>
                            <Td className="whitespace-nowrap"><b>{i.invoice_no}</b><span className="block text-xs text-slate-500">dated {shortDay(i.invoice_date)}</span></Td>
                            {scheme && <Td className="text-xs">{i.track === "thailand" ? "Thailand" : "Buy More"}</Td>}
                            <Td className="whitespace-nowrap tabular-nums">{invSets(i)}</Td>
                            <Td><Status s={i.status} />{i.reviewed_at && <span className="block text-xs text-slate-500">{stampDay(i.reviewed_at)}</span>}{i.status === "rejected" && i.review_note && <span className="block max-w-[18rem] text-xs text-rose-700" title={i.review_note}>{why(i.review_note)}</span>}</Td>
                            <Td className="text-xs"><span className="tabular-nums">{stampDay(i.created_at)}</span><span className="block text-slate-500">{i.added_by}</span></Td>
                            <Td><Files i={i} /></Td>
                        </tr>
                    ))}
                </tbody>
            </table>
        </div>
    );
}
/** Unstitch Steering Covers for each Thailand qualification not taken as the trip. */
const COVERS = 180;
const invOf = (r: Report, id: string, track?: Invoice["track"]) => r.invoices.filter(i => i.store_id === id && (!track || i.track === track));
const Toggle = ({ open: o, onClick, label }: { open: boolean; onClick: () => void; label: string }) => (
    <button type="button" aria-expanded={o} aria-label={label} onClick={onClick} className="rounded p-1 hover:bg-slate-100">{o ? <ChevronDown className="h-4 w-4" /> : <ChevronRight className="h-4 w-4" />}</button>
);

/* A long table scrolls inside its own box, so its headings and its total line stay in view. */
const BOX = "max-h-[max(20rem,calc(94vh-22rem))] overflow-auto rounded-xl border border-slate-200 bg-white";
const HEAD = "sticky top-0 z-10";
const Total = ({ children }: { children: React.ReactNode }) => <tfoot className="sticky bottom-0 z-10 [&_td]:border-t-2 [&_td]:border-slate-300 [&_td]:bg-orange-50 [&_td]:shadow-[0_12px_0_0_#fff7ed] [&_td]:font-bold [&_td]:text-slate-900">{children}</tfoot>;
const sumOf = <T,>(list: T[], f: (x: T) => number) => list.reduce((n, x) => n + f(x), 0);
const stores = (n: number) => `${n} store${n === 1 ? "" : "s"}`;
const addFoc = (list: Foc[]): Foc => ({ approved: sumOf(list, f => f.approved), waiting: sumOf(list, f => f.waiting), ready: sumOf(list, f => f.ready), total: sumOf(list, f => f.total) });
/** "10 approved · 2 waiting · 5 not asked yet", only what there is. */
const focText = (f: Foc) => [f.approved && `${f.approved} approved`, f.waiting && `${f.waiting} waiting`, f.ready && `${f.ready} not asked yet`].filter(Boolean).join(" · ");
const chosenText = (c: Chosen) => [c.trips && `${c.trips} trip${c.trips === 1 ? "" : "s"}`, c.covers && `${num(c.covers)} covers`].filter(Boolean).join(" + ");

/* ─── the download ─── */

const STATUS: Record<string, string> = { pending: "Waiting", requested: "Waiting", approved: "Approved", sent: "Given", rejected: "Rejected" };
/** Who a line is about, the same columns on every tab of the file. */
const who = (r: Report, id: string): Row => {
    const s = r.stores.find(x => x.store_id === id);
    return { Store: s?.store_name ?? "", Code: s?.store_code ?? "", City: s?.city ?? "", State: s?.state ?? "", Distributor: s?.distributors.join(", ") ?? "", ASM: s?.asm ?? "" };
};
const numbersOf = (list: Invoice[]): Row => Object.fromEntries((["approved", "pending", "rejected"] as const).map(st => [`${STATUS[st]} invoice nos`, list.filter(i => i.status === st).map(i => i.invoice_no).join(", ")]));
/** Every invoice on its own line: number, date, sets of each series, status and why, and links to its files. */
function invoiceSheet(r: Report, list: Invoice[]): SheetPart {
    const buy = list.some(i => i.track === "buy_more"), thai = list.some(i => i.track === "thailand");
    const files = Math.max(0, ...list.map(i => i.files.length));
    const total = (i: Invoice) => (i.track === "thailand" ? (i.thailand_sets ? i.thailand_sets.sportz + i.thailand_sets.any : 0) : tot(i.sets));
    const sets = (l: Invoice[]): Row => {
        const b = l.filter(i => i.track === "buy_more"), t = l.filter(i => i.track === "thailand");
        return {
            ...(buy ? Object.fromEntries(K.map(k => [NM[k], b.length ? sumOf(b, i => i.sets[k] || 0) : ""])) : {}),
            ...(thai ? { Sportz: t.length ? sumOf(t, i => i.thailand_sets?.sportz ?? 0) : "", "Any other series": t.length ? sumOf(t, i => i.thailand_sets?.any ?? 0) : "" } : {}),
            "Total sets": sumOf(l, total),
        };
    };
    const sorted = [...list].sort((a, b) => b.invoice_date.localeCompare(a.invoice_date) || a.store_name.localeCompare(b.store_name));
    return {
        name: "Invoices",
        rows: sorted.map(i => ({
            "Invoice no": i.invoice_no, "Invoice date": i.invoice_date, ...who(r, i.store_id), ...(buy && thai ? { Scheme: i.track === "thailand" ? "Thailand" : "Buy More" } : {}),
            ...sets([i]), Status: STATUS[i.status], "Sent on": when(i.created_at), "Added by": i.added_by, "Reviewed on": when(i.reviewed_at), "Reviewed by": i.reviewed_by ?? "", Note: i.review_note ?? "",
            ...Object.fromEntries(Array.from({ length: files }, (_, n) => [`File ${n + 1}`, i.files[n]?.url ?? ""])),
        })),
        totals: (["approved", "pending", "rejected"] as const).map(st => ({ st, l: list.filter(i => i.status === st) })).filter(x => x.l.length)
            .map(x => ({ "Invoice no": `TOTAL ${STATUS[x.st]}`, Store: `${x.l.length} invoice${x.l.length === 1 ? "" : "s"}`, ...sets(x.l), Status: STATUS[x.st] })),
        links: Object.fromEntries(Array.from({ length: files }, (_, n) => [`File ${n + 1}`, "Open"])),
    };
}
/** A scheme's invoices for the stores on screen; with nothing filtered, all of them, also of a store that has since changed option. */
const invoicesFor = (r: Report, track: Invoice["track"], ids: Set<string>, all: boolean) => r.invoices.filter(i => i.track === track && (all || ids.has(i.store_id)));

/* ─── the views ─── */

const SCHEME: Record<SoldLine["scheme"], string> = { sell_more: "Sell More", buy_more: "Buy More", thailand: "Thailand" };
interface FocRow { s: StoreInfo | SellStore; sell: Foc | null; buy: Foc | null; thai: Foc | null; total: Foc; sold: SoldLine[] }
/** Every store in the program, with its FOC sets from each scheme and what it sold. */
function focRows(r: Report): FocRow[] {
    const sell = new Map(r.sell.stores.map(x => [x.store_id, x])), buy = new Map(r.buy.map(x => [x.store_id, x])), thai = new Map(r.thailand.map(x => [x.store_id, x]));
    return [...new Set([...sell.keys(), ...buy.keys(), ...thai.keys()])].map(id => {
        const a = sell.get(id), b = buy.get(id), t = thai.get(id);
        return {
            s: (b ?? t ?? a)!, sell: a?.foc ?? null, buy: b?.foc ?? null, thai: t?.foc ?? null,
            total: addFoc([a?.foc, b?.foc, t?.foc].filter((f): f is Foc => Boolean(f))), sold: [...(a?.sold ?? []), ...(b?.sold ?? []), ...(t?.sold ?? [])],
        };
    });
}
interface Line { key: string; scheme: SoldLine["scheme"]; name: string; under: string | null; sold: number; used: number; foc: number; stores: number }
/** The products of these stores added up, by series or by each product (only Sell More knows the exact product), most sold first. */
function productLines(rows: FocRow[], by: "series" | "product"): Line[] {
    const out = new Map<string, Line>();
    for (const x of rows) {
        const seen = new Set<string>();
        for (const l of x.sold) {
            const exact = by === "product" && l.product;
            const key = [l.scheme, l.series, exact ? l.product : ""].join("|");
            const at = out.get(key) ?? { key, scheme: l.scheme, name: exact ? l.product! : l.series, under: exact ? l.series : null, sold: 0, used: 0, foc: 0, stores: 0 };
            at.sold += l.sold; at.used += l.used; at.foc += l.foc;
            if (!seen.has(key)) { at.stores++; seen.add(key); }
            out.set(key, at);
        }
    }
    return [...out.values()].sort((a, b) => b.sold - a.sold || a.name.localeCompare(b.name));
}

/** What was sold against the FOC sets it earns: each scheme, each product, each store. */
function CompareView({ r, q, open, exp }: { r: Report; q: string; open: (id: string) => void; exp: (f: () => void) => void }) {
    const [scheme, setScheme] = useState<"all" | SoldLine["scheme"]>("all");
    const [by, setBy] = useState<"series" | "product">("series");
    const all = useMemo(() => focRows(r), [r]);
    const found = filterStores(all, q, x => [x.s.store_name, x.s.store_code, x.s.city, x.s.state]);
    const lines = productLines(found, by).filter(l => scheme === "all" || l.scheme === scheme);
    const order: SoldLine["scheme"][] = ["buy_more", "thailand", "sell_more"];
    const shown = order.filter(k => scheme === "all" || k === scheme);
    const focOf = (x: FocRow, k: SoldLine["scheme"]) => (k === "sell_more" ? x.sell : k === "buy_more" ? x.buy : x.thai);
    const storeRows = found.filter(x => shown.some(k => focOf(x, k)))
        .map(x => ({ ...x, part: addFoc(shown.map(k => focOf(x, k)).filter((f): f is Foc => Boolean(f))), bought: sumOf(x.sold.filter(l => scheme === "all" || l.scheme === scheme), l => l.sold) }))
        .sort((a, b) => b.part.total - a.part.total || b.bought - a.bought);
    const whole = addFoc(storeRows.map(x => x.part));
    const t = { sold: sumOf(lines, l => l.sold), used: sumOf(lines, l => l.used), foc: sumOf(lines, l => l.foc) };
    const most = Math.max(1, ...lines.map(l => l.sold));
    const per = (sold: number, f: number) => (f > 0.005 ? num(Math.round((sold / f) * 10) / 10) : "–");
    const two = (n: number) => num(Math.round(n * 100) / 100);
    const csv = (o: { part: string; scheme?: string; name?: string; series?: string; stores?: number; sold: number; used?: number; foc: number; f?: Foc }) => ({
        Part: o.part, Scheme: o.scheme ?? "", Name: o.name ?? "", Series: o.series ?? "", Stores: o.stores ?? "", "Sets sold": o.sold, "Counted for FOC": o.used ?? "", "Not counted yet": o.used === undefined ? "" : o.sold - o.used,
        "FOC 2 Row Amaze": Math.round(o.foc * 100) / 100, Approved: o.f?.approved ?? "", Waiting: o.f?.waiting ?? "", "Not asked yet": o.f?.ready ?? "",
    });
    exp(() => downloadCSV([
        ...lines.map(l => csv({ part: "Product", scheme: SCHEME[l.scheme], name: l.name, series: l.under ?? l.name, stores: l.stores, sold: l.sold, used: l.used, foc: l.foc })),
        csv({ part: "Product TOTAL", ...t }),
        ...storeRows.map(x => csv({ part: "Store", scheme: shown.filter(k => focOf(x, k)).map(k => SCHEME[k]).join(" + "), name: x.s.store_name, sold: x.bought, foc: x.part.total, f: x.part })),
        csv({ part: "Store TOTAL", name: stores(storeRows.length), sold: sumOf(storeRows, x => x.bought), foc: whole.total, f: whole }),
    ], "sold_vs_foc.csv"));
    return (
        <div className="space-y-4">
            <div className="flex flex-wrap items-center gap-2">
                <Chips value={scheme} set={setScheme} items={[["all", "All schemes"], ["buy_more", "Buy More"], ["thailand", "Thailand"], ["sell_more", "Sell More"]]} />
                <Chips value={by} set={setBy} items={[["series", "By series"], ["product", "By product"]]} />
            </div>
            <div className="overflow-x-auto rounded-xl border border-slate-200 bg-white">
                <table className="w-full min-w-[820px]">
                    <thead><tr><Th>Scheme</Th><Th className="text-right">Stores</Th><Th className="text-right">Sets sold</Th><Th className="text-right">Counted for FOC</Th><Th className="text-right">Not counted yet</Th><Th className="text-right">FOC 2 Row Amaze</Th><Th className="text-right">Approved</Th><Th className="text-right">Waiting</Th><Th className="text-right">Not asked yet</Th></tr></thead>
                    <tbody>
                        {shown.map(k => {
                            const mine = found.filter(x => focOf(x, k)); const f = addFoc(mine.map(x => focOf(x, k)!)); const l = mine.flatMap(x => x.sold.filter(y => y.scheme === k));
                            const sold = sumOf(l, y => y.sold), used = sumOf(l, y => y.used);
                            return <tr key={k}><Td className="font-semibold">{SCHEME[k]}</Td><N>{mine.length}</N><N>{num(sold)}</N><N>{num(used)}</N><N>{num(sold - used)}</N><N className="font-bold text-emerald-700">{f.total}</N><N>{f.approved}</N><N>{f.waiting}</N><N>{f.ready}</N></tr>;
                        })}
                    </tbody>
                    <Total><tr><Td>Total</Td><N>{storeRows.length}</N><N>{num(t.sold)}</N><N>{num(t.used)}</N><N>{num(t.sold - t.used)}</N><N>{whole.total}</N><N>{whole.approved}</N><N>{whole.waiting}</N><N>{whole.ready}</N></tr></Total>
                </table>
            </div>

            <div className="space-y-2">
                <h3 className="text-sm font-bold text-slate-900">Each product: sold and the FOC sets it earns</h3>
                <p className="text-sm text-slate-600">Every FOC set is a 2 Row Amaze. A free set is earned by several products together, so each shows its share: 4 Velora of a 7+1 are 4/7 of one set. Buy More and Thailand are approved invoice sets, kept by series. Sell More is registered warranties, kept by product.</p>
                <div className={BOX}>
                    <table className="w-full min-w-[940px]">
                        <thead className={HEAD}><tr><Th>Product</Th><Th>Scheme</Th><Th className="text-right">Stores</Th><Th className="w-[24%]" /><Th className="text-right">Sets sold</Th><Th className="text-right">Counted for FOC</Th><Th className="text-right">Not counted yet</Th><Th className="text-right">FOC 2 Row Amaze</Th><Th className="text-right">Sold per FOC set</Th></tr></thead>
                        <tbody>
                            {lines.map(l => (
                                <tr key={l.key}>
                                    <Td><span className="font-semibold text-slate-900">{l.name}</span>{l.under && <span className="block text-xs text-slate-500">{l.under}</span>}</Td><Td className="text-xs">{SCHEME[l.scheme]}</Td><N>{l.stores}</N>
                                    <Td className="align-middle"><div className="flex h-2.5 overflow-hidden rounded-full bg-slate-100" title={`${l.used} counted for FOC, ${l.sold - l.used} not counted yet`}><span className="bg-emerald-500" style={{ width: `${(l.used / most) * 100}%` }} /><span className="bg-slate-400" style={{ width: `${((l.sold - l.used) / most) * 100}%` }} /></div></Td>
                                    <N className="font-semibold">{num(l.sold)}</N><N>{num(l.used)}</N><N>{num(l.sold - l.used)}</N><N className="font-bold text-emerald-700">{l.foc > 0.005 ? two(l.foc) : "–"}</N><N>{per(l.sold, l.foc)}</N>
                                </tr>
                            ))}
                            {!lines.length && <tr><Td colSpan={9} className="py-8 text-center text-slate-500">No store matches.</Td></tr>}
                        </tbody>
                        <Total><tr><Td>Total</Td><Td /><N>{storeRows.length}</N><Td className="text-xs"><span className="mr-3 inline-flex items-center gap-1"><i className="h-2 w-2 rounded-full bg-emerald-500" />Counted for FOC</span><span className="inline-flex items-center gap-1"><i className="h-2 w-2 rounded-full bg-slate-400" />Not counted yet</span></Td><N>{num(t.sold)}</N><N>{num(t.used)}</N><N>{num(t.sold - t.used)}</N><N>{two(t.foc)}</N><N>{per(t.sold, t.foc)}</N></tr></Total>
                    </table>
                </div>
            </div>

            <div className="space-y-2">
                <h3 className="text-sm font-bold text-slate-900">Each store: FOC 2 Row Amaze sets</h3>
                <div className={BOX}>
                    <table className="w-full min-w-[880px]">
                        <thead className={HEAD}><tr><Th>Store</Th><Th className="text-right">Sets sold</Th>{shown.map(k => <Th key={k} className="text-right">{SCHEME[k]} FOC</Th>)}<Th className="text-right">Total FOC</Th><Th className="text-right">Approved</Th><Th className="text-right">Waiting</Th><Th className="text-right">Not asked yet</Th></tr></thead>
                        <tbody>{storeRows.map(x => (
                            <tr key={x.s.store_id}><Td><StoreName s={x.s} open={open} /></Td><N>{num(x.bought)}</N>{shown.map(k => <N key={k}>{focOf(x, k)?.total || "–"}</N>)}<N className="font-bold text-emerald-700">{x.part.total || "–"}</N><N>{x.part.approved || "–"}</N><N>{x.part.waiting || "–"}</N><N>{x.part.ready || "–"}</N></tr>
                        ))}</tbody>
                        <Total><tr><Td>Total · {stores(storeRows.length)}</Td><N>{num(sumOf(storeRows, x => x.bought))}</N>{shown.map(k => <N key={k}>{sumOf(storeRows, x => focOf(x, k)?.total ?? 0)}</N>)}<N>{whole.total}</N><N>{whole.approved}</N><N>{whole.waiting}</N><N>{whole.ready}</N></tr></Total>
                    </table>
                </div>
            </div>
        </div>
    );
}

function SellView({ r, q, open, exp }: { r: Report; q: string; open: (id: string) => void; exp: (f: () => void) => void }) {
    const { months, tiers } = r.sell;
    const tier = (id: string | null) => tiers.find(t => t.id === id)?.name ?? "";
    const rows = filterStores(r.sell.stores, q, s => [s.store_name, s.store_code, s.city, s.state])
        .map(s => ({ s, total: months.reduce((n, m) => n + (s.months[m.key]?.calculated ?? 0), 0) })).sort((a, b) => b.total - a.total);
    const got = (m: SellMonth, label: string) => m.earned_sets
        ? `${label}: ${m.earned_sets} set${m.earned_sets === 1 ? "" : "s"} 2 Row Amaze (${m.reward === "sent" ? "given" : m.reward === "requested" ? "asked, waiting" : "not asked yet"})`
        : m.target ? `${label}: ${num(Math.max(0, m.target - m.calculated))} points short of ${num(m.target)}` : `${label}: no target set`;
    const wars = (s: SellStore) => sumOf(months, m => s.months[m.key]?.warranties ?? 0);
    /* A month over the stores shown: what its cells add up to. */
    const monthSum = (k: string) => {
        const l = rows.map(x => x.s.months[k]).filter(Boolean);
        return { warranties: sumOf(l, m => m.warranties), store_points: sumOf(l, m => m.store_points), calculated: sumOf(l, m => m.calculated), target: sumOf(l, m => m.target ?? 0), hit: l.filter(m => m.target && m.calculated >= m.target).length, sets: sumOf(l, m => m.earned_sets) };
    };
    const whole = addFoc(rows.map(x => x.s.foc));
    const ids = new Set(rows.map(x => x.s.store_id));
    const label = (k: string) => months.find(m => m.key === k)?.label ?? k;
    exp(() => saveProgram("sell_more_detailed", [{ name: "Stores", rows: rows.map(({ s, total }) => ({
        ...who(r, s.store_id),
        ...Object.fromEntries(months.flatMap(m => { const x = s.months[m.key]; return x ? [[`${m.label} category`, tier(x.tier)], [`${m.label} warranties`, x.warranties], [`${m.label} warranty points`, x.store_points], [`${m.label} category points`, x.calculated], [`${m.label} target`, x.target ?? "Not set"], [`${m.label} achieved %`, pct(x.calculated, x.target)], [`${m.label} reward sets`, x.earned_sets], [`${m.label} reward`, x.reward ?? ""]] : []; })),
        "Total warranties": wars(s), "Total category points": total, "FOC 2 Row Amaze sets": s.foc.total, "What the store receives": months.map(m => s.months[m.key] && got(s.months[m.key], m.label)).filter(Boolean).join("; "),
    })), totals: [{
        Store: `TOTAL (${stores(rows.length)})`,
        ...Object.fromEntries(months.flatMap(m => { const t = monthSum(m.key); return [[`${m.label} warranties`, t.warranties], [`${m.label} warranty points`, t.store_points], [`${m.label} category points`, t.calculated], [`${m.label} target`, t.target], [`${m.label} reward sets`, t.sets]]; })),
        "Total warranties": sumOf(rows, x => wars(x.s)), "Total category points": sumOf(rows, x => x.total), "FOC 2 Row Amaze sets": whole.total, "What the store receives": focText(whole),
    }] }, {
        name: "Products sold", rows: r.sell.products.filter(x => ids.has(x.store_id)).map((x): Row => ({ ...who(r, x.store_id), Month: label(x.month), Series: x.series ?? "Not in the points table", Product: x.product, Warranties: x.warranties, "Category points": x.points }))
            .sort((a, b) => String(a.Store).localeCompare(String(b.Store))),
    }, {
        name: "Reward requests", rows: r.sell.requests.filter(x => ids.has(x.store_id)).map(x => ({ ...who(r, x.store_id), Month: label(x.month), "Reward sets": x.sets, Status: STATUS[x.status] ?? x.status, "Asked on": when(x.requested_at), "Given on": when(x.sent_at), Note: x.note ?? "" })),
    }]));
    return (
        <div className="space-y-3">
            <p className="text-sm text-slate-600">Points: every registered warranty earns its series' points; category points = warranty points × the store's category (Big Daddy ×2). Once the month's target is reached: 12 points = 1 FOC set of 2 Row Amaze, then 1 more every 6 points. A month with no target set earns nothing until one is set.</p>
            <div className={BOX}>
                <table className="w-full min-w-[1050px]">
                    <thead className={HEAD}>
                        <tr><Th>Store</Th>{months.map(m => <Th key={m.key} className="border-l text-center" >{m.label}</Th>)}<Th className="border-l text-right">Total warranties</Th><Th className="border-l text-right">Total category points</Th><Th className="border-l text-right">FOC sets</Th><Th className="border-l">What the store receives</Th></tr>
                    </thead>
                    <tbody>
                        {rows.map(({ s, total }) => (
                            <tr key={s.store_id} className={cn(months.some(m => s.months[m.key]?.earned_sets) && "bg-emerald-50/50")}>
                                <Td><StoreName s={s} open={open} /></Td>
                                {months.map(m => {
                                    const x = s.months[m.key];
                                    if (!x) return <Td key={m.key} className="border-l" />;
                                    return (
                                        <Td key={m.key} className="border-l text-xs">
                                            <div className="grid grid-cols-[auto_auto] gap-x-3 tabular-nums">
                                                <span className="text-slate-500">Category</span><span className="text-right">{tier(x.tier) || "–"}</span>
                                                <span className="text-slate-500">Warranties</span><span className="text-right">{x.warranties}</span>
                                                <span className="text-slate-500">Warranty pts</span><span className="text-right">{num(x.store_points)}</span>
                                                <span className="text-slate-500">Category pts</span><span className="text-right font-bold">{num(x.calculated)}</span>
                                                <span className="text-slate-500">Target</span><span className={cn("text-right", !x.target && "text-rose-700")}>{x.target ? num(x.target) : "Not set"}</span>
                                                <span className="text-slate-500">Achieved</span><span className={cn("text-right font-semibold", x.target && x.calculated >= x.target ? "text-emerald-700" : "text-slate-700")}>{pct(x.calculated, x.target)}</span>
                                                <span className="text-slate-500">Reward sets</span><span className="text-right font-bold">{x.earned_sets || "–"}</span>
                                            </div>
                                        </Td>
                                    );
                                })}
                                <N className="border-l">{wars(s)}</N>
                                <N className="border-l font-bold">{num(total)}</N>
                                <N className="border-l font-bold text-emerald-700">{s.foc.total || "–"}</N>
                                <Td className="border-l text-xs text-slate-700">{months.map(m => s.months[m.key] && <p key={m.key}>{got(s.months[m.key], m.label)}</p>)}</Td>
                            </tr>
                        ))}
                        {!rows.length && <tr><Td colSpan={months.length + 5} className="py-8 text-center text-slate-500">No store matches.</Td></tr>}
                    </tbody>
                    <Total><tr>
                        <Td>Total · {stores(rows.length)}</Td>
                        {months.map(m => {
                            const t = monthSum(m.key);
                            const cells: [string, React.ReactNode][] = [["Warranties", t.warranties], ["Warranty pts", num(t.store_points)], ["Category pts", num(t.calculated)], ["Target", num(t.target)], ["Stores at target", t.hit], ["Reward sets", t.sets]];
                            return <Td key={m.key} className="border-l text-xs"><div className="grid grid-cols-[auto_auto] gap-x-3 tabular-nums">{cells.map(([l, v]) => <Fragment key={l}><span className="font-normal text-slate-600">{l}</span><span className="text-right">{v}</span></Fragment>)}</div></Td>;
                        })}
                        <N className="border-l">{num(sumOf(rows, x => wars(x.s)))}</N><N className="border-l">{num(sumOf(rows, x => x.total))}</N><N className="border-l">{whole.total}</N><Td className="border-l text-xs">{focText(whole)}</Td>
                    </tr></Total>
                </table>
            </div>
        </div>
    );
}

function BuyView({ r, q, open, exp }: { r: Report; q: string; open: (id: string) => void; exp: (f: () => void) => void }) {
    const [show, setShow] = useState<"all" | "free" | "changed" | "asked">("all");
    const [openRow, setOpenRow] = useState<string | null>(null);
    const rows = filterStores(r.buy, q, s => [s.store_name, s.store_code, s.city, s.state, ...invOf(r, s.store_id, "buy_more").map(i => i.invoice_no)])
        .filter(s => show === "all" || (show === "free" ? s.new.free > 0 : show === "changed" ? s.new.free !== s.old.free : s.requested > 0))
        .sort((a, b) => (b.new.free - b.old.free) - (a.new.free - a.old.free) || b.new.free - a.new.free || tot(b.available) - tot(a.available));
    const add = (f: (s: BuyStore) => number) => sumOf(rows, f);
    const whole = addFoc(rows.map(s => s.foc));
    const gain = add(s => s.new.free - s.old.free);
    const ids = new Set(rows.map(s => s.store_id));
    const unfiltered = show === "all" && !q.trim();
    exp(() => saveProgram("buy_more_detailed", [{ name: "Stores", rows: rows.map(s => ({
        ...who(r, s.store_id), Type: s.type ?? "",
        "Invoices sent": s.sent, Approved: s.approved_invoices, Waiting: s.waiting, Rejected: s.rejected, ...numbersOf(invOf(r, s.store_id, "buy_more")),
        ...Object.fromEntries(K.map(k => [NM[k], s.available[k]])), "Total sets": tot(s.available),
        "OLD 7+1": s.old.mixes, "OLD 12+1": s.old.twelve, "OLD free sets": s.old.free, "OLD carry forward": tot(s.old.carry),
        "NEW 7+1": s.new.mixes, "NEW 12+1": s.new.twelve, "NEW free sets": s.new.free, "NEW carry forward": tot(s.new.carry), Change: s.new.free - s.old.free,
        "OLD rule: how it is counted": s.old.how.join(" "), "NEW rule: how it is counted": s.new.how.join(" "), "What the store receives (NEW)": receives(s.new),
        "Free sets asked (waiting)": s.requested, "Free sets given": s.given, "Total FOC 2 Row Amaze": s.foc.total,
    })), totals: [{
        Store: `TOTAL (${stores(rows.length)})`, "Invoices sent": add(s => s.sent), Approved: add(s => s.approved_invoices), Waiting: add(s => s.waiting), Rejected: add(s => s.rejected),
        ...Object.fromEntries(K.map(k => [NM[k], add(s => s.available[k])])), "Total sets": add(s => tot(s.available)),
        "OLD 7+1": add(s => s.old.mixes), "OLD 12+1": add(s => s.old.twelve), "OLD free sets": add(s => s.old.free), "OLD carry forward": add(s => tot(s.old.carry)),
        "NEW 7+1": add(s => s.new.mixes), "NEW 12+1": add(s => s.new.twelve), "NEW free sets": add(s => s.new.free), "NEW carry forward": add(s => tot(s.new.carry)), Change: gain,
        "Free sets asked (waiting)": add(s => s.requested), "Free sets given": add(s => s.given), "Total FOC 2 Row Amaze": whole.total,
    }] }, invoiceSheet(r, invoicesFor(r, "buy_more", ids, unfiltered)), {
        name: "Free set requests", rows: r.free_requests.filter(x => unfiltered || ids.has(x.store_id)).map(x => ({ ...who(r, x.store_id), "7+1 sets": x.offer1, "12+1 sets": x.offer2, "Free sets": x.offer1 + x.offer2, Status: STATUS[x.status] ?? x.status, "Asked on": when(x.requested_at), "Given on": when(x.sent_at), "Sets used": x.used ? short(x.used) : "", Note: x.note ?? "" })),
    }]));
    return (
        <div className="space-y-3">
            <p className="text-sm text-slate-600"><b>7+1:</b> 4 Velora + 1 Doble + 1 Signature + 1 Emporio = 1 FOC set. <b>12+1:</b> any 12 sets = 1 FOC set. Every FOC set is a 2 Row Amaze. 7+1 is counted first, then 12+1 from what is left. <b>OLD (before):</b> each place in the mix must be its own series. <b>NEW (live):</b> a higher-value set can fill a lower place (Emporio › Signature › Doble › Velora); Other only counts for 12+1. Click the arrow or the invoice count on a row to see the counting and the store's invoices.</p>
            <Chips value={show} set={setShow} items={[["all", `All (${r.buy.length})`], ["free", "Has a free set"], ["changed", "Changes under NEW"], ["asked", "Asked, waiting"]]} />
            <div className={BOX}>
                <table className="w-full min-w-[1250px]">
                    <thead className={HEAD}>
                        <tr><Th /><Th /><Th className="border-l text-center">Invoices</Th><th colSpan={6} className="border-b border-l border-slate-200 bg-slate-50 px-2 py-2 text-center text-xs font-bold text-slate-700">Approved sets available</th><Th className="border-l text-center">OLD rule</Th><Th className="border-l text-center">NEW rule (live)</Th><Th className="border-l" /><Th className="border-l" /><Th className="border-l" /></tr>
                        <tr><Th /><Th>Store</Th><Th className="border-l">Approved / sent · waiting · rejected</Th>{K.map((k, i) => <Th key={k} className={cn("text-right", !i && "border-l")}>{NM[k]}</Th>)}<Th className="text-right">Total</Th><Th className="border-l">7+1 · 12+1 = free · carry</Th><Th className="border-l">7+1 · 12+1 = free · carry</Th><Th className="border-l">Change</Th><Th className="border-l">Asked · given</Th><Th className="border-l text-right">Total FOC</Th></tr>
                    </thead>
                    <tbody>
                        {rows.map(s => {
                            const ch = s.new.free - s.old.free; const o = openRow === s.store_id;
                            return (
                                <Fragment key={s.store_id}>
                                    <tr className={cn(ch > 0 && "bg-emerald-50/60")}>
                                        <Td><button type="button" aria-expanded={o} aria-label={`How ${s.store_name} is counted`} onClick={() => setOpenRow(o ? null : s.store_id)} className="rounded p-1 hover:bg-slate-100">{o ? <ChevronDown className="h-4 w-4" /> : <ChevronRight className="h-4 w-4" />}</button></Td>
                                        <Td><StoreName s={s} open={open} /></Td>
                                        <Td className="border-l tabular-nums"><button type="button" onClick={() => setOpenRow(o ? null : s.store_id)} className="text-orange-700 hover:underline">{s.approved_invoices} / {s.sent} · {s.waiting} · {s.rejected}</button></Td>
                                        {K.map((k, i) => <N key={k} className={cn(!i && "border-l", !s.available[k] && "text-slate-400")}>{s.available[k]}</N>)}<N className="font-bold">{tot(s.available)}</N>
                                        <Td className="border-l tabular-nums">{s.old.mixes} · {s.old.twelve} = <b>{s.old.free}</b> · {tot(s.old.carry)}</Td>
                                        <Td className="border-l tabular-nums">{s.new.mixes} · {s.new.twelve} = <b>{s.new.free}</b> · {tot(s.new.carry)}</Td>
                                        <Td className={cn("border-l font-bold tabular-nums", ch > 0 && "text-emerald-700")}>{ch ? `+${ch}` : ""}</Td>
                                        <Td className="border-l tabular-nums">{s.requested || "–"} · {s.given || "–"}</Td>
                                        <N className="border-l font-bold text-emerald-700">{s.foc.total || "–"}</N>
                                    </tr>
                                    {o && (
                                        <tr><Td colSpan={14} className="bg-slate-50">
                                            <div className="grid gap-3 py-1 md:grid-cols-2">
                                                <div><p className="text-xs font-bold text-slate-700">OLD rule: how it is counted</p>{s.old.how.map(l => <p key={l} className="text-sm text-slate-700">{l}</p>)}</div>
                                                <div><p className="text-xs font-bold text-slate-700">NEW rule: how it is counted</p>{s.new.how.map(l => <p key={l} className="text-sm text-slate-700">{l}</p>)}{s.new.stood_in.length > 0 && <p className="text-sm font-semibold text-emerald-700">Higher-value sets in lower places: {stood(s.new)}</p>}</div>
                                            </div>
                                            <p className="mt-1 text-sm font-semibold text-slate-900">Receives (NEW): {receives(s.new)}</p>
                                            <p className="mb-1 mt-3 text-xs font-bold text-slate-700">Buy More invoices ({s.sent})</p>
                                            <InvoiceList list={invOf(r, s.store_id, "buy_more")} scheme={false} />
                                        </Td></tr>
                                    )}
                                </Fragment>
                            );
                        })}
                        {!rows.length && <tr><Td colSpan={14} className="py-8 text-center text-slate-500">No store matches.</Td></tr>}
                    </tbody>
                    <Total><tr>
                        <Td /><Td>Total · {stores(rows.length)}</Td>
                        <Td className="border-l tabular-nums">{add(s => s.approved_invoices)} / {add(s => s.sent)} · {add(s => s.waiting)} · {add(s => s.rejected)}</Td>
                        {K.map((k, i) => <N key={k} className={cn(!i && "border-l")}>{num(add(s => s.available[k]))}</N>)}<N>{num(add(s => tot(s.available)))}</N>
                        <Td className="border-l tabular-nums">{add(s => s.old.mixes)} · {add(s => s.old.twelve)} = {add(s => s.old.free)} · {add(s => tot(s.old.carry))}</Td>
                        <Td className="border-l tabular-nums">{add(s => s.new.mixes)} · {add(s => s.new.twelve)} = {add(s => s.new.free)} · {add(s => tot(s.new.carry))}</Td>
                        <Td className="border-l tabular-nums">{gain ? `+${gain}` : ""}</Td>
                        <Td className="border-l tabular-nums">{add(s => s.requested)} · {add(s => s.given)}</Td><N className="border-l">{whole.total}</N>
                    </tr></Total>
                </table>
            </div>
        </div>
    );
}

function ThaiView({ r, q, open, exp }: { r: Report; q: string; open: (id: string) => void; exp: (f: () => void) => void }) {
    const [show, setShow] = useState<"all" | "yes" | "no" | "both">("all");
    const [openRow, setOpenRow] = useState<string | null>(null);
    const group = (s: ThaiStore) => (s.option === "sell_more" ? "Thailand + Sell More" : s.buy_more_invoices ? "Thailand + Buy More" : "Thailand only");
    const rows = filterStores(r.thailand, q, s => [s.store_name, s.store_code, s.city, s.state, ...invOf(r, s.store_id, "thailand").map(i => i.invoice_no)])
        .filter(s => show === "all" || (show === "yes" ? s.qualifications > 0 : show === "no" ? !s.qualifications : group(s) !== "Thailand only"))
        .sort((a, b) => b.qualifications - a.qualifications || (b.sportz + b.any) - (a.sportz + a.any));
    const reward = (s: ThaiStore) => [
        chosenText(s.approved_reward) && `${chosenText(s.approved_reward)} approved`, chosenText(s.waiting_reward) && `${chosenText(s.waiting_reward)} waiting for approval`,
        s.left > 0 && `${s.left} not chosen yet: a trip or ${COVERS} covers each, one trip per store at most`,
    ].filter(Boolean).join("; ");
    const recv = (s: ThaiStore) => s.qualifications || s.foc.total ? reward(s)
        : s.rejected && !s.approved_invoices ? "Not qualified: invoice rejected" : `Not qualified: needs ${36 - s.sportz - s.any} more sets for 36 any${s.sportz ? ` or ${24 - s.sportz} more Sportz for 24 Sportz` : ""}`;
    const add = (f: (s: ThaiStore) => number) => sumOf(rows, f);
    const whole = addFoc(rows.map(s => s.foc));
    const both = (k: "approved_reward" | "waiting_reward") => chosenText({ trips: add(s => s[k].trips), covers: add(s => s[k].covers) });
    const rewards = [both("approved_reward") && `${both("approved_reward")} approved`, both("waiting_reward") && `${both("waiting_reward")} waiting`, add(s => s.left) && `${add(s => s.left)} not chosen yet`].filter(Boolean).join("; ");
    const ids = new Set(rows.map(s => s.store_id));
    const unfiltered = show === "all" && !q.trim();
    exp(() => saveProgram("thailand_detailed", [{ name: "Stores", rows: rows.map(s => ({
        ...who(r, s.store_id), Group: group(s),
        "Invoices sent": s.sent, Approved: s.approved_invoices, Waiting: s.waiting, Rejected: s.rejected, ...numbersOf(invOf(r, s.store_id, "thailand")), Sportz: s.sportz, "Any other series": s.any, Total: s.sportz + s.any,
        "24 Sportz": s.option1, "36 any": s.option2, Qualifications: s.qualifications, "FOC 2 Row Amaze sets": s.foc.total, "FOC approved": s.foc.approved, "FOC waiting": s.foc.waiting, "FOC not asked yet": s.foc.ready, "Trip or covers": recv(s),
    })), totals: [{
        Store: `TOTAL (${stores(rows.length)})`, "Invoices sent": add(s => s.sent), Approved: add(s => s.approved_invoices), Waiting: add(s => s.waiting), Rejected: add(s => s.rejected), Sportz: add(s => s.sportz), "Any other series": add(s => s.any), Total: add(s => s.sportz + s.any),
        "24 Sportz": add(s => s.option1), "36 any": add(s => s.option2), Qualifications: add(s => s.qualifications), "FOC 2 Row Amaze sets": whole.total, "FOC approved": whole.approved, "FOC waiting": whole.waiting, "FOC not asked yet": whole.ready, "Trip or covers": rewards,
    }] }, invoiceSheet(r, invoicesFor(r, "thailand", ids, unfiltered)), {
        name: "Reward requests", rows: r.thailand_requests.filter(x => unfiltered || ids.has(x.store_id)).map(x => ({ ...who(r, x.store_id), Qualifications: x.qualifications, Trips: x.trips, "Steering covers": (x.qualifications - x.trips) * COVERS, "FOC 2 Row Amaze": x.amaze, Status: STATUS[x.status] ?? x.status, "Asked on": when(x.requested_at), "Reviewed on": when(x.reviewed_at), "Reviewed by": x.reviewed_by_name ?? "", Note: x.note ?? "" })),
    }]));
    return (
        <div className="space-y-3">
            <p className="text-sm text-slate-600"><b>24 Sportz:</b> 24 sets of the Sportz series. <b>36 any:</b> 36 sets of any series (Sportz included); Sportz used for 24 Sportz is not counted again. A store qualifies as many times as its approved sets allow. Each qualification: a Thailand trip or 180 Unstitch Steering Covers (one trip per store at most), plus FOC 2 Row Amaze sets (2 with Option 1, 3 with Option 2).</p>
            <Chips value={show} set={setShow} items={[["all", `All (${r.thailand.length})`], ["yes", "Qualified"], ["no", "Not yet"], ["both", "Also in Buy More / Sell More"]]} />
            <div className={BOX}>
                <table className="w-full min-w-[1150px]">
                    <thead className={HEAD}><tr><Th /><Th>Store</Th><Th>Group</Th><Th className="text-right">Invoices (appr / sent)</Th><Th className="text-right">Sportz</Th><Th className="text-right">Any</Th><Th className="text-right">Total</Th><Th className="text-right">Opt 1</Th><Th className="text-right">Opt 2</Th><Th className="text-right">Qualifies</Th><Th className="text-right">FOC 2 Row Amaze</Th><Th>FOC status</Th><Th>Trip or covers</Th></tr></thead>
                    <tbody>
                        {rows.map(s => {
                            const o = openRow === s.store_id;
                            return (
                                <Fragment key={s.store_id}>
                                    <tr className={cn(s.qualifications > 0 && "bg-emerald-50/50")}>
                                        <Td><Toggle open={o} onClick={() => setOpenRow(o ? null : s.store_id)} label={`Invoices of ${s.store_name}`} /></Td>
                                        <Td><StoreName s={s} open={open} /></Td><Td className="text-xs">{group(s)}</Td>
                                        <N><button type="button" onClick={() => setOpenRow(o ? null : s.store_id)} className="text-orange-700 hover:underline">{s.approved_invoices} / {s.sent}{s.waiting ? ` · ${s.waiting} waiting` : ""}</button></N><N>{s.sportz}</N><N>{s.any}</N><N className="font-semibold">{s.sportz + s.any}</N>
                                        <N>{s.option1}</N><N>{s.option2}</N><N className="font-bold">{s.qualifications}</N><N className="font-bold text-emerald-700">{s.foc.total || "–"}</N><Td className="text-xs">{focText(s.foc) || "–"}</Td><Td className="text-xs">{recv(s)}</Td>
                                    </tr>
                                    {o && <tr><Td colSpan={13} className="bg-slate-50"><p className="mb-1 text-xs font-bold text-slate-700">Thailand invoices ({s.sent})</p><InvoiceList list={invOf(r, s.store_id, "thailand")} scheme={false} /></Td></tr>}
                                </Fragment>
                            );
                        })}
                        {!rows.length && <tr><Td colSpan={13} className="py-8 text-center text-slate-500">No store matches.</Td></tr>}
                    </tbody>
                    <Total><tr>
                        <Td /><Td>Total · {stores(rows.length)}</Td><Td /><N>{add(s => s.approved_invoices)} / {add(s => s.sent)}{add(s => s.waiting) ? ` · ${add(s => s.waiting)} waiting` : ""}</N>
                        <N>{num(add(s => s.sportz))}</N><N>{num(add(s => s.any))}</N><N>{num(add(s => s.sportz + s.any))}</N><N>{add(s => s.option1)}</N><N>{add(s => s.option2)}</N><N>{add(s => s.qualifications)}</N><N>{whole.total}</N>
                        <Td className="text-xs">{focText(whole)}</Td><Td className="text-xs">{rewards}</Td>
                    </tr></Total>
                </table>
            </div>
        </div>
    );
}

function Leaders({ r, q, open }: { r: Report; q: string; open: (id: string) => void }) {
    const [shown, setShown] = useState<string | null>(null);
    const hits = new Set(filterStores<{ store_id: string; store_name: string; store_code: string | null; city: string | null; state: string | null }>([...r.sell.stores, ...r.buy, ...r.thailand], q, s => [s.store_name, s.store_code, s.city, s.state]).map(s => s.store_id));
    const m = (s: { store_id: string }) => hits.has(s.store_id);
    const sell = r.sell.stores.map(s => ({ s, v: r.sell.months.reduce((n, mm) => n + (s.months[mm.key]?.calculated ?? 0), 0) })).filter(x => x.v > 0).sort((a, b) => b.v - a.v);
    const buy = r.buy.map(s => ({ s, v: tot(s.approved), f: s.new.free })).filter(x => x.v > 0).sort((a, b) => b.v - a.v);
    const thai = r.thailand.map(s => ({ s, v: s.sportz + s.any, f: s.qualifications })).filter(x => x.v > 0).sort((a, b) => b.v - a.v);
    const Board = ({ title, unit, rows, extra, track }: { title: string; unit: string; rows: { s: StoreInfo | SellStore; v: number; f?: number }[]; extra?: string; track?: Invoice["track"] }) => (
        <section className="rounded-xl border border-slate-200 bg-white">
            <h3 className="border-b border-slate-200 px-4 py-3 text-sm font-bold text-slate-900">{title}</h3>
            <ol className="max-h-[60vh] divide-y divide-slate-100 overflow-y-auto">
                {rows.map((x, i) => m(x.s) && (
                    <li key={x.s.store_id} className="px-4 py-2">
                        <div className="flex items-start gap-3">
                            <span className={cn("w-6 shrink-0 text-right text-sm font-bold tabular-nums", i < 3 ? "text-orange-600" : "text-slate-400")}>{i + 1}</span>
                            <span className="min-w-0 flex-1"><StoreName s={x.s} open={open} />
                                {track && <button type="button" aria-expanded={shown === track + x.s.store_id} onClick={() => setShown(shown === track + x.s.store_id ? null : track + x.s.store_id)} className="text-xs font-semibold text-orange-700 hover:underline">{shown === track + x.s.store_id ? "Hide invoices" : `Invoices (${invOf(r, x.s.store_id, track).length})`}</button>}
                            </span>
                            <span className="text-right text-sm tabular-nums"><b>{num(x.v)}</b> <span className="text-xs text-slate-500">{unit}</span>{extra && x.f !== undefined && <span className="block text-xs text-slate-500">{x.f} {extra}</span>}</span>
                        </div>
                        {track && shown === track + x.s.store_id && <div className="mt-2"><InvoiceList list={invOf(r, x.s.store_id, track)} scheme={false} /></div>}
                    </li>
                ))}
                {!rows.length && <li className="px-4 py-6 text-center text-sm text-slate-500">Nothing yet.</li>}
            </ol>
        </section>
    );
    return (
        <div className={cn("grid gap-4", shown ? "lg:grid-cols-1" : "lg:grid-cols-3")}>
            <Board title="Sell More Earn More · category points" unit="pts" rows={sell} />
            <Board title="Buy More Get More · approved sets" unit="sets" rows={buy} extra="free (NEW rule)" track="buy_more" />
            <Board title="Thailand Scheme · approved sets" unit="sets" rows={thai} extra="qualifications" track="thailand" />
        </div>
    );
}

function Invoices({ r, q, open, exp }: { r: Report; q: string; open: (id: string) => void; exp: (f: () => void) => void }) {
    const [track, setTrack] = useState<"all" | "buy_more" | "thailand">("all");
    const [status, setStatus] = useState<"all" | Invoice["status"]>("all");
    const rows = filterStores(r.invoices.filter(i => (track === "all" || i.track === track) && (status === "all" || i.status === status)), q, i => [i.store_name, i.store_code, i.city, i.state, i.invoice_no]);
    const setsIn = (list: Invoice[]) => {
        const buy = list.filter(i => i.track !== "thailand"), thai = list.filter(i => i.track === "thailand");
        return [buy.length && `Buy More ${num(sumOf(buy, i => tot(i.sets)))}`, thai.length && `Thailand ${num(sumOf(thai, i => (i.thailand_sets ? i.thailand_sets.sportz + i.thailand_sets.any : 0)))}`].filter(Boolean).join(" · ");
    };
    const n = (st: Invoice["status"]) => rows.filter(i => i.status === st).length;
    const counts = [n("approved") && `${n("approved")} approved`, n("pending") && `${n("pending")} waiting`, n("rejected") && `${n("rejected")} rejected`].filter(Boolean).join(" · ");
    exp(() => saveProgram("program_invoices", [invoiceSheet(r, rows)]));
    return (
        <div className="space-y-3">
            <div className="flex flex-wrap gap-2">
                <Chips value={track} set={setTrack} items={[["all", "All schemes"], ["buy_more", "Buy More"], ["thailand", "Thailand"]]} />
                <Chips value={status} set={setStatus} items={[["all", "Any status"], ["pending", "Waiting"], ["approved", "Approved"], ["rejected", "Rejected"]]} />
                <span className="self-center text-sm text-slate-500">{rows.length} invoices</span>
            </div>
            <div className={BOX}>
                <table className="w-full min-w-[1000px]">
                    <thead className={HEAD}><tr><Th>Sent on</Th><Th>Store</Th><Th>Scheme</Th><Th>Invoice</Th><Th>Sets</Th><Th>Status</Th><Th>Added by</Th><Th>Files</Th></tr></thead>
                    <tbody>
                        {rows.map(i => (
                            <tr key={i.id}>
                                <Td className="whitespace-nowrap tabular-nums">{stampDay(i.created_at)}</Td>
                                <Td><StoreName s={i} open={open} /></Td>
                                <Td className="text-xs">{i.track === "thailand" ? "Thailand" : "Buy More"}</Td>
                                <Td className="whitespace-nowrap"><b>{i.invoice_no}</b><span className="block text-xs text-slate-500">{shortDay(i.invoice_date)}</span></Td>
                                <Td className="whitespace-nowrap tabular-nums">{invSets(i)}</Td>
                                <Td><Status s={i.status} />{i.reviewed_at && <span className="block text-xs text-slate-500">{stampDay(i.reviewed_at)}</span>}{i.status === "rejected" && i.review_note && <span className="block max-w-[16rem] truncate text-xs text-rose-700" title={i.review_note}>{i.review_note}</span>}</Td>
                                <Td className="text-xs">{i.added_by}</Td>
                                <Td><Files i={i} /></Td>
                            </tr>
                        ))}
                        {!rows.length && <tr><Td colSpan={8} className="py-8 text-center text-slate-500">No invoice matches.</Td></tr>}
                    </tbody>
                    <Total><tr><Td>Total</Td><Td>{rows.length} invoices</Td><Td /><Td /><Td className="tabular-nums">{setsIn(rows)}</Td><Td className="text-xs">{counts}</Td><Td /><Td /></tr></Total>
                </table>
            </div>
        </div>
    );
}

const takesPart = (r: Report, s: StoreInfo) => {
    const p = [
        s.option === "sell_more" && "Sell More",
        r.invoices.some(i => i.store_id === s.store_id && i.track === "buy_more" && i.status !== "rejected") && "Buy More",
        r.invoices.some(i => i.store_id === s.store_id && i.track === "thailand") && "Thailand",
    ].filter(Boolean);
    return p.length ? p.join(" + ") : "Nothing sent yet";
};

function Who({ r, q, open, exp }: { r: Report; q: string; open: (id: string) => void; exp: (f: () => void) => void }) {
    const all = useMemo(() => r.stores.map(s => ({ s, g: takesPart(r, s) })), [r]);
    const groups = [...new Set(all.map(x => x.g))].sort((a, b) => all.filter(x => x.g === b).length - all.filter(x => x.g === a).length);
    const [g, setG] = useState("all");
    const [openRow, setOpenRow] = useState<string | null>(null);
    const rows = filterStores(all.filter(x => g === "all" || x.g === g), q, x => [x.s.store_name, x.s.store_code, x.s.city, x.s.state]).sort((a, b) => a.s.store_name.localeCompare(b.s.store_name));
    exp(() => saveProgram("who_is_in_what", [{ name: "Stores", rows: rows.map(({ s, g: gg }) => ({ ...who(r, s.store_id), Type: s.type ?? "", "Option in portal": OPTION[s.option ?? ""] ?? "Not chosen", "Takes part in": gg, Invoices: invOf(r, s.store_id).length })) }]));
    return (
        <div className="space-y-3">
            <Chips value={g} set={setG} items={[["all", `All (${all.length})`], ...groups.map(x => [x, `${x} (${all.filter(y => y.g === x).length})`] as [string, string])]} />
            <div className={BOX}>
                <table className="w-full min-w-[700px]">
                    <thead className={HEAD}><tr><Th /><Th>Store</Th><Th>Type</Th><Th>Option in portal</Th><Th>Takes part in</Th><Th className="text-right">Invoices</Th></tr></thead>
                    <tbody>{rows.map(({ s, g: gg }) => {
                        const list = invOf(r, s.store_id); const o = openRow === s.store_id;
                        return (
                            <Fragment key={s.store_id}>
                                <tr><Td>{list.length > 0 && <Toggle open={o} onClick={() => setOpenRow(o ? null : s.store_id)} label={`Invoices of ${s.store_name}`} />}</Td><Td><StoreName s={s} open={open} /></Td><Td className="text-xs">{s.type}</Td><Td className="text-xs">{OPTION[s.option ?? ""] ?? "Not chosen"}</Td><Td className={cn("text-xs", gg.includes("+") && "font-semibold text-emerald-700")}>{gg}</Td><N>{list.length || "–"}</N></tr>
                                {o && <tr><Td colSpan={6} className="bg-slate-50"><InvoiceList list={list} /></Td></tr>}
                            </Fragment>
                        );
                    })}</tbody>
                    <Total><tr><Td /><Td>Total · {stores(rows.length)}</Td><Td /><Td /><Td /><N>{sumOf(rows, x => invOf(r, x.s.store_id).length)}</N></tr></Total>
                </table>
            </div>
        </div>
    );
}

function Summary({ r }: { r: Report }) {
    const months = r.sell.months;
    const sm = (k: string, f: (m: SellMonth) => number) => r.sell.stores.reduce((n, s) => n + (s.months[k] ? f(s.months[k]) : 0), 0);
    const opt = (o: string) => r.stores.filter(s => s.option === o).length;
    const sumB = (f: (s: BuyStore) => number) => r.buy.reduce((n, s) => n + f(s), 0);
    const kinds = K.map(k => `${NM[k]} ${sumB(s => s.available[k])}`).join(", ");
    const th = r.thailand;
    const focs = { buy: addFoc(r.buy.map(s => s.foc)), thai: addFoc(th.map(s => s.foc)), sell: addFoc(r.sell.stores.map(s => s.foc)) };
    const whole = addFoc([focs.buy, focs.thai, focs.sell]);
    const gone = (k: "approved_reward" | "waiting_reward") => chosenText({ trips: sumOf(th, s => s[k].trips), covers: sumOf(th, s => s[k].covers) }) || "0";
    const gCount = (g: string) => r.stores.filter(s => takesPart(r, s) === g).length;
    return (
        <div className="grid gap-4 lg:grid-cols-3">
            <section className="overflow-x-auto rounded-xl border border-slate-200 bg-white lg:col-span-3">
                <table className="w-full min-w-[620px]">
                    <thead><tr><Th>FOC 2 Row Amaze sets</Th><Th className="text-right">Approved</Th><Th className="text-right">Waiting</Th><Th className="text-right">Not asked yet</Th><Th className="text-right">Total FOC</Th></tr></thead>
                    <tbody>{([["Buy More Get More", focs.buy], ["Thailand Scheme", focs.thai], ["Sell More Earn More", focs.sell]] as [string, Foc][]).map(([l, f]) => <tr key={l}><Td className="font-semibold">{l}</Td><N>{f.approved}</N><N>{f.waiting}</N><N>{f.ready}</N><N className="font-bold text-emerald-700">{f.total}</N></tr>)}</tbody>
                    <Total><tr><Td>Total</Td><N>{whole.approved}</N><N>{whole.waiting}</N><N>{whole.ready}</N><N>{whole.total}</N></tr></Total>
                </table>
            </section>
            <Rule title="Sell More Earn More">
                <p>Earn points on registered warranties; a reward once the month's target is reached. 12 points = 1 set of 2 Row Amaze, then 1 more set every 6 points.</p>
                <Figs rows={[
                    ["Stores on this option", opt("sell_more")],
                    ...months.flatMap(m => [
                        [`${m.label}: category points`, num(sm(m.key, x => x.calculated)), `${sm(m.key, x => x.warranties)} warranties`],
                        [`${m.label}: stores at target`, sm(m.key, x => (x.target && x.calculated >= x.target ? 1 : 0)), `${sm(m.key, x => (x.target ? 0 : 1))} with no target set`],
                        [`${m.label}: reward sets earned`, sm(m.key, x => x.earned_sets), `${sm(m.key, x => x.claimed_sets)} asked or given`],
                    ] as [string, React.ReactNode, React.ReactNode][]),
                ]} />
            </Rule>
            <Rule title="Buy More Get More">
                <p>7+1: 4 Velora + 1 Doble + 1 Signature + 1 Emporio = 1 FOC 2 Row Amaze set. 12+1: any 12 sets = 1 FOC 2 Row Amaze set. The NEW rule (by value) is live.</p>
                <Figs rows={[
                    ["Stores on this option", opt("buy_more"), `${r.buy.length} have sent invoices`],
                    ["Invoices sent", sumB(s => s.sent), `approved ${sumB(s => s.approved_invoices)}, waiting ${sumB(s => s.waiting)}, rejected ${sumB(s => s.rejected)}`],
                    ["Approved sets available", sumB(s => tot(s.available)), kinds],
                    ["Free sets · OLD rule", sumB(s => s.old.free), `${sumB(s => s.old.mixes)} on 7+1, ${sumB(s => s.old.twelve)} on 12+1 · ${r.buy.filter(s => s.old.free).length} stores`],
                    ["Free sets · NEW rule (live)", sumB(s => s.new.free), `${sumB(s => s.new.mixes)} on 7+1, ${sumB(s => s.new.twelve)} on 12+1 · ${r.buy.filter(s => s.new.free).length} stores`],
                    ["Stores that gain under NEW", r.buy.filter(s => s.new.free > s.old.free).length],
                    ["Free sets asked · given", `${sumB(s => s.requested)} · ${sumB(s => s.given)}`],
                ]} />
            </Rule>
            <Rule title="Thailand Scheme (24 Nov 2026)">
                <p>24 Sportz: 24 Sportz sets. 36 any: 36 sets of any series. Each qualification: a trip or 180 Unstitch Steering Covers, plus 2 or 3 FOC 2 Row Amaze sets.</p>
                <Figs rows={[
                    ["Stores with Thailand invoices", th.length],
                    ["Approved sets: Sportz · any", `${th.reduce((n, s) => n + s.sportz, 0)} · ${th.reduce((n, s) => n + s.any, 0)}`],
                    ["Stores that qualify", th.filter(s => s.qualifications).length, `${th.filter(s => !s.qualifications).length} not yet`],
                    ["Qualifications", th.reduce((n, s) => n + s.qualifications, 0), `24 Sportz: ${th.reduce((n, s) => n + s.option1, 0)}, 36 any: ${th.reduce((n, s) => n + s.option2, 0)}`],
                    ["FOC 2 Row Amaze sets", focs.thai.total, focText(focs.thai)],
                    ["Rewards approved", gone("approved_reward")],
                    ["Rewards waiting for approval", gone("waiting_reward")],
                    ["Qualifications with no reward chosen", sumOf(th, s => s.left)],
                    ["Invoices waiting", th.reduce((n, s) => n + s.waiting, 0)],
                ]} />
            </Rule>
            <section className="rounded-xl border border-slate-200 bg-white p-4 lg:col-span-3">
                <h3 className="mb-2 text-sm font-bold text-slate-900">Who takes part in what</h3>
                <div className="flex flex-wrap gap-2">
                    {[...new Set(r.stores.map(s => takesPart(r, s)))].sort((a, b) => gCount(b) - gCount(a)).map(g => <span key={g} className="rounded-lg border border-slate-200 px-3 py-1.5 text-sm"><b className="tabular-nums">{gCount(g)}</b> {g}</span>)}
                </div>
            </section>
        </div>
    );
}

function StorePanel({ r, id, back, only }: { r: Report; id: string; back: () => void; only?: ProgramPart }) {
    const s = r.stores.find(x => x.store_id === id);
    /* Opened from one scheme's page (16 Dec 2026): only that scheme. */
    const sell = !only || only === "option1" ? r.sell.stores.find(x => x.store_id === id) : undefined;
    const buy = !only || only === "option2" ? r.buy.find(x => x.store_id === id) : undefined;
    const thai = !only || only === "thailand" ? r.thailand.find(x => x.store_id === id) : undefined;
    const inv = r.invoices.filter(i => i.store_id === id);
    const tier = (t: string | null) => r.sell.tiers.find(x => x.id === t)?.name ?? "";
    if (!s) return null;
    const f = focRows(r).find(x => x.s.store_id === id);
    const lines = f ? productLines([f], "product") : [];
    return (
        <div className="space-y-4">
            <Button variant="outline" size="sm" onClick={back}><ArrowLeft className="mr-1 h-4 w-4" />Back</Button>
            <div><h3 className="text-xl font-black text-slate-900">{s.store_name}</h3><p className="text-sm text-slate-500">{[place(s), s.type, OPTION[s.option ?? ""] ?? "No option chosen", takesPart(r, s)].filter(Boolean).join(" · ")}</p></div>
            <div className="grid gap-4 lg:grid-cols-3">
                {sell && <Rule title="Sell More Earn More"><Figs rows={r.sell.months.filter(m => sell.months[m.key]).map(m => { const x = sell.months[m.key]; return [m.label, `${num(x.calculated)} pts`, `${tier(x.tier)} · ${x.warranties} warranties · target ${x.target ? num(x.target) : "not set"} · ${pct(x.calculated, x.target)} · ${x.earned_sets ? `${x.earned_sets} sets${x.reward ? ` (${x.reward === "sent" ? "given" : "asked"})` : ""}` : "no reward yet"}`] as [string, React.ReactNode, React.ReactNode]; })} /></Rule>}
                {buy && (
                    <Rule title="Buy More Get More">
                        <p>Available: <b>{short(buy.available)}</b> = {tot(buy.available)} sets</p>
                        <p className="pt-1 text-xs font-bold">OLD rule: {buy.old.free} free</p>{buy.old.how.map(l => <p key={l} className="text-xs">{l}</p>)}
                        <p className="pt-1 text-xs font-bold">NEW rule (live): {buy.new.free} free</p>{buy.new.how.map(l => <p key={l} className="text-xs">{l}</p>)}
                        <p className="pt-1 font-semibold">Receives (NEW): {receives(buy.new)}</p>
                        {(buy.requested > 0 || buy.given > 0) && <p className="text-xs">Asked {buy.requested} · given {buy.given}</p>}
                    </Rule>
                )}
                {thai && <Rule title="Thailand Trip 2027"><Figs rows={[["Sportz · any", `${thai.sportz} · ${thai.any}`], ["24 Sportz · 36 any", `${thai.option1} · ${thai.option2}`], ["Qualifications", thai.qualifications], ["FOC 2 Row Amaze sets", thai.foc.total, focText(thai.foc)], ["Reward approved", chosenText(thai.approved_reward) || "–"], ["Reward waiting for approval", chosenText(thai.waiting_reward) || "–"], ["Reward not chosen yet", thai.left]]} /></Rule>}
            </div>
            {f && lines.length > 0 && (
                <section className="overflow-x-auto rounded-xl border border-slate-200 bg-white">
                    <h3 className="border-b border-slate-200 px-4 py-3 text-sm font-bold text-slate-900">Sold vs FOC · {f.total.total} FOC 2 Row Amaze{focText(f.total) && <span className="font-normal text-slate-600"> ({focText(f.total)})</span>}</h3>
                    <table className="w-full min-w-[640px]">
                        <thead><tr><Th>Product</Th><Th>Scheme</Th><Th className="text-right">Sets sold</Th><Th className="text-right">Counted for FOC</Th><Th className="text-right">Not counted yet</Th><Th className="text-right">FOC 2 Row Amaze</Th></tr></thead>
                        <tbody>{lines.map(l => <tr key={l.key}><Td><span className="font-semibold">{l.name}</span>{l.under && <span className="block text-xs text-slate-500">{l.under}</span>}</Td><Td className="text-xs">{SCHEME[l.scheme]}</Td><N>{l.sold}</N><N>{l.used}</N><N>{l.sold - l.used}</N><N className="font-bold text-emerald-700">{l.foc > 0.005 ? num(l.foc) : "–"}</N></tr>)}</tbody>
                        <Total><tr><Td>Total</Td><Td /><N>{sumOf(lines, l => l.sold)}</N><N>{sumOf(lines, l => l.used)}</N><N>{sumOf(lines, l => l.sold - l.used)}</N><N>{num(sumOf(lines, l => l.foc))}</N></tr></Total>
                    </table>
                </section>
            )}
            <section className="rounded-xl border border-slate-200 bg-white">
                <h3 className="border-b border-slate-200 px-4 py-3 text-sm font-bold text-slate-900">Invoices ({inv.length})</h3>
                <div className="p-3"><InvoiceList list={inv} /></div>
            </section>
        </div>
    );
}

const PART_TAB: Record<ProgramPart, Tab> = { option1: "sell", option2: "buy", thailand: "thailand" };

/** `only`: opened from one scheme's page, the view shows that scheme alone. */
export function ProgramReport({ schemeId, open, onClose, only }: { schemeId: string; open: boolean; onClose: () => void; only?: ProgramPart }) {
    const [r, setR] = useState<Report | null>(null);
    const [err, setErr] = useState<string | null>(null);
    const [busy, setBusy] = useState(false);
    const [tab, setTab] = useState<Tab>(only ? PART_TAB[only] : "summary");
    const tabs = only ? TABS.filter(([k]) => k === PART_TAB[only]) : TABS;
    const [q, setQ] = useState("");
    const [focus, setFocus] = useState<string | null>(null);
    /* One month only, or every month (23 Dec 2026). */
    const [month, setMonth] = useState("all");
    const months = useMemo(() => (r ? reportMonths(r) : []), [r]);
    const rm = useMemo(() => (r && month !== "all" ? forMonth(r, month) : r), [r, month]);
    const monthLabel = months.find(m => m.key === month)?.label;
    useEffect(() => { setProgramFileTag(month === "all" ? "" : `_${month}`); return () => setProgramFileTag(""); }, [month]);
    /* Each view hands over how to export what it shows now. */
    const exporter = useRef<(() => void) | null>(null);
    const exp = (f: () => void) => { exporter.current = f; };
    const load = () => {
        setBusy(true); setErr(null);
        api.get(`/schemes/admin/${schemeId}/program/report`).then(x => setR(x.data)).catch(e => setErr(getErrorMessage(e, "Try again"))).finally(() => setBusy(false));
    };
    useEffect(() => { if (open && !r) load(); /* eslint-disable-next-line react-hooks/exhaustive-deps */ }, [open]);
    const go = (t: Tab) => { setTab(t); setFocus(null); };
    return (
        <Dialog open={open} onOpenChange={v => !v && onClose()}>
            <DialogContent className="flex h-[94vh] w-[98vw] max-w-[98vw] flex-col gap-0 overflow-hidden rounded-2xl p-0">
                <DialogHeader className="border-b border-slate-200 px-5 pb-3 pt-4 text-left">
                    <DialogTitle className="text-xl font-black">{only ? PART_TITLE[only] : "Sell More Earn More Franchisee Benefit Program"} · detailed view</DialogTitle>
                    <DialogDescription>{r ? `Who did what, how it is counted and what each store receives. Figures as of ${new Date(r.generated_at).toLocaleString("en-IN", { day: "numeric", month: "short", hour: "2-digit", minute: "2-digit" })}.` : "Loading the whole program…"}</DialogDescription>
                    <div className="flex flex-wrap items-center gap-2 pt-2">
                        <div className="flex flex-1 gap-1 overflow-x-auto">
                            {tabs.length > 1 && tabs.map(([k, l]) => <button key={k} type="button" aria-pressed={tab === k && !focus} onClick={() => go(k)} className={cn("whitespace-nowrap rounded-md px-2 py-1.5 text-sm font-semibold", tab === k && !focus ? "bg-orange-100 text-orange-800" : "text-slate-600 hover:bg-slate-100")}>{l}</button>)}
                        </div>
                        {months.length > 1 && (
                            <label className="flex items-center gap-1.5 text-sm font-semibold text-slate-700">Month
                                <select value={month} onChange={e => setMonth(e.target.value)} aria-label="Month" className="h-9 rounded-md border border-slate-300 bg-white px-2 text-sm">
                                    <option value="all">All months</option>
                                    {months.map(m => <option key={m.key} value={m.key}>{m.label}</option>)}
                                </select>
                            </label>
                        )}
                        {tab !== "summary" && !focus && (
                            <div className="relative w-full sm:w-56"><Search className="absolute left-2.5 top-2.5 h-4 w-4 text-slate-400" /><Input value={q} onChange={e => setQ(e.target.value)} placeholder="Store, code, city or invoice" className="h-9 pl-8" aria-label="Search stores" /></div>
                        )}
                        {tab !== "summary" && tab !== "leaders" && !focus && <Button variant="outline" size="sm" onClick={() => exporter.current?.()} disabled={!r}><Download className="mr-1 h-4 w-4" />Export</Button>}
                        <Button variant="outline" size="sm" onClick={load} disabled={busy}><RefreshCw className={cn("mr-1 h-4 w-4", busy && "animate-spin")} />Refresh</Button>
                    </div>
                </DialogHeader>
                <div className="flex-1 overflow-y-auto bg-slate-50 p-4">
                    {!r && !err && <div className="flex justify-center py-20"><Loader2 className="h-7 w-7 animate-spin text-orange-500" /></div>}
                    {rm && monthLabel && (
                        <p className="mb-3 rounded-lg border border-orange-200 bg-orange-50 px-3 py-2 text-sm text-orange-900">
                            <b>{monthLabel} only.</b> Bills dated in {monthLabel}; Sell More: {monthLabel} points and target. Buy More is counted on this month's approved bills alone, so sets do not carry in from or out to other months; free sets asked or given are set against the oldest month first.
                        </p>
                    )}
                    {err && <div className="rounded-xl border border-rose-200 bg-rose-50 p-4 text-sm text-rose-800">Could not load the detailed view: {err}. <button type="button" className="font-semibold underline" onClick={load}>Try again</button></div>}
                    {rm && focus && <StorePanel r={rm} id={focus} back={() => setFocus(null)} only={only} />}
                    {rm && !focus && tab === "summary" && <Summary r={rm} />}
                    {rm && !focus && tab === "compare" && <CompareView r={rm} q={q} open={setFocus} exp={exp} />}
                    {rm && !focus && tab === "sell" && <SellView r={rm} q={q} open={setFocus} exp={exp} />}
                    {rm && !focus && tab === "buy" && <BuyView r={rm} q={q} open={setFocus} exp={exp} />}
                    {rm && !focus && tab === "thailand" && <ThaiView r={rm} q={q} open={setFocus} exp={exp} />}
                    {rm && !focus && tab === "leaders" && <Leaders r={rm} q={q} open={setFocus} />}
                    {rm && !focus && tab === "invoices" && <Invoices r={rm} q={q} open={setFocus} exp={exp} />}
                    {rm && !focus && tab === "who" && <Who r={rm} q={q} open={setFocus} exp={exp} />}
                </div>
            </DialogContent>
        </Dialog>
    );
}
