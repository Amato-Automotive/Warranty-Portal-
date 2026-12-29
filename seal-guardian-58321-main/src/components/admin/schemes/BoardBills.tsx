import { formatDay, type EntryLine, type Scheme } from "@/lib/schemes";
import { type AdminEntry, istDay } from "./adminTypes";

/**
 * A store's approved bills, opened from the leaderboard (29 Dec 2026): bill
 * number, bill date and the quantity of every series on it. The date is the
 * entry's, the one its points count in (an imported or head-office entry is
 * dated by its bill). An entry approved invoice by invoice shows each invoice.
 */
export function BoardBills({ scheme, entries, adjustments }: {
    scheme: Scheme; entries: AdminEntry[]; adjustments: { points: number; note: string; created_at: string }[];
}) {
    const rule = scheme.score_rule;
    const seen = entries.flatMap(e => [...(e.lines ?? []), ...(e.invoices ?? []).flatMap(i => i.lines)]);
    const series = rule.mode === "products"
        ? [...rule.products.map(p => ({ id: p.id, name: p.name })), ...uniq(seen.filter(l => !rule.products.some(p => p.id === l.product_id)))]
        : uniq(seen);

    const bills = entries.flatMap(e => {
        const day = istDay(e.created_at);
        return (e.invoices ?? []).length > 1
            ? e.invoices!.map((inv, k) => ({ key: `${e.id}-${k}`, no: inv.invoice_no, day, lines: inv.lines, points: inv.points }))
            : [{ key: e.id, no: e.invoice_no ?? e.invoices?.[0]?.invoice_no ?? null, day, lines: e.lines ?? [], points: e.score }];
    }).sort((a, b) => a.day.localeCompare(b.day));

    const qty = (lines: EntryLine[], id: string) => lines.filter(l => l.product_id === id).reduce((n, l) => n + Number(l.qty || 0), 0);
    const total = (id: string) => bills.reduce((n, b) => n + qty(b.lines, id), 0);
    const pts = bills.reduce((n, b) => n + Number(b.points || 0), 0);
    const th = "px-2 py-1.5 text-[11px] font-semibold text-slate-500";
    const td = "px-2 py-1.5 tabular-nums";

    if (!bills.length) return <p className="px-2 py-3 text-xs text-slate-400">No approved bills.</p>;
    return (
        <div className="space-y-2">
            <div className="overflow-x-auto rounded-lg border border-slate-200 bg-white">
                <table className="w-full text-xs">
                    <thead className="bg-slate-50">
                        <tr>
                            <th className={`${th} text-left`}>Bill number</th>
                            <th className={`${th} text-left`}>Bill date</th>
                            {series.map(p => <th key={p.id} className={`${th} text-right`}>{p.name}</th>)}
                            <th className={`${th} text-right`}>Points</th>
                        </tr>
                    </thead>
                    <tbody className="divide-y divide-slate-100">
                        {bills.map(b => (
                            <tr key={b.key}>
                                <td className={`${td} font-medium text-slate-800`}>{b.no || <span className="text-slate-300">—</span>}</td>
                                <td className={`${td} whitespace-nowrap text-slate-600`}>{formatDay(b.day)}</td>
                                {series.map(p => {
                                    const n = qty(b.lines, p.id);
                                    return <td key={p.id} className={`${td} text-right`}>{n || <span className="text-slate-300">—</span>}</td>;
                                })}
                                <td className={`${td} text-right font-semibold text-slate-800`}>{b.points}</td>
                            </tr>
                        ))}
                    </tbody>
                    <tfoot className="border-t border-slate-200 bg-slate-50 font-bold text-slate-800">
                        <tr>
                            <td className={td}>{bills.length} bill{bills.length === 1 ? "" : "s"}</td>
                            <td className={td} />
                            {series.map(p => <td key={p.id} className={`${td} text-right`}>{total(p.id) || <span className="font-normal text-slate-300">—</span>}</td>)}
                            <td className={`${td} text-right`}>{round(pts)}</td>
                        </tr>
                    </tfoot>
                </table>
            </div>
            {adjustments.map((a, i) => (
                <p key={i} className="text-xs text-slate-600">
                    {formatDay(istDay(a.created_at))}: points adjusted by head office {a.points > 0 ? "+" : ""}{a.points}{a.note ? ` (${a.note})` : ""}
                </p>
            ))}
        </div>
    );
}

const uniq = (lines: EntryLine[]) => [...new Map(lines.map(l => [l.product_id, { id: l.product_id, name: l.name }])).values()];
const round = (n: number) => Math.round(n * 100) / 100;
