import { useEffect, useState } from "react";
import { ChevronDown, ChevronRight, LayoutList, Loader2, Pause, Play, Search } from "lucide-react";
import { Input } from "@/components/ui/input";
import { Switch } from "@/components/ui/switch";
import { Button } from "@/components/ui/button";
import { Dialog, DialogContent, DialogDescription, DialogFooter, DialogHeader, DialogTitle } from "@/components/ui/dialog";
import api, { getErrorMessage } from "@/lib/api";
import { useToast } from "@/hooks/use-toast";
import { cn } from "@/lib/utils";
import { PART_TITLE, stampDay, type ProgramPart, type AssignedOption, type Audience, type AudienceGroup, type ProgramOverview, type ProgramStore } from "@/lib/sellMore";
import { SellMoreTab } from "./SellMoreTab";
import { BuyMoreTab } from "./BuyMoreTab";
import { ThailandTab } from "./ThailandTab";
import { ProgramReport } from "./ProgramReport";

/** The Sell More Earn More program on the admin's scheme page: what needs doing, and its two options. */

type Tab = "overview" | "option1" | "option2" | "thailand";

function Overview({ schemeId, refreshKey, go }: { schemeId: string; refreshKey: number; go: (t: Tab) => void }) {
    const { toast } = useToast();
    const [d, setD] = useState<ProgramOverview | null>(null);
    const [showMissing, setShowMissing] = useState(false);
    useEffect(() => {
        api.get(`/schemes/admin/${schemeId}/program`).then(r => setD(r.data))
            .catch(e => toast({ title: "Could not load the program", description: getErrorMessage(e, "Try again"), variant: "destructive" }));
    }, [schemeId, refreshKey, toast]);
    if (!d) return <div className="flex justify-center py-16"><Loader2 className="h-6 w-6 animate-spin text-orange-500" /></div>;

    const todo: { n: number; label: string; hint?: string; tab: Tab }[] = [
        { n: d.invoices_waiting, label: "Buy More invoices to review", hint: d.oldest_invoice ? `Oldest from ${stampDay(d.oldest_invoice)}` : undefined, tab: "option2" },
        { n: d.thailand_waiting ?? 0, label: "Thailand invoices to review", hint: d.oldest_thailand ? `Oldest from ${stampDay(d.oldest_thailand)}` : undefined, tab: "thailand" },
        { n: d.redeem_waiting, label: "Buy More FOC requests", tab: "option2" },
        { n: d.reward_waiting, label: "Sell More reward requests", tab: "option1" },
        { n: d.no_target, label: `Sell More stores with no target`, hint: d.month_label, tab: "option1" },
    ];
    const split: { label: string; n: number; tab?: Tab }[] = [
        { label: PART_TITLE.option1, n: d.option1, tab: "option1" },
        { label: PART_TITLE.option2, n: d.option2, tab: "option2" },
        { label: "Not chosen yet", n: d.not_chosen.length },
    ];
    const totals: [string, number | string][] = [
        [`Sell More category points, ${d.month_label}`, d.month_points.toLocaleString("en-IN")],
        ["Sell More rewards sent", d.rewards_sent],
        ["Buy More sets approved", d.sets_approved.toLocaleString("en-IN")],
        ["Buy More FOC sets given", d.free_given],
        [`Sell More warranties in no series, ${d.month_label}`, d.no_series],
    ];

    return (
        <div className="space-y-4">
            <section>
                <h3 className="mb-2 text-sm font-bold text-slate-900">To do now</h3>
                <div className="grid grid-cols-2 gap-3 lg:grid-cols-5">
                    {todo.map(t => (
                        <button key={t.label} type="button" onClick={() => go(t.tab)}
                            className={cn("rounded-xl border p-4 text-left transition-colors hover:border-orange-400", t.n ? "border-amber-300 bg-amber-50" : "border-slate-200 bg-white")}>
                            <b className={cn("block text-3xl tabular-nums", t.n ? "text-amber-800" : "text-slate-400")}>{t.n}</b>
                            <span className="block text-sm font-semibold text-slate-800">{t.label}</span>
                            {t.hint && <span className="block text-xs text-slate-500">{t.hint}</span>}
                        </button>
                    ))}
                </div>
            </section>
            <div className="grid gap-4 lg:grid-cols-2">
                <section className="space-y-3 rounded-xl border border-slate-200 bg-white p-4">
                    <h3 className="text-sm font-bold text-slate-900">Who chose what, of {d.franchises} stores</h3>
                    {split.map(s => {
                        const body = (
                            <>
                                <span className="flex justify-between text-sm"><span className="font-medium text-slate-800">{s.label}</span><b className="tabular-nums">{s.n}</b></span>
                                <span className="mt-1 block h-2 overflow-hidden rounded-full bg-slate-100"><span className="block h-full rounded-full bg-orange-500" style={{ width: `${d.franchises ? (s.n / d.franchises) * 100 : 0}%` }} /></span>
                            </>
                        );
                        return <button key={s.label} type="button" className="block w-full text-left" onClick={() => (s.tab ? go(s.tab) : setShowMissing(v => !v))} aria-expanded={s.tab ? undefined : showMissing}>{body}</button>;
                    })}
                    {showMissing && (
                        <ul className="max-h-64 divide-y divide-slate-100 overflow-y-auto rounded-lg border border-slate-100 text-sm">
                            {d.not_chosen.map(s => <li key={s.id} className="px-3 py-2"><span className="font-medium text-slate-800">{s.name}</span> <span className="text-xs text-slate-500">{[s.code, s.city, s.state].filter(Boolean).join(" · ")}</span></li>)}
                        </ul>
                    )}
                </section>
                <section className="rounded-xl border border-slate-200 bg-white p-4">
                    <h3 className="mb-2 text-sm font-bold text-slate-900">Program so far</h3>
                    <table className="w-full text-sm"><tbody className="divide-y divide-slate-100">
                        {totals.map(([l, v]) => <tr key={l}><td className="py-2 text-slate-700">{l}</td><td className="py-2 text-right font-bold tabular-nums">{v}</td></tr>)}
                    </tbody></table>
                </section>
            </div>
        </div>
    );
}

const GROUPS: [AudienceGroup, string, string][] = [
    ["AF", "Autoform franchises", "Choose either option"],
    ["AC", "AutoCruze franchises", "Choose either option"],
    ["AFAC", "Both-brand franchises", "Choose either option"],
    ["distributors", "Distributors", "Get Buy More Get More only"],
];
const groupName = (g: AudienceGroup) => GROUPS.find(x => x[0] === g)?.[1] ?? g;

/** Who the program is open to: a switch per group, and any single store set to always or never. */
function AudiencePanel({ audience, stores, onSave }: { audience: Audience; stores: ProgramStore[]; onSave: (a: Audience) => Promise<void> }) {
    const [open, setOpen] = useState(false);
    const [q, setQ] = useState("");
    const [busy, setBusy] = useState(false);
    const [draft, setDraft] = useState<Audience>(audience);
    useEffect(() => setDraft(audience), [audience]);
    const save = async (a: Audience) => {
        // Update immediately so a quick follow-up assignment cannot reuse a
        // stale group value from the previous server response.
        setDraft(a);
        setBusy(true);
        try { await onSave(a); } finally { setBusy(false); }
    };
    const setting = (id: string) => (draft.include.includes(id) ? "always" : draft.exclude.includes(id) ? "never" : "group");
    const assignment = (id: string) => draft.assignments?.[id] ?? "self";
    const setStore = (id: string, value: string) => save({
        ...draft,
        include: value === "always" ? [...draft.include.filter(x => x !== id), id] : draft.include.filter(x => x !== id),
        exclude: value === "never" ? [...draft.exclude.filter(x => x !== id), id] : draft.exclude.filter(x => x !== id),
    });
    const setAssignment = (id: string, value: string) => {
        const assignments = { ...(draft.assignments ?? {}) };
        if (value === "self") delete assignments[id]; else assignments[id] = value as AssignedOption;
        return save({ ...draft, assignments });
    };
    const count = (g: AudienceGroup) => stores.filter(s => s.group === g).length;
    const special = draft.include.length + draft.exclude.length;
    const term = q.trim().toLowerCase();
    const shown = stores
        .filter(s => !term || [s.name, s.code, s.city, s.state].some(v => String(v ?? "").toLowerCase().includes(term)))
        .sort((a, b) => Number(setting(b.id) !== "group") - Number(setting(a.id) !== "group") || a.name.localeCompare(b.name))
        .slice(0, 100);

    return (
        <section className="space-y-3 rounded-xl border border-slate-200 bg-white p-4">
            <h3 className="text-sm font-bold text-slate-900">Who can see this program when it's live</h3>
            <div className="grid gap-2 sm:grid-cols-2 lg:grid-cols-4">
                {GROUPS.map(([g, label, note]) => (
                    <label key={g} className="flex cursor-pointer items-start justify-between gap-3 rounded-lg border border-slate-200 p-3">
                        <span className="min-w-0">
                            <span className="block text-sm font-semibold text-slate-900">{label} <span className="font-normal tabular-nums text-slate-500">({count(g)})</span></span>
                            <span className="block text-xs text-slate-500">{note}</span>
                        </span>
                        <Switch checked={draft.groups[g]} disabled={busy} aria-label={label}
                            onCheckedChange={v => save({ ...draft, groups: { ...draft.groups, [g]: v } })} />
                    </label>
                ))}
            </div>
            <button type="button" onClick={() => setOpen(v => !v)} aria-expanded={open} className="flex items-center gap-1 text-sm font-semibold text-orange-700 hover:underline">
                {open ? <ChevronDown className="h-4 w-4" /> : <ChevronRight className="h-4 w-4" />}Choose single stores{special ? ` (${special} set)` : ""}
            </button>
            {open && (
                <div className="space-y-2">
                    <div className="relative">
                        <Search className="absolute left-2.5 top-2.5 h-4 w-4 text-slate-400" />
                        <Input value={q} onChange={e => setQ(e.target.value)} placeholder="Search store, code, city or state" className="h-9 pl-8" aria-label="Search stores" />
                    </div>
                    <ul className="max-h-72 divide-y divide-slate-100 overflow-y-auto rounded-lg border border-slate-100">
                        {shown.map(s => (
                            <li key={s.id} className="flex flex-wrap items-center justify-between gap-2 px-3 py-2">
                                <span className="min-w-0 text-sm">
                                    <span className="block font-medium text-slate-900">{s.name}</span>
                                    <span className="block text-xs text-slate-500">{[groupName(s.group), s.code, s.city, s.state].filter(Boolean).join(" · ")}</span>
                                </span>
                                <div className="flex flex-wrap justify-end gap-1.5">
                                    <select value={setting(s.id)} disabled={busy} onChange={e => setStore(s.id, e.target.value)} aria-label={`Visibility for ${s.name}`} className="h-8 rounded-md border border-slate-200 bg-white px-2 text-xs font-medium">
                                        <option value="group">Follow its group</option>
                                        <option value="always">Always show</option>
                                        <option value="never">Never show</option>
                                    </select>
                                    <select value={assignment(s.id)} disabled={busy} onChange={e => setAssignment(s.id, e.target.value)} aria-label={`Scheme option for ${s.name}`} className="h-8 rounded-md border border-orange-200 bg-orange-50 px-2 text-xs font-semibold text-orange-800">
                                        <option value="self">Store chooses</option>
                                        <option value="sell_more" disabled={s.group === "distributors"}>Put on Sell More Earn More</option>
                                        <option value="buy_more">Put on Buy More Get More</option>
                                    </select>
                                </div>
                            </li>
                        ))}
                        {!shown.length && <li className="px-3 py-6 text-center text-sm text-slate-500">No store matches.</li>}
                    </ul>
                    {stores.length > 100 && !term && <p className="text-xs text-slate-500">Showing the first 100. Search to find a store.</p>}
                    <p className="text-xs text-slate-500">Assigning an option makes the store join that option automatically. Stores left on “Store chooses” keep the current flow.</p>
                </div>
            )}
        </section>
    );
}

/** Whether real stores can see the program, and the button to change it. */
function LiveBar({ schemeId, refreshKey, onChanged }: { schemeId: string; refreshKey: number; onChanged: () => void }) {
    const { toast } = useToast();
    const [d, setD] = useState<ProgramOverview | null>(null);
    const [asking, setAsking] = useState(false);
    const [busy, setBusy] = useState(false);
    const load = () => api.get(`/schemes/admin/${schemeId}/program`).then(r => setD(r.data)).catch(() => undefined);
    useEffect(() => { load(); /* eslint-disable-next-line react-hooks/exhaustive-deps */ }, [schemeId, refreshKey]);
    if (!d) return null;

    const saveAudience = async (audience: Audience) => {
        try {
            await api.put(`/schemes/admin/${schemeId}/program/audience`, audience);
            await load();
            onChanged();
            toast({ title: "Saved" });
        } catch (e) {
            toast({ title: "Could not save", description: getErrorMessage(e, "Try again"), variant: "destructive" });
        }
    };

    const change = async (live: boolean) => {
        setBusy(true);
        try {
            await api.put(`/schemes/admin/${schemeId}/program/live`, { live });
            await load();
            setAsking(false);
            toast({ title: live ? "The program is live" : "The program is paused" });
        } catch (e) {
            toast({ title: "Could not change it", description: getErrorMessage(e, "Try again"), variant: "destructive" });
        } finally { setBusy(false); }
    };

    return (
        <>
            <div className={cn("flex flex-wrap items-center justify-between gap-3 rounded-xl border p-4", d.live ? "border-emerald-300 bg-emerald-50" : "border-amber-300 bg-amber-50")}>
                <div className="min-w-0">
                    <p className={cn("flex items-center gap-2 text-sm font-bold", d.live ? "text-emerald-800" : "text-amber-900")}>
                        <span className={cn("h-2.5 w-2.5 rounded-full", d.live ? "bg-emerald-500" : "bg-amber-500")} />
                        {d.live ? `Live: ${d.franchises} stores can see this program` : "Paused: real stores can't see this program"}
                    </p>
                    {!d.live && <p className="mt-0.5 text-xs text-amber-900">Can still see it: {d.preview_stores.join(", ") || "no store"}</p>}
                </div>
                {d.live
                    ? <Button variant="outline" className="bg-white" disabled={busy} onClick={() => change(false)}><Pause className="mr-1.5 h-4 w-4" /> Pause</Button>
                    : <Button className="bg-emerald-600 font-bold hover:bg-emerald-700" disabled={busy} onClick={() => setAsking(true)}><Play className="mr-1.5 h-4 w-4" /> Make live</Button>}
            </div>
            <AudiencePanel audience={d.audience} stores={d.stores} onSave={saveAudience} />
            <Dialog open={asking} onOpenChange={v => !busy && setAsking(v)}>
                <DialogContent className="max-w-[calc(100%-2rem)] rounded-2xl sm:max-w-md">
                    <DialogHeader>
                        <DialogTitle className="text-xl font-black">Make the program live?</DialogTitle>
                        <DialogDescription>{d.franchises} stores will see it. Each one's choice of option is permanent, even if you pause the program later.</DialogDescription>
                    </DialogHeader>
                    <DialogFooter className="gap-2">
                        <Button variant="outline" disabled={busy} onClick={() => setAsking(false)}>Cancel</Button>
                        <Button className="bg-emerald-600 font-bold hover:bg-emerald-700" disabled={busy} onClick={() => change(true)}>Yes, make it live</Button>
                    </DialogFooter>
                </DialogContent>
            </Dialog>
        </>
    );
}

/**
 * One scheme's own bar (16 Dec 2026): whether it is live and how many stores
 * are on it. The live switch and who is on which scheme are the programme's,
 * on its overview, because one switch runs all three.
 */
function PartBar({ schemeId, part, refreshKey, onSettings, onReport }: { schemeId: string; part: ProgramPart; refreshKey: number; onSettings: () => void; onReport: () => void }) {
    const [d, setD] = useState<ProgramOverview | null>(null);
    useEffect(() => { api.get(`/schemes/admin/${schemeId}/program`).then(r => setD(r.data)).catch(() => setD(null)); }, [schemeId, refreshKey]);
    const stores = !d ? null : part === "option1" ? `${d.option1} stores on it` : part === "option2" ? `${d.option2} stores on it` : `${d.option1 + d.option2} stores can join`;
    return (
        <div className="flex flex-wrap items-center justify-between gap-3 rounded-xl border border-slate-200 bg-white px-4 py-3">
            <p className="flex flex-wrap items-center gap-x-3 gap-y-1 text-sm">
                {d && <span className={cn("flex items-center gap-2 font-bold", d.live ? "text-emerald-800" : "text-amber-900")}><span className={cn("h-2.5 w-2.5 rounded-full", d.live ? "bg-emerald-500" : "bg-amber-500")} />{d.live ? "Live" : "Paused"}</span>}
                {stores && <span className="text-slate-600">{stores}</span>}
            </p>
            <div className="flex flex-wrap gap-2">
                <Button variant="outline" size="sm" onClick={onSettings}>Live switch &amp; who is on which scheme</Button>
                <Button variant="outline" size="sm" className="border-orange-300 font-semibold text-orange-800 hover:bg-orange-50" onClick={onReport}><LayoutList className="mr-1.5 h-4 w-4" />Detailed view</Button>
            </div>
        </div>
    );
}

/**
 * The Sell More programme for the admin. Each of its schemes opens on its own
 * page with only its own work; `overview` is the programme itself: its live
 * switch, who is on which scheme, and what needs doing across all three.
 */
export function SellMoreProgram({ schemeId, refreshKey, tab, onTab: setTab }: { schemeId: string; refreshKey: number; tab: Tab; onTab: (t: Tab) => void }) {
    const [version, setVersion] = useState(0);
    const [report, setReport] = useState(false);
    if (tab === "overview") return (
        <div className="space-y-5">
            <LiveBar schemeId={schemeId} refreshKey={refreshKey} onChanged={() => setVersion(v => v + 1)} />
            <div className="flex flex-wrap items-center justify-between gap-2">
                <div className="flex flex-wrap gap-2">
                    {(["option1", "option2", "thailand"] as const).map(k => <Button key={k} variant="outline" size="sm" onClick={() => setTab(k)}>Open {PART_TITLE[k]}</Button>)}
                </div>
                <Button variant="outline" size="sm" className="border-orange-300 font-semibold text-orange-800 hover:bg-orange-50" onClick={() => setReport(true)}><LayoutList className="mr-1.5 h-4 w-4" />Detailed view</Button>
            </div>
            <ProgramReport schemeId={schemeId} open={report} onClose={() => setReport(false)} />
            <Overview schemeId={schemeId} refreshKey={refreshKey + version} go={setTab} />
        </div>
    );
    return (
        <div className="space-y-5">
            <PartBar schemeId={schemeId} part={tab} refreshKey={refreshKey} onSettings={() => setTab("overview")} onReport={() => setReport(true)} />
            <ProgramReport key={tab} schemeId={schemeId} open={report} onClose={() => setReport(false)} only={tab} />
            {tab === "option1" && <SellMoreTab schemeId={schemeId} refreshKey={refreshKey} />}
            {tab === "option2" && <BuyMoreTab schemeId={schemeId} refreshKey={refreshKey} />}
            {tab === "thailand" && <ThailandTab schemeId={schemeId} refreshKey={refreshKey} />}
        </div>
    );
}
