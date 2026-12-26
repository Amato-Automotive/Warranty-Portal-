import { useEffect, useMemo, useState, type ReactNode } from "react";
import { CheckCircle2, Clock, FileText, Gift, Loader2, Minus, Plus, ShoppingCart, Upload, X, XCircle } from "lucide-react";
import api, { getErrorMessage } from "@/lib/api";
import { useToast } from "@/hooks/use-toast";
import { Button } from "@/components/ui/button";
import { Input } from "@/components/ui/input";
import { FocTotal } from "./FocTotal";
import { Card, ProgressRow, SchemeTabs, SeriesBar, StatusPill } from "./schemeUi";
import { Tabs, TabsContent } from "@/components/ui/tabs";
import { RejectionNote } from "./RejectionNote";
import { BuyMoreInvoices } from "./BuyMoreInvoices";
import { Dialog, DialogContent, DialogDescription, DialogFooter, DialogHeader, DialogTitle } from "@/components/ui/dialog";
import { useLanguage } from "@/contexts/LanguageContext";
import { cn } from "@/lib/utils";
import { readInvoiceFiles } from "@/lib/invoiceOcr";
import { noSets, readSets, SET_KINDS, type SetKind, type Sets } from "@/lib/buyMoreReader";
import { buildActivity, closestReward, NO_THAILAND, pickOf, pickShort, shortDay, stampDay, readyText, SET_LABEL, type ActivityRow, type Offer, type OfferPick, type StoreBuyMore, type StoreThailand } from "@/lib/sellMore";
import { offerDateProblem, THAILAND } from "../../../../server/src/services/thailandScheme";
import { eligibility, mixPlaces, pickLimits, pickProblem, setsForPick, subtractSets } from "../../../../server/src/services/sellMoreEarnMore";

/**
 * Option 2, Buy More Get More, for a franchise: its sets available, where it
 * stands on each offer and exactly what it still needs, its invoices by month
 * and day, and its redeem requests. It uploads an invoice, the reader fills in
 * the sets, the store checks them and sends it; only what the admin approves
 * counts. When the admin approves a redeem request those sets are used, and the
 * rest stay and carry forward.
 */

const MAX_FILES = 10;
const MAX_MB = 10;
const istToday = () => new Date(Date.now() + 5.5 * 3600_000).toISOString().slice(0, 10);

/**
 * The invoice form: upload, the reader fills in the sets, check and send. The
 * admin uses it too, with its own fields on top (`extra`), its own
 * `submit` and button text; stores and distributors use the defaults.
 */
export function InvoiceForm({ open, schemeId, products, again, onClose, onDone, forStore, title, extra, extraReady = true, submit, sendLabel, onSent, thailand = false }: {
    open: boolean; schemeId: string; products: string[]; forStore?: { id: string; name: string }; again: { invoice_no: string; invoice_date: string } | null; onClose: () => void; onDone: () => Promise<unknown>;
    title?: string; extra?: ReactNode; extraReady?: boolean; submit?: (form: FormData) => Promise<string>; sendLabel?: string; onSent?: () => void;
    /** A Thailand scheme invoice: Sportz series and any other series sets, no reader. Only head office (its own `submit`) can use another date. */
    thailand?: boolean;
}) {
    const { toast } = useToast();
    const { t, tr } = useLanguage();
    const [files, setFiles] = useState<File[]>([]);
    const [invoiceNo, setInvoiceNo] = useState("");
    const [invoiceDate, setInvoiceDate] = useState("");
    const [sets, setSets] = useState<Sets>(noSets());
    const [check, setCheck] = useState<SetKind[]>([]);
    const [read, setRead] = useState<Sets | null>(null);
    const [reading, setReading] = useState<string | null>(null);
    const [note, setNote] = useState<"none" | "error" | "found" | null>(null);
    const [readError, setReadError] = useState<string | null>(null);
    const [missed, setMissed] = useState(0);
    const [sending, setSending] = useState(false);
    const [thai, setThai] = useState({ sportz: 0, any: 0 });

    /* Sending a rejected invoice again: its number and date are already known. */
    useEffect(() => {
        if (open && again) { setInvoiceNo(again.invoice_no); setInvoiceDate(again.invoice_date); }
    }, [open, again]);

    const reset = () => { setThai({ sportz: 0, any: 0 }); setFiles([]); setInvoiceNo(""); setInvoiceDate(""); setSets(noSets()); setCheck([]); setRead(null); setReading(null); setNote(null); setReadError(null); setMissed(0); };

    const readThem = async (list: File[]) => {
        if (thailand) return; // the sets of a Thailand invoice are entered by hand
        if (!list.length) { setSets(noSets()); setCheck([]); setRead(null); setNote(null); return; }
        setReading(tr("Reading the invoice…", "इनवॉइस पढ़ा जा रहा है…"));
        setNote(null); setReadError(null); setMissed(0);
        try {
            const r = readSets(await readInvoiceFiles(list), products);
            const total = SET_KINDS.reduce((n, k) => n + r.sets[k], 0);
            setSets(r.sets); setCheck(r.check); setRead(r.sets); setMissed(r.missed.length);
            setNote(total ? "found" : "none");
        } catch (e) {
            console.error("[Buy More] invoice reading failed:", e);
            setReadError(e instanceof Error ? e.message : String(e));
            setNote("error");
        } finally { setReading(null); }
    };

    const add = (picked: FileList | null) => {
        const good = Array.from(picked ?? []).filter(f => {
            if (f.size <= MAX_MB * 1024 * 1024) return true;
            toast({ title: tr(`${f.name} is over ${MAX_MB} MB`, `${f.name} ${MAX_MB} MB से बड़ी है`), variant: "destructive" });
            return false;
        });
        const next = [...files, ...good].slice(0, MAX_FILES);
        setFiles(next);
        readThem(next);
    };
    const remove = (i: number) => { const next = files.filter((_, j) => j !== i); setFiles(next); readThem(next); };

    const total = thailand ? thai.sportz + thai.any : SET_KINDS.reduce((n, k) => n + (sets[k] || 0), 0);
    /* Each scheme takes its own invoices: the offer date only in Thailand, every other date only in Buy More. */
    const wrongDate = !submit && invoiceDate && offerDateProblem(thailand ? "thailand" : "buy_more", invoiceDate)
        ? thailand ? tr("Only invoices dated 24 Nov 2026 can be added here.", "यहाँ सिर्फ़ 24 नवंबर 2026 की तारीख़ वाले इनवॉइस जोड़े जा सकते हैं।")
            : tr("An invoice dated 24 Nov 2026 is for the Thailand scheme, not Buy More. Head office adds those.", "24 नवंबर 2026 का इनवॉइस थाईलैंड स्कीम का है, Buy More का नहीं। उसे हेड ऑफ़िस जोड़ता है।")
        : null;
    const ready = files.length > 0 && invoiceNo.trim() && invoiceDate && !wrongDate && total > 0 && !reading && extraReady;

    const send = async () => {
        setSending(true);
        try {
            const form = new FormData();
            files.forEach(f => form.append("invoice", f));
            form.append("invoice_no", invoiceNo.trim());
            form.append("invoice_date", invoiceDate);
            if (thailand) form.append("thailand_sets", JSON.stringify(thai));
            else {
                form.append("sets", JSON.stringify(sets));
                if (read) form.append("read_sets", JSON.stringify(read));
            }
            if (submit) toast({ title: await submit(form) });
            else {
                if (forStore) form.append("store_id", forStore.id);
                await api.post(`/schemes/${forStore ? "distributor/" : ""}${schemeId}${thailand ? "/thailand" : ""}/invoices`, form, { headers: { "Content-Type": "multipart/form-data" } });
                toast({ title: tr("Invoice sent for approval", "इनवॉइस मंज़ूरी के लिए भेज दिया गया") });
            }
            reset();
            onSent?.();
            onClose();
            await onDone();
        } catch (e) {
            toast({ title: tr("Could not send the invoice", "इनवॉइस नहीं भेजा जा सका"), description: getErrorMessage(e, t("Try again")), variant: "destructive" });
        } finally { setSending(false); }
    };

    return (
        <Dialog open={open} onOpenChange={v => { if (!v && !sending) onClose(); }}>
            <DialogContent className="max-h-[90dvh] max-w-[calc(100%-1.5rem)] grid-cols-[minmax(0,1fr)] overflow-y-auto overflow-x-hidden rounded-2xl sm:max-w-lg">
                <DialogHeader>
                    <DialogTitle className="break-words pr-8 text-lg font-black leading-snug sm:text-xl">{title ?? (forStore ? `${tr("Add an invoice for", "इनवॉइस जोड़ें:")} ${forStore.name}` : tr("Add an invoice", "इनवॉइस जोड़ें"))}</DialogTitle>
                    <DialogDescription>{thailand ? tr("Upload it and fill in the sets on it.", "अपलोड करें और उसके सेट भरें।") : tr("Upload it and check the sets we read before you send it.", "अपलोड करें और भेजने से पहले पढ़े गए सेट जाँच लें।")}</DialogDescription>
                </DialogHeader>
                <div className="space-y-4">
                    {extra}
                    <div className="space-y-2">
                        <label className="flex min-h-24 cursor-pointer flex-col items-center justify-center gap-1.5 rounded-xl border-2 border-dashed border-slate-300 p-3 text-center text-sm font-medium text-slate-600 hover:border-orange-400 hover:bg-orange-50/40">
                            <Upload className="h-5 w-5 text-slate-400" />
                            {tr("Add the invoice: photo or PDF", "इनवॉइस जोड़ें: फ़ोटो या PDF")}
                            <span className="text-xs font-normal text-slate-500">{tr(`Up to ${MAX_FILES} files, ${MAX_MB} MB each`, `${MAX_FILES} फ़ाइल तक, हर एक ${MAX_MB} MB तक`)}</span>
                            <input type="file" multiple accept="image/*,application/pdf" className="sr-only" aria-label={tr("Invoice files", "इनवॉइस फ़ाइलें")}
                                onChange={e => { add(e.target.files); e.target.value = ""; }} />
                        </label>
                        {files.map((f, i) => (
                            <div key={`${f.name}-${i}`} className="flex items-center justify-between gap-2 rounded-lg bg-slate-50 px-3 py-2 text-sm text-slate-700">
                                <span className="flex min-w-0 items-center gap-2"><FileText className="h-4 w-4 shrink-0 text-slate-400" /><span className="truncate">{f.name}</span></span>
                                <button type="button" className="text-slate-400 hover:text-rose-600" aria-label={`${t("Remove")} ${f.name}`} onClick={() => remove(i)}><X className="h-4 w-4" /></button>
                            </div>
                        ))}
                        {reading && <p className="flex items-center gap-2 text-sm text-slate-600"><Loader2 className="h-4 w-4 animate-spin text-orange-500" />{reading}</p>}
                        {note === "found" && <p className="text-sm text-emerald-700">{tr("Read. Please check the sets below.", "पढ़ लिया गया। नीचे दिए सेट जाँच लें।")}</p>}
                        {(note === "found" || note === "none") && missed > 0 && <p className="text-sm text-amber-700">{tr(`${missed} line(s) on the invoice were not counted (not a warranty seat cover, or hard to read). Please compare the sets below with your invoice.`, `इनवॉइस की ${missed} लाइन गिनी नहीं गईं (वारंटी सीट कवर नहीं, या पढ़ने में मुश्किल)। कृपया नीचे के सेट अपने इनवॉइस से मिला लें।`)}</p>}
                        {note === "none" && <p className="text-sm text-amber-700">{tr("We couldn't find any sets on it. Please fill them in below.", "इसमें कोई सेट नहीं मिला। कृपया नीचे भरें।")}</p>}
                        {note === "error" && <p className="text-sm text-amber-700">{tr("We couldn't read this file. Please fill in the sets below.", "यह फ़ाइल पढ़ी नहीं जा सकी। कृपया नीचे सेट भरें।")}</p>}
                        {note === "error" && readError && <p className="break-words text-xs text-amber-800/80">Reader error: {readError}</p>}
                    </div>
                    <div className="grid grid-cols-1 gap-3 sm:grid-cols-2">
                        <label className="min-w-0 space-y-1"><span className="block text-sm font-semibold text-slate-800">{tr("Invoice number", "इनवॉइस नंबर")}</span>
                            <Input value={invoiceNo} onChange={e => setInvoiceNo(e.target.value)} maxLength={60} className="h-11 w-full min-w-0" /></label>
                        <label className="min-w-0 space-y-1"><span className="block text-sm font-semibold text-slate-800">{tr("Invoice date", "इनवॉइस की तारीख")}</span>
                            <Input type="date" value={invoiceDate} min={thailand && !submit ? THAILAND.invoice_date : "2026-11-01"} max={thailand && !submit ? THAILAND.invoice_date : istToday()} aria-invalid={Boolean(wrongDate)} onChange={e => setInvoiceDate(e.target.value)} className="h-11 w-full min-w-0 appearance-none" /></label>
                        {wrongDate && <p role="alert" className="text-sm font-semibold text-rose-700 sm:col-span-2">{wrongDate}</p>}
                    </div>
                    {thailand ? (
                        <div className="space-y-2">
                            <p className="text-sm font-semibold text-slate-800">{tr("Sets on this invoice", "इस इनवॉइस में सेट")}</p>
                            {([["sportz", tr("Sportz series", "Sportz सीरीज़")], ["any", tr("Any other series", "कोई और सीरीज़")]] as const).map(([k, l]) => (
                                <label key={k} className="flex items-center justify-between gap-3">
                                    <span className="min-w-0 flex-1 text-sm text-slate-700">{l}</span>
                                    <Input type="number" inputMode="numeric" min={0} max={2000} value={thai[k] || ""} placeholder="0"
                                        onChange={e => setThai(s => ({ ...s, [k]: Math.max(0, Math.min(2000, Math.floor(Number(e.target.value) || 0))) }))}
                                        className="h-10 w-20 shrink-0 text-right sm:w-24" aria-label={l} />
                                </label>
                            ))}
                            <p className="text-right text-sm font-bold text-slate-900">{tr("Total", "कुल")}: {total}</p>
                        </div>
                    ) : (
                    <div className="space-y-2">
                        <p className="text-sm font-semibold text-slate-800">{tr("Sets on this invoice", "इस इनवॉइस में सेट")}</p>
                        {SET_KINDS.map(k => (
                            <label key={k} className="flex items-center justify-between gap-3">
                                <span className="min-w-0 flex-1 text-sm text-slate-700">{k === "other" ? tr("Any other seat cover", "कोई अन्य सीट कवर") : SET_LABEL[k]}
                                    {check.includes(k) && <span className="ml-2 rounded bg-amber-100 px-1.5 py-0.5 text-xs font-semibold text-amber-800">{tr("Please check", "जाँच लें")}</span>}</span>
                                <Input type="number" inputMode="numeric" min={0} max={500} value={sets[k] || ""} placeholder="0"
                                    onChange={e => setSets(s => ({ ...s, [k]: Math.max(0, Math.min(500, Math.floor(Number(e.target.value) || 0))) }))}
                                    className="h-10 w-20 shrink-0 text-right sm:w-24" aria-label={SET_LABEL[k]} />
                            </label>
                        ))}
                        <p className="text-right text-sm font-bold text-slate-900">{tr("Total", "कुल")}: {total}</p>
                    </div>
                    )}
                </div>
                <DialogFooter className="gap-2 sm:gap-0">
                    <Button variant="outline" className="w-full sm:w-auto" disabled={sending} onClick={onClose}>{t("Cancel")}</Button>
                    <Button className="w-full bg-orange-500 font-bold hover:bg-orange-600 sm:w-auto" disabled={!ready || sending} onClick={send}>
                        {sending && <Loader2 className="mr-1.5 h-4 w-4 animate-spin" />}{sendLabel ?? tr("Send for approval", "मंज़ूरी के लिए भेजें")}
                    </Button>
                </DialogFooter>
            </DialogContent>
        </Dialog>
    );
}

/**
 * How many free sets of each offer, in one request: a + and − for each, held to
 * what the store's sets cover alongside the other offer, and what the choice
 * uses and leaves behind, worked out as the store changes it.
 */
function RedeemChooser({ available, pick, onChange }: { available: Sets; pick: OfferPick; onChange: (p: OfferPick) => void }) {
    const { tr } = useLanguage();
    const limits = pickLimits(available, pick);
    const used = setsForPick(available, pick);
    const left = subtractSets(available, used);
    const after = eligibility(left);
    const usedTotal = SET_KINDS.reduce((n, k) => n + used[k], 0);
    const stillFor = readyText(after);
    const row = (offer: Offer, title: string, each: string) => (
        <div className="flex items-center justify-between gap-3 rounded-2xl border border-slate-200 p-3">
            <div className="min-w-0">
                <p className="text-sm font-bold text-slate-900">{title}</p>
                <p className="text-xs text-slate-500">{each} · {tr(`up to ${limits[offer]}`, `अधिकतम ${limits[offer]}`)}</p>
            </div>
            <div className="flex shrink-0 items-center gap-2">
                <Button type="button" variant="outline" size="icon" className="h-9 w-9" disabled={pick[offer] <= 0} aria-label={tr(`One less of ${title}`, `${title} एक कम`)}
                    onClick={() => onChange({ ...pick, [offer]: pick[offer] - 1 })}><Minus className="h-4 w-4" /></Button>
                <span className="w-8 text-center text-xl font-black tabular-nums">{pick[offer]}</span>
                <Button type="button" variant="outline" size="icon" className="h-9 w-9" disabled={pick[offer] >= limits[offer]} aria-label={tr(`One more of ${title}`, `${title} एक और`)}
                    onClick={() => onChange({ ...pick, [offer]: pick[offer] + 1 })}><Plus className="h-4 w-4" /></Button>
            </div>
        </div>
    );
    return (
        <div className="space-y-3">
            {row("offer2", tr("Premium mix 7 + 1 free", "प्रीमियम मिक्स 7 + 1 मुफ़्त"), tr("Uses 7 sets, 1 FOC 2-row Amaze seat cover set", "7 सेट पर 1 FOC 2-रो Amaze सीट कवर सेट"))}
            {row("offer1", tr("Any 12 + 1 free", "कोई भी 12 + 1 मुफ़्त"), tr("Uses 12 sets, 1 FOC 2-row Amaze seat cover set", "12 सेट पर 1 FOC 2-रो Amaze सीट कवर सेट"))}
            <div className="grid grid-cols-3 gap-px overflow-hidden rounded-2xl border border-slate-200 bg-slate-200 text-center [&>div]:bg-white [&>div]:p-3">
                <div><p className="text-xs text-slate-500">{tr("You get", "आपको मिलेंगे")}</p><p className="text-2xl font-black tabular-nums text-emerald-700">{pick.offer1 + pick.offer2}</p><p className="text-xs text-slate-500">{tr("FOC 2-row Amaze seat cover sets", "FOC 2-रो Amaze सीट कवर सेट")}</p></div>
                <div><p className="text-xs text-slate-500">{tr("Uses", "इस्तेमाल")}</p><p className="text-2xl font-black tabular-nums text-slate-900">{usedTotal}</p><p className="text-xs text-slate-500">{tr("sets", "सेट")}</p></div>
                <div><p className="text-xs text-slate-500">{tr("Left after", "बाद में बचेंगे")}</p><p className="text-2xl font-black tabular-nums text-orange-700">{after.total}</p><p className="text-xs text-slate-500">{tr("sets", "सेट")}</p></div>
            </div>
            {after.total > 0 && <p className="text-sm text-slate-700"><span className="font-semibold">{tr("Left", "बचेंगे")}:</span> {setsText(left, tr("Any other", "कोई और"))}</p>}
            {stillFor && <p className="text-sm font-semibold text-emerald-700">{tr(`What is left still makes ${stillFor}`, `बचे सेट से अभी भी ${stillFor}`)}</p>}
        </div>
    );
}

/** How many free sets an offer is ready for now. */
function ReadyCount({ n }: { n: number }) {
    const { tr } = useLanguage();
    return <p className="text-xl font-bold text-emerald-700">{n === 1 ? tr("1 FOC set ready", "1 FOC सेट तैयार") : tr(`${n} FOC sets ready`, `${n} FOC सेट तैयार`)}</p>;
}

const setsText = (s: Sets, other: string) => SET_KINDS.filter(k => s[k]).map(k => `${k === "other" ? other : SET_LABEL[k]} × ${s[k]}`).join(", ");

/** Buy More Get More only: Thailand has its own page (`onOpenThailand`); its FOC sets are counted here, as given through Buy More. */
export function BuyMoreView({ schemeId, data, thailand, rules, reload, startAdd = false }: { schemeId: string; data: StoreBuyMore; thailand?: StoreThailand | null; canAddThailand?: boolean; rules: ReactNode; reload: () => Promise<unknown>; onOpenThailand?: () => void; startAdd?: boolean }) {
    const { toast } = useToast();
    const { t, tr, locale } = useLanguage();
    const [tab, setTab] = useState("overview");
    const [part, setPart] = useState<"invoices" | "activity">("invoices");
    /* Opened from the list's "Add invoice": the form opens straight away. */
    const [adding, setAdding] = useState(startAdd);
    /* The free sets of each offer the store is choosing; null while the chooser is closed. */
    const [redeeming, setRedeeming] = useState<OfferPick | null>(null);
    const [sending, setSending] = useState(false);
    const [show, setShow] = useState<"all" | "invoice" | "reward">("all");
    const [month, setMonth] = useState("all");
    const [again, setAgain] = useState<{ invoice_no: string; invoice_date: string } | null>(null);
    const e = data.eligibility;
    const redeemingCount = redeeming ? redeeming.offer1 + redeeming.offer2 : 0;
    const redeemingProblem = redeeming ? pickProblem(data.available, redeeming) : null;
    const open = data.claims.some(c => c.status === "requested");
    const usedTotal = SET_KINDS.reduce((n, k) => n + data.used[k], 0);
    const approvedTotal = SET_KINDS.reduce((n, k) => n + data.approved[k], 0);

    const activity = useMemo(() => buildActivity(data.invoices, data.claims), [data.invoices, data.claims]);
    const monthOf = (at: string) => new Date(new Date(at).getTime() + 5.5 * 3600_000).toISOString().slice(0, 7);
    const monthName = (key: string) => new Date(`${key}-01T00:00:00Z`).toLocaleDateString(locale, { month: "long", year: "numeric", timeZone: "UTC" });
    const monthsSeen = useMemo(() => [...new Set(activity.map(a => monthOf(a.at)))], [activity]);
    const shown = activity.filter(a => (show === "all" || a.kind === show) && (month === "all" || monthOf(a.at) === month));
    const groups = useMemo(() => {
        const out = new Map<string, ActivityRow[]>();
        for (const a of shown) out.set(monthOf(a.at), [...(out.get(monthOf(a.at)) ?? []), a]);
        return [...out.entries()];
        // eslint-disable-next-line react-hooks/exhaustive-deps
    }, [activity, show, month]);

    const missing = e.offer2.filter(r => r.more).map(r => `${r.more} ${SET_LABEL[r.kind]}`).join(", ");
    const closest = closestReward(e, tr);
    const titleOf = (a: ActivityRow) => (a.kind === "invoice" ? `${tr("Invoice", "इनवॉइस")} ${a.title}` : a.title);
    const statusOf = (a: ActivityRow) => (a.status === "Approved" ? tr("Approved", "मंज़ूर") : a.status === "Rejected" ? tr("Rejected", "अस्वीकृत") : a.status === "Waiting" ? tr("Waiting for approval", "मंज़ूरी बाकी") : a.status === "Requested" ? tr("Requested", "रिक्वेस्ट की गई") : tr("Reward approved", "रिवॉर्ड मंज़ूर"));

    const redeem = async () => {
        setSending(true);
        try {
            await api.post(`/schemes/${schemeId}/claims`, { offer1: redeeming?.offer1 ?? 0, offer2: redeeming?.offer2 ?? 0 });
            setRedeeming(null);
            toast({ title: tr("Request sent", "रिक्वेस्ट भेज दी गई") });
            await reload();
        } catch (err) {
            toast({ title: tr("Could not send your request", "रिक्वेस्ट नहीं भेजी जा सकी"), description: getErrorMessage(err, t("Try again")), variant: "destructive" });
        } finally { setSending(false); }
    };

    const ready = e.split;
    const asked = data.claims.filter(c => c.status === "requested").reduce((n, c) => n + pickOf(c).offer1 + pickOf(c).offer2, 0);
    const carried = SET_KINDS.reduce((n, k) => n + ready.carry[k], 0);
    const addButton = (look: string) => <Button className={cn("h-11 px-5 font-semibold", look)} onClick={() => { setAgain(null); setAdding(true); }}><Plus className="mr-1.5 h-4 w-4" />{tr("Add a Buy More invoice", "Buy More इनवॉइस जोड़ें")}</Button>;
    /* The chooser opens at the most free sets the store's sets make; there it can change how many of each. */
    const redeemButton = <Button className="h-10 bg-orange-500 px-5 font-semibold hover:bg-orange-600" onClick={() => setRedeeming({ offer1: ready.twelve, offer2: ready.mixes })}><Gift className="mr-1.5 h-4 w-4" />{tr("Redeem FOC sets", "FOC सेट रिडीम करें")}</Button>;

    return (
        <>
            <Tabs value={tab} onValueChange={setTab}>
                <SchemeTabs tabs={[
                    { id: "overview", label: tr("Overview", "सारांश") },
                    { id: "buy", label: "Buy More", dot: ready.free > 0 && !open },
                    { id: "invoices", label: tr("Invoices", "इनवॉइस"), count: data.invoices.length },
                    { id: "rules", label: tr("Rules", "नियम") },
                ]} />

                <TabsContent value="overview" className="mt-5 space-y-4">
                    <FocTotal hero buyMore={data} thailand={thailand} action={addButton("bg-white text-slate-900 hover:bg-slate-100")} />
                    <div className="grid gap-4">
                        <Card className="flex flex-col gap-3">
                            <div className="flex flex-wrap items-center justify-between gap-2">
                                <h2 className="flex items-center gap-2 text-base font-bold text-slate-900"><ShoppingCart className="h-5 w-5 text-orange-600" />Buy More Get More</h2>
                                {open && <StatusPill status="wait">{tr("With head office", "हेड ऑफिस के पास")}</StatusPill>}
                            </div>
                            {ready.free > 0 ? (
                                <div>{open ? <p className="text-xl font-bold text-amber-700">{asked === 1 ? tr("1 FOC set requested", "1 FOC सेट की रिक्वेस्ट") : tr(`${asked} FOC sets requested`, `${asked} FOC सेट की रिक्वेस्ट`)}</p> : <ReadyCount n={ready.free} />}{open && <p className="mt-0.5 text-sm text-slate-600">{data.claims.filter(c => c.status === "requested").map(c => pickShort(pickOf(c))).join(" · ")}</p>}</div>
                            ) : (
                                <>
                                    <div><p className="text-sm text-slate-600">{tr("For the next FOC set", "अगले FOC सेट के लिए")}</p><p className="text-lg font-bold text-slate-900">{closest?.text}</p></div>
                                    <ProgressRow label={tr("Any 12 + 1", "कोई भी 12 + 1")} have={carried} need={12} />
                                </>
                            )}
                            <CountedLines e={e} waiting={data.waiting_sets} />
                            <div className="mt-auto flex flex-wrap gap-2 pt-1">
                                {ready.free > 0 && !open && redeemButton}
                                <Button variant="outline" className="h-10" onClick={() => setTab("buy")}>{tr("See details", "पूरी जानकारी")}</Button>
                            </div>
                        </Card>
                    </div>
                    {activity.length > 0 && (
                        <Card title={tr("Latest activity", "हाल की गतिविधि")} action={<button type="button" className="text-sm font-semibold text-orange-700 hover:underline" onClick={() => { setPart("activity"); setTab("invoices"); }}>{tr("See all", "सभी देखें")}</button>}>
                            <ul className="-my-2 divide-y divide-slate-100">
                                {activity.slice(0, 3).map(a => (
                                    <li key={a.id} className="flex flex-wrap items-center justify-between gap-2 py-2.5 text-sm">
                                        <span className="min-w-0"><span className="font-semibold text-slate-900">{titleOf(a)}</span> <span className="text-slate-600">· {stampDay(a.at, locale)}</span></span>
                                        <StatusPill status={a.state === "good" ? "good" : a.state === "bad" ? "bad" : "wait"}>{statusOf(a)}</StatusPill>
                                    </li>
                                ))}
                            </ul>
                        </Card>
                    )}
                </TabsContent>

                <TabsContent value="buy" className="mt-5 space-y-4">
                    <Card>
                        <div className="mb-4 flex flex-wrap items-start justify-between gap-3">
                            <div>
                                <h2 className="text-sm font-medium text-slate-600">{tr("Sets available", "उपलब्ध सेट")}</h2>
                                <p className="text-4xl font-bold leading-tight tabular-nums text-slate-900">{e.total}</p>
                            </div>
                            {addButton("bg-slate-900 text-white hover:bg-slate-800")}
                        </div>
                        <SeriesBar sets={data.available} />
                        <dl className="mt-4 grid grid-cols-3 gap-3 border-t border-slate-100 pt-3 text-sm">
                            {([[tr("Approved so far", "अब तक मंज़ूर"), approvedTotal], [tr("Used for rewards", "रिवॉर्ड में इस्तेमाल"), usedTotal], [tr("Waiting for approval", "मंज़ूरी बाकी"), data.waiting_sets]] as const).map(([k, v]) => (
                                <div key={k}><dt className="text-xs text-slate-600">{k}</dt><dd className="text-lg font-bold tabular-nums text-slate-900">{v}</dd></div>
                            ))}
                        </dl>
                    </Card>

                    {ready.free > 0 && (
                        <section className="flex flex-col gap-4 rounded-2xl border border-emerald-300 bg-emerald-50 p-4 sm:flex-row sm:items-center sm:justify-between sm:p-5">
                            <div>
                                <ReadyCount n={ready.free} />
                                <p className="text-sm font-medium text-slate-800">{readyText(e)}</p>
                                {carried > 0 && <p className="mt-1 text-sm text-slate-600">{tr("Carried forward", "आगे जुड़ेंगे")}: {setsText(ready.carry, tr("Any other", "कोई और"))}</p>}
                            </div>
                            {open ? <StatusPill status="wait">{tr("Your request is with head office", "आपकी रिक्वेस्ट हेड ऑफिस के पास है")}</StatusPill> : redeemButton}
                        </section>
                    )}

                    <HowCounted available={data.available} e={e} />
                </TabsContent>


                <TabsContent value="invoices" className="mt-5 space-y-4">
                    <div className="flex flex-wrap items-center justify-between gap-3">
                        <div className="flex rounded-lg bg-slate-100 p-1 text-sm font-semibold" role="group" aria-label={tr("Show", "दिखाएँ")}>
                            {([["invoices", tr("My invoices", "मेरे इनवॉइस")], ["activity", tr("Activity", "गतिविधि")]] as const).map(([v, text]) => (
                                <button key={v} type="button" aria-pressed={part === v} onClick={() => setPart(v)} className={cn("h-9 rounded-md px-3", part === v ? "bg-white text-slate-900 shadow-sm" : "text-slate-600 hover:text-slate-900")}>{text}</button>
                            ))}
                        </div>
                        {addButton("bg-orange-500 text-white hover:bg-orange-600")}
                    </div>
                    {part === "invoices"
                        ? <BuyMoreInvoices invoices={data.invoices} onSendAgain={i => { setAgain({ invoice_no: i.invoice_no, invoice_date: i.invoice_date }); setAdding(true); }} />
                        : <Card><div className="space-y-3">
                    <div className="flex flex-wrap items-center gap-2 text-xs font-semibold">
                        <div className="flex rounded-lg border border-slate-200 bg-slate-50 p-0.5">
                            {([["all", tr("All", "सभी")], ["invoice", tr("Invoices", "इनवॉइस")], ["reward", tr("Rewards", "रिवॉर्ड")]] as const).map(([v, text]) => (
                                <button key={v} type="button" onClick={() => setShow(v)} aria-pressed={show === v} className={cn("rounded-md px-2.5 py-1", show === v ? "bg-white text-slate-900 shadow-sm" : "text-slate-500")}>{text}</button>
                            ))}
                        </div>
                        <select value={month} onChange={ev => setMonth(ev.target.value)} aria-label={tr("Month", "महीना")} className="h-8 rounded-lg border border-slate-200 bg-white px-2">
                            <option value="all">{tr("All months", "सभी महीने")}</option>
                            {monthsSeen.map(m => <option key={m} value={m}>{monthName(m)}</option>)}
                        </select>
                    </div>
                {groups.length ? groups.map(([key, rows]) => (
                    <div key={key} className="space-y-1">
                        <p className="rounded-lg bg-slate-50 px-3 py-2 text-sm font-bold text-slate-800">{monthName(key)}</p>
                        <ul className="divide-y divide-slate-100">
                            {rows.map(a => (
                                <li key={a.id} className="space-y-1 py-3 text-sm">
                                    <div className="flex flex-wrap items-center justify-between gap-2">
                                        <span className="font-semibold text-slate-900">{stampDay(a.at, locale)} · {titleOf(a)}</span>
                                        <span className={cn("inline-flex items-center gap-1 rounded-full px-2.5 py-0.5 text-xs font-bold", a.state === "good" ? "bg-emerald-100 text-emerald-800" : a.state === "bad" ? "bg-rose-100 text-rose-800" : "bg-amber-100 text-amber-800")}>
                                            {a.state === "good" ? <CheckCircle2 className="h-3.5 w-3.5" /> : a.state === "bad" ? <XCircle className="h-3.5 w-3.5" /> : <Clock className="h-3.5 w-3.5" />}
                                            {statusOf(a)}
                                        </span>
                                    </div>
                                    {a.sets && <p className="text-slate-600">{a.kind === "invoice" ? "+ " : "− "}{setsText(a.sets, tr("Other", "अन्य"))}{a.balance !== null ? ` · ${tr("balance", "बैलेंस")} ${a.balance}` : ""}</p>}
                                    {a.note && <RejectionNote note={a.note} className={a.state === "bad" ? "text-rose-700" : "text-slate-600"} />}
                                    {a.invoice && (
                                        <p className="flex flex-wrap items-center gap-x-3 gap-y-1 text-xs">
                                            {a.invoice.files.map(f => <a key={f.url} href={f.url} target="_blank" rel="noreferrer" className="font-medium text-orange-700 underline">{f.name}</a>)}
                                            {a.invoice.status === "rejected" && (
                                                <Button size="sm" variant="outline" className="h-7 text-xs" onClick={() => { setAgain({ invoice_no: a.invoice!.invoice_no, invoice_date: a.invoice!.invoice_date }); setAdding(true); }}>{tr("Send again", "फिर से भेजें")}</Button>
                                            )}
                                        </p>
                                    )}
                                </li>
                            ))}
                        </ul>
                    </div>
                )) : <p className="text-sm text-slate-500">{activity.length ? tr("Nothing matches this filter.", "इस फ़िल्टर में कुछ नहीं।") : tr("No invoices yet. Add your first one above.", "अभी कोई इनवॉइस नहीं। ऊपर से पहला जोड़ें।")}</p>}
                        </div></Card>}
                </TabsContent>

                <TabsContent value="rules" className="mt-5">{rules}</TabsContent>
            </Tabs>

            <InvoiceForm open={adding} schemeId={schemeId} products={data.products} again={again} title={tr("Add a Buy More invoice", "Buy More इनवॉइस जोड़ें")} onClose={() => setAdding(false)} onDone={reload} />

            <Dialog open={redeeming !== null} onOpenChange={v => { if (!v && !sending) setRedeeming(null); }}>
                <DialogContent className="max-h-[90dvh] max-w-[calc(100%-2rem)] overflow-y-auto rounded-2xl sm:max-w-md">
                    <DialogHeader>
                        <DialogTitle className="text-xl font-black">{tr("Redeem Buy More FOC sets", "Buy More के FOC सेट रिडीम करें")}</DialogTitle>
                        <DialogDescription>{tr("Choose how many of each offer. When head office approves, these sets are used and the rest carry forward.", "हर ऑफ़र से कितने चाहिए, चुनें। हेड ऑफिस की मंज़ूरी पर ये सेट इस्तेमाल हो जाएँगे और बाकी आगे जुड़ेंगे।")}</DialogDescription>
                    </DialogHeader>
                    {redeeming && <RedeemChooser available={data.available} pick={redeeming} onChange={setRedeeming} />}
                    <FocTotal buyMore={data} thailand={thailand} />
                    <DialogFooter className="gap-2">
                        <Button variant="outline" disabled={sending} onClick={() => setRedeeming(null)}>{t("Cancel")}</Button>
                        <Button className="bg-orange-500 font-bold hover:bg-orange-600" disabled={sending || Boolean(redeemingProblem)} onClick={redeem}>
                            {sending && <Loader2 className="mr-1.5 h-4 w-4 animate-spin" />}{redeemingCount > 1 ? tr(`Ask for ${redeemingCount} FOC sets`, `${redeemingCount} FOC सेट माँगें`) : tr("Send request", "रिक्वेस्ट भेजें")}
                        </Button>
                    </DialogFooter>
                </DialogContent>
            </Dialog>
        </>
    );
}

/* ---- How the sets are counted (16 Dec 2026): the store sees each step, not only the result. ---- */

const KIND_TONE: Record<string, string> = { velora: "bg-sky-500", doble: "bg-violet-500", signature: "bg-amber-500", emporio: "bg-rose-500" };

/** The overview's short version: where the free sets come from and where the store's sets went. */
function CountedLines({ e, waiting }: { e: StoreBuyMore["eligibility"]; waiting: number }) {
    const { tr } = useLanguage();
    const s = e.split;
    const towards = s.left - s.twelve * 12;
    const rows: [string, string][] = [
        [tr("Sets available", "उपलब्ध सेट"), `${e.total}`],
        ...(s.mixes ? [[tr("Used in premium mix 7 + 1", "प्रीमियम मिक्स 7 + 1 में लगे"), `${s.mixes * 7} → ${s.mixes} FOC`] as [string, string]] : []),
        ...(s.twelve ? [[tr("Used in any 12 + 1", "कोई भी 12 + 1 में लगे"), `${s.twelve * 12} → ${s.twelve} FOC`] as [string, string]] : []),
        [tr("Towards the next 12 + 1", "अगले 12 + 1 की ओर"), `${towards} / 12`],
        ...(waiting ? [[tr("Waiting for approval", "मंज़ूरी बाकी"), `${waiting}`] as [string, string]] : []),
    ];
    return (
        <dl className="divide-y divide-slate-100 rounded-xl border border-slate-200 text-sm">
            {rows.map(([k, v]) => <div key={k} className="flex items-center justify-between gap-3 px-3 py-2"><dt className="text-slate-600">{k}</dt><dd className="font-bold tabular-nums text-slate-900">{v}</dd></div>)}
        </dl>
    );
}

/** The Buy More tab: step 1 the premium mix, place by place; step 2 any 12 from what is left; then what the store gets. */
export function HowCounted({ available, e }: { available: StoreBuyMore["available"]; e: StoreBuyMore["eligibility"] }) {
    const { tr } = useLanguage();
    const s = e.split;
    const mixes = s.mixes;
    const places = mixPlaces(available, Math.max(1, mixes));
    const towards = s.left - s.twelve * 12;
    const slot = (kind: string | null, key: string) => kind
        ? <span key={key} className={cn("flex h-7 w-7 items-center justify-center rounded-md text-[11px] font-bold text-white", KIND_TONE[kind])}>{SET_LABEL[kind as keyof typeof SET_LABEL][0]}</span>
        : <span key={key} className="h-7 w-7 rounded-md border-2 border-dashed border-slate-300" />;
    return (
        <Card className="space-y-5">
            <h2 className="text-base font-bold text-slate-900">{tr("How your sets are counted", "आपके सेट कैसे गिने जाते हैं")}</h2>

            <section className="space-y-3 rounded-xl border border-slate-200 p-4">
                <div className="flex flex-wrap items-start justify-between gap-2">
                    <div>
                        <p className="text-xs font-bold uppercase tracking-wide text-orange-600">{tr("Step 1", "पहला कदम")}</p>
                        <h3 className="text-base font-bold text-slate-900">{tr("Premium mix 7 + 1", "प्रीमियम मिक्स 7 + 1")}</h3>
                        <p className="text-sm text-slate-600">{tr("4 Velora + 1 Doble + 1 Signature + 1 Emporio = 1 FOC set. A costlier set can take a cheaper place.", "4 Velora + 1 Doble + 1 Signature + 1 Emporio = 1 FOC सेट। महँगा सेट सस्ते की जगह ले सकता है।")}</p>
                    </div>
                    {mixes > 0
                        ? <span className="rounded-full bg-emerald-100 px-3 py-1 text-sm font-bold text-emerald-800">{tr(`${mixes} mix${mixes > 1 ? "es" : ""} → ${mixes} FOC`, `${mixes} मिक्स → ${mixes} FOC`)}</span>
                        : <span className="rounded-full bg-slate-100 px-3 py-1 text-sm font-semibold text-slate-700">{tr("Not complete yet", "अभी पूरा नहीं")}</span>}
                </div>
                <ul className="space-y-2.5">
                    {places.map(p => {
                        const filled = p.by.reduce((n, b) => n + b.count, 0);
                        const kinds = p.by.flatMap(b => Array.from({ length: b.count }, () => b.kind as string));
                        const others = p.by.filter(b => b.kind !== p.place);
                        return (
                            <li key={p.place} className="flex flex-wrap items-center gap-x-3 gap-y-1.5">
                                <span className="w-24 shrink-0 text-sm font-semibold text-slate-800">{SET_LABEL[p.place]}</span>
                                <span className="flex flex-wrap gap-1">{p.need <= 16 ? Array.from({ length: p.need }, (_, i) => slot(kinds[i] ?? null, `${p.place}${i}`)) : <span className="text-sm text-slate-700">{filled} / {p.need}</span>}</span>
                                <span className={cn("ml-auto text-sm font-bold tabular-nums", filled >= p.need ? "text-emerald-700" : "text-orange-700")}>
                                    {filled >= p.need ? `${filled} / ${p.need}` : tr(`${p.need - filled} more`, `${p.need - filled} और`)}
                                </span>
                                {others.length > 0 && <p className="w-full pl-[108px] text-xs text-slate-500">{others.map(b => tr(`${b.count} ${SET_LABEL[b.kind]} counted here`, `${b.count} ${SET_LABEL[b.kind]} यहाँ गिने गए`)).join(" · ")}</p>}
                            </li>
                        );
                    })}
                </ul>
                {available.other > 0 && <p className="text-xs text-slate-500">{tr(`${available.other} "Any other" sets don't fit the mix; they count in step 2.`, `${available.other} "कोई और" सेट मिक्स में नहीं गिने जाते; वे दूसरे कदम में गिने जाते हैं।`)}</p>}
            </section>

            <section className="space-y-3 rounded-xl border border-slate-200 p-4">
                <div className="flex flex-wrap items-start justify-between gap-2">
                    <div>
                        <p className="text-xs font-bold uppercase tracking-wide text-orange-600">{tr("Step 2", "दूसरा कदम")}</p>
                        <h3 className="text-base font-bold text-slate-900">{tr("Any 12 + 1, from the sets left", "कोई भी 12 + 1, बचे सेट से")}</h3>
                        <p className="text-sm text-slate-600">{tr(`Sets left after step 1: ${s.left}. Every 12 of any series = 1 FOC set.`, `पहले कदम के बाद बचे सेट: ${s.left}। हर 12 सेट = 1 FOC सेट।`)}</p>
                    </div>
                    {s.twelve > 0 && <span className="rounded-full bg-emerald-100 px-3 py-1 text-sm font-bold text-emerald-800">{`${s.twelve * 12} → ${s.twelve} FOC`}</span>}
                </div>
                <ProgressRow label={tr("Towards the next 12 + 1", "अगले 12 + 1 की ओर")} have={towards} need={12} />
                <p className="text-sm font-semibold text-orange-700">{tr(`${12 - towards} more sets for the next FOC set`, `अगले FOC सेट के लिए ${12 - towards} सेट और`)}</p>
            </section>

            <section className="flex flex-wrap items-center justify-between gap-2 rounded-xl bg-slate-900 px-4 py-3 text-white">
                <p className="text-sm text-slate-300">{tr("FOC sets ready now", "अभी तैयार FOC सेट")}</p>
                <p className="text-lg font-bold tabular-nums">{s.free}{(s.mixes && s.twelve) ? <span className="ml-2 text-sm font-medium text-slate-300">({s.mixes} + {s.twelve})</span> : null}</p>
            </section>
        </Card>
    );
}
