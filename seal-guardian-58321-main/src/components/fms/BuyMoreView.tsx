import { useEffect, useMemo, useState, type ReactNode } from "react";
import { CheckCircle2, Clock, FileText, Gift, Loader2, Minus, Plus, Upload, X, XCircle } from "lucide-react";
import api, { getErrorMessage } from "@/lib/api";
import { useToast } from "@/hooks/use-toast";
import { Button } from "@/components/ui/button";
import { Input } from "@/components/ui/input";
import { RejectionNote } from "./RejectionNote";
import { BuyMoreInvoices } from "./BuyMoreInvoices";
import { Dialog, DialogContent, DialogDescription, DialogFooter, DialogHeader, DialogTitle } from "@/components/ui/dialog";
import { useLanguage } from "@/contexts/LanguageContext";
import { cn } from "@/lib/utils";
import { readInvoiceFiles } from "@/lib/invoiceOcr";
import { noSets, readSets, SET_KINDS, type SetKind, type Sets } from "@/lib/buyMoreReader";
import { buildActivity, shortDay, stampDay, SET_LABEL, type ActivityRow, type Offer, type OfferPick, type StoreBuyMore } from "@/lib/sellMore";
import { eligibility, pickLimits, pickProblem, setsForPick, subtractSets } from "../../../../server/src/services/sellMoreEarnMore";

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
    /** A Thailand scheme invoice (head office): Sportz series and any other series sets, no reader. */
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
        if (thailand) return; // head office counts a Thailand invoice itself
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
    const ready = files.length > 0 && invoiceNo.trim() && invoiceDate && total > 0 && !reading && extraReady;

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
                await api.post(forStore ? `/schemes/distributor/${schemeId}/invoices` : `/schemes/${schemeId}/invoices`, form, { headers: { "Content-Type": "multipart/form-data" } });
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
                    <DialogDescription>{tr("Upload it and check the sets we read before you send it.", "अपलोड करें और भेजने से पहले पढ़े गए सेट जाँच लें।")}</DialogDescription>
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
                            <Input type="date" value={invoiceDate} min="2026-11-01" max={istToday()} onChange={e => setInvoiceDate(e.target.value)} className="h-11 w-full min-w-0 appearance-none" /></label>
                    </div>
                    {thailand ? (
                        <div className="space-y-2">
                            <p className="text-sm font-semibold text-slate-800">Sets on this invoice</p>
                            {([["sportz", "Sportz series"], ["any", "Any other series"]] as const).map(([k, l]) => (
                                <label key={k} className="flex items-center justify-between gap-3">
                                    <span className="min-w-0 flex-1 text-sm text-slate-700">{l}</span>
                                    <Input type="number" inputMode="numeric" min={0} max={2000} value={thai[k] || ""} placeholder="0"
                                        onChange={e => setThai(s => ({ ...s, [k]: Math.max(0, Math.min(2000, Math.floor(Number(e.target.value) || 0))) }))}
                                        className="h-10 w-20 shrink-0 text-right sm:w-24" aria-label={l} />
                                </label>
                            ))}
                            <p className="text-right text-sm font-bold text-slate-900">Total: {total}</p>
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
    const stillFor = [after.offer1.count && `${tr("Offer 1", "ऑफ़र 1")} × ${after.offer1.count}`, after.offer2_count && `${tr("Offer 2", "ऑफ़र 2")} × ${after.offer2_count}`].filter(Boolean).join(tr(" or ", " या "));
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
            {row("offer1", tr("Offer 1: Any 12 + 1 free", "ऑफ़र 1: कोई भी 12 + 1 मुफ़्त"), tr("12 sets each", "हर एक में 12 सेट"))}
            {row("offer2", tr("Offer 2: Premium mix 7 + 1 free", "ऑफ़र 2: प्रीमियम मिक्स 7 + 1 मुफ़्त"), tr("4 Velora, 1 Doble, 1 Signature, 1 Emporio each", "हर एक में 4 Velora, 1 Doble, 1 Signature, 1 Emporio"))}
            <div className="grid grid-cols-3 gap-px overflow-hidden rounded-2xl border border-slate-200 bg-slate-200 text-center [&>div]:bg-white [&>div]:p-3">
                <div><p className="text-xs text-slate-500">{tr("You get", "आपको मिलेंगे")}</p><p className="text-2xl font-black tabular-nums text-emerald-700">{pick.offer1 + pick.offer2}</p><p className="text-xs text-slate-500">{tr("free sets", "मुफ़्त सेट")}</p></div>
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
    return <p className="text-2xl font-black text-emerald-700">{n === 1 ? tr("1 free set ready", "1 मुफ़्त सेट तैयार") : tr(`${n} free sets ready`, `${n} मुफ़्त सेट तैयार`)}</p>;
}

function Progress({ have, need }: { have: number; need: number }) {
    return (
        <div className="h-2.5 overflow-hidden rounded-full bg-slate-100">
            <div className={cn("h-full rounded-full transition-all", have >= need ? "bg-emerald-500" : "bg-orange-500")} style={{ width: `${Math.min(100, (have / need) * 100)}%` }} />
        </div>
    );
}

const setsText = (s: Sets, other: string) => SET_KINDS.filter(k => s[k]).map(k => `${k === "other" ? other : SET_LABEL[k]} × ${s[k]}`).join(", ");

export function BuyMoreView({ schemeId, data, reload }: { schemeId: string; data: StoreBuyMore; reload: () => Promise<unknown> }) {
    const { toast } = useToast();
    const { t, tr, locale } = useLanguage();
    const [adding, setAdding] = useState(false);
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

    /* The closest reward: whichever offer needs fewer sets. */
    const need2 = e.offer2.reduce((n, r) => n + r.more, 0);
    const closest = e.offer1.ready || e.offer2_ready ? null : e.offer1.more <= need2
        ? tr(`Closest reward: ${e.offer1.more} more sets of any kind gets you a free 2-row Amaze.`, `सबसे नज़दीकी रिवॉर्ड: किसी भी तरह के ${e.offer1.more} सेट और, तो 2-रो Amaze मुफ़्त।`)
        : tr(`Closest reward: ${e.offer2.filter(r => r.more).map(r => `${r.more} ${SET_LABEL[r.kind]}`).join(", ")} gets you a free 2-row Amaze.`, `सबसे नज़दीकी रिवॉर्ड: ${e.offer2.filter(r => r.more).map(r => `${r.more} ${SET_LABEL[r.kind]}`).join(", ")} और, तो 2-रो Amaze मुफ़्त।`);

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

    /*
     * Opens the chooser at every free set this offer makes; there the store can
     * change the number and add the other offer, in one request.
     */
    const redeemButton = (offer: Offer, count: number) => count > 0 && (
        open
            ? <p className="flex items-center gap-1.5 text-sm font-semibold text-amber-700"><Clock className="h-4 w-4" />{tr("Your request is with head office", "आपकी रिक्वेस्ट हेड ऑफिस के पास है")}</p>
            : <Button className="h-11 w-full bg-orange-500 font-bold hover:bg-orange-600" onClick={() => setRedeeming({ offer1: 0, offer2: 0, [offer]: count })}><Gift className="mr-2 h-4 w-4" />{tr("Redeem free sets", "मुफ़्त सेट रिडीम करें")}</Button>
    );

    return (
        <>
            <section className="flex flex-col gap-5 rounded-3xl bg-slate-900 p-6 text-white sm:flex-row sm:items-center sm:justify-between sm:p-8">
                <div>
                    <p className="text-sm font-semibold text-slate-300">{tr("Sets available", "उपलब्ध सेट")}</p>
                    <p className="mt-1 text-6xl font-black leading-none tabular-nums text-orange-300">{e.total}</p>
                    <p className="mt-2 text-sm text-slate-300">
                        {data.rewards} {data.rewards === 1 ? tr("free set", "मुफ़्त सेट") : tr("free sets", "मुफ़्त सेट")}{data.waiting_sets ? ` · ${data.waiting_sets} ${tr("sets waiting for approval", "सेट मंज़ूरी बाकी")}` : ""}
                    </p>
                </div>
                <Button className="h-12 bg-orange-500 px-6 text-base font-bold hover:bg-orange-600" onClick={() => { setAgain(null); setAdding(true); }}><Plus className="mr-2 h-5 w-5" />{tr("Add an invoice", "इनवॉइस जोड़ें")}</Button>
            </section>

            <div className="grid grid-cols-3 gap-px overflow-hidden rounded-2xl border border-slate-200 bg-slate-200 [&>div]:bg-white [&>div]:p-3 sm:[&>div]:p-4">
                <div><p className="text-xs text-slate-500">{tr("Approved so far", "अब तक मंज़ूर")}</p><p className="text-2xl font-black tabular-nums text-slate-900">{approvedTotal}</p></div>
                <div><p className="text-xs text-slate-500">{tr("Used for rewards", "रिवॉर्ड में इस्तेमाल")}</p><p className="text-2xl font-black tabular-nums text-slate-900">{usedTotal}</p></div>
                <div><p className="text-xs text-slate-500">{tr("Available, carried forward", "उपलब्ध, आगे जुड़े")}</p><p className="text-2xl font-black tabular-nums text-orange-700">{e.total}</p></div>
            </div>

            {closest && <p className="rounded-2xl bg-amber-50 px-4 py-3 text-sm font-semibold text-amber-900">{closest}</p>}

            <div className="grid gap-4 md:grid-cols-2">
                <section className="flex flex-col gap-3 rounded-3xl border border-slate-200 bg-white p-5">
                    <div>
                        <p className="text-xs font-extrabold uppercase tracking-[0.12em] text-blue-700">{tr("Offer 1", "ऑफ़र 1")}</p>
                        <h2 className="text-lg font-black text-slate-900">{tr("Any 12 + 1 free", "कोई भी 12 + 1 मुफ़्त")}</h2>
                        <p className="text-sm text-slate-600">{tr("Buy any 12 seat cover sets, get 1 set of 2-row Amaze free.", "कोई भी 12 सीट कवर सेट खरीदें, 1 सेट 2-रो Amaze मुफ़्त।")}</p>
                    </div>
                    {e.offer1.count > 0 && <ReadyCount n={e.offer1.count} />}
                    <p className="text-sm font-semibold text-slate-900">
                        {e.offer1.count > 0 ? tr(`${e.offer1.next_have} / 12 sets towards the next`, `अगले के लिए ${e.offer1.next_have} / 12 सेट`) : `${e.offer1.have} / 12 ${tr("sets", "सेट")}`}
                    </p>
                    <Progress have={e.offer1.count > 0 ? e.offer1.next_have : e.offer1.have} need={12} />
                    {e.offer1.count === 0 && <p className="text-sm font-bold text-orange-700">{tr(`${e.offer1.more} more sets needed`, `${e.offer1.more} सेट और चाहिए`)}</p>}
                    <div className="mt-auto">{redeemButton("offer1", e.offer1.count)}</div>
                </section>

                <section className="flex flex-col gap-3 rounded-3xl border border-slate-200 bg-white p-5">
                    <div>
                        <p className="text-xs font-extrabold uppercase tracking-[0.12em] text-blue-700">{tr("Offer 2", "ऑफ़र 2")}</p>
                        <h2 className="text-lg font-black text-slate-900">{tr("Premium mix 7 + 1 free", "प्रीमियम मिक्स 7 + 1 मुफ़्त")}</h2>
                        <p className="text-sm text-slate-600">{tr("Buy this mix of 7 sets, get 1 set of 2-row Amaze free.", "7 सेट का यह मिक्स खरीदें, 1 सेट 2-रो Amaze मुफ़्त।")}</p>
                    </div>
                    {e.offer2_count > 0 && <ReadyCount n={e.offer2_count} />}
                    {e.offer2_count > 0 && <p className="text-sm font-semibold text-slate-900">{tr("Towards the next", "अगले के लिए")}</p>}
                    <ul className="space-y-2">
                        {e.offer2.map(row => {
                            const have = e.offer2_count > 0 ? row.next_have : row.have;
                            return (
                                <li key={row.kind} className="space-y-1">
                                    <p className="flex items-center justify-between text-sm">
                                        <span className="font-semibold text-slate-800">{SET_LABEL[row.kind]}</span>
                                        <span className={cn("font-bold tabular-nums", have < row.need ? "text-slate-700" : "text-emerald-700")}>{have} / {row.need}{have >= row.need && " ✓"}</span>
                                    </p>
                                    <Progress have={have} need={row.need} />
                                </li>
                            );
                        })}
                    </ul>
                    {e.offer2_count === 0 && <p className="text-sm font-bold text-orange-700">{tr("Still needed: ", "अभी चाहिए: ")}{e.offer2.filter(r => r.more).map(r => `${r.more} ${SET_LABEL[r.kind]}`).join(", ")}</p>}
                    <div className="mt-auto">{redeemButton("offer2", e.offer2_count)}</div>
                </section>
            </div>

            <section className="space-y-3 rounded-3xl border border-slate-200 bg-white p-5">
                <h2 className="text-base font-extrabold text-slate-900">{tr("My invoices", "मेरे इनवॉइस")}</h2>
                <BuyMoreInvoices invoices={data.invoices} onSendAgain={i => { setAgain({ invoice_no: i.invoice_no, invoice_date: i.invoice_date }); setAdding(true); }} />
            </section>

            <section className="space-y-3 rounded-3xl border border-slate-200 bg-white p-5">
                <div className="flex flex-wrap items-center justify-between gap-2">
                    <h2 className="text-base font-extrabold text-slate-900">{tr("Activity", "गतिविधि")}</h2>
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
                </div>
                {groups.length ? groups.map(([key, rows]) => (
                    <div key={key} className="space-y-1">
                        <p className="rounded-lg bg-slate-50 px-3 py-2 text-sm font-bold text-slate-800">{monthName(key)}</p>
                        <ul className="divide-y divide-slate-100">
                            {rows.map(a => (
                                <li key={a.id} className="space-y-1 py-3 text-sm">
                                    <div className="flex flex-wrap items-center justify-between gap-2">
                                        <span className="font-semibold text-slate-900">{stampDay(a.at, locale)} · {a.kind === "invoice" ? `${tr("Invoice", "इनवॉइस")} ${a.title}` : a.title}</span>
                                        <span className={cn("inline-flex items-center gap-1 rounded-full px-2.5 py-0.5 text-xs font-bold", a.state === "good" ? "bg-emerald-100 text-emerald-800" : a.state === "bad" ? "bg-rose-100 text-rose-800" : "bg-amber-100 text-amber-800")}>
                                            {a.state === "good" ? <CheckCircle2 className="h-3.5 w-3.5" /> : a.state === "bad" ? <XCircle className="h-3.5 w-3.5" /> : <Clock className="h-3.5 w-3.5" />}
                                            {a.status === "Approved" ? tr("Approved", "मंज़ूर") : a.status === "Rejected" ? tr("Rejected", "अस्वीकृत") : a.status === "Waiting" ? tr("Waiting for approval", "मंज़ूरी बाकी") : a.status === "Requested" ? tr("Requested", "रिक्वेस्ट की गई") : tr("Reward approved", "रिवॉर्ड मंज़ूर")}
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
            </section>

            <InvoiceForm open={adding} schemeId={schemeId} products={data.products} again={again} onClose={() => setAdding(false)} onDone={reload} />

            <Dialog open={redeeming !== null} onOpenChange={v => { if (!v && !sending) setRedeeming(null); }}>
                <DialogContent className="max-w-[calc(100%-2rem)] rounded-2xl sm:max-w-md">
                    <DialogHeader>
                        <DialogTitle className="text-xl font-black">{tr("Redeem free sets", "मुफ़्त सेट रिडीम करें")}</DialogTitle>
                        <DialogDescription>{tr("Choose how many of each offer. When head office approves, these sets are used and the rest carry forward.", "हर ऑफ़र से कितने चाहिए, चुनें। हेड ऑफिस की मंज़ूरी पर ये सेट इस्तेमाल हो जाएँगे और बाकी आगे जुड़ेंगे।")}</DialogDescription>
                    </DialogHeader>
                    {redeeming && <RedeemChooser available={data.available} pick={redeeming} onChange={setRedeeming} />}
                    <DialogFooter className="gap-2">
                        <Button variant="outline" disabled={sending} onClick={() => setRedeeming(null)}>{t("Cancel")}</Button>
                        <Button className="bg-orange-500 font-bold hover:bg-orange-600" disabled={sending || Boolean(redeemingProblem)} onClick={redeem}>
                            {sending && <Loader2 className="mr-1.5 h-4 w-4 animate-spin" />}{redeemingCount > 1 ? tr(`Ask for ${redeemingCount} free sets`, `${redeemingCount} मुफ़्त सेट माँगें`) : tr("Send request", "रिक्वेस्ट भेजें")}
                        </Button>
                    </DialogFooter>
                </DialogContent>
            </Dialog>
        </>
    );
}
