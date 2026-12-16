import { useEffect, useMemo, useRef, useState } from "react";
import { ArrowLeft, ArrowRight, Check, FileText, ImagePlus, Loader2, X } from "lucide-react";
import { compressImage } from "@/lib/imageCompression";
import { cn } from "@/lib/utils";
import {
    APPROACHES, AREA_POTENTIAL, BRANDS, COUNTER_PERSONS, FEE_STATUS, GO_AHEAD, LEGAL_AGREEMENT, MAX_STORE_IMAGES, MIN_STORE_IMAGES, OWNERSHIP_TYPES, PREMISES,
    QUALIFICATIONS, REPUTATION, SHOP_CATEGORIES, YES_NO,
} from "@/lib/franchiseEnquiries";

/**
 * The franchise application (1 Dec 2026), as short steps on a phone: the
 * applicant fills it on the WhatsApp link, or the ASM fills it for them (with
 * the ASM's assessment as the last step). Sends one multipart body:
 * `application` and `assessment` as JSON, and the files.
 */

type Fields = Record<string, string>;
export interface Kept { store_images: string[]; gst_certificate: string | null; view_photo: string | null }

const input = "h-12 w-full rounded-xl border border-slate-200 bg-white px-3.5 text-base text-slate-900 outline-none transition placeholder:text-slate-400 focus:border-orange-400 focus:ring-4 focus:ring-orange-100";
const isPdf = (u: string) => /\.pdf($|\?)/i.test(u);

export function Field({ label, need, hint, children }: { label: string; need?: boolean; hint?: string; children: React.ReactNode }) {
    return (
        <div className="grid gap-1.5">
            <span className="text-[13px] font-bold text-slate-700">{label}{need && <span className="text-orange-600"> *</span>}{hint && <span className="ml-1 font-medium text-slate-400">{hint}</span>}</span>
            {children}
        </div>
    );
}

/** One tap per choice; a short list fills the row evenly. */
export function Choice({ value, options, onChange, label, labels }: { value: string; options: string[]; onChange: (v: string) => void; label: string; labels?: Record<string, string> }) {
    const even = options.length <= 3;
    return (
        <div role="radiogroup" aria-label={label} className={cn("gap-2", even ? "grid" : "flex flex-wrap")} style={even ? { gridTemplateColumns: `repeat(${options.length}, minmax(0, 1fr))` } : undefined}>
            {options.map(o => {
                const on = value === o;
                return (
                    <button key={o} type="button" role="radio" aria-checked={on} onClick={() => onChange(on ? "" : o)}
                        className={cn("min-h-11 rounded-xl border px-3 text-sm font-semibold transition active:scale-[0.97]",
                            on ? "border-orange-400 bg-orange-50 text-orange-800 ring-2 ring-orange-100" : "border-slate-200 bg-white text-slate-600")}>
                        {labels?.[o] ?? o}
                    </button>
                );
            })}
        </div>
    );
}

const BRAND_TONE: Record<string, string> = { AF: "bg-orange-100 text-orange-800", AC: "bg-sky-100 text-sky-800", AFAC: "bg-violet-100 text-violet-800" };

/** A file row: what is attached, or a big dashed button to add it. */
function FileSlot({ label, accept, file, kept, onPick, onClear, icon: Icon }: {
    label: string; accept: string; file: File | null; kept: string | null; onPick: (f: File | null) => void; onClear: () => void; icon: typeof FileText;
}) {
    if (file || kept) return (
        <div className="flex items-center gap-3 rounded-xl border border-emerald-200 bg-emerald-50/60 px-3 py-2.5 text-sm">
            <span className="grid h-9 w-9 shrink-0 place-items-center rounded-lg bg-emerald-100 text-emerald-700"><Check className="h-4 w-4" /></span>
            {file ? <span className="min-w-0 flex-1 truncate font-semibold text-slate-700">{file.name}</span>
                : <a href={kept!} target="_blank" rel="noreferrer" className="min-w-0 flex-1 truncate font-semibold text-emerald-800">{isPdf(kept!) ? "PDF attached" : "Photo attached"}</a>}
            <button type="button" aria-label={`Remove ${label}`} onClick={onClear} className="grid h-9 w-9 place-items-center rounded-lg text-slate-500 hover:bg-white"><X className="h-4 w-4" /></button>
        </div>
    );
    return (
        <label className="flex min-h-14 cursor-pointer items-center justify-center gap-2 rounded-xl border-2 border-dashed border-slate-200 bg-slate-50/60 px-3 text-sm font-bold text-slate-600 active:bg-slate-100">
            <Icon className="h-4 w-4 text-orange-500" />{label}
            <input type="file" accept={accept} className="sr-only" onChange={e => { onPick(e.target.files?.[0] ?? null); e.target.value = ""; }} />
        </label>
    );
}

export function ApplicationForm({ initial, kept, mobile, withAssessment, initialAssessment, submitLabel, onSubmit }: {
    initial: Fields; kept?: Kept; mobile?: string | null; withAssessment?: boolean; initialAssessment?: Fields;
    submitLabel: string; onSubmit: (body: FormData) => Promise<void>;
}) {
    const [f, setF] = useState<Fields>(initial);
    const [a, setA] = useState<Fields>(initialAssessment ?? {});
    const [keepImgs, setKeepImgs] = useState<string[]>(kept?.store_images ?? []);
    const [keepGst, setKeepGst] = useState<string | null>(kept?.gst_certificate ?? null);
    const [keepView, setKeepView] = useState<string | null>(kept?.view_photo ?? null);
    const [imgs, setImgs] = useState<File[]>([]);
    const [gst, setGst] = useState<File | null>(null);
    const [view, setView] = useState<File | null>(null);
    const [busy, setBusy] = useState(false);
    const [error, setError] = useState<string | null>(null);
    const [step, setStep] = useState(0);
    const top = useRef<HTMLDivElement>(null);

    const set = (k: string) => (e: React.ChangeEvent<HTMLInputElement | HTMLTextAreaElement>) => setF(v => ({ ...v, [k]: e.target.value }));
    const num = (k: string) => (e: React.ChangeEvent<HTMLInputElement>) => setF(v => ({ ...v, [k]: e.target.value.replace(/[^\d.]/g, "") }));
    const pick = (k: string) => (v: string) => setF(x => ({ ...x, [k]: v }));
    const pickAs = (k: string) => (v: string) => setA(x => ({ ...x, [k]: v }));
    const previews = useMemo(() => imgs.map(file => URL.createObjectURL(file)), [imgs]);
    useEffect(() => () => previews.forEach(u => URL.revokeObjectURL(u)), [previews]);
    const photoCount = keepImgs.length + imgs.length;

    /* Each step and what it needs before Next. */
    const steps = [
        { title: "Applying for", need: () => (f.brand ? null : "Pick the brand") },
        { title: "Applicant", need: () => (f.client_name?.trim() ? null : "Enter the client name") },
        { title: "Business", need: () => (f.store_name?.trim() ? null : "Enter the store name") },
        { title: "Shop", need: () => (!f.address?.trim() ? "Enter the shop address" : !/^[1-9]\d{5}$/.test(f.pincode ?? "") ? "Enter the 6-digit pincode" : null) },
        { title: "Photos", need: () => (photoCount < MIN_STORE_IMAGES ? `Add at least ${MIN_STORE_IMAGES} store photos: shop front, inside the shop and the road view` : null) },
        ...(withAssessment ? [{ title: "Your assessment", need: () => null }] : []),
    ];
    const last = step === steps.length - 1;

    const go = (to: number) => {
        setError(null);
        setStep(to);
        requestAnimationFrame(() => top.current?.scrollIntoView({ behavior: "smooth", block: "start" }));
    };
    const next = () => { const m = steps[step].need(); if (m) { setError(m); return; } go(step + 1); };

    const submit = async () => {
        for (let i = 0; i < steps.length; i++) { const m = steps[i].need(); if (m) { go(i); setError(m); return; } }
        setError(null);
        setBusy(true);
        try {
            const body = new FormData();
            body.append("application", JSON.stringify({ ...f, keep_store_images: keepImgs, keep_gst_certificate: keepGst ?? undefined, keep_view_photo: keepView ?? undefined }));
            if (withAssessment) body.append("assessment", JSON.stringify(a));
            for (const file of imgs) body.append("store_images", await compressImage(file).catch(() => file));
            if (gst) body.append("gst_certificate", gst.type.startsWith("image/") ? await compressImage(gst).catch(() => gst) : gst);
            if (view && f.view_blocked === "Yes") body.append("view_photo", await compressImage(view).catch(() => view));
            await onSubmit(body);
        } catch (err: any) {
            setError(err?.response?.data?.error ?? err?.message ?? "Could not send the form. Try again.");
        } finally { setBusy(false); }
    };

    return (
        <div ref={top} className="scroll-mt-24 overflow-hidden rounded-3xl border border-slate-100 bg-white shadow-sm">
            {/* Progress */}
            <div className="border-b border-slate-100 px-4 pb-3 pt-4">
                <div className="flex items-baseline justify-between gap-2">
                    <h2 className="text-lg font-black text-slate-900">{steps[step].title}</h2>
                    <span className="text-xs font-bold tabular-nums text-slate-400">Step {step + 1} of {steps.length}</span>
                </div>
                <div className="mt-2.5 flex gap-1" aria-hidden>
                    {steps.map((s, i) => <span key={s.title} className={cn("h-1.5 flex-1 rounded-full transition-colors", i <= step ? "bg-orange-500" : "bg-slate-100")} />)}
                </div>
            </div>

            <div className="grid gap-5 px-4 py-5">
                {step === 0 && (
                    <div role="radiogroup" aria-label="Applying for brand" className="grid gap-2.5">
                        {BRANDS.map(b => {
                            const on = f.brand === b.id;
                            return (
                                <button key={b.id} type="button" role="radio" aria-checked={on} onClick={() => setF(v => ({ ...v, brand: b.id }))}
                                    className={cn("flex min-h-16 items-center gap-3 rounded-2xl border px-4 text-left transition active:scale-[0.99]",
                                        on ? "border-orange-400 bg-orange-50/70 ring-2 ring-orange-100" : "border-slate-200 bg-white")}>
                                    <span className={cn("grid h-10 w-14 shrink-0 place-items-center rounded-xl text-xs font-black", BRAND_TONE[b.id])}>{b.id}</span>
                                    <span className="flex-1 text-[15px] font-bold text-slate-800">{b.label}</span>
                                    <span className={cn("grid h-6 w-6 place-items-center rounded-full border-2", on ? "border-orange-500 bg-orange-500 text-white" : "border-slate-300")}>{on && <Check className="h-3.5 w-3.5" />}</span>
                                </button>
                            );
                        })}
                    </div>
                )}

                {step === 1 && (
                    <>
                        <Field label="Client name" need><input id="fa-name" className={input} value={f.client_name ?? ""} onChange={set("client_name")} autoComplete="name" /></Field>
                        {mobile && <Field label="Mobile"><p className="flex h-12 items-center rounded-xl bg-slate-50 px-3.5 text-base font-semibold tabular-nums text-slate-600">{mobile}</p></Field>}
                        <Field label="Official email"><input id="fa-email" className={input} type="email" inputMode="email" value={f.email ?? ""} onChange={set("email")} autoComplete="email" /></Field>
                        <Field label="Owner's qualification"><Choice label="Owner's qualification" value={f.qualification ?? ""} options={QUALIFICATIONS} onChange={pick("qualification")} /></Field>
                        <Field label="Years in the business"><input id="fa-exp" className={input} inputMode="numeric" value={f.experience_years ?? ""} onChange={num("experience_years")} /></Field>
                        <Field label="Who will sit at the counter"><Choice label="Who will sit at the counter" value={f.counter_person ?? ""} options={COUNTER_PERSONS} onChange={pick("counter_person")} /></Field>
                    </>
                )}

                {step === 2 && (
                    <>
                        <Field label="Store name" need><input id="fa-store" className={input} value={f.store_name ?? ""} onChange={set("store_name")} /></Field>
                        <Field label="Ownership type"><Choice label="Ownership type" value={f.ownership_type ?? ""} options={OWNERSHIP_TYPES} onChange={pick("ownership_type")} /></Field>
                        <Field label="Annual turnover" hint="₹ lakh"><input id="fa-turnover" className={input} inputMode="decimal" value={f.annual_turnover_lakh ?? ""} onChange={num("annual_turnover_lakh")} /></Field>
                        <Field label="Expected monthly business" hint="₹ lakh"><input id="fa-monthly" className={input} inputMode="decimal" value={f.monthly_business_lakh ?? ""} onChange={num("monthly_business_lakh")} /></Field>
                        <Field label="GST number"><input id="fa-gst" className={cn(input, "uppercase tracking-wide")} value={f.gst_number ?? ""} onChange={set("gst_number")} maxLength={15} autoCapitalize="characters" /></Field>
                        <Field label="GST certificate" hint="photo or PDF">
                            <FileSlot label="Add GST certificate" accept="image/*,application/pdf" file={gst} kept={keepGst} icon={FileText}
                                onPick={setGst} onClear={() => { setGst(null); setKeepGst(null); }} />
                        </Field>
                    </>
                )}

                {step === 3 && (
                    <>
                        <Field label="Shop address" need><textarea id="fa-address" rows={3} className={cn(input, "h-auto resize-none py-3")} value={f.address ?? ""} onChange={set("address")} /></Field>
                        <div className="grid grid-cols-2 gap-3">
                            <Field label="Pincode" need><input id="fa-pin" className={cn(input, "tabular-nums")} inputMode="numeric" maxLength={6} value={f.pincode ?? ""} onChange={e => setF(v => ({ ...v, pincode: e.target.value.replace(/\D/g, "").slice(0, 6) }))} /></Field>
                            <Field label="Size" hint="sq ft"><input id="fa-size" className={cn(input, "tabular-nums")} inputMode="numeric" value={f.shop_size_sqft ?? ""} onChange={num("shop_size_sqft")} /></Field>
                        </div>
                        <Field label="Nearby landmark"><input id="fa-landmark" className={input} value={f.landmark ?? ""} onChange={set("landmark")} /></Field>
                        <Field label="Premises"><Choice label="Premises" value={f.premises ?? ""} options={PREMISES} onChange={pick("premises")} /></Field>
                        <div className="grid grid-cols-2 gap-3">
                            <Field label="From main road" hint="m"><input id="fa-road" className={cn(input, "tabular-nums")} inputMode="numeric" value={f.road_distance_m ?? ""} onChange={num("road_distance_m")} /></Field>
                            <Field label="Parking" hint="cars"><input id="fa-parking" className={cn(input, "tabular-nums")} inputMode="numeric" value={f.parking_cars ?? ""} onChange={num("parking_cars")} /></Field>
                        </div>
                    </>
                )}

                {step === 4 && (
                    <>
                        <Field label="Store images" need hint={`${photoCount} of ${MAX_STORE_IMAGES} · at least ${MIN_STORE_IMAGES}`}>
                            <p className="text-sm text-slate-500">Shop front, inside the shop, and the road view standing in front of the shop facing the road.</p>
                            <div className="grid grid-cols-2 gap-2.5">
                                {keepImgs.map(u => (
                                    <div key={u} className="relative aspect-[4/3] overflow-hidden rounded-2xl border border-slate-200">
                                        <img src={u} alt="Store" className="h-full w-full object-cover" />
                                        <button type="button" aria-label="Remove this photo" onClick={() => setKeepImgs(v => v.filter(x => x !== u))} className="absolute right-1.5 top-1.5 grid h-8 w-8 place-items-center rounded-full bg-black/60 text-white"><X className="h-4 w-4" /></button>
                                    </div>
                                ))}
                                {imgs.map((file, i) => (
                                    <div key={`${file.name}${i}`} className="relative aspect-[4/3] overflow-hidden rounded-2xl border border-slate-200">
                                        <img src={previews[i]} alt="Store" className="h-full w-full object-cover" />
                                        <button type="button" aria-label="Remove this photo" onClick={() => setImgs(v => v.filter((_, j) => j !== i))} className="absolute right-1.5 top-1.5 grid h-8 w-8 place-items-center rounded-full bg-black/60 text-white"><X className="h-4 w-4" /></button>
                                    </div>
                                ))}
                                {photoCount < MAX_STORE_IMAGES && (
                                    <label className="flex aspect-[4/3] cursor-pointer flex-col items-center justify-center gap-1.5 rounded-2xl border-2 border-dashed border-slate-200 bg-slate-50/60 text-sm font-bold text-slate-600 active:bg-slate-100">
                                        <ImagePlus className="h-6 w-6 text-orange-500" />Add photos
                                        <input id="fa-images" type="file" accept="image/*" multiple className="sr-only"
                                            onChange={e => { const l = e.target.files; if (l) setImgs(cur => [...cur, ...Array.from(l)].slice(0, MAX_STORE_IMAGES - keepImgs.length)); e.target.value = ""; }} />
                                    </label>
                                )}
                            </div>
                        </Field>
                        <Field label="Anything blocking the shop's view?"><Choice label="Anything blocking the shop's view" value={f.view_blocked ?? ""} options={YES_NO} onChange={pick("view_blocked")} /></Field>
                        {f.view_blocked === "Yes" && (
                            <FileSlot label="Add a photo of it" accept="image/*" file={view} kept={keepView} icon={ImagePlus} onPick={setView} onClear={() => { setView(null); setKeepView(null); }} />
                        )}
                    </>
                )}

                {withAssessment && step === 5 && (
                    <>
                        <Field label="Approach"><Choice label="Approach" value={a.approach ?? ""} options={APPROACHES} onChange={pickAs("approach")} /></Field>
                        <Field label="Shop category"><Choice label="Shop category" value={a.shop_category ?? ""} options={SHOP_CATEGORIES} onChange={pickAs("shop_category")} /></Field>
                        <Field label="Potential of area"><Choice label="Potential of area" value={a.area_potential ?? ""} options={AREA_POTENTIAL} onChange={pickAs("area_potential")} /></Field>
                        <Field label="Market reputation"><Choice label="Market reputation" value={a.market_reputation ?? ""} options={REPUTATION} onChange={pickAs("market_reputation")} /></Field>
                        <Field label="Nearest Autoform dealer"><input id="fa-dealer" className={input} value={a.nearest_dealer ?? ""} onChange={e => setA(x => ({ ...x, nearest_dealer: e.target.value }))} /></Field>
                        <Field label="Its distance" hint="km"><input id="fa-dealerkm" className={cn(input, "tabular-nums")} inputMode="decimal" value={a.nearest_dealer_km ?? ""} onChange={e => setA(x => ({ ...x, nearest_dealer_km: e.target.value.replace(/[^\d.]/g, "") }))} /></Field>
                        <Field label="Distributor go-ahead"><Choice label="Distributor go-ahead" value={a.distributor_go_ahead ?? ""} options={GO_AHEAD} onChange={pickAs("distributor_go_ahead")} /></Field>
                        <Field label="Agreement on legal policies"><Choice label="Agreement on legal policies" value={a.legal_agreement ?? ""} options={LEGAL_AGREEMENT} onChange={pickAs("legal_agreement")} /></Field>
                        <Field label="Franchise / licence fee"><Choice label="Franchise / licence fee" value={a.fee_status ?? ""} options={FEE_STATUS} onChange={pickAs("fee_status")} /></Field>
                        {a.fee_status === "Partially received" && <Field label="Amount received" need hint="₹"><input id="fa-fee" className={cn(input, "tabular-nums")} inputMode="decimal" value={a.fee_received_amount ?? ""} onChange={e => setA(x => ({ ...x, fee_received_amount: e.target.value.replace(/[^\d.]/g, "") }))} /></Field>}
                    </>
                )}

                {error && <p role="alert" className="rounded-xl bg-rose-50 px-4 py-3 text-sm font-semibold text-rose-700">{error}</p>}
            </div>

            {/* Back / Next, under the fields: never behind the phone's bottom bar */}
            <div className="flex gap-2.5 border-t border-slate-100 bg-slate-50/60 px-4 py-3.5">
                {step > 0 && (
                    <button type="button" onClick={() => go(step - 1)} className="flex h-12 items-center justify-center gap-1.5 rounded-2xl border border-slate-200 bg-white px-4 text-sm font-bold text-slate-700">
                        <ArrowLeft className="h-4 w-4" />Back
                    </button>
                )}
                {last ? (
                    <button type="button" onClick={submit} disabled={busy} className="flex h-12 flex-1 items-center justify-center gap-2 rounded-2xl bg-orange-500 text-[15px] font-black text-white shadow-md shadow-orange-500/20 disabled:opacity-60">
                        {busy ? <Loader2 className="h-5 w-5 animate-spin" /> : <Check className="h-5 w-5" />}{submitLabel}
                    </button>
                ) : (
                    <button type="button" onClick={next} className="flex h-12 flex-1 items-center justify-center gap-1.5 rounded-2xl bg-slate-900 text-[15px] font-bold text-white">
                        Next: {steps[step + 1].title}<ArrowRight className="h-4 w-4" />
                    </button>
                )}
            </div>
        </div>
    );
}
