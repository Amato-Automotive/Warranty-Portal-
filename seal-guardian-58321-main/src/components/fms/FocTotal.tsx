import type { ReactNode } from "react";
import { useLanguage } from "@/contexts/LanguageContext";
import { cn } from "@/lib/utils";
import { focTotals, type FocSource, type StoreBuyMore, type StoreThailand } from "@/lib/sellMore";
import { SourceBar } from "./schemeUi";

/**
 * A Buy More store's FOC 2-row Amaze seat covers in one total, and how many of
 * them come from Buy More Get More and how many from the Thailand scheme.
 * `hero` is the dark panel at the top of the page; without it, the pop-ups' panel.
 */
/** The rule (16 Dec 2026): Thailand's FOC Amaze sets are given through Buy More Get More. */
export const THAILAND_FOC_NOTE = (tr: (en: string, hi: string) => string) => tr(
    "Your Thailand Trip 2027 FOC 2-row Amaze sets are given through Buy More Get More: they are counted here with your Buy More free sets once head office approves your reward choice.",
    "थाईलैंड ट्रिप 2027 के FOC 2-रो Amaze सेट Buy More Get More से दिए जाते हैं: हेड ऑफिस आपका रिवॉर्ड चुनाव मंज़ूर करे, तो वे यहाँ आपके Buy More मुफ़्त सेट के साथ गिने जाते हैं।");

export function FocTotal({ buyMore, thailand, hero, action }: { buyMore: StoreBuyMore; thailand?: StoreThailand | null; hero?: boolean; action?: ReactNode }) {
    const { tr } = useLanguage();
    const f = focTotals(buyMore, thailand);
    if (!f.total && !hero) return null;
    const row = (name: string, dot: string, s: FocSource, ready: string) => (
        <li className={cn("flex items-start justify-between gap-3", hero ? "rounded-xl bg-white/10 px-4 py-3" : "py-2")}>
            <div className="min-w-0">
                <p className={cn("flex items-center gap-2 text-sm font-semibold", hero ? "text-white" : "text-slate-900")}><span aria-hidden className={cn("h-2.5 w-2.5 shrink-0 rounded-sm", dot)} />{name}</p>
                {s.total > 0 && (
                    <p className={cn("mt-0.5 pl-[18px] text-xs", hero ? "text-slate-300" : "text-slate-600")}>
                        {[s.approved && `${s.approved} ${tr("approved", "मंज़ूर")}`, s.waiting && `${s.waiting} ${tr("with head office", "हेड ऑफिस के पास")}`, s.ready && `${s.ready} ${ready}`].filter(Boolean).join(" · ")}
                    </p>
                )}
            </div>
            <p className={cn("shrink-0 text-xl font-bold tabular-nums", hero ? "text-white" : "text-slate-900")}>{s.total}</p>
        </li>
    );
    return (
        <section className={hero ? "rounded-2xl bg-slate-900 p-5 sm:p-6" : "rounded-xl border border-slate-200 bg-white p-3.5"}>
            <div className={cn("flex gap-4", hero ? "flex-col sm:flex-row sm:items-end sm:justify-between" : "items-center justify-between")}>
                {hero ? (
                    <div>
                        <h2 className="text-sm font-medium text-slate-300">{tr("Total FOC 2-row Amaze seat covers", "कुल FOC 2-रो Amaze सीट कवर")}</h2>
                        <p className="mt-1.5 flex items-baseline gap-2 text-5xl font-bold leading-none tabular-nums text-white">{f.total}<span className="text-base font-medium text-slate-300">{f.total === 1 ? tr("set", "सेट") : tr("sets", "सेट")}</span></p>
                    </div>
                ) : (
                    <>
                        <h3 className="text-sm font-bold text-slate-900">{tr("Total FOC 2-row Amaze seat covers", "कुल FOC 2-रो Amaze सीट कवर")}</h3>
                        <p className="shrink-0 text-2xl font-bold tabular-nums text-emerald-700">{f.total}</p>
                    </>
                )}
                {action}
            </div>
            <SourceBar buyMore={f.buyMore.total} thailand={f.thailand.total} className={hero ? "mt-5" : "mt-2"} />
            <ul className={hero ? cn("mt-4 grid gap-2", thailand && "sm:grid-cols-2") : "mt-1.5 divide-y divide-slate-100"}>
                {row("Buy More Get More", "bg-orange-500", f.buyMore, tr("ready to redeem", "रिडीम के लिए तैयार"))}
                {thailand && row(tr("Thailand Trip 2027", "थाईलैंड ट्रिप 2027"), "bg-sky-500", f.thailand, tr("with your reward choice", "आपके रिवॉर्ड चुनाव के साथ"))}
            </ul>
            {thailand && <p className={cn("mt-3 text-xs leading-5", hero ? "text-slate-300" : "text-slate-600")}>{THAILAND_FOC_NOTE(tr)}</p>}
        </section>
    );
}
