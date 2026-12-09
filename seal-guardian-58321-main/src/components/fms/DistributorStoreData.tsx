import { useEffect, useState } from "react";
import { ChevronLeft, ChevronRight, Loader2, Search } from "lucide-react";
import { Input } from "@/components/ui/input";
import { Button } from "@/components/ui/button";
import api, { getErrorMessage } from "@/lib/api";
import { useLanguage } from "@/contexts/LanguageContext";
import { cn, formatToIST } from "@/lib/utils";
import { PROBLEMS, STATUS, type ClaimStatus } from "@/lib/claims";

/**
 * A distributor's stores: their warranties and claims, to look at only (9 Dec 2026).
 * Never the distributor's own store, and no customer details: store, UID,
 * product, dates and status. The portal reads /orders/distributor/…, the admin
 * /admin/distributors/:id/….
 */
type What = "warranties" | "claims";
interface StoreCount { store_id: string; store_name: string; store_code: string | null; city: string | null; total: number; validated?: number; pending?: number; rejected?: number; open?: number }
interface Data { stores: StoreCount[]; rows: any[]; total: number; page: number; pages: number }

const W_STATUS: Record<string, { label: string; tone: string }> = {
    validated: { label: "Approved", tone: "bg-emerald-50 text-emerald-700" },
    pending: { label: "Pending", tone: "bg-amber-50 text-amber-700" },
    rejected: { label: "Rejected", tone: "bg-rose-50 text-rose-700" },
};
const day = (v: string | null | undefined) => (v ? formatToIST(v).split(",")[0] : "—");

export function DistributorStoreData({ base, initial = "warranties", showTabs = true }: { base: string; initial?: What; showTabs?: boolean }) {
    const { tr } = useLanguage();
    const [what, setWhat] = useState<What>(initial);
    const [storeId, setStoreId] = useState("");
    const [status, setStatus] = useState("");
    const [search, setSearch] = useState("");
    const [typed, setTyped] = useState("");
    const [page, setPage] = useState(1);
    const [data, setData] = useState<Data | null>(null);
    const [error, setError] = useState("");

    useEffect(() => { setWhat(initial); }, [initial]);
    useEffect(() => { setStatus(""); setPage(1); }, [what]);
    useEffect(() => { const t = setTimeout(() => { setSearch(typed.trim()); setPage(1); }, 350); return () => clearTimeout(t); }, [typed]);

    useEffect(() => {
        let alive = true;
        setError("");
        const params: Record<string, string | number> = { page };
        if (storeId) params.store_id = storeId;
        if (search) params.search = search;
        if (status) params[what === "warranties" ? "status" : "state"] = status;
        api.get(`${base}/store-${what}`, { params })
            .then(r => { if (alive) setData(r.data); })
            .catch(e => { if (alive) { setError(getErrorMessage(e)); setData(null); } });
        return () => { alive = false; };
    }, [base, what, storeId, status, search, page]);

    const filters: [string, string][] = what === "warranties"
        ? [["", tr("All", "सभी")], ["validated", tr("Approved", "मंज़ूर")], ["pending", tr("Pending", "बाकी")], ["rejected", tr("Rejected", "रद्द")]]
        : [["", tr("All", "सभी")], ["open", tr("Open", "चालू")], ["closed", tr("Closed", "बंद")]];
    const stores = data?.stores ?? [];
    const sum = stores.reduce((a, s) => a + s.total, 0);

    return (
        <div className="flex flex-col gap-5">
            {showTabs && (
                <div className="inline-flex self-start rounded-xl bg-slate-100 p-1" role="group">
                    {([["warranties", tr("Warranties", "वारंटी")], ["claims", tr("Claims", "क्लेम")]] as const).map(([v, label]) => (
                        <button key={v} type="button" onClick={() => setWhat(v)} aria-pressed={what === v}
                            className={cn("h-10 rounded-lg px-4 text-sm font-semibold", what === v ? "bg-white text-orange-700 shadow-sm" : "text-slate-600 hover:text-slate-900")}>
                            {label}
                        </button>
                    ))}
                </div>
            )}

            {error && <p className="rounded-xl border border-rose-200 bg-rose-50 px-4 py-3 text-sm text-rose-700">{error}</p>}
            {!data && !error && <div className="flex justify-center py-16"><Loader2 className="h-6 w-6 animate-spin text-orange-500" /></div>}

            {data && (
                <>
                    {/* Each store with its count: tap one to see only its rows. */}
                    <div className="rounded-2xl border border-slate-200 bg-white overflow-x-auto">
                        <table className="w-full min-w-[560px] text-sm">
                            <thead className="bg-slate-50 text-left text-xs uppercase tracking-wide text-slate-500">
                                <tr>
                                    <th className="px-4 py-3">{tr("Store", "स्टोर")}</th>
                                    <th className="px-4 py-3 text-right">{tr("Total", "कुल")}</th>
                                    {what === "warranties" ? (<>
                                        <th className="px-4 py-3 text-right">{tr("Approved", "मंज़ूर")}</th>
                                        <th className="px-4 py-3 text-right">{tr("Pending", "बाकी")}</th>
                                        <th className="px-4 py-3 text-right">{tr("Rejected", "रद्द")}</th>
                                    </>) : <th className="px-4 py-3 text-right">{tr("Open", "चालू")}</th>}
                                </tr>
                            </thead>
                            <tbody>
                                <tr onClick={() => { setStoreId(""); setPage(1); }} className={cn("cursor-pointer border-t border-slate-100 font-semibold hover:bg-orange-50/40", !storeId && "bg-orange-50")}>
                                    <td className="px-4 py-3">{tr(`All stores (${stores.length})`, `सभी स्टोर (${stores.length})`)}</td>
                                    <td className="px-4 py-3 text-right tabular-nums">{sum}</td>
                                    {what === "warranties" ? (<>
                                        <td className="px-4 py-3 text-right tabular-nums">{stores.reduce((a, s) => a + (s.validated ?? 0), 0)}</td>
                                        <td className="px-4 py-3 text-right tabular-nums">{stores.reduce((a, s) => a + (s.pending ?? 0), 0)}</td>
                                        <td className="px-4 py-3 text-right tabular-nums">{stores.reduce((a, s) => a + (s.rejected ?? 0), 0)}</td>
                                    </>) : <td className="px-4 py-3 text-right tabular-nums">{stores.reduce((a, s) => a + (s.open ?? 0), 0)}</td>}
                                </tr>
                                {stores.map(s => (
                                    <tr key={s.store_id} onClick={() => { setStoreId(s.store_id); setPage(1); }}
                                        className={cn("cursor-pointer border-t border-slate-100 hover:bg-orange-50/40", storeId === s.store_id && "bg-orange-50")}>
                                        <td className="px-4 py-3">
                                            <span className="font-medium text-slate-900">{s.store_name}</span>
                                            {(s.store_code || s.city) && <span className="ml-2 text-xs text-slate-400">{[s.store_code, s.city].filter(Boolean).join(" · ")}</span>}
                                        </td>
                                        <td className="px-4 py-3 text-right font-semibold tabular-nums">{s.total}</td>
                                        {what === "warranties" ? (<>
                                            <td className="px-4 py-3 text-right tabular-nums">{s.validated}</td>
                                            <td className="px-4 py-3 text-right tabular-nums">{s.pending}</td>
                                            <td className="px-4 py-3 text-right tabular-nums">{s.rejected}</td>
                                        </>) : <td className="px-4 py-3 text-right tabular-nums">{s.open}</td>}
                                    </tr>
                                ))}
                                {!stores.length && <tr><td colSpan={5} className="px-4 py-6 text-center text-slate-500">{tr("No stores are mapped yet.", "अभी कोई स्टोर जुड़ा नहीं है।")}</td></tr>}
                            </tbody>
                        </table>
                    </div>

                    <div className="flex flex-wrap items-center gap-3">
                        <div className="inline-flex rounded-xl bg-slate-100 p-1" role="group">
                            {filters.map(([v, label]) => (
                                <button key={v} type="button" onClick={() => { setStatus(v); setPage(1); }} aria-pressed={status === v}
                                    className={cn("h-9 rounded-lg px-3 text-sm font-semibold", status === v ? "bg-white text-orange-700 shadow-sm" : "text-slate-600 hover:text-slate-900")}>
                                    {label}
                                </button>
                            ))}
                        </div>
                        <div className="relative w-full sm:w-64">
                            <Search className="absolute left-3 top-1/2 h-4 w-4 -translate-y-1/2 text-slate-400" />
                            <Input value={typed} onChange={e => setTyped(e.target.value)} className="pl-9"
                                placeholder={what === "warranties" ? tr("Search UID", "UID खोजें") : tr("Search UID or claim no.", "UID या क्लेम नंबर खोजें")} />
                        </div>
                        <span className="text-sm text-slate-500">{data.total}</span>
                    </div>

                    <div className="rounded-2xl border border-slate-200 bg-white overflow-x-auto">
                        <table className="w-full min-w-[720px] text-sm">
                            <thead className="bg-slate-50 text-left text-xs uppercase tracking-wide text-slate-500">
                                {what === "warranties" ? (
                                    <tr>
                                        <th className="px-4 py-3">UID</th><th className="px-4 py-3">{tr("Store", "स्टोर")}</th><th className="px-4 py-3">{tr("Product", "प्रोडक्ट")}</th>
                                        <th className="px-4 py-3">{tr("Purchased", "खरीद")}</th><th className="px-4 py-3">{tr("Registered", "रजिस्टर")}</th><th className="px-4 py-3">{tr("Status", "स्थिति")}</th>
                                    </tr>
                                ) : (
                                    <tr>
                                        <th className="px-4 py-3">{tr("Claim no.", "क्लेम नंबर")}</th><th className="px-4 py-3">UID</th><th className="px-4 py-3">{tr("Store", "स्टोर")}</th>
                                        <th className="px-4 py-3">{tr("Product", "प्रोडक्ट")}</th><th className="px-4 py-3">{tr("Problem", "समस्या")}</th>
                                        <th className="px-4 py-3">{tr("Raised", "दर्ज")}</th><th className="px-4 py-3">{tr("Status", "स्थिति")}</th>
                                    </tr>
                                )}
                            </thead>
                            <tbody>
                                {data.rows.map((r, i) => what === "warranties" ? (
                                    <tr key={r.uid ?? i} className="border-t border-slate-100">
                                        <td className="px-4 py-3 font-mono text-xs">{r.uid ?? "—"}</td>
                                        <td className="px-4 py-3">{r.store_name}</td>
                                        <td className="px-4 py-3">{r.product ?? "—"}</td>
                                        <td className="px-4 py-3 tabular-nums">{day(r.purchase_date)}</td>
                                        <td className="px-4 py-3 tabular-nums">{day(r.created_at)}</td>
                                        <td className="px-4 py-3"><span className={cn("rounded-full px-2.5 py-1 text-xs font-semibold", W_STATUS[r.status]?.tone ?? "bg-slate-100 text-slate-600")}>{W_STATUS[r.status]?.label ?? r.status}</span></td>
                                    </tr>
                                ) : (
                                    <tr key={r.claim_no ?? i} className="border-t border-slate-100">
                                        <td className="px-4 py-3 font-mono text-xs">{r.claim_no ?? "—"}</td>
                                        <td className="px-4 py-3 font-mono text-xs">{r.uid ?? "—"}</td>
                                        <td className="px-4 py-3">{r.store_name}</td>
                                        <td className="px-4 py-3">{r.product ?? "—"}</td>
                                        <td className="px-4 py-3">{PROBLEMS[r.problem]?.label ?? r.problem ?? "—"}</td>
                                        <td className="px-4 py-3 tabular-nums">{day(r.created_at)}</td>
                                        <td className="px-4 py-3"><span className={cn("rounded-full px-2.5 py-1 text-xs font-semibold", STATUS[r.status as ClaimStatus]?.tone ?? "bg-slate-100 text-slate-600")}>{STATUS[r.status as ClaimStatus]?.store ?? r.status}</span></td>
                                    </tr>
                                ))}
                                {!data.rows.length && <tr><td colSpan={7} className="px-4 py-8 text-center text-slate-500">{what === "warranties" ? tr("No warranties.", "कोई वारंटी नहीं।") : tr("No claims.", "कोई क्लेम नहीं।")}</td></tr>}
                            </tbody>
                        </table>
                    </div>

                    {data.pages > 1 && (
                        <div className="flex items-center justify-end gap-2">
                            <Button variant="outline" size="sm" disabled={data.page <= 1} onClick={() => setPage(data.page - 1)}><ChevronLeft className="h-4 w-4" /></Button>
                            <span className="text-sm text-slate-600 tabular-nums">{data.page} / {data.pages}</span>
                            <Button variant="outline" size="sm" disabled={data.page >= data.pages} onClick={() => setPage(data.page + 1)}><ChevronRight className="h-4 w-4" /></Button>
                        </div>
                    )}
                </>
            )}
        </div>
    );
}
