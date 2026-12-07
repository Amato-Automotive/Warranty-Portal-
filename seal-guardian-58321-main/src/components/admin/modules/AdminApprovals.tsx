import { useCallback, useEffect, useState } from "react";
import { ChevronRight, Loader2, Settings2 } from "lucide-react";
import { Switch } from "@/components/ui/switch";
import { Checkbox } from "@/components/ui/checkbox";
import { Textarea } from "@/components/ui/textarea";
import api, { getErrorMessage } from "@/lib/api";
import { useToast } from "@/hooks/use-toast";
import { Button } from "@/components/ui/button";
import { Input } from "@/components/ui/input";
import { Dialog, DialogContent, DialogDescription, DialogFooter, DialogHeader, DialogTitle } from "@/components/ui/dialog";
import { cn } from "@/lib/utils";

/**
 * Approval Requests (phase 1, 7 Dec 2026): POSM limit raises and plant orders
 * over a store's limit wait here until an approver decides. One decision is
 * enough; nobody decides their own request.
 */

type Status = "waiting" | "on_hold" | "asked" | "approved" | "part" | "rejected" | "cancelled";
interface Part { key: string; label: string; asked: number; min: number }
interface Ev { what: string; who: string | null; note: string | null; at: string }
interface Req {
    id: number; ref: string; type: "limit_raise" | "plant_order"; type_label: string; status: Status; status_label: string;
    title: string; summary: any; parts: Part[]; reason: string | null; requested_by_name: string | null; hold_until: string | null;
    decision: { action: string; values: Record<string, number> | null; note: string | null; by_name: string | null; at: string } | null;
    events: Ev[]; created_at: string; updated_at: string;
    mine: boolean; can_decide: boolean; can_answer: boolean; can_cancel: boolean;
}
type Tab = "waiting" | "on_hold" | "asked" | "decided" | "mine" | "settings";
const TABS: [Tab, string][] = [["waiting", "Waiting"], ["on_hold", "On hold"], ["asked", "Asked for more"], ["decided", "Decided"], ["mine", "My requests"]];

const TONE: Record<Status, string> = {
    waiting: "bg-amber-50 text-amber-800", on_hold: "bg-slate-100 text-slate-700", asked: "bg-violet-50 text-violet-700",
    approved: "bg-emerald-50 text-emerald-700", part: "bg-sky-50 text-sky-700", rejected: "bg-rose-50 text-rose-700", cancelled: "bg-slate-100 text-slate-500",
};
const when = (iso: string) => new Date(iso).toLocaleString("en-IN", { day: "numeric", month: "short", hour: "numeric", minute: "2-digit", timeZone: "Asia/Kolkata" });
const istToday = () => new Date(Date.now() + 5.5 * 3600_000).toISOString().slice(0, 10);
const pill = (r: Pick<Req, "status" | "status_label">) => <span className={cn("whitespace-nowrap rounded-full px-2.5 py-0.5 text-xs font-semibold", TONE[r.status])}>{r.status_label}</span>;

export function AdminApprovals() {
    const { toast } = useToast();
    const [tab, setTab] = useState<Tab>("waiting");
    const [data, setData] = useState<{ counts: Record<string, number>; requests: Req[]; super_admin?: boolean } | null>(null);
    const [isSuper, setIsSuper] = useState(false);
    const [open, setOpen] = useState<Req | null>(null);
    const load = useCallback(() => tab === "settings" ? Promise.resolve() : api.get("/approvals", { params: { tab } }).then(r => { setData(r.data); setIsSuper(Boolean(r.data.super_admin)); })
        .catch(e => toast({ title: "Could not load the approval requests", description: getErrorMessage(e, "Try again"), variant: "destructive" })), [tab, toast]);
    useEffect(() => { setData(null); load(); }, [load]);
    const changed = (r: Req) => { setOpen(r); load(); };

    return (
        <div className="space-y-4">
            <div className="flex flex-wrap gap-2">
                {TABS.map(([v, label]) => {
                    const n = data?.counts?.[v] ?? 0;
                    return (
                        <button key={v} type="button" onClick={() => setTab(v)} className={cn("flex items-center gap-1.5 rounded-full px-3 py-1.5 text-sm font-semibold ring-1", tab === v ? "bg-slate-900 text-white ring-slate-900" : "bg-white text-slate-600 ring-slate-200")}>
                            {label}{n > 0 && v !== "decided" && <span className={cn("rounded-full px-1.5 text-xs", tab === v ? "bg-white/20" : "bg-orange-100 text-orange-700")}>{n}</span>}
                        </button>
                    );
                })}
                {isSuper && (
                    <button type="button" onClick={() => setTab("settings")} className={cn("flex items-center gap-1.5 rounded-full px-3 py-1.5 text-sm font-semibold ring-1", tab === "settings" ? "bg-slate-900 text-white ring-slate-900" : "bg-white text-slate-600 ring-slate-200")}>
                        <Settings2 className="h-3.5 w-3.5" />Settings
                    </button>
                )}
            </div>
            {tab === "settings" ? <Settings /> : !data ? <div className="flex justify-center py-16"><Loader2 className="h-6 w-6 animate-spin text-orange-500" /></div>
                : !data.requests.length ? <div className="rounded-2xl border border-slate-200 bg-white p-10 text-center text-sm text-slate-500">No requests here.</div>
                    : (
                        <ul className="divide-y divide-slate-100 overflow-hidden rounded-2xl border border-slate-200 bg-white">
                            {data.requests.map(r => (
                                <li key={r.id}>
                                    <button type="button" onClick={() => setOpen(r)} className="flex w-full items-center gap-3 px-4 py-3 text-left hover:bg-slate-50">
                                        <div className="min-w-0 flex-1 space-y-0.5">
                                            <p className="flex flex-wrap items-center gap-2 text-xs text-slate-500"><b className="text-slate-700">{r.ref}</b>{r.type_label}{pill(r)}{r.status === "on_hold" && r.hold_until && <span>till {r.hold_until}</span>}</p>
                                            <p className="truncate text-sm font-semibold text-slate-900">{r.title}</p>
                                            <p className="text-xs text-slate-500">{r.requested_by_name ?? "Admin"} · {when(r.created_at)}</p>
                                        </div>
                                        <ChevronRight className="h-4 w-4 shrink-0 text-slate-400" />
                                    </button>
                                </li>
                            ))}
                        </ul>
                    )}
            {open && <Detail r={open} onClose={() => setOpen(null)} onChanged={changed} />}
        </div>
    );
}

/** What was asked: the limits before and after, or the order against the store's limit. */
function Summary({ r }: { r: Req }) {
    const s = r.summary ?? {};
    const store = s.store ?? {};
    return (
        <div className="space-y-2 rounded-xl bg-slate-50 p-3 text-sm">
            <p className="font-semibold text-slate-900">{store.name}{store.code ? ` · ${store.code}` : ""}{store.city ? ` · ${store.city}` : ""}</p>
            {s.kind === "raise" && (
                <>
                    <p className="text-slate-700">{s.item}{s.ends_on ? ` · until ${s.ends_on}` : ""}</p>
                    <table className="w-full text-left text-xs">
                        <thead className="text-slate-500"><tr><th className="py-1 font-medium">Limit</th><th className="py-1 text-right font-medium">Normal</th><th className="py-1 text-right font-medium">Asked</th></tr></thead>
                        <tbody>{(s.rows ?? []).map((x: any) => <tr key={x.label} className="border-t border-slate-200"><td className="py-1">{x.label}</td><td className="py-1 text-right tabular-nums">{x.normal}</td><td className={cn("py-1 text-right tabular-nums", x.asked !== x.normal && "font-bold text-orange-700")}>{x.asked}</td></tr>)}</tbody>
                    </table>
                </>
            )}
            {s.kind === "order" && (
                <>
                    <p className="text-slate-700">{[s.depot, store.store_type].filter(Boolean).join(" · ")}</p>
                    <table className="w-full text-left text-xs">
                        <thead className="text-slate-500"><tr><th className="py-1 font-medium">Item</th><th className="py-1 text-right font-medium">Limit</th><th className="py-1 text-right font-medium">Sent</th><th className="py-1 text-right font-medium">Pending</th><th className="py-1 text-right font-medium">This order</th><th className="py-1 text-right font-medium">Over by</th></tr></thead>
                        <tbody>{(s.rows ?? []).map((x: any) => <tr key={x.item} className="border-t border-slate-200"><td className="py-1">{x.item}</td><td className="py-1 text-right tabular-nums">{x.limit ?? "—"}</td><td className="py-1 text-right tabular-nums">{x.sent}</td><td className="py-1 text-right tabular-nums">{x.pending}</td><td className="py-1 text-right tabular-nums">{x.ask}</td><td className="py-1 text-right font-bold tabular-nums text-rose-700">{x.over}</td></tr>)}</tbody>
                    </table>
                    <ul className="space-y-0.5 text-xs text-slate-700">
                        {(s.lines ?? []).map((l: any, i: number) => <li key={i}>{[l.item, l.design, [l.major_colour, l.minor_colour].filter(Boolean).join(" / ")].filter(Boolean).join(" · ")} × <b>{l.qty}</b></li>)}
                    </ul>
                </>
            )}
        </div>
    );
}

type Mode = null | "part" | "reject" | "hold" | "ask" | "answer" | "cancel";

function Detail({ r, onClose, onChanged }: { r: Req; onClose: () => void; onChanged: (r: Req) => void }) {
    const { toast } = useToast();
    const [mode, setMode] = useState<Mode>(null);
    const [note, setNote] = useState("");
    const [until, setUntil] = useState("");
    const [values, setValues] = useState<Record<string, string>>({});
    const [busy, setBusy] = useState(false);
    useEffect(() => { setMode(null); setNote(""); setUntil(""); setValues(Object.fromEntries(r.parts.map(p => [p.key, String(p.asked)]))); }, [r]);

    const send = async (path: string, body: Record<string, unknown>, done: string) => {
        setBusy(true);
        try {
            const res = await api.post(`/approvals/${r.id}/${path}`, body);
            toast({ title: done });
            onChanged(res.data.request);
        } catch (e) {
            toast({ title: "Could not save", description: getErrorMessage(e, "Try again"), variant: "destructive" });
        } finally { setBusy(false); }
    };
    const decide = (action: string) => send("decide", {
        action, note: note.trim() || undefined, hold_until: until || undefined,
        values: action === "part" ? Object.fromEntries(Object.entries(values).map(([k, v]) => [k, Number(v)])) : undefined,
    }, action === "approve" ? `${r.ref} approved` : action === "part" ? `${r.ref} part approved` : action === "reject" ? `${r.ref} rejected` : action === "hold" ? `${r.ref} put on hold` : `${r.ref}: asked for more`);

    const noteNeeded = mode !== null && mode !== "cancel";
    const noteLabel: Record<Exclude<Mode, null>, string> = {
        part: "Why only part (the requester sees it)", reject: "Why not (the requester sees it)", hold: "Why on hold", ask: "What do you need to know", answer: "Your answer", cancel: "Why (optional)",
    };

    return (
        <Dialog open onOpenChange={v => { if (!v && !busy) onClose(); }}>
            <DialogContent className="max-h-[92vh] max-w-[calc(100%-1.5rem)] overflow-y-auto rounded-2xl sm:max-w-xl">
                <DialogHeader>
                    <DialogTitle className="flex flex-wrap items-center gap-2 text-lg font-black">{r.ref} {pill(r)}</DialogTitle>
                    <DialogDescription>{r.type_label} · asked by {r.requested_by_name ?? "an admin"} · {when(r.created_at)}</DialogDescription>
                </DialogHeader>
                <div className="space-y-3">
                    <Summary r={r} />
                    {r.reason && <div className="text-sm"><p className="text-xs font-semibold text-slate-500">Reason</p><p className="whitespace-pre-wrap text-slate-800">{r.reason}</p></div>}
                    {r.decision && (r.status === "part" || r.status === "approved") && r.parts.length > 0 && (
                        <div className="text-sm"><p className="text-xs font-semibold text-slate-500">Approved</p>
                            <ul className="text-slate-800">{r.parts.map(p => <li key={p.key}>{p.label}: <b>{r.decision?.values?.[p.key] ?? p.asked}</b> of {p.asked}</li>)}</ul>
                        </div>
                    )}

                    {mode === "part" && (
                        <div className="space-y-2 rounded-xl border border-sky-200 bg-sky-50 p-3">
                            {r.parts.map(p => (
                                <label key={p.key} className="flex items-center justify-between gap-3 text-sm">
                                    <span className="min-w-0 flex-1 truncate">{p.label} <span className="text-xs text-slate-500">({p.min} to {p.asked})</span></span>
                                    <Input value={values[p.key] ?? ""} onChange={e => setValues(v => ({ ...v, [p.key]: e.target.value.replace(/\D/g, "") }))} className="h-9 w-24 bg-white text-right" inputMode="numeric" />
                                </label>
                            ))}
                        </div>
                    )}
                    {mode === "hold" && (
                        <label className="block text-sm"><span className="text-xs font-semibold text-slate-600">Come back to it on</span>
                            <Input type="date" min={istToday()} value={until} onChange={e => setUntil(e.target.value)} className="mt-1 h-9 w-48" />
                        </label>
                    )}
                    {mode && (
                        <label className="block text-sm"><span className="text-xs font-semibold text-slate-600">{noteLabel[mode]}</span>
                            <textarea value={note} onChange={e => setNote(e.target.value)} rows={2} className="mt-1 w-full rounded-md border border-slate-300 px-3 py-2 text-sm" />
                        </label>
                    )}

                    <div>
                        <p className="mb-1 text-xs font-semibold text-slate-500">History</p>
                        <ol className="space-y-1.5 border-l-2 border-slate-100 pl-3 text-sm">
                            {r.events.map((e, i) => (
                                <li key={i}>
                                    <p className="text-slate-800"><b>{e.what}</b>{e.who ? ` · ${e.who}` : ""} <span className="text-xs text-slate-400">{when(e.at)}</span></p>
                                    {e.note && <p className="whitespace-pre-wrap text-xs text-slate-600">{e.note}</p>}
                                </li>
                            ))}
                        </ol>
                    </div>
                </div>
                <DialogFooter className="flex-wrap gap-2">
                    {mode ? (
                        <>
                            <Button variant="outline" disabled={busy} onClick={() => setMode(null)}>Back</Button>
                            <Button disabled={busy || (noteNeeded && note.trim().length < (mode === "answer" ? 2 : 3))} className="bg-orange-500 font-bold hover:bg-orange-600"
                                onClick={() => mode === "answer" ? send("answer", { note }, "Answer sent") : mode === "cancel" ? send("cancel", { note }, `${r.ref} cancelled`) : decide(mode)}>
                                {busy && <Loader2 className="mr-1.5 h-4 w-4 animate-spin" />}
                                {{ part: "Approve part", reject: "Reject", hold: "Put on hold", ask: "Ask", answer: "Send answer", cancel: "Cancel request" }[mode]}
                            </Button>
                        </>
                    ) : (
                        <>
                            {r.can_cancel && <Button variant="outline" disabled={busy} onClick={() => setMode("cancel")}>Cancel request</Button>}
                            {r.can_answer && <Button disabled={busy} onClick={() => setMode("answer")}>Answer</Button>}
                            {r.can_decide && (
                                <>
                                    <Button variant="outline" disabled={busy} onClick={() => setMode("ask")}>Ask for more</Button>
                                    {r.status !== "on_hold" && <Button variant="outline" disabled={busy} onClick={() => setMode("hold")}>Put on hold</Button>}
                                    <Button variant="outline" disabled={busy} className="text-rose-700" onClick={() => setMode("reject")}>Reject</Button>
                                    {r.parts.length > 0 && <Button variant="outline" disabled={busy} onClick={() => setMode("part")}>Approve part</Button>}
                                    <Button disabled={busy} className="bg-emerald-600 font-bold hover:bg-emerald-700" onClick={() => decide("approve")}>{busy && <Loader2 className="mr-1.5 h-4 w-4 animate-spin" />}Approve all</Button>
                                </>
                            )}
                        </>
                    )}
                </DialogFooter>
            </DialogContent>
        </Dialog>
    );
}

interface Setting { type: string; label: string; description: string; off: string; enabled: boolean; approvers: string[]; item_approvers: Record<string, string[]>; scopes: { key: string; label: string }[]; updated_by_name: string | null; updated_at: string | null; open: number }
interface AdminRow { id: string; name: string | null; email: string | null; super: boolean }

/**
 * Super admin: every kind of approval the portal has, each switched on or
 * off, named, described and given its approvers. A feature built later that
 * needs sign-off appears here as a new kind.
 */
function Settings() {
    const { toast } = useToast();
    const [d, setD] = useState<{ types: Setting[]; admins: AdminRow[] } | null>(null);
    const load = useCallback(() => api.get("/approvals/settings").then(r => setD(r.data))
        .catch(e => toast({ title: "Could not load the settings", description: getErrorMessage(e, "Try again"), variant: "destructive" })), [toast]);
    useEffect(() => { load(); }, [load]);
    if (!d) return <div className="flex justify-center py-16"><Loader2 className="h-6 w-6 animate-spin text-orange-500" /></div>;
    return (
        <div className="space-y-3">
            <p className="text-sm text-slate-600">Which actions need approval and who approves each. A kind with nobody ticked goes to the super admins. Nobody approves their own request.</p>
            {d.types.map(t => <KindCard key={t.type} t={t} admins={d.admins} onSaved={load} />)}
        </div>
    );
}

function KindCard({ t, admins, onSaved }: { t: Setting; admins: AdminRow[]; onSaved: () => void }) {
    const { toast } = useToast();
    const [label, setLabel] = useState(t.label);
    const [description, setDescription] = useState(t.description);
    const [enabled, setEnabled] = useState(t.enabled);
    const [approvers, setApprovers] = useState<string[]>(t.approvers);
    const [byItem, setByItem] = useState<Record<string, string[]>>(t.item_approvers ?? {});
    const [openItem, setOpenItem] = useState<string | null>(null);
    const [saving, setSaving] = useState(false);
    useEffect(() => { setLabel(t.label); setDescription(t.description); setEnabled(t.enabled); setApprovers(t.approvers); setByItem(t.item_approvers ?? {}); }, [t]);
    const same = (a: string[] = [], b: string[] = []) => [...a].sort().join() === [...b].sort().join();
    const dirty = label !== t.label || description !== t.description || enabled !== t.enabled || !same(approvers, t.approvers)
        || t.scopes.some(sc => !same(byItem[sc.key], t.item_approvers?.[sc.key]));
    const save = async () => {
        setSaving(true);
        try {
            const r = await api.put(`/approvals/settings/${t.type}`, { label, description, enabled, approvers, item_approvers: byItem });
            toast({ title: r.data.message });
            onSaved();
        } catch (e) {
            toast({ title: "Could not save", description: getErrorMessage(e, "Try again"), variant: "destructive" });
        } finally { setSaving(false); }
    };
    const tick = (id: string, on: boolean) => setApprovers(a => (on ? [...a, id] : a.filter(x => x !== id)));
    const tickItem = (key: string, id: string, on: boolean) => setByItem(m => ({ ...m, [key]: on ? [...(m[key] ?? []), id] : (m[key] ?? []).filter(x => x !== id) }));
    const nameOf = (id: string) => { const a = admins.find(x => x.id === id); return a?.name ?? a?.email ?? "Admin"; };
    const general = approvers.length ? approvers.map(nameOf).join(", ") : `${admins.filter(a => a.super).map(a => a.name ?? a.email).join(", ") || "super admins"}`;
    const others = admins.filter(a => !a.super);
    const supers = admins.filter(a => a.super);
    return (
        <div className={cn("space-y-3 rounded-2xl border bg-white p-4", enabled ? "border-slate-200" : "border-slate-200 opacity-90")}>
            <div className="flex flex-wrap items-start justify-between gap-3">
                <div className="min-w-0 flex-1 space-y-2">
                    <Input value={label} onChange={e => setLabel(e.target.value)} maxLength={120} className="h-9 font-bold" aria-label="Name" />
                    <Textarea value={description} onChange={e => setDescription(e.target.value)} maxLength={500} rows={2} className="text-sm" aria-label="Description" />
                </div>
                <label className="flex items-center gap-2 text-sm font-semibold text-slate-700">
                    <Switch checked={enabled} onCheckedChange={setEnabled} />{enabled ? "Needs approval" : "Off"}
                </label>
            </div>
            {!enabled && <p className="rounded-lg bg-slate-50 px-3 py-2 text-xs text-slate-600">{t.off}{t.open > 0 ? ` ${t.open} request${t.open === 1 ? "" : "s"} already asked stay in the queue to be decided.` : ""}</p>}
            {enabled && (
                <div className="space-y-1.5">
                    <p className="text-xs font-semibold text-slate-600">Approvers {approvers.length === 0 && <span className="font-normal text-slate-500">· nobody ticked: {supers.map(s => s.name ?? s.email).join(", ") || "super admins"} decide</span>}</p>
                    <div className="grid gap-1 sm:grid-cols-2 lg:grid-cols-3">
                        {others.map(a => (
                            <label key={a.id} className="flex items-center gap-2 rounded-lg px-2 py-1.5 text-sm hover:bg-slate-50">
                                <Checkbox checked={approvers.includes(a.id)} onCheckedChange={v => tick(a.id, v === true)} />
                                <span className="min-w-0 truncate">{a.name ?? a.email ?? "Admin"}</span>
                            </label>
                        ))}
                    </div>
                    {supers.length > 0 && <p className="text-xs text-slate-500">Super admins ({supers.map(s => s.name ?? s.email).join(", ")}) can decide every kind.</p>}
                </div>
            )}
            {enabled && t.scopes.length > 0 && (
                <div className="space-y-1.5">
                    <p className="text-xs font-semibold text-slate-600">By item <span className="font-normal text-slate-500">· an item with its own approvers goes only to them; the rest go to the approvers above</span></p>
                    <ul className="divide-y divide-slate-100 rounded-xl border border-slate-200">
                        {t.scopes.map(sc => {
                            const mine = byItem[sc.key] ?? [];
                            const isOpen = openItem === sc.key;
                            return (
                                <li key={sc.key} className="px-3 py-2">
                                    <button type="button" onClick={() => setOpenItem(isOpen ? null : sc.key)} className="flex w-full items-center gap-2 text-left">
                                        <span className="min-w-0 flex-1 truncate text-sm font-semibold text-slate-800">{sc.label}</span>
                                        <span className={cn("max-w-[55%] truncate text-xs", mine.length ? "font-semibold text-orange-700" : "text-slate-400")}>{mine.length ? mine.map(nameOf).join(", ") : `Same as above: ${general}`}</span>
                                        <ChevronRight className={cn("h-4 w-4 shrink-0 text-slate-400 transition-transform", isOpen && "rotate-90")} />
                                    </button>
                                    {isOpen && (
                                        <div className="mt-2 grid gap-1 sm:grid-cols-2 lg:grid-cols-3">
                                            {others.map(a => (
                                                <label key={a.id} className="flex items-center gap-2 rounded-lg px-2 py-1.5 text-sm hover:bg-slate-50">
                                                    <Checkbox checked={mine.includes(a.id)} onCheckedChange={v => tickItem(sc.key, a.id, v === true)} />
                                                    <span className="min-w-0 truncate">{a.name ?? a.email ?? "Admin"}</span>
                                                </label>
                                            ))}
                                        </div>
                                    )}
                                </li>
                            );
                        })}
                    </ul>
                </div>
            )}
            <div className="flex flex-wrap items-center justify-between gap-2">
                <p className="text-xs text-slate-400">{t.updated_by_name ? `Last changed by ${t.updated_by_name}${t.updated_at ? ` · ${when(t.updated_at)}` : ""}` : ""}</p>
                <Button size="sm" disabled={!dirty || saving || label.trim().length < 3} onClick={save} className="bg-orange-500 font-bold hover:bg-orange-600">{saving && <Loader2 className="mr-1.5 h-4 w-4 animate-spin" />}Save</Button>
            </div>
        </div>
    );
}
