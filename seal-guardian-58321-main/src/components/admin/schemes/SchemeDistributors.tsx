import { useEffect, useState } from "react";
import { Loader2 } from "lucide-react";
import { Switch } from "@/components/ui/switch";
import api, { getErrorMessage } from "@/lib/api";
import { useToast } from "@/hooks/use-toast";

interface Row {
    id: string; name: string; city: string | null; can_add: boolean; stores: number; joined: number;
    added: { pending: number; approved: number; rejected: number };
}

/**
 * A scheme's distributors (16 Dec 2026): the stores each one can add invoices
 * for, the invoices it added, and a switch to let it add them or stop it.
 */
export function SchemeDistributors({ schemeId, refreshKey, onShowAdded }: { schemeId: string; refreshKey: number; onShowAdded: (name: string) => void }) {
    const { toast } = useToast();
    const [rows, setRows] = useState<Row[] | null>(null);
    const [saving, setSaving] = useState<string | null>(null);
    useEffect(() => {
        api.get(`/schemes/admin/${schemeId}/distributors`).then(r => setRows(r.data.distributors ?? []))
            .catch(e => { setRows([]); toast({ title: "Could not load the distributors", description: getErrorMessage(e, "Try again"), variant: "destructive" }); });
    }, [schemeId, refreshKey, toast]);

    const flip = async (r: Row, canAdd: boolean) => {
        setSaving(r.id);
        try {
            await api.put(`/schemes/admin/${schemeId}/distributors/${r.id}`, { can_add: canAdd });
            setRows(list => (list ?? []).map(x => (x.id === r.id ? { ...x, can_add: canAdd } : x)));
            toast({ title: canAdd ? `${r.name} can add invoices` : `${r.name} can no longer add invoices` });
        } catch (e) {
            toast({ title: "Could not save", description: getErrorMessage(e, "Try again"), variant: "destructive" });
        } finally { setSaving(null); }
    };

    if (!rows) return <div className="flex justify-center py-16"><Loader2 className="h-6 w-6 animate-spin text-orange-500" /></div>;
    const sum = (k: keyof Row["added"]) => rows.reduce((n, r) => n + r.added[k], 0);
    return (
        <div className="space-y-4">
            <div className="grid grid-cols-2 gap-px overflow-hidden rounded-xl border border-slate-200 bg-slate-200 sm:grid-cols-4 [&>div]:bg-white [&>div]:px-4 [&>div]:py-3">
                <div><p className="text-xs text-slate-500">Distributors with stores</p><p className="text-2xl font-bold tabular-nums">{rows.filter(r => r.stores).length}</p></div>
                <div><p className="text-xs text-slate-500">Allowed to add</p><p className="text-2xl font-bold tabular-nums">{rows.filter(r => r.can_add).length}</p></div>
                <div><p className="text-xs text-slate-500">Invoices added by distributors</p><p className="text-2xl font-bold tabular-nums">{sum("pending") + sum("approved") + sum("rejected")}</p></div>
                <div><p className="text-xs text-slate-500">Waiting for review</p><p className="text-2xl font-bold tabular-nums">{sum("pending")}</p></div>
            </div>
            <div className="overflow-x-auto rounded-xl border border-slate-200 bg-white">
                <table className="w-full min-w-[680px] text-sm">
                    <thead className="bg-slate-50 text-left text-xs text-slate-500">
                        <tr>
                            <th className="px-3 py-2.5 font-semibold">Distributor</th>
                            <th className="px-3 py-2.5 text-right font-semibold">Its stores · joined</th>
                            <th className="px-3 py-2.5 text-right font-semibold">Invoices added</th>
                            <th className="px-3 py-2.5 font-semibold">Can add invoices</th>
                        </tr>
                    </thead>
                    <tbody className="divide-y divide-slate-100">
                        {rows.map(r => {
                            const added = r.added.pending + r.added.approved + r.added.rejected;
                            return (
                                <tr key={r.id}>
                                    <td className="px-3 py-2.5"><p className="font-semibold text-slate-900">{r.name}</p>{r.city && <p className="text-xs text-slate-500">{r.city}</p>}</td>
                                    <td className="px-3 py-2.5 text-right tabular-nums">{r.stores} · {r.joined}</td>
                                    <td className="px-3 py-2.5 text-right">
                                        {added ? (
                                            <button type="button" onClick={() => onShowAdded(r.name)} className="text-right hover:text-orange-700">
                                                <span className="block font-bold tabular-nums">{added}</span>
                                                <span className="block text-xs text-slate-500">{[r.added.pending && `${r.added.pending} waiting`, r.added.approved && `${r.added.approved} approved`, r.added.rejected && `${r.added.rejected} rejected`].filter(Boolean).join(" · ")}</span>
                                            </button>
                                        ) : <span className="text-slate-300">0</span>}
                                    </td>
                                    <td className="px-3 py-2.5">
                                        <span className="flex items-center gap-2">
                                            <Switch checked={r.can_add} disabled={saving === r.id} onCheckedChange={v => flip(r, v)} aria-label={`Let ${r.name} add invoices`} />
                                            <span className="text-xs text-slate-600">{r.can_add ? "Yes" : "No"}</span>
                                        </span>
                                    </td>
                                </tr>
                            );
                        })}
                        {!rows.length && <tr><td colSpan={4} className="px-4 py-10 text-center text-sm text-slate-500">No distributor has stores in this scheme.</td></tr>}
                    </tbody>
                </table>
            </div>
        </div>
    );
}
