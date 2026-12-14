import { useState, type ReactNode } from "react";
import { ChevronDown } from "lucide-react";
import { useLanguage } from "@/contexts/LanguageContext";
import { cn } from "@/lib/utils";
import type { DistributorThailandStore, StoreThailand } from "@/lib/sellMore";
import { ClaimPill, rewardText, ThailandInvoices } from "./ThailandCard";
import { Card, Kpi } from "./schemeUi";

/** A distributor's stores in the Thailand scheme: what each qualifies for and its reward, read only; `action` adds an invoice for one. */
export function ThailandStores({ stores, action }: { stores: DistributorThailandStore[]; action?: ReactNode }) {
    const { tr } = useLanguage();
    const [open, setOpen] = useState<string | null>(null);
    const rows = stores.flatMap(s => (s.thailand ? [{ s, t: s.thailand }] : []))
        .sort((a, b) => b.t.qualifications - a.t.qualifications || a.s.store_name.localeCompare(b.s.store_name));
    const sum = (k: "option1" | "option2") => rows.reduce((n, r) => n + r.t[k], 0);
    const reward = (t: StoreThailand) => (
        <span className="block space-y-1.5 text-sm">
            {t.claims.filter(c => c.status !== "rejected").map(c => <span key={c.id} className="block space-y-1"><span className="block text-slate-800">{rewardText(tr, c.qualifications, c.trips, c.amaze)}</span><ClaimPill status={c.status} /></span>)}
            {t.left > 0 && <span className="block font-semibold text-amber-700">{tr("Reward not chosen yet", "रिवॉर्ड अभी नहीं चुना")}</span>}
            {t.invoices.some(i => i.status === "pending") && <span className="block font-semibold text-amber-700">{tr("Invoice waiting for approval", "इनवॉइस की मंज़ूरी बाकी")}</span>}
            {!t.qualifications && <span className="block text-slate-600">{tr("Not qualified", "क्वालिफ़ाई नहीं")}</span>}
        </span>
    );
    const cols = "md:grid-cols-[minmax(0,1.6fr)_repeat(5,minmax(0,0.6fr))_minmax(0,1.8fr)_1.5rem]";
    const heads = ["Sportz", tr("Any other", "कोई और"), tr("24 Sportz", "24 Sportz"), tr("36 any series", "36 कोई भी"), "FOC Amaze"];
    const unchosen = rows.filter(r => r.t.left > 0).length;
    return (
        <div className="space-y-4">
            {action && <div className="flex sm:justify-end">{action}</div>}
            <div className="grid grid-cols-2 gap-3 lg:grid-cols-4">
                <Kpi label={tr("Stores qualified", "क्वालिफ़ाई स्टोर")} value={<>{rows.filter(r => r.t.qualifications).length}<span className="text-base font-medium text-slate-600"> / {rows.length}</span></>} />
                <Kpi label={tr("Qualified by 24 Sportz", "24 Sportz से क्वालिफ़ाई")} value={sum("option1")} />
                <Kpi label={tr("Qualified by 36 any series", "36 कोई भी सीरीज़ से क्वालिफ़ाई")} value={sum("option2")} />
                <Kpi label={tr("Reward not chosen yet", "रिवॉर्ड अभी नहीं चुना")} value={unchosen} tone={unchosen ? "warn" : undefined} />
            </div>
            <Card className="overflow-hidden !p-0">
                <div className={cn("hidden gap-3 border-b border-slate-200 bg-slate-50 px-5 py-3 text-xs font-semibold text-slate-600 md:grid", cols)}>
                    <span>{tr("Store", "स्टोर")}</span>{heads.map(h => <span key={h} className="text-right">{h}</span>)}<span className="pl-6">{tr("Reward", "रिवॉर्ड")}</span><span />
                </div>
                <ul className="divide-y divide-slate-100">
                    {rows.map(({ s, t }) => (
                        <li key={s.store_id}>
                            <button type="button" aria-expanded={open === s.store_id} onClick={() => setOpen(o => (o === s.store_id ? null : s.store_id))}
                                className={cn("grid w-full grid-cols-3 items-center gap-3 px-4 py-4 text-left hover:bg-slate-50 md:px-5", cols)}>
                                <span className="col-span-3 flex min-w-0 items-start justify-between gap-2 md:col-span-1">
                                    <span className="min-w-0"><span className="block text-sm font-bold text-slate-900">{s.store_name}</span><span className="block text-xs text-slate-600">{s.city}</span></span>
                                    <ChevronDown className={cn("h-5 w-5 shrink-0 text-slate-500 transition-transform md:hidden", open === s.store_id && "rotate-180")} />
                                </span>
                                {[t.sportz, t.any, t.option1, t.option2, t.amaze].map((v, i) => (
                                    <span key={heads[i]} className="md:text-right"><span className="block text-xs text-slate-600 md:sr-only">{heads[i]}</span><span className="text-sm font-semibold tabular-nums text-slate-900">{v}</span></span>
                                ))}
                                <span className="col-span-3 md:col-span-1 md:pl-6">{reward(t)}</span>
                                <ChevronDown className={cn("hidden h-5 w-5 text-slate-500 transition-transform md:block", open === s.store_id && "rotate-180")} />
                            </button>
                            {open === s.store_id && <div className="border-t border-slate-100 bg-slate-50 px-4 py-1 md:px-5"><ThailandInvoices list={t.invoices} /></div>}
                        </li>
                    ))}
                </ul>
                {!rows.length && <p className="px-4 py-10 text-center text-sm text-slate-600">{tr("No Thailand invoices yet.", "अभी कोई थाईलैंड इनवॉइस नहीं।")}</p>}
            </Card>
        </div>
    );
}
