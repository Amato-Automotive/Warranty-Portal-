import { useState, type ReactNode } from "react";
import { CheckCircle2, Circle, Gift, Loader2, Package, Plane, Plus } from "lucide-react";
import api, { getErrorMessage } from "@/lib/api";
import { useToast } from "@/hooks/use-toast";
import { Button } from "@/components/ui/button";
import { Dialog, DialogContent, DialogDescription, DialogFooter, DialogHeader, DialogTitle } from "@/components/ui/dialog";
import { useLanguage } from "@/contexts/LanguageContext";
import { cn } from "@/lib/utils";
import { shortDay, stampDay, type StoreBuyMore, type StoreThailand, type ThailandInvoiceRow } from "@/lib/sellMore";
import { AMAZE_FREE, COVERS_PER_QUALIFICATION, OPTION1_SPORTZ, OPTION2_ANY } from "../../../../server/src/services/thailandScheme";
import { FocTotal } from "./FocTotal";
import { Card, ProgressRow, SchemeTabs, StatusPill } from "./schemeUi";
import { Tabs, TabsContent } from "@/components/ui/tabs";
import { RejectionNote } from "./RejectionNote";
import { InvoiceForm } from "./BuyMoreView";

/**
 * The Thailand scheme for a store (24 Nov 2026): how often its approved sets
 * qualify, its reward choice, and its invoices. The store adds its invoices
 * here, only those of the offer date; head office approves them. For each
 * qualification the store takes the trip (one at most) or 180 steering covers;
 * the free Amaze sets come with either.
 */

type T = (en: string, hi: string) => string;

/** "Thailand trip × 1 + 180 Unstitch Steering Covers + 5 FOC 2-row Amaze seat covers". */
export const rewardText = (tr: T, qualifications: number, trips: number, amaze: number) => [
    trips && tr(`Thailand trip × ${trips}`, `थाईलैंड ट्रिप × ${trips}`),
    qualifications - trips > 0 && `${(qualifications - trips) * COVERS_PER_QUALIFICATION} ${tr("Unstitch Steering Covers", "Unstitch स्टीयरिंग कवर")}`,
    amaze && `${amaze} ${tr("FOC 2-row Amaze seat covers", "FOC 2-रो Amaze सीट कवर")}`,
].filter(Boolean).join(" + ");

export function ClaimPill({ status }: { status: "requested" | "approved" | "rejected" }) {
    const { tr } = useLanguage();
    return (
        <StatusPill status={status === "approved" ? "good" : status === "rejected" ? "bad" : "wait"}>
            {status === "approved" ? tr("Approved", "मंज़ूर") : status === "rejected" ? tr("Rejected", "अस्वीकृत") : tr("With head office", "हेड ऑफिस के पास")}
        </StatusPill>
    );
}

/** Thailand on the overview: where the store stands, and the way to its choice. */
export function ThailandSummary({ data, onOpen }: { data: StoreThailand; onOpen: () => void }) {
    const { tr } = useLanguage();
    const live = data.claims.filter(c => c.status !== "rejected");
    return (
        <Card className="flex flex-col gap-3">
            <div className="flex flex-wrap items-center justify-between gap-2">
                <h2 className="flex items-center gap-2 text-base font-bold text-slate-900"><Plane className="h-5 w-5 text-sky-600" />{tr("Thailand Trip 2027", "थाईलैंड ट्रिप 2027")}</h2>
                {live[0] && !data.left && <ClaimPill status={live[0].status} />}
            </div>
            {data.qualifications > 0 ? (
                <div>
                    <p className="text-xl font-bold text-emerald-700">{tr(`You qualify × ${data.qualifications}`, `आप क्वालिफ़ाई × ${data.qualifications}`)}</p>
                    {live.map(c => <p key={c.id} className="mt-0.5 text-sm text-slate-700">{rewardText(tr, c.qualifications, c.trips, c.amaze)}</p>)}
                </div>
            ) : (
                <>
                    <ProgressRow label={tr("Sportz series", "Sportz सीरीज़")} have={data.sportz} need={OPTION1_SPORTZ} />
                    <ProgressRow label={tr("Any series", "कोई भी सीरीज़")} have={data.sportz + data.any} need={OPTION2_ANY} />
                </>
            )}
            <p className="text-sm text-slate-600">{data.sportz + data.any} {tr("sets approved", "सेट मंज़ूर")}</p>
            <div className="mt-auto pt-1">
                {data.left > 0
                    ? <Button className="h-10 bg-orange-500 px-5 font-semibold hover:bg-orange-600" onClick={onOpen}>{tr("Choose your reward", "अपना रिवॉर्ड चुनें")}</Button>
                    : <Button variant="outline" className="h-10" onClick={onOpen}>{tr("See details", "पूरी जानकारी")}</Button>}
            </div>
        </Card>
    );
}

export function ThailandInvoices({ list, onSendAgain }: { list: ThailandInvoiceRow[]; onSendAgain?: (i: ThailandInvoiceRow) => void }) {
    const { tr } = useLanguage();
    if (!list.length) return <p className="py-3 text-sm text-slate-600">{tr("No Thailand invoices yet.", "अभी कोई थाईलैंड इनवॉइस नहीं।")}</p>;
    return (
        <ul className="divide-y divide-slate-100">
            {list.map(i => (
                <li key={i.id} className="flex flex-wrap items-start justify-between gap-2 py-3 text-sm">
                    <div className="min-w-0">
                        <p className="font-semibold text-slate-900">{i.invoice_no}</p>
                        <p className="text-slate-600">{shortDay(i.invoice_date)}{i.status !== "rejected" && i.thailand_sets ? ` · Sportz × ${i.thailand_sets.sportz}, ${tr("Any other", "कोई और")} × ${i.thailand_sets.any}` : ""}</p>
                        {i.status === "rejected" && i.review_note && <RejectionNote note={i.review_note} className="text-rose-700" />}
                        <p className="flex flex-wrap gap-3 text-xs">{i.files.map(f => <a key={f.url} href={f.url} target="_blank" rel="noreferrer" className="break-all font-medium text-orange-700 underline">{f.name}</a>)}</p>
                        {i.status === "rejected" && onSendAgain && <Button size="sm" variant="outline" className="mt-2 h-8 text-xs" onClick={() => onSendAgain(i)}>{tr("Send again", "फिर से भेजें")}</Button>}
                    </div>
                    <StatusPill status={i.status === "approved" ? "good" : i.status === "rejected" ? "bad" : "wait"}>
                        {i.status === "approved" ? tr("Approved", "मंज़ूर") : i.status === "rejected" ? tr("Rejected", "अस्वीकृत") : tr("Waiting for approval", "मंज़ूरी बाकी")}
                    </StatusPill>
                </li>
            ))}
        </ul>
    );
}

/** The scheme's rules, from head office's announcement, with how the portal takes the invoices. `distributor` sees them for its stores. */
export function ThailandRules() {
    const { tr } = useLanguage();
    return (
        <Card title={tr("Thailand Trip 2027: rules", "थाईलैंड ट्रिप 2027: नियम")}>
            <ol className="list-decimal space-y-2 pl-5 text-sm leading-6 text-slate-700">
                <li>{tr("One day offer: 24 November 2026 only. Only invoices with this date count.", "एक दिन का ऑफ़र: सिर्फ़ 24 नवंबर 2026। सिर्फ़ इसी तारीख़ के इनवॉइस गिने जाएँगे।")}</li>
                <li>{tr(`Sportz series: buy ${OPTION1_SPORTZ} sets and get Thailand Trip 2027, plus ${AMAZE_FREE.option1} sets of 2-row Amaze seat covers FOC.`, `Sportz सीरीज़: ${OPTION1_SPORTZ} सेट खरीदें और थाईलैंड ट्रिप 2027 के साथ 2-रो Amaze सीट कवर के ${AMAZE_FREE.option1} सेट FOC पाएँ।`)}</li>
                <li>{tr(`Any series: buy ${OPTION2_ANY} seat cover sets and get Thailand Trip 2027, plus ${AMAZE_FREE.option2} sets of 2-row Amaze seat covers FOC.`, `कोई भी सीरीज़: ${OPTION2_ANY} सीट कवर सेट खरीदें और थाईलैंड ट्रिप 2027 के साथ 2-रो Amaze सीट कवर के ${AMAZE_FREE.option2} सेट FOC पाएँ।`)}</li>
                <li>{tr(`A store can qualify more than once. It can take one trip; for each other qualification, or instead of the trip, it gets ${COVERS_PER_QUALIFICATION} Unstitch Steering Covers FOC.`, `एक स्टोर एक से ज़्यादा बार क्वालिफ़ाई कर सकता है। ट्रिप एक ही मिलेगी; बाकी हर क्वालिफ़िकेशन पर, या ट्रिप की जगह, ${COVERS_PER_QUALIFICATION} Unstitch स्टीयरिंग कवर FOC मिलेंगे।`)}</li>
                <li>{tr("Only for franchisee stores.", "सिर्फ़ फ्रैंचाइज़ी स्टोर के लिए।")}</li>
                <li>{tr("Add these invoices under Thailand, not in Buy More Get More. Only sets on invoices approved by head office count.", "ये इनवॉइस थाईलैंड में जोड़ें, Buy More Get More में नहीं। हेड ऑफिस से मंज़ूर इनवॉइस के सेट ही गिने जाएँगे।")}</li>
            </ol>
        </Card>
    );
}

/**
 * The Thailand page (16 Dec 2026), laid out like Buy More: a top box with where
 * the store stands and the Add invoice button, then Overview, Invoices, Rules.
 * `note` is said on the overview (where its FOC sets are given); `rules` fills the Rules tab.
 */
export function ThailandCard({ schemeId, data, buyMore, canAdd, reload, note, rules }: { schemeId: string; data: StoreThailand; buyMore?: StoreBuyMore | null; canAdd?: boolean; reload: () => Promise<unknown>; note?: ReactNode; rules?: ReactNode }) {
    const [tab, setTab] = useState("overview");
    const { toast } = useToast();
    const { t, tr, locale } = useLanguage();
    /* What is chosen for each qualification still open, by its place in the list. */
    const [picks, setPicks] = useState<Record<number, "trip" | "covers">>({});
    const [asking, setAsking] = useState(false);
    const [sending, setSending] = useState(false);
    const [adding, setAdding] = useState(false);
    const [again, setAgain] = useState<{ invoice_no: string; invoice_date: string } | null>(null);
    const waiting = data.invoices.filter(i => i.status === "pending").length;
    const all = data.sportz + data.any;
    const places = Array.from({ length: data.left }, (_, i) => i);
    const trips = places.filter(i => picks[i] === "trip").length;
    const ready = data.left > 0 && places.every(i => picks[i]);
    /* Only one trip: taking it here clears the place it was chosen at before. */
    const choose = (i: number, what: "trip" | "covers") => setPicks(p => ({
        ...(what === "trip" ? Object.fromEntries(Object.entries(p).filter(([, v]) => v !== "trip")) : p), [i]: what,
    }));
    const send = async () => {
        setSending(true);
        try {
            await api.post(`/schemes/${schemeId}/thailand/claims`, { trips, qualifications: data.left });
            toast({ title: tr("Your choice is sent to head office", "आपका चुनाव हेड ऑफिस को भेज दिया गया") });
        } catch (e) {
            toast({ title: tr("Could not send your choice", "आपका चुनाव नहीं भेजा जा सका"), description: getErrorMessage(e, t("Try again")), variant: "destructive" });
        } finally {
            setAsking(false); setPicks({});
            await reload();
            setSending(false);
        }
    };
    const choice = (i: number, what: "trip" | "covers", label: string) => {
        const on = picks[i] === what;
        const Icon = what === "trip" ? Plane : Package;
        return (
            <button type="button" aria-pressed={on} onClick={() => choose(i, what)}
                className={cn("flex min-h-14 items-center gap-3 rounded-xl border-2 px-4 py-3 text-left text-sm font-semibold focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-orange-500 focus-visible:ring-offset-2",
                    on ? "border-orange-500 bg-orange-50 text-slate-900" : "border-slate-200 bg-white text-slate-800 hover:border-slate-400")}>
                <Icon className={cn("h-5 w-5 shrink-0", on ? "text-orange-600" : "text-slate-500")} />
                <span className="flex-1">{label}</span>
                {on ? <CheckCircle2 className="h-5 w-5 shrink-0 text-orange-600" /> : <Circle className="h-5 w-5 shrink-0 text-slate-300" />}
            </button>
        );
    };
    const option = (name: string, rule: string, times: number, have: number, need: number) => (
        <div className={cn("rounded-xl border p-4", times ? "border-emerald-300 bg-emerald-50" : "border-slate-200")}>
            <div className="flex items-start justify-between gap-3">
                <div><p className="text-sm font-bold text-slate-900">{name}</p><p className="text-sm text-slate-600">{rule}</p></div>
                {times > 0 && <p className="shrink-0 text-xl font-bold tabular-nums text-emerald-700">× {times}</p>}
            </div>
            {!data.qualifications && <div className="mt-3"><ProgressRow label={tr("Sets", "सेट")} have={have} need={need} /></div>}
        </div>
    );

    const addButton = (look: string) => canAdd && <Button className={cn("h-11 px-5 font-semibold", look)} onClick={() => { setAgain(null); setAdding(true); }}><Plus className="mr-1.5 h-4 w-4" />{tr("Add a Thailand invoice", "थाईलैंड इनवॉइस जोड़ें")}</Button>;
    return (
        <div className="space-y-4">
            {/* Where the store stands, and the way to add an invoice, first. */}
            <section className="rounded-2xl bg-slate-900 p-5 sm:p-6">
                <div className="flex flex-col gap-4 sm:flex-row sm:items-end sm:justify-between">
                    <div>
                        <h2 className="text-sm font-medium text-slate-300">{tr("Sets approved for Thailand", "थाईलैंड के मंज़ूर सेट")}</h2>
                        <p className="mt-1.5 flex items-baseline gap-2 text-5xl font-bold leading-none tabular-nums text-white">{all}<span className="text-base font-medium text-slate-300">Sportz {data.sportz} · {tr("Any other", "कोई और")} {data.any}</span></p>
                        <p className={cn("mt-3 text-lg font-bold", data.qualifications ? "text-emerald-400" : "text-slate-300")}>
                            {data.qualifications ? tr(`You qualify × ${data.qualifications}`, `आप क्वालिफ़ाई × ${data.qualifications}`) : tr("Not qualified yet", "अभी क्वालिफ़ाई नहीं")}
                        </p>
                        {waiting > 0 && <p className="mt-1 text-sm font-semibold text-amber-300">{waiting === 1 ? tr("1 invoice waiting for approval", "1 इनवॉइस की मंज़ूरी बाकी") : tr(`${waiting} invoices waiting for approval`, `${waiting} इनवॉइस की मंज़ूरी बाकी`)}</p>}
                    </div>
                    {addButton("bg-white text-slate-900 hover:bg-slate-100")}
                </div>
            </section>

            <Tabs value={tab} onValueChange={setTab}>
                <SchemeTabs tabs={[
                    { id: "overview", label: tr("Overview", "सारांश"), dot: data.left > 0 },
                    { id: "invoices", label: tr("Invoices", "इनवॉइस"), count: data.invoices.length },
                    { id: "rules", label: tr("Rules", "नियम") },
                ]} />
                <TabsContent value="overview" className="mt-5 space-y-4">
                    {note}
                    <div className="grid gap-3 sm:grid-cols-2">
                        {option(tr("Sportz series", "Sportz सीरीज़"), `${OPTION1_SPORTZ} ${tr("Sportz sets", "Sportz सेट")}`, data.option1, data.sportz, OPTION1_SPORTZ)}
                        {option(tr("Any series", "कोई भी सीरीज़"), `${OPTION2_ANY} ${tr("sets, any series", "सेट, कोई भी सीरीज़")}`, data.option2, all, OPTION2_ANY)}
                    </div>
                    {data.left > 0 && (
                        <Card title={<>{tr("Choose your reward", "अपना रिवॉर्ड चुनें")}{data.left > 1 && data.trips_left > 0 && <span className="font-normal text-slate-600"> · {tr("one trip per store", "हर स्टोर को एक ट्रिप")}</span>}</>}>
                            <div className="space-y-4">
                                {places.map(i => (
                                    <div key={i} role="group" aria-label={`${tr("Qualification", "क्वालिफ़िकेशन")} ${i + 1}`} className="space-y-2">
                                        {data.left > 1 && <p className="text-sm font-semibold text-slate-700">{tr("Qualification", "क्वालिफ़िकेशन")} {i + 1}</p>}
                                        <div className={cn("grid grid-cols-1 gap-2", data.trips_left > 0 && "sm:grid-cols-2")}>
                                            {data.trips_left > 0 && choice(i, "trip", tr("Thailand trip", "थाईलैंड ट्रिप"))}
                                            {choice(i, "covers", `${COVERS_PER_QUALIFICATION} ${tr("Unstitch Steering Covers", "Unstitch स्टीयरिंग कवर")}`)}
                                        </div>
                                    </div>
                                ))}
                                <div className="flex flex-col gap-3 border-t border-slate-100 pt-4 sm:flex-row sm:items-center sm:justify-between">
                                    {data.amaze_left > 0 && <p className="flex items-center gap-2 text-sm font-semibold text-emerald-700"><Gift className="h-5 w-5 shrink-0" />+ {data.amaze_left} {tr("FOC 2-row Amaze seat covers", "FOC 2-रो Amaze सीट कवर")}</p>}
                                    <Button className="h-11 bg-orange-500 px-6 font-semibold hover:bg-orange-600 sm:ml-auto" disabled={!ready} onClick={() => setAsking(true)}>{tr("Send my choice", "मेरा चुनाव भेजें")}</Button>
                                </div>
                            </div>
                        </Card>
                    )}

                    {data.claims.length > 0 && (
                        <Card title={tr("My reward", "मेरा रिवॉर्ड")}>
                            <ul className="-my-3 divide-y divide-slate-100">
                                {data.claims.map(c => (
                                    <li key={c.id} className="flex flex-wrap items-start justify-between gap-2 py-3 text-sm">
                                        <div className="min-w-0">
                                            <p className="font-semibold text-slate-900">{rewardText(tr, c.qualifications, c.trips, c.amaze)}</p>
                                            <p className="text-slate-600">{stampDay(c.reviewed_at ?? c.requested_at, locale)}</p>
                                            {c.note && <p className="mt-1 text-slate-700">{c.note}</p>}
                                        </div>
                                        <ClaimPill status={c.status} />
                                    </li>
                                ))}
                            </ul>
                        </Card>
                    )}

                </TabsContent>
                <TabsContent value="invoices" className="mt-5">
                    <Card title={tr("Thailand invoices", "थाईलैंड इनवॉइस")} action={addButton("h-10 bg-orange-500 px-4 hover:bg-orange-600")}>
                        <div className="-my-3"><ThailandInvoices list={data.invoices} onSendAgain={canAdd ? i => { setAgain({ invoice_no: i.invoice_no, invoice_date: i.invoice_date }); setAdding(true); } : undefined} /></div>
                    </Card>
                </TabsContent>
                <TabsContent value="rules" className="mt-5 space-y-4">{rules ?? <ThailandRules />}</TabsContent>
            </Tabs>
            {canAdd && <InvoiceForm thailand open={adding} schemeId={schemeId} products={[]} again={again} title={tr("Add a Thailand invoice (24 Nov 2026)", "थाईलैंड इनवॉइस जोड़ें (24 नवंबर 2026)")} onClose={() => setAdding(false)} onDone={reload} />}

            <Dialog open={asking} onOpenChange={v => !sending && setAsking(v)}>
                <DialogContent className="max-h-[90dvh] max-w-[calc(100%-2rem)] overflow-y-auto rounded-2xl sm:max-w-md">
                    <DialogHeader>
                        <DialogTitle className="text-xl font-black">{tr("Send this choice?", "यह चुनाव भेजें?")}</DialogTitle>
                        <DialogDescription>{rewardText(tr, data.left, trips, data.amaze_left)}</DialogDescription>
                    </DialogHeader>
                    {buyMore && <FocTotal buyMore={buyMore} thailand={data} />}
                    <p className="text-sm text-slate-700">{tr("You can't change it after sending.", "भेजने के बाद इसे बदला नहीं जा सकता।")}</p>
                    <DialogFooter className="gap-2">
                        <Button variant="outline" disabled={sending} onClick={() => setAsking(false)}>{t("Cancel")}</Button>
                        <Button className="bg-orange-500 font-bold hover:bg-orange-600" disabled={sending || !ready} onClick={send}>{sending && <Loader2 className="mr-1.5 h-4 w-4 animate-spin" />}{tr("Send", "भेजें")}</Button>
                    </DialogFooter>
                </DialogContent>
            </Dialog>
        </div>
    );
}
