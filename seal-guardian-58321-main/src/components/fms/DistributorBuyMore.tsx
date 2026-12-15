import { useCallback, useEffect, useMemo, useState, type ReactNode } from "react";
import { ChevronDown, Download, Loader2, Plus, Search } from "lucide-react";
import { Input } from "@/components/ui/input";
import { storeMatches } from "@/lib/storeSearch";
import api, { getErrorMessage } from "@/lib/api";
import { useToast } from "@/hooks/use-toast";
import { Button } from "@/components/ui/button";
import { useLanguage } from "@/contexts/LanguageContext";
import { cn, downloadCSV } from "@/lib/utils";
import { SET_KINDS, type Sets } from "@/lib/buyMoreReader";
import { closestReward, focTotals, readyText, SET_LABEL, type DistributorBuyMore as Data } from "@/lib/sellMore";
import { InvoiceForm } from "./BuyMoreView";
import { BuyMoreInvoices } from "./BuyMoreInvoices";
import { Banner, terms } from "./SellMoreView";
import { Card, Kpi, SchemeTabs, SeriesBar, SourceBar } from "./schemeUi";
import { Tabs, TabsContent } from "@/components/ui/tabs";
import { Dialog, DialogContent, DialogDescription, DialogFooter, DialogHeader, DialogTitle } from "@/components/ui/dialog";
import { ThailandStores } from "./ThailandStores";
import { ThailandRules } from "./ThailandCard";
import { DistributorSellMore } from "./DistributorSellMore";

/**
 * Buy More Get More for a distributor: only its own stores that are in the
 * scheme, each with its sets, and a way to add an invoice for a store. The
 * admin approves the invoice like any other. A distributor cannot redeem; the
 * store does that.
 */

const total = (s: Sets) => SET_KINDS.reduce((n, k) => n + (s[k] || 0), 0);
type Store = Data["stores"][number];
type SchemeRow = { id: string; title: string; stores: number };

/** `children` are the other schemes, in their own tab; `openOther` is the one a link asked for. */
export function DistributorBuyMore({ children, openOther }: { children?: ReactNode; openOther?: string | null }) {
    const { toast } = useToast();
    const { tr } = useLanguage();
    const [schemes, setSchemes] = useState<SchemeRow[] | null>(null);
    const [schemeId, setSchemeId] = useState<string | null>(null);
    const [d, setD] = useState<Data | null>(null);
    const [adding, setAdding] = useState<string | null>(null);
    /* The invoice being added is for the Thailand scheme, not Buy More. */
    const [forThailand, setForThailand] = useState(false);
    const [pick, setPick] = useState("");
    const [open, setOpen] = useState<string | null>(null);
    const [find, setFind] = useState("");
    const [only, setOnly] = useState<"all" | "ready" | "waiting">("all");
    const [picking, setPicking] = useState(false);
    const [allRanked, setAllRanked] = useState(false);
    const [picked, setTab] = useState(openOther ? "others" : "overview");
    /* A link to one of the other schemes opens on them. */
    useEffect(() => { if (openOther) setTab("others"); }, [openOther]);

    useEffect(() => {
        api.get("/schemes/distributor").then(r => {
            const list: SchemeRow[] = r.data?.schemes ?? [];
            setSchemes(list);
            setSchemeId(list[0]?.id ?? null);
        }).catch(() => setSchemes([]));
    }, []);

    const load = useCallback(async () => {
        if (!schemeId) return;
        try { setD((await api.get(`/schemes/distributor/${schemeId}`)).data); }
        catch (e) { toast({ title: tr("Could not load your stores", "आपके स्टोर लोड नहीं हो सके"), description: getErrorMessage(e, tr("Try again", "फिर कोशिश करें")), variant: "destructive" }); }
    }, [schemeId, toast, tr]);
    useEffect(() => { setD(null); load(); }, [load]);

    const sums = useMemo(() => {
        const stores = d?.stores ?? [];
        return {
            available: stores.reduce((n, s) => n + s.eligibility.total, 0),
            approved: stores.reduce((n, s) => n + total(s.approved), 0),
            waiting: stores.reduce((n, s) => n + s.invoices.filter(i => i.status === "pending").length, 0),
        };
    }, [d]);

    if (schemes === null || (schemeId && !d)) return <><div className="flex justify-center py-16"><Loader2 className="h-6 w-6 animate-spin text-orange-500" /></div>{children}</>;
    if (!schemes.length || !d) return <>{children}</>;
    /* The Thailand scheme also takes its Sell More stores; a distributor with only those has nothing in Buy More. */
    const sellMore = d.thailand_stores ?? [];
    const thailandStores = [...d.stores, ...sellMore];
    const noBuyMore = !d.stores.length;
    const sellView = d.sell_more?.stores.length ? d.sell_more : null;
    const tab = noBuyMore && (picked === "overview" || picked === "stores") ? (sellView ? "sell" : "thailand") : picked;
    const adder = thailandStores.find(s => s.store_id === adding);
    const pendingOf = (s: Store) => s.invoices.filter(i => i.status === "pending").length;
    const foc = [
        ...d.stores.map(s => ({ s: s as Pick<Store, "store_id" | "store_name" | "city">, f: focTotals({ ...s, claims: [] }, s.thailand) })),
        ...sellMore.map(s => ({ s, f: focTotals({ eligibility: { split: { free: 0 } }, rewards: 0, claims: [] }, s.thailand) })),
    ];
    const focSum = foc.reduce((n, x) => ({ buyMore: n.buyMore + x.f.buyMore.total, thailand: n.thailand + x.f.thailand.total }), { buyMore: 0, thailand: 0 });
    const ranked = foc.filter(x => x.f.total > 0).sort((a, b) => b.f.total - a.f.total || a.s.store_name.localeCompare(b.s.store_name));
    const longest = ranked[0]?.f.total ?? 1;
    /* Stores with some sets and no FOC set ready yet, the nearest first. */
    const near = d.stores.flatMap(s => { const c = s.eligibility.total ? closestReward(s.eligibility, tr) : null; return c ? [{ s, c }] : []; }).sort((a, b) => a.c.more - b.c.more).slice(0, 5);
    const inThailand = thailandStores.filter(s => s.thailand);
    const showThailand = inThailand.length > 0 || Boolean(d.can_add_thailand);
    const readyStores = d.stores.filter(s => s.eligibility.split.free > 0);
    /* From 3 letters, spelled loosely. */
    const named = find.trim().length >= 3 ? d.stores.filter(s => storeMatches(find, [s.store_name, s.store_code, s.city, s.state])) : d.stores;
    const listed = named.filter(s => only === "all" || (only === "ready" ? s.eligibility.split.free > 0 : pendingOf(s) > 0));
    const showStores = (f: typeof only) => { setOnly(f); setFind(""); setTab("stores"); };

    const exportRows = () => downloadCSV(d.stores.map(s => ({
        "Store": s.store_name, "Code": s.store_code ?? "", "City": s.city ?? "", "State": s.state ?? "",
        ...Object.fromEntries(SET_KINDS.map(k => [SET_LABEL[k], s.available[k]])),
        "Available sets": s.eligibility.total, "7+1 ready": s.eligibility.split.mixes, "12+1 ready": s.eligibility.split.twelve, "Waiting invoices": pendingOf(s), "Free sets given": s.rewards,
    })), "buy_more_my_stores.csv");
    const cols = "md:grid-cols-[minmax(0,1.8fr)_minmax(0,1.6fr)_minmax(0,0.7fr)_minmax(0,1.3fr)_minmax(0,0.7fr)_1.5rem]";
    const small = (text: string) => <span className="block text-xs text-slate-600 md:sr-only">{text}</span>;

    return (
        <div className="mx-auto max-w-6xl space-y-4 pb-8">
            <div className="flex flex-wrap items-start justify-between gap-3">
                <div className="min-w-0">
                    <h1 className="text-xl font-bold leading-tight text-slate-900 sm:text-2xl">{noBuyMore ? tr("Thailand Trip 2027", "थाईलैंड ट्रिप 2027") : "Buy More Get More"}</h1>
                    <p className="mt-1 text-sm text-slate-600">{noBuyMore ? tr("One day offer · 24 Nov 2026", "एक दिन का ऑफ़र · 24 नवंबर 2026") : tr("1 Nov 2026 to 31 Mar 2027", "1 नवंबर 2026 से 31 मार्च 2027")}</p>
                </div>
                <div className="flex flex-wrap items-center gap-2">
                    {schemes.length > 1 && (
                        <select value={schemeId ?? ""} onChange={e => setSchemeId(e.target.value)} aria-label={tr("Scheme", "स्कीम")} className="h-11 rounded-lg border border-slate-300 bg-white px-3 text-sm">
                            {schemes.map(s => <option key={s.id} value={s.id}>{s.title}</option>)}
                        </select>
                    )}
                    {d.can_add && !noBuyMore && tab !== "thailand" && <Button className="h-11 bg-orange-500 px-5 font-semibold hover:bg-orange-600" onClick={() => { setForThailand(false); setPick(""); setPicking(true); }}><Plus className="mr-1.5 h-4 w-4" />{tr("Add a Buy More invoice", "Buy More इनवॉइस जोड़ें")}</Button>}
                </div>
            </div>

            <Tabs value={tab} onValueChange={setTab}>
                <SchemeTabs tabs={[
                    ...(noBuyMore ? [] : [{ id: "overview", label: tr("Overview", "सारांश") }, { id: "stores", label: tr("Stores", "स्टोर"), count: d.stores.length }]),
                    ...(sellView ? [{ id: "sell", label: "Sell More", count: sellView.stores.length }] : []),
                    ...(showThailand ? [{ id: "thailand", label: tr("Thailand", "थाईलैंड"), count: inThailand.length }] : []),
                    ...(children ? [{ id: "others", label: tr("Other schemes", "दूसरी स्कीम") }] : []),
                    { id: "rules", label: tr("Rules", "नियम") },
                ]} />

                <TabsContent value="overview" className="mt-5 space-y-4">
                    <section className="rounded-2xl bg-slate-900 p-5 sm:p-6">
                        <h2 className="text-sm font-medium text-slate-300">{tr("FOC 2-row Amaze seat covers your stores have earned", "आपके स्टोर के कमाए FOC 2-रो Amaze सीट कवर")}</h2>
                        <p className="mt-1.5 flex items-baseline gap-2 text-5xl font-bold leading-none tabular-nums text-white">{focSum.buyMore + focSum.thailand}<span className="text-base font-medium text-slate-300">{tr("sets", "सेट")}</span></p>
                        <SourceBar buyMore={focSum.buyMore} thailand={focSum.thailand} className="mt-5" />
                        <ul className="mt-3 flex flex-wrap gap-x-6 gap-y-1.5 text-sm text-slate-200">
                            <li className="flex items-center gap-2"><span aria-hidden className="h-2.5 w-2.5 rounded-sm bg-orange-500" />Buy More Get More <b className="tabular-nums text-white">{focSum.buyMore}</b></li>
                            {inThailand.length > 0 && <li className="flex items-center gap-2"><span aria-hidden className="h-2.5 w-2.5 rounded-sm bg-sky-500" />{tr("Thailand Trip 2027", "थाईलैंड ट्रिप 2027")} <b className="tabular-nums text-white">{focSum.thailand}</b></li>}
                        </ul>
                    </section>

                    <div className="grid grid-cols-2 gap-3 lg:grid-cols-4">
                        <Kpi label={tr("Stores in the scheme", "स्कीम में स्टोर")} value={d.stores.length} onClick={() => showStores("all")} />
                        <Kpi label={tr("Stores with FOC sets ready", "FOC सेट तैयार वाले स्टोर")} value={readyStores.length} tone={readyStores.length ? "good" : undefined} onClick={() => showStores("ready")} />
                        <Kpi label={tr("Invoices waiting for approval", "मंज़ूरी बाकी इनवॉइस")} value={sums.waiting} tone={sums.waiting ? "warn" : undefined} onClick={() => showStores("waiting")} />
                        <Kpi label={tr("Sets available", "उपलब्ध सेट")} value={sums.available} sub={`${sums.approved} ${tr("approved so far", "अब तक मंज़ूर")}`} />
                    </div>

                    <div className={cn("grid items-start gap-4", near.length > 0 && ranked.length > 0 && "lg:grid-cols-[minmax(0,3fr)_minmax(0,2fr)]")}>
                        {ranked.length > 0 && (
                            <Card title={tr("FOC sets by store", "स्टोर के हिसाब से FOC सेट")} action={ranked.length > 6 && <button type="button" className="text-sm font-semibold text-orange-700 hover:underline" onClick={() => setAllRanked(v => !v)}>{allRanked ? tr("Show less", "कम दिखाएँ") : `${tr("Show all", "सभी दिखाएँ")} ${ranked.length}`}</button>}>
                                <ul className="space-y-3.5">
                                    {(allRanked ? ranked : ranked.slice(0, 6)).map(({ s, f }) => (
                                        <li key={s.store_id}>
                                            <p className="flex items-baseline justify-between gap-3 text-sm">
                                                <span className="min-w-0 truncate font-semibold text-slate-900">{s.store_name}{s.city && <span className="font-normal text-slate-600"> · {s.city}</span>}</span>
                                                <span className="shrink-0 font-bold tabular-nums text-slate-900">{f.total}</span>
                                            </p>
                                            <SourceBar buyMore={f.buyMore.total} thailand={f.thailand.total} of={longest} className="mt-1.5" />
                                            <p className="mt-1 text-xs text-slate-600">{[f.buyMore.total && `Buy More ${f.buyMore.total}`, f.thailand.total && `${tr("Thailand", "थाईलैंड")} ${f.thailand.total}`].filter(Boolean).join(" · ")}</p>
                                        </li>
                                    ))}
                                </ul>
                            </Card>
                        )}
                        {near.length > 0 && (
                            <Card title={tr("Closest to their first FOC set in Buy More", "Buy More में पहले FOC सेट के सबसे पास")}>
                                <ul className="-my-3 divide-y divide-slate-100">
                                    {near.map(({ s, c }) => (
                                        <li key={s.store_id} className="py-3 text-sm"><p className="font-semibold text-slate-900">{s.store_name}</p><p className="text-slate-600">{c.text}</p></li>
                                    ))}
                                </ul>
                            </Card>
                        )}
                    </div>
                </TabsContent>

                <TabsContent value="stores" className="mt-5 space-y-4">
                    <div className="flex flex-wrap items-center gap-2">
                        <div className="relative w-full sm:w-72">
                            <Search className="absolute left-3 top-1/2 h-4 w-4 -translate-y-1/2 text-slate-500" />
                            <Input value={find} onChange={e => setFind(e.target.value)} placeholder={tr("Store name (3 letters)", "स्टोर का नाम (3 अक्षर)")} className="h-10 bg-white pl-9" aria-label={tr("Find a store", "स्टोर खोजें")} />
                        </div>
                        <div className="flex flex-wrap gap-1.5" role="group" aria-label={tr("Show", "दिखाएँ")}>
                            {([["all", tr("All", "सभी"), d.stores.length], ["ready", tr("FOC ready", "FOC तैयार"), readyStores.length], ["waiting", tr("Invoices waiting", "इनवॉइस बाकी"), d.stores.filter(pendingOf).length]] as const).map(([v, text, n]) => (
                                <button key={v} type="button" aria-pressed={only === v} onClick={() => setOnly(v)} className={cn("h-10 rounded-full border px-3.5 text-sm font-semibold", only === v ? "border-slate-900 bg-slate-900 text-white" : "border-slate-200 bg-white text-slate-700 hover:border-slate-400")}>{text} <span className="tabular-nums">{n}</span></button>
                            ))}
                        </div>
                        <Button variant="outline" className="h-10 sm:ml-auto" onClick={exportRows} disabled={!d.stores.length}><Download className="mr-1.5 h-4 w-4" />{tr("Export CSV", "CSV निकालें")}</Button>
                    </div>
                    <Card className="overflow-hidden !p-0">
                        <div className={cn("hidden gap-4 border-b border-slate-200 bg-slate-50 px-5 py-3 text-xs font-semibold text-slate-600 md:grid", cols)}>
                            <span>{tr("Store", "स्टोर")}</span><span>{tr("Sets available", "उपलब्ध सेट")}</span><span className="text-right">{tr("Invoices waiting", "इनवॉइस बाकी")}</span><span className="md:pl-6">{tr("FOC sets ready", "तैयार FOC सेट")}</span><span className="text-right">{tr("FOC approved", "मंज़ूर FOC")}</span><span />
                        </div>
                        <ul className="divide-y divide-slate-100">
                            {listed.map(s => {
                                const isOpen = open === s.store_id, r = readyText(s.eligibility), waiting = pendingOf(s);
                                return (
                                    <li key={s.store_id}>
                                        <button type="button" aria-expanded={isOpen} onClick={() => setOpen(isOpen ? null : s.store_id)}
                                            className={cn("grid w-full grid-cols-2 items-center gap-x-4 gap-y-3 px-4 py-4 text-left hover:bg-slate-50 md:px-5", cols)}>
                                            <span className="col-span-2 flex min-w-0 items-start justify-between gap-2 md:col-span-1">
                                                <span className="min-w-0"><span className="block text-sm font-bold text-slate-900">{s.store_name}</span><span className="block text-xs text-slate-600">{[s.city, s.state].filter(Boolean).join(", ")}</span></span>
                                                <ChevronDown className={cn("h-5 w-5 shrink-0 text-slate-500 transition-transform md:hidden", isOpen && "rotate-180")} />
                                            </span>
                                            <span>{small(tr("Sets available", "उपलब्ध सेट"))}<span className="text-base font-bold tabular-nums text-slate-900">{s.eligibility.total}</span></span>
                                            <span className="md:text-right">{small(tr("Invoices waiting", "इनवॉइस बाकी"))}<span className={cn("text-sm font-semibold tabular-nums", waiting ? "text-amber-700" : "text-slate-600")}>{waiting}</span></span>
                                            <span className="md:pl-6">{small(tr("FOC sets ready", "तैयार FOC सेट"))}{r ? <><b className="block text-base leading-tight tabular-nums text-emerald-700">{s.eligibility.split.free}</b><span className="block text-xs text-slate-600">{r}</span></> : <span className="text-sm text-slate-600">0</span>}</span>
                                            <span className="md:text-right">{small(tr("FOC approved", "मंज़ूर FOC"))}<span className="text-sm font-semibold tabular-nums text-slate-900">{s.rewards}</span></span>
                                            <ChevronDown className={cn("hidden h-5 w-5 text-slate-500 transition-transform md:block", isOpen && "rotate-180")} />
                                        </button>
                                        {isOpen && (
                                            <div className="space-y-4 border-t border-slate-100 bg-slate-50 px-4 py-4 md:px-5">
                                                <div className="flex flex-col gap-4 sm:flex-row sm:items-start sm:justify-between">
                                                    <div className="min-w-0 sm:flex-1"><SeriesBar sets={s.available} /></div>
                                                    {d.can_add && <Button className="h-10 bg-orange-500 font-semibold hover:bg-orange-600" onClick={() => { setForThailand(false); setAdding(s.store_id); }}><Plus className="mr-1.5 h-4 w-4" />{tr("Add a Buy More invoice", "Buy More इनवॉइस जोड़ें")}</Button>}
                                                </div>
                                                {!r && s.eligibility.total > 0 && <p className="text-sm text-slate-700">{tr("For the next FOC set", "अगले FOC सेट के लिए")}: <b>{closestReward(s.eligibility, tr)?.text}</b></p>}
                                                {s.invoices.length
                                                    ? <BuyMoreInvoices invoices={s.invoices} />
                                                    : <p className="text-sm text-slate-600">{tr("No invoices for this store yet.", "इस स्टोर का अभी कोई इनवॉइस नहीं।")}</p>}
                                            </div>
                                        )}
                                    </li>
                                );
                            })}
                        </ul>
                        {!listed.length && <p className="px-4 py-10 text-center text-sm text-slate-600">{find.trim().length >= 3 ? tr("No store matches this name.", "इस नाम का कोई स्टोर नहीं।") : tr("No stores here.", "यहाँ कोई स्टोर नहीं।")}</p>}
                    </Card>
                </TabsContent>

                {sellView && <TabsContent value="sell" className="mt-5"><DistributorSellMore view={sellView} /></TabsContent>}
                {showThailand && <TabsContent value="thailand" className="mt-5">
                    <ThailandStores stores={thailandStores} action={d.can_add_thailand && <Button className="h-11 bg-orange-500 px-5 font-semibold hover:bg-orange-600" onClick={() => { setForThailand(true); setPick(""); setPicking(true); }}><Plus className="mr-1.5 h-4 w-4" />{tr("Add a Thailand invoice", "थाईलैंड इनवॉइस जोड़ें")}</Button>} />
                </TabsContent>}
                {children && <TabsContent value="others" className="mt-5">{children}</TabsContent>}

                <TabsContent value="rules" className="mt-5 space-y-4">
                    {!noBuyMore && <>{d.scheme.banner_url && <Banner url={d.scheme.banner_url} title={d.scheme.title} />}
                    <Card title={tr("Terms and conditions", "नियम और शर्तें")}>
                        <ol className="list-decimal space-y-2 pl-5 text-sm leading-6 text-slate-700">
                            {/* The franchise rules that also apply here: period, the two offers, no points, eligibility, claims. */}
                            {terms(tr, "buy_more").filter((_, i) => [0, 2, 3].includes(i)).map(line => <li key={line}>{line}</li>)}
                            <li>{tr("Add invoices for your stores in the scheme on this page. Only sets on invoices approved by head office count.", "स्कीम में अपने स्टोर के इनवॉइस इसी पेज पर जोड़ें। हेड ऑफिस से मंज़ूर इनवॉइस के सेट ही गिने जाएँगे।")}</li>
                            <li>{tr("Each store redeems its own free set. A distributor can't redeem.", "हर स्टोर अपना मुफ़्त सेट खुद रिडीम करता है। डिस्ट्रीब्यूटर रिडीम नहीं कर सकता।")}</li>
                            {terms(tr, "buy_more").filter((_, i) => [6, 7, 8].includes(i)).map(line => <li key={line}>{line}</li>)}
                        </ol>
                        {d.scheme.terms && <p className="mt-3 whitespace-pre-line text-sm leading-6 text-slate-700">{d.scheme.terms}</p>}
                    </Card></>}
                    {showThailand && <ThailandRules />}
                </TabsContent>
            </Tabs>

            <Dialog open={picking} onOpenChange={setPicking}>
                <DialogContent className="max-w-[calc(100%-2rem)] rounded-2xl sm:max-w-md">
                    <DialogHeader>
                        <DialogTitle>{forThailand ? tr("Add a Thailand invoice", "थाईलैंड इनवॉइस जोड़ें") : tr("Add a Buy More invoice", "Buy More इनवॉइस जोड़ें")}</DialogTitle>
                        <DialogDescription>{tr("Choose a store", "स्टोर चुनें")}</DialogDescription>
                    </DialogHeader>
                    <select value={pick} onChange={e => setPick(e.target.value)} aria-label={tr("Choose a store", "स्टोर चुनें")} className="h-11 w-full rounded-lg border border-slate-300 bg-white px-3 text-base text-slate-900">
                        <option value="">{tr("Choose a store", "स्टोर चुनें")}</option>
                        {(forThailand ? thailandStores : d.stores).map(s => <option key={s.store_id} value={s.store_id}>{s.store_name}{s.city ? ` · ${s.city}` : ""}</option>)}
                    </select>
                    <DialogFooter className="gap-2">
                        <Button variant="outline" onClick={() => setPicking(false)}>{tr("Cancel", "रद्द करें")}</Button>
                        <Button className="bg-orange-500 font-semibold hover:bg-orange-600" disabled={!pick} onClick={() => { setPicking(false); setAdding(pick); }}>{tr("Continue", "आगे बढ़ें")}</Button>
                    </DialogFooter>
                </DialogContent>
            </Dialog>

            {adder && (
                <InvoiceForm open thailand={forThailand} title={`${forThailand ? tr("Thailand invoice (24 Nov 2026) for", "थाईलैंड इनवॉइस (24 नवंबर 2026):") : tr("Buy More invoice for", "Buy More इनवॉइस:")} ${adder.store_name}`} schemeId={d.scheme.id} products={d.products} again={null} forStore={{ id: adder.store_id, name: adder.store_name }}
                    onClose={() => setAdding(null)} onDone={async () => { setAdding(null); setPick(""); await load(); }} />
            )}
        </div>
    );
}
