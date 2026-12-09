import { useEffect, useState } from "react";
import { ChevronLeft, Loader2, Search } from "lucide-react";
import { Input } from "@/components/ui/input";
import api from "@/lib/api";
import { StoreRaise } from "@/components/fms/FranchiseClaims";
import type { Claim } from "@/lib/claims";

/**
 * Head office raises a claim on a store's behalf (7 Dec 2026): pick the store,
 * then the store's own claim form for it. The claim waits for the store to
 * verify it, like one a customer raised.
 */
interface StoreRow { id: string; store_name: string; city: string | null; brand: string | null }

/** by: "asm" lists only the ASM's own stores and raises through the ASM portal. */
export function RaiseForStore({ onBack, onDone, by = "admin" }: { onBack: () => void; onDone: (c: Claim) => void; by?: "admin" | "asm" }) {
    const [stores, setStores] = useState<StoreRow[] | null>(null);
    const [failed, setFailed] = useState(false);
    const [q, setQ] = useState("");
    const [store, setStore] = useState<StoreRow | null>(null);

    useEffect(() => {
        api.get(by === "asm" ? "/asm-portal/claims/raise/stores" : "/claims/admin/raise/stores").then(r => setStores(r.data.stores ?? [])).catch(() => { setStores([]); setFailed(true); });
    }, [by]);

    if (store) return (
        <StoreRaise forStore={{ id: store.id, name: store.store_name, brand: store.brand, by }} onBack={() => setStore(null)} backLabel="Choose another store" onDone={onDone} />
    );

    const needle = q.trim().toLowerCase();
    const shown = (stores ?? []).filter(s => !needle || [s.store_name, s.city].some(v => String(v ?? "").toLowerCase().includes(needle)));

    return (
        <div className="mx-auto w-full max-w-3xl space-y-4">
            <button onClick={onBack} className="inline-flex h-11 items-center gap-1 rounded-xl px-3 text-sm font-semibold hover:bg-gray-100"><ChevronLeft className="h-4 w-4" />All claims</button>
            <div className="px-1">
                <h1 className="text-2xl font-extrabold text-gray-900">Raise a claim for a store</h1>
                <p className="text-sm text-gray-500">Pick the store, then fill the claim as the store would</p>
            </div>
            <div className="relative">
                <Search className="pointer-events-none absolute left-3 top-1/2 h-4 w-4 -translate-y-1/2 text-gray-400" />
                <Input autoFocus value={q} onChange={e => setQ(e.target.value)} placeholder="Store name or city" aria-label="Store name or city" className="h-12 rounded-xl pl-9" />
            </div>
            {stores === null ? (
                <div className="flex justify-center py-8"><Loader2 className="h-5 w-5 animate-spin text-orange-600" /></div>
            ) : failed ? (
                <p className="text-sm text-red-600">Could not load the stores. Go back and try again.</p>
            ) : (
                <div className="space-y-2">
                    {shown.slice(0, 60).map(s => (
                        <button key={s.id} type="button" onClick={() => setStore(s)}
                            className="flex w-full items-center justify-between gap-3 rounded-2xl border border-gray-200 bg-white p-4 text-left hover:border-orange-300 hover:bg-orange-50/50">
                            <span className="min-w-0">
                                <span className="block truncate font-bold text-gray-900">{s.store_name}</span>
                                {s.city && <span className="block text-sm text-gray-500">{s.city}</span>}
                            </span>
                            {s.brand && <span className="shrink-0 rounded-md bg-gray-100 px-2 py-0.5 text-xs font-bold text-gray-600">{s.brand}</span>}
                        </button>
                    ))}
                    {!shown.length && <p className="py-6 text-center text-sm text-gray-500">No store matches that search.</p>}
                    {shown.length > 60 && <p className="text-xs text-gray-500">Showing 60 of {shown.length}. Type to narrow the list.</p>}
                </div>
            )}
        </div>
    );
}
