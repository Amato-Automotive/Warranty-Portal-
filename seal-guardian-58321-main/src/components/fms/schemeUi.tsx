import type { ReactNode } from "react";
import { CheckCircle2, Clock, XCircle } from "lucide-react";
import { TabsList, TabsTrigger } from "@/components/ui/tabs";
import { useLanguage } from "@/contexts/LanguageContext";
import { cn } from "@/lib/utils";
import { SET_KINDS, type SetKind, type Sets } from "@/lib/buyMoreReader";
import { SET_LABEL } from "@/lib/sellMore";

/** The pieces the store's and the distributor's scheme pages share. */

/** The page's sections. `dot` marks one with something to do in it. */
export function SchemeTabs({ tabs }: { tabs: { id: string; label: string; count?: number; dot?: boolean }[] }) {
    const { tr } = useLanguage();
    return (
        <div className="overflow-x-auto border-b border-slate-200 no-scrollbar">
            <TabsList className="h-auto w-max min-w-full justify-between gap-0 rounded-none sm:justify-start sm:gap-1 bg-transparent p-0">
                {tabs.map(t => (
                    <TabsTrigger key={t.id} value={t.id}
                        className="h-11 gap-1 rounded-none border-b-2 border-transparent px-1.5 text-[13px] font-semibold text-slate-600 hover:text-slate-900 data-[state=active]:border-orange-500 data-[state=active]:bg-transparent data-[state=active]:text-orange-700 data-[state=active]:shadow-none sm:gap-1.5 sm:px-4 sm:text-sm">
                        {t.label}
                        {t.count !== undefined && <span className="hidden rounded-full bg-slate-100 px-1.5 py-0.5 text-xs tabular-nums text-slate-600 sm:inline">{t.count}</span>}
                        {t.dot && <><span aria-hidden className="h-2 w-2 rounded-full bg-orange-500" /><span className="sr-only">{tr("needs your action", "आपको कुछ करना है")}</span></>}
                    </TabsTrigger>
                ))}
            </TabsList>
        </div>
    );
}

export function Card({ title, action, children, className }: { title?: ReactNode; action?: ReactNode; children: ReactNode; className?: string }) {
    return (
        <section className={cn("rounded-2xl border border-slate-200 bg-white p-4 sm:p-5", className)}>
            {(title || action) && (
                <div className="mb-4 flex flex-wrap items-center justify-between gap-2">
                    {title && <h2 className="text-base font-bold text-slate-900">{title}</h2>}
                    {action}
                </div>
            )}
            {children}
        </section>
    );
}

/** One number with its label; `onClick` when it leads somewhere. */
export function Kpi({ label, value, sub, tone, onClick }: { label: string; value: ReactNode; sub?: ReactNode; tone?: "good" | "warn"; onClick?: () => void }) {
    const body = (
        <>
            <span className="block text-xs font-medium text-slate-600">{label}</span>
            <span className={cn("mt-1 block text-2xl font-bold leading-tight tabular-nums", tone === "good" ? "text-emerald-700" : tone === "warn" ? "text-amber-700" : "text-slate-900")}>{value}</span>
            {sub && <span className="mt-0.5 block text-xs text-slate-600">{sub}</span>}
        </>
    );
    const look = "flex min-w-0 flex-col justify-start rounded-xl border border-slate-200 bg-white px-4 py-3 text-left";
    return onClick ? <button type="button" onClick={onClick} className={cn(look, "hover:border-orange-400")}>{body}</button> : <div className={look}>{body}</div>;
}

export function StatusPill({ status, children }: { status: "good" | "wait" | "bad"; children: ReactNode }) {
    const Icon = status === "good" ? CheckCircle2 : status === "bad" ? XCircle : Clock;
    return (
        <span className={cn("inline-flex shrink-0 items-center gap-1 rounded-full px-2.5 py-0.5 text-xs font-semibold", status === "good" ? "bg-emerald-100 text-emerald-800" : status === "bad" ? "bg-rose-100 text-rose-800" : "bg-amber-100 text-amber-800")}>
            <Icon className="h-3.5 w-3.5 shrink-0" />{children}
        </span>
    );
}

export function ProgressRow({ label, have, need }: { label: ReactNode; have: number; need: number }) {
    const done = have >= need;
    return (
        <div className="space-y-1.5">
            <p className="flex justify-between gap-3 text-sm">
                <span className="font-medium text-slate-700">{label}</span>
                <span className={cn("shrink-0 font-semibold tabular-nums", done ? "text-emerald-700" : "text-slate-900")}>{Math.min(have, need)} / {need}</span>
            </p>
            <div className="h-2 overflow-hidden rounded-full bg-slate-100">
                <div className={cn("h-full rounded-full", done ? "bg-emerald-500" : "bg-orange-500")} style={{ width: `${Math.min(100, (have / need) * 100)}%` }} />
            </div>
        </div>
    );
}

/** FOC sets by the scheme they came from, as one bar; `of` sets its full width (a list's longest). */
export function SourceBar({ buyMore, thailand, of, className }: { buyMore: number; thailand: number; of?: number; className?: string }) {
    const all = of ?? buyMore + thailand;
    if (!all) return null;
    return (
        <div aria-hidden className={cn("flex h-2.5 gap-0.5 overflow-hidden rounded-full", className)}>
            {buyMore > 0 && <div className="bg-orange-500" style={{ width: `${(buyMore / all) * 100}%` }} />}
            {thailand > 0 && <div className="bg-sky-500" style={{ width: `${(thailand / all) * 100}%` }} />}
        </div>
    );
}

/* Costliest series first, the order they fill a 7+1 in. */
const BY_VALUE: SetKind[] = ["emporio", "signature", "doble", "velora", "other"];
const SERIES_TONE: Record<SetKind, string> = { emporio: "bg-slate-900", signature: "bg-orange-700", doble: "bg-orange-500", velora: "bg-orange-300", other: "bg-slate-300" };

/** A store's sets as one bar split by series, with the number of each. */
export function SeriesBar({ sets }: { sets: Sets }) {
    const { tr } = useLanguage();
    const all = SET_KINDS.reduce((n, k) => n + (sets[k] || 0), 0);
    return (
        <div className="space-y-3">
            {all > 0 && <div aria-hidden className="flex h-3 gap-0.5 overflow-hidden rounded-full">{BY_VALUE.filter(k => sets[k]).map(k => <div key={k} className={SERIES_TONE[k]} style={{ width: `${(sets[k] / all) * 100}%` }} />)}</div>}
            <ul className="flex flex-wrap gap-x-5 gap-y-1.5 text-sm">
                {BY_VALUE.map(k => (
                    <li key={k} className="flex items-center gap-1.5 text-slate-700">
                        <span aria-hidden className={cn("h-2.5 w-2.5 rounded-sm", SERIES_TONE[k])} />
                        {k === "other" ? tr("Any other", "कोई और") : SET_LABEL[k]} <b className="tabular-nums text-slate-900">{sets[k] || 0}</b>
                    </li>
                ))}
            </ul>
        </div>
    );
}
