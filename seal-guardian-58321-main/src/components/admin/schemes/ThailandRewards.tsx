import { useState } from "react";
import { Loader2 } from "lucide-react";
import { Button } from "@/components/ui/button";
import { Input } from "@/components/ui/input";
import api, { getErrorMessage } from "@/lib/api";
import { useToast } from "@/hooks/use-toast";
import { cn } from "@/lib/utils";
import { stampDay, type AdminThailandReward } from "@/lib/sellMore";
import { COVERS_PER_QUALIFICATION } from "../../../../../server/src/services/thailandScheme";

/**
 * The stores' Thailand reward requests. Head office approves each with the
 * Amaze sets to send: the rule's number, or fewer when some were already given
 * on the bill. Reject with a reason, or undo.
 */

const rewardOf = (c: AdminThailandReward) => [c.trips && `Thailand trip × ${c.trips}`, c.qualifications > c.trips && `${(c.qualifications - c.trips) * COVERS_PER_QUALIFICATION} Unstitch Steering Covers`].filter(Boolean).join(" + ");

function Row({ c, onSet, onInvoices }: { c: AdminThailandReward; onSet: (c: AdminThailandReward, body: { status: string; amaze?: number; note?: string }) => Promise<void>; onInvoices: () => void }) {
    const [amaze, setAmaze] = useState(String(c.amaze));
    const [note, setNote] = useState("");
    const [rejecting, setRejecting] = useState(false);
    const [busy, setBusy] = useState(false);
    const n = Number(amaze);
    const bad = amaze.trim() === "" || !Number.isInteger(n) || n < 0 || n > c.max_amaze;
    const go = async (body: { status: string; amaze?: number; note?: string }) => { setBusy(true); try { await onSet(c, body); } finally { setBusy(false); } };
    return (
        <li className="space-y-3 px-4 py-4">
            <div className="flex flex-wrap items-start justify-between gap-2">
                <div className="min-w-0 text-sm">
                    <p className="font-semibold text-slate-900">{c.store_name}{c.city ? ` · ${c.city}` : ""}</p>
                    <p className="text-slate-800">{rewardOf(c)}{c.status === "approved" ? ` + ${c.amaze} Amaze 2 Row` : ""}</p>
                    <p className="text-xs text-slate-500">
                        Sportz {c.sportz} · Any {c.any} · Option 1 × {c.option1} · Option 2 × {c.option2} · asked {stampDay(c.requested_at)}
                        {c.reviewed_at ? ` · ${c.status} ${stampDay(c.reviewed_at)}${c.reviewed_by_name ? ` by ${c.reviewed_by_name}` : ""}` : ""}
                    </p>
                    {c.note && <p className="text-xs text-slate-600">{c.note}</p>}
                </div>
                <div className="flex items-center gap-2">
                    <Button size="sm" variant="outline" className="h-8 text-xs" onClick={onInvoices}>View invoices</Button>
                    <span className={cn("rounded-full px-2.5 py-0.5 text-xs font-bold", c.status === "approved" ? "bg-emerald-100 text-emerald-800" : c.status === "rejected" ? "bg-rose-100 text-rose-800" : "bg-amber-100 text-amber-800")}>
                        {c.status === "approved" ? "Approved" : c.status === "rejected" ? "Rejected" : "Waiting"}
                    </span>
                </div>
            </div>
            {c.status === "requested" ? (
                <div className="flex flex-wrap items-end gap-2">
                    {!rejecting && (
                        <label className="space-y-1"><span className="block text-xs font-semibold text-slate-700">Amaze sets to send (up to {c.max_amaze})</span>
                            <Input type="number" min={0} max={c.max_amaze} value={amaze} onChange={e => setAmaze(e.target.value)} className="h-9 w-28 text-right font-bold" aria-invalid={bad} /></label>
                    )}
                    <Input value={note} onChange={e => setNote(e.target.value)} placeholder={rejecting ? "Why it is rejected. The store sees this." : "Note. The store sees this."} className="h-9 min-w-[200px] flex-1" aria-label={rejecting ? "Rejection reason" : "Note"} />
                    {rejecting ? (
                        <>
                            <Button size="sm" variant="destructive" className="h-9" disabled={busy || !note.trim()} onClick={() => go({ status: "rejected", note })}>Reject</Button>
                            <Button size="sm" variant="ghost" className="h-9" onClick={() => setRejecting(false)}>Cancel</Button>
                        </>
                    ) : (
                        <>
                            <Button size="sm" className="h-9 bg-emerald-600 hover:bg-emerald-700" disabled={busy || bad} onClick={() => go({ status: "approved", amaze: n, note })}>{busy && <Loader2 className="mr-1.5 h-4 w-4 animate-spin" />}Approve</Button>
                            <Button size="sm" variant="outline" className="h-9 text-rose-600" disabled={busy} onClick={() => setRejecting(true)}>Reject</Button>
                        </>
                    )}
                </div>
            ) : (
                <button type="button" className="text-xs text-slate-500 hover:text-orange-600" disabled={busy} onClick={() => go({ status: "requested" })}>Undo</button>
            )}
        </li>
    );
}

export function ThailandRewards({ schemeId, claims, reload, onInvoices }: { schemeId: string; claims: AdminThailandReward[]; reload: () => Promise<unknown>; onInvoices: (storeId: string) => void }) {
    const { toast } = useToast();
    const set = async (c: AdminThailandReward, body: { status: string; amaze?: number; note?: string }) => {
        try {
            await api.put(`/schemes/admin/${schemeId}/thailand/claims/${c.id}`, body);
            toast({ title: body.status === "approved" ? "Approved" : body.status === "rejected" ? "Rejected" : "Undone" });
        } catch (e) {
            toast({ title: "Could not update the request", description: getErrorMessage(e, "Try again"), variant: "destructive" });
        }
        await reload();
    };
    const approved = claims.filter(c => c.status === "approved");
    const sum = (f: (c: AdminThailandReward) => number) => approved.reduce((n, c) => n + f(c), 0);
    return (
        <section className="overflow-hidden rounded-2xl border border-slate-100 bg-white">
            <p className="border-b border-slate-100 px-4 py-2.5 text-sm text-slate-600">
                Approved: <b>{sum(c => c.trips)}</b> trips · <b>{sum(c => (c.qualifications - c.trips) * COVERS_PER_QUALIFICATION)}</b> steering covers · <b>{sum(c => c.amaze)}</b> Amaze 2 Row
            </p>
            {claims.length
                ? <ul className="divide-y divide-slate-100">{claims.map(c => <Row key={`${c.id}-${c.status}-${c.amaze}`} c={c} onSet={set} onInvoices={() => onInvoices(c.store_id)} />)}</ul>
                : <p className="py-10 text-center text-sm text-slate-400">No reward requests</p>}
        </section>
    );
}
