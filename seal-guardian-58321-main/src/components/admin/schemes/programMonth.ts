import type { Sets } from "@/lib/buyMoreReader";
import { buySold, foc, oldSplit, sellSold, valueSplit } from "../../../../../server/src/services/programReport";
import type { Invoice, Report, SoldLine, Split } from "./ProgramReport";

const K = ["velora", "doble", "signature", "emporio", "other"] as const;
/* ─── one month only (23 Dec 2026): so head office can check a month's bills and rewards ─── */

const monthOf = (d: string) => String(d ?? "").slice(0, 7);
/** Every month the program has figures for: Sell More months and the months of the bills, oldest first. */
export function reportMonths(r: Report): { key: string; label: string }[] {
    const keys = [...new Set([...r.sell.months.map(m => m.key), ...r.invoices.map(i => monthOf(i.invoice_date))])].filter(k => /^\d{4}-\d{2}$/.test(k)).sort();
    return keys.map(key => ({ key, label: r.sell.months.find(m => m.key === key)?.label ?? new Date(`${key}-01T00:00:00`).toLocaleString("en-IN", { month: "short", year: "numeric" }) }));
}
const sumSets = (list: Invoice[]): Sets => {
    const s = { velora: 0, doble: 0, signature: 0, emporio: 0, other: 0 } as Sets;
    for (const i of list) for (const k of K) s[k] += i.sets[k] || 0;
    return s;
};
/**
 * The report cut to one month, by bill date. Sell More: that month. Buy More:
 * that month's approved bills counted on their own by the live rule; free sets
 * a store has asked for or been given are set against its oldest month first,
 * as requests carry no month. Thailand: only in the month of its bills.
 */
export function forMonth(r: Report, key: string): Report {
    const all = reportMonths(r).map(m => m.key);
    const invoices = r.invoices.filter(i => monthOf(i.invoice_date) === key);
    const sellStores = r.sell.stores.filter(s => s.months[key]).map(s => {
        const m = s.months[key], sent = m.sent_sets ?? (m.reward === "sent" ? m.claimed_sets : 0);
        const ready = Math.max(0, m.earned_sets - m.claimed_sets);
        return {
            ...s, months: { [key]: m }, foc: foc(sent, Math.max(0, m.claimed_sets - sent), ready),
            sold: sellSold(r.sell.products.filter(p => p.store_id === s.store_id && p.month === key), m.claimed_sets + ready) as SoldLine[],
        };
    });
    const buy = r.buy.flatMap(b => {
        const per = all.map(k => {
            const list = r.invoices.filter(i => i.store_id === b.store_id && i.track === "buy_more" && monthOf(i.invoice_date) === k);
            const approved = sumSets(list.filter(i => i.status === "approved"));
            return { k, list, approved, split: valueSplit(approved) as unknown as Split };
        });
        let given = b.given, asked = b.requested;
        const share = per.map(p => {
            const g = Math.min(given, p.split.free); given -= g;
            const a = Math.min(asked, p.split.free - g); asked -= a;
            return { ...p, g, a };
        });
        const p = share.find(x => x.k === key);
        if (!p || !p.list.length) return [];
        const count = (st: Invoice["status"]) => p.list.filter(i => i.status === st).length;
        return [{
            ...b, sent: p.list.length, approved_invoices: count("approved"), waiting: count("pending"), rejected: count("rejected"),
            approved: p.approved, used: sumSets([]), available: p.approved, old: oldSplit(p.approved) as unknown as Split, new: p.split,
            requested: p.a, given: p.g, foc: foc(p.g, p.a, p.split.free - p.g - p.a), sold: buySold(p.approved, [], p.split as never) as SoldLine[],
        }];
    });
    const thailand = r.thailand.filter(t => invoices.some(i => i.store_id === t.store_id && i.track === "thailand"));
    return { ...r, invoices, buy, thailand, sell: { ...r.sell, months: r.sell.months.filter(m => m.key === key), stores: sellStores, products: r.sell.products.filter(p => p.month === key), requests: r.sell.requests.filter(x => x.month === key) } };
}

