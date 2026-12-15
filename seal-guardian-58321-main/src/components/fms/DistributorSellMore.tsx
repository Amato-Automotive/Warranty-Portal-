import { Fragment, useState } from "react";
import { ChevronDown } from "lucide-react";
import { useLanguage } from "@/contexts/LanguageContext";
import { cn } from "@/lib/utils";
import type { DistributorSellMoreView } from "@/lib/sellMore";
import { Card } from "./schemeUi";

/**
 * Sell More Earn More for a distributor (15 Dec 2026): its own stores in
 * Option 1, read only, with the same numbers head office and the ASM see.
 */
const fmt = (n: number) => n.toLocaleString("en-IN");

export function DistributorSellMore({ view }: { view: DistributorSellMoreView }) {
    const { tr } = useLanguage();
    const [open, setOpen] = useState<string | null>(null);
    const REWARD: Record<string, string> = {
        requested: tr("Asked for", "माँगा गया"), approved: tr("Approved", "मंज़ूर"), sent: tr("Sent", "भेजा गया"),
        delivered: tr("Delivered", "पहुँच गया"), rejected: tr("Declined", "मना"),
    };
    const reached = view.stores.filter(s => s.target && s.points >= s.target).length;
    return (
        <Card title={view.month ? tr(`Your Sell More stores · ${view.month.label}`, `आपके Sell More स्टोर · ${view.month.label}`) : tr("Your Sell More stores", "आपके Sell More स्टोर")}>
            {view.month && <p className="-mt-2 mb-3 text-sm text-slate-600">{tr(`${reached} of ${view.stores.length} reached the target`, `${view.stores.length} में से ${reached} ने टारगेट पूरा किया`)}</p>}
            <div className="-mx-4 overflow-x-auto sm:-mx-5">
                <table className="w-full text-sm">
                    <thead className="bg-slate-50 text-left text-xs text-slate-500">
                        <tr><th className="px-4 py-2">{tr("Store", "स्टोर")}</th><th className="px-3 py-2 text-right">{tr("Target", "टारगेट")}</th><th className="px-3 py-2 text-right">{tr("Points", "पॉइंट")}</th><th className="px-3 py-2">{tr("Progress", "प्रगति")}</th><th className="px-3 py-2">{tr("Reward", "इनाम")}</th><th className="w-8" /></tr>
                    </thead>
                    <tbody className="divide-y divide-slate-100">
                        {view.stores.map(s => {
                            const pct = s.target ? Math.min(100, Math.round((s.points / s.target) * 100)) : null;
                            const isOpen = open === s.store_id;
                            return (
                                <Fragment key={s.store_id}>
                                    <tr onClick={() => setOpen(isOpen ? null : s.store_id)} className="cursor-pointer hover:bg-slate-50">
                                        <td className="px-4 py-2.5 font-semibold text-slate-900">{s.store_name}<span className="block text-xs font-normal text-slate-500">{s.city}</span></td>
                                        <td className="px-3 py-2.5 text-right tabular-nums">{s.target ?? "—"}</td>
                                        <td className="px-3 py-2.5 text-right font-semibold tabular-nums">{fmt(s.points)}</td>
                                        <td className="min-w-[140px] px-3 py-2.5">
                                            {pct === null ? <span className="text-xs text-slate-500">{tr("No target set", "टारगेट तय नहीं")}</span> : (
                                                <div className="flex items-center gap-2">
                                                    <div className="h-2 flex-1 rounded-full bg-slate-100" role="progressbar" aria-valuenow={pct} aria-valuemin={0} aria-valuemax={100} aria-label={tr("Target progress", "टारगेट प्रगति")}><div className="h-2 rounded-full bg-[#257de0]" style={{ width: `${pct}%` }} /></div>
                                                    <span className="w-9 text-right text-xs tabular-nums text-slate-600">{pct}%</span>
                                                </div>
                                            )}
                                        </td>
                                        <td className="px-3 py-2.5 text-xs">{s.due_sets > 0 ? <span className="rounded bg-emerald-50 px-1.5 py-0.5 font-bold text-emerald-800">{tr(`${s.due_sets} set${s.due_sets === 1 ? "" : "s"} to claim`, `${s.due_sets} सेट क्लेम के लिए`)}</span> : s.reward ? `${REWARD[s.reward] ?? s.reward}${s.reward_sets ? ` · ${s.reward_sets} ${tr(s.reward_sets === 1 ? "set" : "sets", "सेट")}` : ""}` : <span className="text-slate-400">—</span>}</td>
                                        <td className="px-2"><ChevronDown className={cn("h-4 w-4 text-slate-400 transition-transform", isOpen && "rotate-180")} aria-label={tr("Months", "महीने")} /></td>
                                    </tr>
                                    {isOpen && (
                                        <tr className="bg-slate-50/60">
                                            <td colSpan={6} className="px-4 py-3">
                                                <table className="w-full max-w-lg text-xs">
                                                    <thead className="text-left text-slate-500"><tr><th className="py-1">{tr("Month", "महीना")}</th><th className="py-1 text-right">{tr("Target", "टारगेट")}</th><th className="py-1 text-right">{tr("Points", "पॉइंट")}</th><th className="py-1 pl-4">{tr("Reward", "इनाम")}</th></tr></thead>
                                                    <tbody>
                                                        {s.history.map(h => (
                                                            <tr key={h.key} className="border-t border-slate-200">
                                                                <td className="py-1.5 font-medium text-slate-700">{h.label}</td>
                                                                <td className="py-1.5 text-right tabular-nums">{h.target ?? "—"}</td>
                                                                <td className="py-1.5 text-right font-semibold tabular-nums">{fmt(h.points)}</td>
                                                                <td className="py-1.5 pl-4">{h.reward ? REWARD[h.reward] ?? h.reward : "—"}</td>
                                                            </tr>
                                                        ))}
                                                    </tbody>
                                                </table>
                                            </td>
                                        </tr>
                                    )}
                                </Fragment>
                            );
                        })}
                    </tbody>
                </table>
            </div>
        </Card>
    );
}
