import { useEffect, useState } from "react";
import { Loader2, Phone, Receipt, Truck } from "lucide-react";
import api, { getErrorMessage } from "@/lib/api";
import { useLanguage } from "@/contexts/LanguageContext";
import { formatToIST } from "@/lib/utils";

/**
 * My Suppliers (16 Dec 2026): the store's side of head office's mapping. Each
 * distributor it is linked to, what that distributor supplies it, and what the
 * store has ordered from it on the portal. The distributor sees the same
 * mapping from its side on My Stores, so the two can be checked against each
 * other.
 */
interface Supplier {
    distributor_id: string; name: string; city: string | null; phone: string | null;
    lines: { key: string; label: string }[];
    range: { all: boolean; categories: string[] };
    orders: { total: number; open: number; value: number; last_at: string | null };
}
interface Data { suppliers: Supplier[]; seat_cover_bills: { count: number; sets: number; last_at: string | null } }

const day = (v: string | null | undefined) => (v ? formatToIST(v).split(",")[0] : "");
const rupees = (n: number) => `₹${Math.round(n).toLocaleString("en-IN")}`;

export function FranchiseSuppliers() {
    const { tr } = useLanguage();
    const [data, setData] = useState<Data | null>(null);
    const [error, setError] = useState("");

    useEffect(() => {
        let alive = true;
        api.get("/orders/my-suppliers")
            .then(r => { if (alive) setData(r.data); })
            .catch(e => { if (alive) setError(getErrorMessage(e)); });
        return () => { alive = false; };
    }, []);

    if (error) return <p className="rounded-xl border border-rose-200 bg-rose-50 px-4 py-3 text-sm text-rose-700">{error}</p>;
    if (!data) return <div className="flex justify-center py-16"><Loader2 className="h-6 w-6 animate-spin text-orange-500" /></div>;

    const bills = data.seat_cover_bills;
    return (
        <div className="flex flex-col gap-3 pb-6">
            {!data.suppliers.length && (
                <p className="rounded-2xl border border-slate-200 bg-white px-4 py-10 text-center text-slate-500">
                    {tr("No distributor is linked to your store yet.", "अभी आपके स्टोर से कोई डिस्ट्रीब्यूटर जुड़ा नहीं है।")}
                </p>
            )}

            <div className="grid grid-cols-1 gap-3 md:grid-cols-2">
                {data.suppliers.map(s => (
                    <section key={s.distributor_id} className="flex flex-col gap-3 rounded-2xl border border-slate-200 bg-white p-4 shadow-sm">
                        <div className="flex items-start gap-3">
                            <div className="flex h-10 w-10 shrink-0 items-center justify-center rounded-xl bg-orange-50 text-orange-600"><Truck className="h-5 w-5" /></div>
                            <div className="min-w-0 flex-1">
                                <h3 className="truncate text-[15px] font-bold text-slate-900">{s.name}</h3>
                                {s.city && <p className="truncate text-xs text-slate-500">{s.city}</p>}
                            </div>
                            {s.phone && (
                                <a href={`tel:${s.phone}`} aria-label={tr(`Call ${s.name}`, `${s.name} को कॉल करें`)}
                                    className="flex h-10 shrink-0 items-center gap-1.5 rounded-xl border border-slate-200 px-3 text-sm font-semibold text-slate-700 active:bg-slate-50">
                                    <Phone className="h-4 w-4" />{tr("Call", "कॉल")}
                                </a>
                            )}
                        </div>

                        <div>
                            <p className="mb-1.5 text-xs font-semibold text-slate-500">{tr("Supplies you", "आपको देता है")}</p>
                            <div className="flex flex-wrap gap-1.5">
                                {s.lines.map(l => <span key={l.key} className="rounded-full bg-emerald-50 px-2.5 py-1 text-xs font-semibold text-emerald-700">{l.label}</span>)}
                                {s.range.all
                                    ? <span className="rounded-full bg-slate-100 px-2.5 py-1 text-xs font-semibold text-slate-600">{tr("Full range to order", "ऑर्डर के लिए पूरी रेंज")}</span>
                                    : s.range.categories.map(c => <span key={c} className="rounded-full bg-slate-100 px-2.5 py-1 text-xs font-semibold text-slate-600">{c}</span>)}
                                {!s.lines.length && !s.range.all && !s.range.categories.length && <span className="text-xs text-slate-400">{tr("Nothing mapped yet", "अभी कुछ तय नहीं")}</span>}
                            </div>
                        </div>

                        <div className="grid grid-cols-3 gap-1.5 text-center">
                            <div className="rounded-xl bg-slate-50 px-2 py-2">
                                <div className="text-lg font-black tabular-nums text-slate-900">{s.orders.total}</div>
                                <div className="text-[11px] font-semibold text-slate-500">{tr("Portal orders", "पोर्टल ऑर्डर")}</div>
                            </div>
                            <div className="rounded-xl bg-slate-50 px-2 py-2">
                                <div className={s.orders.open ? "text-lg font-black tabular-nums text-orange-600" : "text-lg font-black tabular-nums text-slate-900"}>{s.orders.open}</div>
                                <div className="text-[11px] font-semibold text-slate-500">{tr("Open", "चालू")}</div>
                            </div>
                            <div className="rounded-xl bg-slate-50 px-2 py-2">
                                <div className="truncate text-lg font-black tabular-nums text-slate-900">{rupees(s.orders.value)}</div>
                                <div className="text-[11px] font-semibold text-slate-500">{tr("Ordered", "ऑर्डर किया")}</div>
                            </div>
                        </div>
                        {s.orders.last_at && <p className="text-xs text-slate-500">{tr(`Last order ${day(s.orders.last_at)}`, `आखिरी ऑर्डर ${day(s.orders.last_at)}`)}</p>}
                    </section>
                ))}
            </div>

            {bills.count > 0 && (
                <section className="flex items-center gap-3 rounded-2xl border border-slate-200 bg-white p-4">
                    <div className="flex h-10 w-10 shrink-0 items-center justify-center rounded-xl bg-sky-50 text-sky-600"><Receipt className="h-5 w-5" /></div>
                    <div className="min-w-0 flex-1">
                        <p className="text-sm font-bold text-slate-900">{tr("Seat cover bills on Buy More", "Buy More पर सीट कवर बिल")}</p>
                        <p className="text-xs text-slate-500">
                            {tr(`${bills.count} approved · ${bills.sets} sets`, `${bills.count} मंज़ूर · ${bills.sets} सेट`)}
                            {bills.last_at && ` · ${tr("last", "आखिरी")} ${day(bills.last_at)}`}
                        </p>
                    </div>
                </section>
            )}
        </div>
    );
}
