import { useCallback, useEffect, useMemo, useState } from "react";
import {
    ArrowLeft, Calendar, Check, ChevronRight, ClipboardList, Copy, Hash, Handshake, Loader2, Mail, MapPin, MessageCircle, PenLine, Phone, Plus, Ruler, Search, Send, Store, Truck,
} from "lucide-react";
import api, { getErrorMessage } from "@/lib/api";
import { useToast } from "@/hooks/use-toast";
import { cn } from "@/lib/utils";
import { StoreTypeTag } from "@/components/posm/StoreTypeTag";
import { ApplicationForm, Choice, Field } from "@/components/franchise/ApplicationForm";
import { ApplicationSummary, AssessmentSummary } from "@/components/franchise/ApplicationSummary";
import { NewEnquiryForm } from "@/components/franchise/NewEnquiry";
import {
    APPROACHES, AREA_POTENTIAL, FEE_STATUS, GO_AHEAD, LEGAL_AGREEMENT, REPUTATION, SHOP_CATEGORIES, STATUSES,
    blankApplication, blankAssessment, historyText, sentBy, placeText, sourceLabel, statusOf, toFields, when, type Enquiry, type EnquiryDetail,
} from "@/lib/franchiseEnquiries";

/**
 * The ASM's franchise enquiries (1 Dec 2026), phone first and in the look of
 * My Leads: the website's franchise leads of their states. The ASM calls,
 * sends the application form on WhatsApp (or its link), or fills it for the
 * applicant, then adds their own assessment.
 */

const AVATAR = ["bg-orange-500", "bg-blue-500", "bg-purple-500", "bg-emerald-500", "bg-rose-500", "bg-amber-500"];
const avatarFor = (seed: string) => AVATAR[[...seed].reduce((t, c) => t + c.charCodeAt(0), 0) % AVATAR.length];
/** Statuses the ASM sets only with a note saying why. */
const NOTE_FOR = new Set(["approved", "closed"]);
const Pill = ({ s, small }: { s: string; small?: boolean }) => { const st = statusOf(s); return <span className={cn("whitespace-nowrap rounded-full font-bold ring-1", small ? "px-2 py-0.5 text-[11px]" : "px-2.5 py-0.5 text-xs", st.tone)}>{st.label}</span>; };
const shortDay = (iso: string | null) => (iso ? new Date(iso).toLocaleDateString("en-IN", { day: "numeric", month: "short", timeZone: "Asia/Kolkata" }) : "");
const tenDigits = (m: string | null) => (m && /^\d{10}$/.test(m) ? m : null);
const card = "rounded-3xl border border-slate-100 bg-white shadow-sm";

/** The steps an enquiry goes through; Closed sits apart. */
const TRACK = ["new", "contacted", "form_sent", "form_filled", "approved"] as const;
const TRACK_LABEL: Record<string, string> = { new: "New", contacted: "Contacted", form_sent: "Form sent", form_filled: "Filled", approved: "Approved" };

export function AsmFranchiseEnquiries() {
    const { toast } = useToast();
    const [list, setList] = useState<Enquiry[] | null>(null);
    const [filter, setFilter] = useState<string>("");
    const [q, setQ] = useState("");
    const [openId, setOpenId] = useState<string | null>(null);
    const [adding, setAdding] = useState(false);

    const load = useCallback(() => api.get("/asm-portal/franchise-enquiries").then(r => setList(r.data.enquiries))
        .catch(e => toast({ title: "Could not load the enquiries", description: getErrorMessage(e, "Try again"), variant: "destructive" })), [toast]);
    useEffect(() => { load(); }, [load]);

    const shown = useMemo(() => {
        const t = q.trim().toLowerCase();
        return (list ?? []).filter(e => (!filter || e.status === filter)
            && (!t || [e.name, e.mobile, e.store_name, e.location, e.city, e.state, e.pincode].some(v => String(v ?? "").toLowerCase().includes(t))));
    }, [list, filter, q]);

    if (openId) return <EnquiryView id={openId} onBack={() => { setOpenId(null); load(); }} />;
    if (adding) return (
        <div className="space-y-3">
            <button type="button" onClick={() => setAdding(false)} className="inline-flex min-h-10 items-center gap-1.5 px-1 text-sm font-bold text-slate-600">
                <ArrowLeft className="h-4 w-4" />Franchise enquiries
            </button>
            <section className={cn(card, "overflow-hidden")}>
                <div className="border-b border-slate-100 px-4 pb-3 pt-4">
                    <h2 className="text-lg font-black text-slate-900">New enquiry</h2>
                </div>
                <div className="px-4 py-5">
                    <NewEnquiryForm base="/asm-portal/franchise-enquiries" onOpen={id => { setAdding(false); setOpenId(id); }} />
                </div>
            </section>
        </div>
    );
    if (!list) return <div className="flex justify-center py-16"><Loader2 className="h-6 w-6 animate-spin text-orange-500" /></div>;

    const count = (s: string) => list.filter(e => e.status === s).length;
    const chips = [{ id: "", label: "All", n: list.length }, ...STATUSES.map(s => ({ id: s.id, label: s.label, n: count(s.id) }))].filter(c => c.id === "" || c.n > 0 || filter === c.id);

    return (
        <div className="space-y-3">
            <div className="flex gap-2">
                <div className="relative min-w-0 flex-1">
                    <Search className="absolute left-3.5 top-1/2 h-4 w-4 -translate-y-1/2 text-slate-400" />
                    <input id="fe-search" value={q} onChange={e => setQ(e.target.value)} placeholder="Search name, number, store, place…" aria-label="Search"
                        className="h-12 w-full rounded-2xl border border-slate-200 bg-white pl-10 pr-3 text-[15px] outline-none focus:border-orange-400 focus:ring-4 focus:ring-orange-100" />
                </div>
                <button type="button" onClick={() => setAdding(true)} className="flex h-12 shrink-0 items-center gap-1.5 rounded-2xl bg-orange-500 px-4 text-sm font-black text-white shadow-md shadow-orange-500/20 active:scale-95">
                    <Plus className="h-4 w-4" />Add
                </button>
            </div>
            <div className="-mx-4 flex gap-1.5 overflow-x-auto px-4 [scrollbar-width:none] [&::-webkit-scrollbar]:hidden">
                {chips.map(c => (
                    <button key={c.id} type="button" onClick={() => setFilter(c.id)}
                        className={cn("h-9 shrink-0 rounded-full px-3.5 text-[13px] font-bold transition", filter === c.id ? "bg-slate-900 text-white" : "border border-slate-200 bg-white text-slate-600")}>
                        {c.label} <span className="tabular-nums opacity-60">{c.n}</span>
                    </button>
                ))}
            </div>
            <p className="px-1 text-xs text-slate-500"><b className="tabular-nums text-slate-700">{shown.length}</b> enquir{shown.length === 1 ? "y" : "ies"}</p>

            {!shown.length ? (
                <div className="rounded-3xl border border-dashed border-orange-200 bg-white/60 px-6 py-16 text-center">
                    <Handshake className="mx-auto mb-3 h-8 w-8 text-orange-400" />
                    <p className="text-base font-bold text-slate-700">{list.length ? "No enquiries match" : "No franchise enquiries yet"}</p>
                    <p className="mt-1 text-xs text-slate-500">{list.length ? "Try another status or search." : "Website franchise enquiries from your areas will appear here."}</p>
                </div>
            ) : (
                <ul className="divide-y divide-slate-100 overflow-hidden rounded-3xl border border-orange-100 bg-white shadow-sm">
                    {shown.map(e => {
                        const name = e.name?.trim() || "Applicant";
                        const tail = tenDigits(e.mobile);
                        return (
                            <li key={e.id} role="button" tabIndex={0} onClick={() => setOpenId(e.id)}
                                onKeyDown={ev => { if (ev.key === "Enter" || ev.key === " ") { ev.preventDefault(); setOpenId(e.id); } }}
                                className="flex cursor-pointer items-center gap-3 px-4 py-3.5 transition-colors active:bg-orange-50">
                                <span className={cn("grid h-11 w-11 shrink-0 place-items-center rounded-xl text-sm font-black text-white", avatarFor(e.id))}>{name.charAt(0).toUpperCase()}</span>
                                <div className="min-w-0 flex-1">
                                    <p className="flex items-center gap-1 truncate text-[15px] font-bold text-slate-800"><span className="truncate">{name}</span>{e.applied_brand && <StoreTypeTag b={e.applied_brand} className="ml-0.5" />}</p>
                                    <p className="mt-0.5 truncate text-xs text-slate-500">{[e.store_name, e.city || e.location?.split(",")[0], e.category === "2-Wheeler" ? "2W" : null].filter(Boolean).join(" · ")}</p>
                                    <p className="mt-1 flex items-center gap-2"><Pill s={e.status} small /><span className="text-[11px] font-semibold tabular-nums text-slate-400">{shortDay(e.received_at)}</span></p>
                                </div>
                                <div className="flex shrink-0 items-center gap-1.5" onClick={ev => ev.stopPropagation()}>
                                    {tail && (
                                        <>
                                            <a href={`tel:+91${tail}`} aria-label={`Call ${name}`} className="grid h-10 w-10 place-items-center rounded-xl bg-emerald-50/70 text-emerald-600 active:scale-90"><Phone className="h-4 w-4" /></a>
                                            <a href={`https://wa.me/91${tail}`} target="_blank" rel="noopener noreferrer" aria-label={`WhatsApp ${name}`} className="grid h-10 w-10 place-items-center rounded-xl bg-green-50/70 text-green-600 active:scale-90"><MessageCircle className="h-4 w-4" /></a>
                                        </>
                                    )}
                                    <ChevronRight className="h-4 w-4 text-slate-300" />
                                </div>
                            </li>
                        );
                    })}
                </ul>
            )}
        </div>
    );
}

function EnquiryView({ id, onBack }: { id: string; onBack: () => void }) {
    const { toast } = useToast();
    const [d, setD] = useState<EnquiryDetail | null>(null);
    const [mode, setMode] = useState<"view" | "fill" | "assess">("view");
    const [confirmSend, setConfirmSend] = useState(false);
    const [busy, setBusy] = useState<string | null>(null);
    const [note, setNote] = useState("");
    /** Approved or Closed waits here for its reason (16 Dec 2026). */
    const [closing, setClosing] = useState<{ to: string; label: string; why: string } | null>(null);

    const load = useCallback(() => api.get(`/asm-portal/franchise-enquiries/${id}`).then(r => setD(r.data.enquiry))
        .catch(e => { toast({ title: "Could not open the enquiry", description: getErrorMessage(e, "Try again"), variant: "destructive" }); onBack(); }), [id, toast, onBack]);
    useEffect(() => { load(); }, [load]);
    useEffect(() => { document.getElementById("main-dashboard-content-area")?.scrollTo({ top: 0 }); }, [mode]);

    if (!d) return <div className="flex justify-center py-16"><Loader2 className="h-6 w-6 animate-spin text-orange-500" /></div>;

    const name = d.name?.trim() || "Applicant";
    const tail = tenDigits(d.mobile);
    const filled = Boolean(d.filled_at);

    const act = async (key: string, fn: () => Promise<any>, ok: string) => {
        setBusy(key);
        try { const r = await fn(); if (r?.data?.enquiry) setD(r.data.enquiry); toast({ title: ok }); return true; }
        catch (e) { toast({ title: "Could not do it", description: getErrorMessage(e, "Try again"), variant: "destructive" }); return false; }
        finally { setBusy(null); }
    };
    const copyLink = async () => {
        setBusy("link");
        try {
            const link = (await api.post(`/asm-portal/franchise-enquiries/${id}/link`)).data.link as string;
            try { await navigator.clipboard.writeText(link); toast({ title: "Form link copied", description: "Paste it in WhatsApp to the applicant." }); }
            catch { window.prompt("Copy the form link", link); }
        } catch (e) { toast({ title: "Could not make the link", description: getErrorMessage(e, "Try again"), variant: "destructive" }); }
        finally { setBusy(null); }
    };

    const back = (
        <button type="button" onClick={mode === "view" ? onBack : () => setMode("view")} className="inline-flex min-h-10 items-center gap-1.5 px-1 text-sm font-bold text-slate-600">
            <ArrowLeft className="h-4 w-4" />{mode === "view" ? "Franchise enquiries" : name}
        </button>
    );

    if (mode === "fill") return (
        <div className="space-y-3">
            {back}
            <ApplicationForm
                initial={d.application ? toFields(d.application as any, blankApplication())
                    : { ...blankApplication(), client_name: d.name ?? "", email: d.email ?? "", pincode: d.pincode ?? "", store_name: d.store_name ?? "", shop_size_sqft: String(d.store_area ?? "").replace(/[^\d.]/g, "") }}
                kept={d.application ? { store_images: d.application.store_images ?? [], gst_certificate: d.application.gst_certificate, view_photo: d.application.view_photo } : undefined}
                mobile={d.mobile}
                withAssessment
                initialAssessment={toFields(d.assessment as any, blankAssessment())}
                submitLabel="Save application"
                onSubmit={async body => { const r = await api.post(`/asm-portal/franchise-enquiries/${id}/form`, body); setD(r.data.enquiry); setMode("view"); toast({ title: "Application saved" }); }}
            />
        </div>
    );

    if (mode === "assess") return <AssessView d={d} back={back} onSaved={e => { setD(e); setMode("view"); }} />;

    const at = d.status === "closed" ? -1 : TRACK.indexOf(d.status as typeof TRACK[number]);
    const rows: { icon: typeof Phone; label: string; value: string | null }[] = [
        { icon: Phone, label: "Mobile", value: tail ? `+91 ${tail.slice(0, 5)} ${tail.slice(5)}` : d.mobile },
        { icon: Mail, label: "Email", value: d.email },
        { icon: MapPin, label: "Place", value: placeText(d) },
        { icon: Hash, label: "Pincode", value: d.pincode },
        { icon: Store, label: "Store", value: d.store_name },
        { icon: Ruler, label: "Area", value: d.store_area ? `${d.store_area} sq ft` : null },
        { icon: Truck, label: "Type", value: d.category },
        { icon: Calendar, label: "Received", value: when(d.received_at) },
    ];

    return (
        <div className="space-y-3">
            {back}

            {/* Who */}
            <section className={cn(card, "p-4")}>
                <div className="flex items-start gap-3">
                    <span className={cn("grid h-12 w-12 shrink-0 place-items-center rounded-2xl text-lg font-black text-white", avatarFor(d.id))}>{name.charAt(0).toUpperCase()}</span>
                    <div className="min-w-0 flex-1">
                        <h2 className="flex flex-wrap items-center gap-1 text-lg font-black leading-tight text-slate-900">{name}{d.application?.brand && <StoreTypeTag b={d.application.brand} />}</h2>
                        <p className="mt-0.5 text-xs text-slate-500">{[d.enquiry_no, sourceLabel(d.source)].filter(Boolean).join(" · ")}</p>
                    </div>
                    <Pill s={d.status} />
                </div>
                {tail && (
                    <div className="mt-4 grid grid-cols-2 gap-2.5">
                        <a href={`tel:+91${tail}`} className="flex h-12 items-center justify-center gap-2 rounded-2xl bg-emerald-600 font-bold text-white active:scale-95"><Phone className="h-4 w-4" />Call</a>
                        <a href={`https://wa.me/91${tail}`} target="_blank" rel="noopener noreferrer" className="flex h-12 items-center justify-center gap-2 rounded-2xl bg-green-500 font-bold text-white active:scale-95"><MessageCircle className="h-4 w-4" />WhatsApp</a>
                    </div>
                )}
                {/* Where it stands: a dot per step, its name under it */}
                <div className="relative mt-4" aria-label="Progress">
                    <span className="absolute left-[10%] right-[10%] top-3 h-0.5 rounded-full bg-slate-100" />
                    {at > 0 && <span className="absolute left-[10%] top-3 h-0.5 rounded-full bg-orange-400" style={{ width: `${(Math.min(at, TRACK.length - 1) / (TRACK.length - 1)) * 80}%` }} />}
                    <ol className="relative grid grid-cols-5">
                        {TRACK.map((s, i) => {
                            const done = at >= i;
                            return (
                                <li key={s} className="flex flex-col items-center gap-1.5">
                                    <span className={cn("grid h-6 w-6 place-items-center rounded-full text-[10px] font-black ring-4 ring-white", done ? "bg-orange-500 text-white" : "bg-slate-100 text-slate-400")}>
                                        {done ? <Check className="h-3.5 w-3.5" /> : i + 1}
                                    </span>
                                    <span className={cn("text-center text-[10px] font-bold uppercase leading-tight tracking-wide", done ? "text-slate-600" : "text-slate-400")}>{TRACK_LABEL[s]}</span>
                                </li>
                            );
                        })}
                    </ol>
                </div>
            </section>

            {/* The application: send it, or what came back */}
            {!filled ? (
                <section className={cn(card, "space-y-3 p-4")}>
                    <h3 className="flex items-center gap-2 font-black text-slate-900"><ClipboardList className="h-4 w-4 text-orange-500" />Application form</h3>
                    {d.form_sent_at && <p className="-mt-1 text-xs text-slate-500">Sent {when(d.form_sent_at)}{sentBy(d.form_sent_by)}; not filled yet.</p>}
                    {confirmSend ? (
                        <div className="space-y-2.5 rounded-2xl bg-green-50 p-3.5 text-sm text-green-900">
                            <p>Send the form to <b>{name}</b> on WhatsApp <b className="tabular-nums">{d.mobile}</b>?</p>
                            <div className="grid grid-cols-2 gap-2">
                                <button type="button" disabled={busy === "send"} onClick={async () => { if (await act("send", () => api.post(`/asm-portal/franchise-enquiries/${id}/send-form`), "Form sent on WhatsApp")) setConfirmSend(false); }}
                                    className="flex h-11 items-center justify-center gap-2 rounded-xl bg-green-600 font-bold text-white disabled:opacity-60">{busy === "send" ? <Loader2 className="h-4 w-4 animate-spin" /> : <Send className="h-4 w-4" />}Send</button>
                                <button type="button" onClick={() => setConfirmSend(false)} className="h-11 rounded-xl border border-green-200 bg-white font-bold text-green-800">Cancel</button>
                            </div>
                        </div>
                    ) : (
                        <button type="button" onClick={() => setConfirmSend(true)} disabled={!tail}
                            className="flex h-12 w-full items-center justify-center gap-2 rounded-2xl bg-orange-500 font-black text-white shadow-md shadow-orange-500/20 disabled:opacity-50">
                            <Send className="h-4 w-4" />{d.form_sent_at ? "Send the form again" : "Send form on WhatsApp"}
                        </button>
                    )}
                    <div className="grid grid-cols-2 gap-2.5">
                        <button type="button" onClick={copyLink} disabled={busy === "link"} className="flex h-11 items-center justify-center gap-2 rounded-2xl border border-slate-200 text-sm font-bold text-slate-700">
                            {busy === "link" ? <Loader2 className="h-4 w-4 animate-spin" /> : <Copy className="h-4 w-4" />}Copy link
                        </button>
                        <button type="button" onClick={() => setMode("fill")} className="flex h-11 items-center justify-center gap-2 rounded-2xl border border-slate-200 text-sm font-bold text-slate-700">
                            <PenLine className="h-4 w-4" />Fill it myself
                        </button>
                    </div>
                </section>
            ) : d.application && (
                <section className={cn(card, "space-y-3 p-4")}>
                    <div className="flex items-baseline justify-between gap-2">
                        <h3 className="flex items-center gap-2 font-black text-slate-900"><ClipboardList className="h-4 w-4 text-orange-500" />Application</h3>
                        <span className="text-[11px] text-slate-500">{d.filled_by === "asm" ? "By you" : "By the applicant"} · {shortDay(d.filled_at)}</span>
                    </div>
                    <ApplicationSummary app={d.application} />
                    {d.filled_by === "asm" && <button type="button" onClick={() => setMode("fill")} className="h-11 w-full rounded-2xl border border-slate-200 text-sm font-bold text-slate-700">Change application</button>}
                    <div className="border-t border-slate-100 pt-3">
                        <h4 className="mb-2 text-sm font-black text-slate-900">Your assessment</h4>
                        {d.assessment && Object.values(d.assessment).some(v => v != null && v !== "") ? <AssessmentSummary a={d.assessment} /> : <p className="text-sm text-slate-500">Not added yet.</p>}
                        <button type="button" onClick={() => setMode("assess")} className="mt-3 h-11 w-full rounded-2xl bg-slate-900 text-sm font-bold text-white">{d.assessment ? "Change assessment" : "Add my assessment"}</button>
                    </div>
                </section>
            )}

            {/* Status and a note */}
            <section className={cn(card, "space-y-3 p-4")}>
                <h3 className="font-black text-slate-900">Status</h3>
                <div className="flex flex-wrap gap-1.5">
                    {STATUSES.map(s => (
                        <button key={s.id} type="button" disabled={busy === "status" || d.status === s.id}
                            onClick={() => NOTE_FOR.has(s.id) ? setClosing({ to: s.id, label: s.label, why: "" })
                                : act("status", () => api.put(`/asm-portal/franchise-enquiries/${id}`, { status: s.id }), `Marked ${s.label.toLowerCase()}`)}
                            className={cn("h-9 rounded-full px-3.5 text-[13px] font-bold transition", d.status === s.id ? "bg-slate-900 text-white" : closing?.to === s.id ? "border-2 border-orange-400 bg-orange-50 text-orange-800" : "border border-slate-200 bg-white text-slate-600 active:bg-slate-50")}>
                            {s.label}
                        </button>
                    ))}
                </div>
                {closing && (
                    <div className="grid gap-2 rounded-xl border border-orange-200 bg-orange-50/60 p-3">
                        <label htmlFor="fe-why" className="text-[13px] font-bold text-slate-700">Why is it {closing.label.toLowerCase()}?<span className="text-orange-600"> *</span></label>
                        <textarea id="fe-why" rows={3} autoFocus value={closing.why} onChange={e => setClosing({ ...closing, why: e.target.value })}
                            className="rounded-xl border border-slate-200 bg-white px-3.5 py-2.5 text-[15px] outline-none focus:border-orange-400 focus:ring-4 focus:ring-orange-100" />
                        <div className="flex gap-2">
                            <button type="button" disabled={!closing.why.trim() || busy === "status"}
                                onClick={async () => { if (await act("status", () => api.put(`/asm-portal/franchise-enquiries/${id}`, { status: closing.to, note: closing.why.trim() }), `Marked ${closing.label.toLowerCase()}`)) setClosing(null); }}
                                className="flex h-11 flex-1 items-center justify-center gap-2 rounded-xl bg-orange-500 text-sm font-black text-white disabled:bg-slate-200 disabled:text-slate-400">
                                {busy === "status" && <Loader2 className="h-4 w-4 animate-spin" />}Mark {closing.label.toLowerCase()}
                            </button>
                            <button type="button" disabled={busy === "status"} onClick={() => setClosing(null)} className="h-11 rounded-xl border border-slate-200 bg-white px-4 text-sm font-bold text-slate-600">Cancel</button>
                        </div>
                    </div>
                )}
                <div className="flex gap-2">
                    <input id="fe-note" value={note} onChange={e => setNote(e.target.value)} placeholder="Add a note" aria-label="Note"
                        className="h-11 min-w-0 flex-1 rounded-xl border border-slate-200 px-3.5 text-[15px] outline-none focus:border-orange-400 focus:ring-4 focus:ring-orange-100" />
                    <button type="button" aria-label="Save note" disabled={!note.trim() || busy === "note"} onClick={async () => { if (await act("note", () => api.put(`/asm-portal/franchise-enquiries/${id}`, { note }), "Note saved")) setNote(""); }}
                        className="grid h-11 w-11 shrink-0 place-items-center rounded-xl bg-orange-500 text-white disabled:bg-slate-200 disabled:text-slate-400">
                        {busy === "note" ? <Loader2 className="h-4 w-4 animate-spin" /> : <Send className="h-4 w-4" />}
                    </button>
                </div>
            </section>

            {/* Details */}
            <dl className={cn(card, "divide-y divide-slate-100 overflow-hidden")}>
                {rows.filter(r => r.value).map(r => (
                    <div key={r.label} className="flex items-start gap-3 px-4 py-3">
                        <r.icon className="mt-0.5 h-4 w-4 shrink-0 text-slate-400" />
                        <dt className="w-20 shrink-0 text-sm text-slate-500">{r.label}</dt>
                        <dd className="min-w-0 flex-1 break-words text-sm font-semibold text-slate-800">{r.value}</dd>
                    </div>
                ))}
            </dl>

            {/* History */}
            {d.history.length > 0 && (
                <section className={cn(card, "p-4")}>
                    <h3 className="mb-3 font-black text-slate-900">History</h3>
                    <ol className="relative space-y-3 border-l-2 border-slate-100 pl-4">
                        {[...d.history].reverse().map((h, i) => (
                            <li key={i} className="relative">
                                <span className={cn("absolute -left-[21px] top-1.5 h-2.5 w-2.5 rounded-full ring-4 ring-white", i === 0 ? "bg-orange-500" : "bg-slate-300")} />
                                <p className="break-words text-sm text-slate-800">{historyText(h)}</p>
                                <p className="text-[11px] text-slate-400">{when(h.at)}{h.by ? ` · ${h.by}` : ""}</p>
                            </li>
                        ))}
                    </ol>
                </section>
            )}
        </div>
    );
}

/** The ASM's assessment alone, once the applicant has filled the application. */
function AssessView({ d, back, onSaved }: { d: EnquiryDetail; back: React.ReactNode; onSaved: (e: EnquiryDetail) => void }) {
    const { toast } = useToast();
    const [a, setA] = useState<Record<string, string>>(toFields(d.assessment as any, blankAssessment()));
    const [busy, setBusy] = useState(false);
    const pick = (k: string) => (v: string) => setA(x => ({ ...x, [k]: v }));
    const save = async () => {
        setBusy(true);
        try { const r = await api.put(`/asm-portal/franchise-enquiries/${d.id}/assessment`, a); onSaved(r.data.enquiry); toast({ title: "Assessment saved" }); }
        catch (e) { toast({ title: "Could not save", description: getErrorMessage(e, "Try again"), variant: "destructive" }); }
        finally { setBusy(false); }
    };
    const field = "h-12 w-full rounded-xl border border-slate-200 bg-white px-3.5 text-base outline-none focus:border-orange-400 focus:ring-4 focus:ring-orange-100";
    return (
        <div className="space-y-3">
            {back}
            <section className={cn(card, "overflow-hidden")}>
                <div className="border-b border-slate-100 px-4 pb-3 pt-4">
                    <h2 className="text-lg font-black text-slate-900">Your assessment</h2>
                    <p className="text-xs text-slate-500">{d.name}</p>
                </div>
                <div className="grid gap-5 px-4 py-5">
                    <Field label="Approach"><Choice label="Approach" value={a.approach ?? ""} options={APPROACHES} onChange={pick("approach")} /></Field>
                    <Field label="Shop category"><Choice label="Shop category" value={a.shop_category ?? ""} options={SHOP_CATEGORIES} onChange={pick("shop_category")} /></Field>
                    <Field label="Potential of area"><Choice label="Potential of area" value={a.area_potential ?? ""} options={AREA_POTENTIAL} onChange={pick("area_potential")} /></Field>
                    <Field label="Market reputation"><Choice label="Market reputation" value={a.market_reputation ?? ""} options={REPUTATION} onChange={pick("market_reputation")} /></Field>
                    <Field label="Nearest Autoform dealer"><input id="as-dealer" className={field} value={a.nearest_dealer ?? ""} onChange={e => setA(x => ({ ...x, nearest_dealer: e.target.value }))} /></Field>
                    <Field label="Its distance" hint="km"><input id="as-km" className={field} inputMode="decimal" value={a.nearest_dealer_km ?? ""} onChange={e => setA(x => ({ ...x, nearest_dealer_km: e.target.value.replace(/[^\d.]/g, "") }))} /></Field>
                    <Field label="Distributor go-ahead"><Choice label="Distributor go-ahead" value={a.distributor_go_ahead ?? ""} options={GO_AHEAD} onChange={pick("distributor_go_ahead")} /></Field>
                    <Field label="Agreement on legal policies"><Choice label="Agreement on legal policies" value={a.legal_agreement ?? ""} options={LEGAL_AGREEMENT} onChange={pick("legal_agreement")} /></Field>
                        <Field label="Franchise / licence fee"><Choice label="Franchise / licence fee" value={a.fee_status ?? ""} options={FEE_STATUS} onChange={pick("fee_status")} /></Field>
                        {a.fee_status === "Partially received" && <Field label="Amount received" need hint="₹"><input id="as-fee" className={field} inputMode="decimal" value={a.fee_received_amount ?? ""} onChange={e => setA(x => ({ ...x, fee_received_amount: e.target.value.replace(/[^\d.]/g, "") }))} /></Field>}
                </div>
                <div className="border-t border-slate-100 bg-slate-50/60 px-4 py-3.5">
                    <button type="button" disabled={busy} onClick={save} className="flex h-12 w-full items-center justify-center gap-2 rounded-2xl bg-orange-500 font-black text-white shadow-md shadow-orange-500/20 disabled:opacity-60">
                        {busy ? <Loader2 className="h-4 w-4 animate-spin" /> : <Check className="h-4 w-4" />}Save assessment
                    </button>
                </div>
            </section>
        </div>
    );
}
