import { vehicleNumberOf } from "@/lib/vehicleNumber";
import { useEffect, useMemo, useState } from "react";
import { ChevronLeft, ChevronRight, Eye, FileQuestion, HelpCircle, IndianRupee, Loader2, Phone, Plus, Search, ShieldCheck } from "lucide-react";
import { Button } from "@/components/ui/button";
import { Input } from "@/components/ui/input";
import { Textarea } from "@/components/ui/textarea";
import { useToast } from "@/hooks/use-toast";
import api, { getErrorMessage } from "@/lib/api";
import { cn } from "@/lib/utils";
import { useAuth } from "@/contexts/AuthContext";
import { productsForBrand } from "@/lib/brand";
import { decisionText, day, guessMaterial, NEEDS_DESCRIPTION, PROBLEMS, REQUEST_TYPES, PAUSED_REQUEST_TYPES, useClaimMaterials, useClaimComponents, type Claim, type ClaimStatus, type ClaimWarranty, type RequestType } from "@/lib/claims";
import {
    ChipRow, ClaimStatusPill, ClaimTimeline, ConsentBox, FormStep, VehiclePhoto, EMPTY_VEHICLE, FilePicker, MediaGrid,
    MaterialPicker, MobileActionBar, ProblemPicker, STEP_ID, StepJump, VehicleFields, WarrantySections, claimForm, missingForRequest, vehicleValueOf, type VehicleValue,
} from "@/components/claims/ClaimParts";
import { CompareTable, RequestTag, StageDates, StatusHero } from "@/components/claims/ClaimView";
import { ChangeRequestBox, ClaimChange } from "@/components/claims/ClaimChange";
import ClaimProcess from "@/pages/ClaimProcess";

const TABS: { key: string; label: string; statuses: ClaimStatus[] }[] = [
    { key: 'verify', label: 'To verify', statuses: ['verify'] },
    { key: 'consent', label: 'Customer to agree', statuses: ['consent'] },
    { key: 'plant', label: 'With the plant', statuses: ['review', 'on_hold', 'plan', 'production', 'ready'] },
    { key: 'fit', label: 'To fit / repair', statuses: ['repair', 'dispatched'] },
    { key: 'done', label: 'Done', statuses: ['closed', 'rejected', 'declined'] },
];

/**
 * The store's claims: verify what customers request, get their agreement to a
 * charge, confirm fitting, and raise one for a customer at the counter. A
 * distributor also sees its stores' claims here, to follow, not to act on.
 */
export const FranchiseClaims = () => {
    const { toast } = useToast();
    const [claims, setClaims] = useState<Claim[]>([]);
    const [watched, setWatched] = useState<Claim[]>([]);
    const [loading, setLoading] = useState(true);
    const [tab, setTab] = useState('verify');
    const [view, setView] = useState<'list' | 'raise' | 'how' | number>('list');

    const load = async () => {
        try {
            const r = await api.get('/claims/store');
            setClaims(r.data.claims ?? []);
            setWatched(r.data.distributor_claims ?? []);
            if (!(r.data.claims ?? []).length && (r.data.distributor_claims ?? []).length) setTab('stores');
        } catch (e) {
            toast({ variant: "destructive", title: "Could not load claims", description: getErrorMessage(e, "Try again in a moment.") });
        } finally {
            setLoading(false);
        }
    };
    useEffect(() => { load(); }, []);
    const put = (c: Claim) => setClaims(prev => prev.some(x => x.id === c.id) ? prev.map(x => x.id === c.id ? c : x) : [c, ...prev]);

    if (view === 'how') return (
        <div className="space-y-2">
            <button onClick={() => setView('list')} className="mt-10 md:mt-16 ml-4 inline-flex h-11 items-center gap-1 rounded-xl px-3 text-sm font-semibold hover:bg-gray-100"><ChevronLeft className="h-4 w-4" />Back to claims</button>
            <ClaimProcess />
        </div>
    );
    if (view === 'raise') return <StoreRaise onBack={() => setView('list')} onDone={c => { put(c); setView(c.id); }} />;
    if (typeof view === 'number') {
        const c = claims.find(x => x.id === view) ?? watched.find(x => x.id === view);
        if (c) return <StoreClaim claim={c} onBack={() => setView('list')} onChange={put} />;
    }

    const tabs = watched.length ? [...TABS, { key: 'stores', label: "My stores' claims", statuses: [] as ClaimStatus[] }] : TABS;
    const shown = tab === 'stores' ? watched : claims.filter(c => TABS.find(t => t.key === tab)?.statuses.includes(c.status));
    const raise = (
        <Button className="h-12 w-full rounded-xl bg-orange-700 text-base font-bold hover:bg-orange-800 sm:h-11 sm:w-auto sm:text-sm" onClick={() => setView('raise')}>
            <Plus className="mr-1 h-5 w-5 sm:h-4 sm:w-4" />Request for a customer
        </Button>
    );
    /* Mobile first: the request button sits at the bottom within thumb reach, the tabs scroll sideways (the page header above stays put), and each claim is one full-width card. */
    return (
        <div className="mb-6 mt-6 space-y-3 sm:space-y-4 md:mt-14">
            <div className="flex items-start justify-between gap-3">
                <div className="min-w-0">
                    <h1 className="text-xl font-extrabold text-gray-900 sm:text-2xl">Warranty claim / alteration</h1>
                    <p className="text-sm text-gray-500">Verify the request, the plant decides, then fit or repair.</p>
                </div>
                <div className="flex shrink-0 items-center gap-2">
                    <Button variant="outline" className="h-11 rounded-xl px-3" onClick={() => setView('how')} aria-label="How it works">
                        <HelpCircle className="h-5 w-5 sm:mr-1 sm:h-4 sm:w-4" /><span className="hidden sm:inline">How it works</span>
                    </Button>
                    <div className="hidden sm:block">{raise}</div>
                </div>
            </div>
            <div>
                <ChipRow>
                    {tabs.map(t => {
                        const n = t.key === 'stores' ? watched.length : claims.filter(c => t.statuses.includes(c.status)).length;
                        return (
                            <button key={t.key} onClick={() => setTab(t.key)} className={cn("flex h-10 items-center gap-1.5 whitespace-nowrap rounded-full px-4 text-sm font-semibold",
                                tab === t.key ? "bg-gray-900 text-white" : "border border-gray-300 bg-white text-gray-800")}>
                                {t.label}
                                {n > 0 && <span className={cn("min-w-[20px] rounded-full px-1.5 text-center text-xs font-extrabold", tab === t.key ? "bg-white text-gray-900" : "bg-orange-100 text-orange-800")}>{n}</span>}
                            </button>
                        );
                    })}
                </ChipRow>
            </div>
            {loading ? <div className="flex justify-center py-16"><Loader2 className="h-6 w-6 animate-spin text-orange-600" /></div>
                : !shown.length ? <p className="rounded-2xl border border-dashed border-gray-300 bg-white p-8 text-center text-sm text-gray-500">Nothing here.</p>
                    : (
                        <div className="grid gap-2.5 sm:gap-3 md:grid-cols-2">
                            {shown.map(c => (
                                <button key={c.id} onClick={() => setView(c.id)} className="flex w-full items-center gap-3 rounded-2xl border border-gray-200 bg-white p-3.5 text-left hover:border-orange-300 active:bg-orange-50/40 sm:p-4">
                                    <div className="min-w-0 flex-1 space-y-1">
                                        <div className="flex items-start justify-between gap-2">
                                            <p className="min-w-0 truncate text-[15px] font-extrabold text-gray-900">{c.snapshot?.customer_name}</p>
                                            <ClaimStatusPill status={c.status} who="store" className="shrink-0" />
                                        </div>
                                        <p className="truncate text-sm font-semibold text-gray-700">{c.snapshot?.product_name} · {c.problem_text}</p>
                                        <div className="flex flex-wrap items-center gap-1.5 text-xs font-semibold text-gray-500">
                                            <span>{c.claim_no}{c.kind === 'alteration' ? ' · Alteration' : ''}</span>
                                            <span aria-hidden>·</span>
                                            <span>{day(c.created_at)}</span>
                                            <span aria-hidden>·</span>
                                            <span>{c.watching ? (c.store_name ?? 'store') : c.raised_by_role === 'customer' ? 'by customer' : c.raised_via === 'admin' ? 'by head office' : 'by you'}</span>
                                            <RequestTag c={c} />
                                        </div>
                                        {c.plan?.edd && ['production', 'ready'].includes(c.status) && <p className="text-xs font-semibold text-indigo-700">Expected by {day(c.plan.edd)}</p>}
                                        {c.dispatch && c.status === 'dispatched' && <p className="text-xs font-semibold text-sky-700">Docket {c.dispatch.docket} · sent {day(c.dispatch.date)}</p>}
                                        {c.change_request && <p className="text-xs font-semibold text-amber-700">Change asked · waiting for the plant</p>}
                                    </div>
                                    <ChevronRight className="h-5 w-5 shrink-0 text-gray-400" aria-hidden />
                                </button>
                            ))}
                        </div>
                    )}
            <MobileActionBar>{raise}</MobileActionBar>
        </div>
    );
};

/* ─── One claim ──────────────────────────────────────────────────────────── */

const vehicleOf = (c: Claim): VehicleValue => vehicleValueOf(c.vehicle);

const StoreClaim = ({ claim, onBack, onChange }: { claim: Claim; onBack: () => void; onChange: (c: Claim) => void }) => {
    const { toast } = useToast();
    const [c, setC] = useState(claim);
    const [busy, setBusy] = useState(false);
    const [photos, setPhotos] = useState<File[]>([]);
    const [vehiclePhoto, setVehiclePhoto] = useState<File[]>([]);
    const [note, setNote] = useState('');
    // The store's corrections, starting from what the customer sent.
    const [vehicle, setVehicle] = useState<VehicleValue>(vehicleOf(claim));
    const [problem, setProblem] = useState(claim.problem);
    const [description, setDescription] = useState(claim.description ?? '');
    const materials = useClaimMaterials();
    const [material, setMaterial] = useState('');
    const asksMaterial = claim.snapshot?.product_type === 'seat-cover' && materials.length > 0;
    useEffect(() => { setMaterial(claim.vehicle?.material || guessMaterial(claim.snapshot?.product_name, materials)); }, [claim.id, materials]);

    useEffect(() => {
        api.get(`/claims/${claim.id}`).then(r => {
            setC(r.data.claim); onChange(r.data.claim);
            setVehicle(vehicleOf(r.data.claim)); setProblem(r.data.claim.problem); setDescription(r.data.claim.description ?? '');
        }).catch(() => {});
    }, [claim.id]);

    const step = async (fields: Record<string, unknown>, title: string, files: File[] = []) => {
        setBusy(true);
        try {
            const fd = await claimForm(fields, { photos: files, vehicle_photo: vehiclePhoto });
            const r = await api.post(`/claims/${c.id}/action`, fd);
            const n = { ...c, ...r.data.claim };
            setC(n); onChange(n); setPhotos([]); setVehiclePhoto([]); setNote('');
            toast({ title });
        } catch (e) {
            toast({ variant: "destructive", title: "Not saved", description: getErrorMessage(e, "Try again in a moment.") });
        } finally {
            setBusy(false);
        }
    };

    const d = c.decision;
    const ask = useMemo(() => [...(c.history ?? [])].reverse().find(h => h.action === 'ask_more' && !h.undone && c.status === 'verify'), [c]);
    const airbags = c.snapshot?.product_type === 'seat-cover';
    const s = c.snapshot;

    return (
        <div className="space-y-4 mb-6 mt-8 md:mt-14">
            <button onClick={onBack} className="inline-flex h-11 items-center gap-1 rounded-xl px-3 text-sm font-semibold hover:bg-gray-100"><ChevronLeft className="h-4 w-4" />All claims</button>
            {c.watching && (
                <p className="flex items-center gap-2 rounded-xl bg-blue-50 px-4 py-2.5 text-sm text-blue-900"><Eye className="h-4 w-4" />A claim at {c.store_name ?? 'one of your stores'}. You can follow it here; the store and the plant act on it.</p>
            )}
            <StatusHero c={c} who="store" />
            <StageDates c={c} />

            <section className="rounded-2xl border border-gray-200 bg-white p-4 sm:p-5 flex flex-wrap items-center justify-between gap-3">
                <div className="min-w-0 space-y-0.5">
                    <p className="text-base sm:text-lg font-extrabold text-gray-900">{[s?.customer_name, s?.product_name].filter(Boolean).join(' · ')}</p>
                    <p className="text-sm text-gray-600">{[s?.car, vehicleNumberOf(s?.registration_number), `UID ${c.warranty_uid}`].filter(Boolean).join(' · ')}</p>
                    {c.counts && (
                        <p className="text-xs font-semibold text-blue-800">
                            {c.counts.on_warranty > 1 ? `Claim ${c.counts.on_warranty} on this warranty` : '1st claim on this warranty'} · {c.counts.approved_before} approved before
                        </p>
                    )}
                </div>
                {s?.customer_phone && !c.watching && (
                    <a href={`tel:${s.customer_phone}`} className="inline-flex h-11 w-full sm:w-auto justify-center items-center gap-1.5 rounded-xl border border-gray-300 px-4 text-sm font-semibold text-gray-900 no-underline hover:bg-gray-50">
                        <Phone className="h-4 w-4" />Call customer
                    </a>
                )}
            </section>

            <CompareTable c={c} who="store" />

            {((c.verification && c.status !== 'verify') || d) && (
                <div className="grid gap-3 md:grid-cols-2">
                    {c.verification && c.status !== 'verify' && (
                        <section className="rounded-2xl border border-gray-200 bg-white p-4 sm:p-5 space-y-1.5 text-sm text-gray-800">
                            <p className="text-[11px] font-bold uppercase tracking-wider text-gray-500">Store verification · {day(c.verification.at)}</p>
                            {c.verification.remarks && <p>{c.verification.remarks}</p>}
                            {c.verification.corrections.length > 0 && <ul className="list-disc pl-5 text-xs text-gray-600">{c.verification.corrections.map((x, i) => <li key={i}>{x}</li>)}</ul>}
                            <MediaGrid urls={c.verification.photos} claimId={c.id} />
                        </section>
                    )}
                    {d && (
                        <section className={cn("rounded-2xl border p-4 sm:p-5 space-y-1.5 text-sm", d.outcome === 'reject' ? "border-red-200 bg-red-50 text-red-900" : "border-gray-200 bg-white text-gray-800")}>
                            <p className="text-[11px] font-bold uppercase tracking-wider text-gray-500">Plant decision · {day(d.at)}</p>
                            <p className="font-bold">{decisionText(c)}</p>
                            {d.remarks && <p>{d.remarks}</p>}
                            {d.old_part && <p className="text-xs text-gray-600">Old part: {d.old_part === 'return' ? 'send back' : 'scrap'}</p>}
                            {c.consent && <p className="text-xs text-gray-600">{c.consent.agreed ? 'Charge agreed' : 'Charge declined'} by the {c.consent.by === 'customer' ? 'customer' : 'store for the customer'} · {day(c.consent.at)}</p>}
                        </section>
                    )}
                </div>
            )}

            <ChangeRequestBox c={c} />
            <ClaimChange c={c} who="store" onSaved={n => { setC(n); onChange(n); }} />

            {c.actions.some(a => ['verify', 'consent', 'fitted'].includes(a)) && (
                <div className="rounded-2xl border border-gray-200 bg-white p-4 sm:p-5 md:p-6 space-y-5">
                {c.actions.includes('verify') && (
                    <section id={STEP_ID} className="scroll-mt-20 space-y-4">
                        <p className="text-base font-extrabold text-gray-900">Verify and send to the plant</p>
                        {ask?.note && <p className="rounded-xl bg-orange-50 px-4 py-2.5 text-sm text-orange-900"><b>The plant asks:</b> {ask.note}</p>}
                        <div className="space-y-1.5">
                            <p className="text-sm font-semibold">Vehicle (correct it if needed)</p>
                            <VehicleFields value={vehicle} onChange={setVehicle} airbags={airbags} registered={c.snapshot?.car} plant />
                            {!c.vehicle?.photo && <VehiclePhoto files={vehiclePhoto} onChange={setVehiclePhoto} />}
                        </div>
                        {asksMaterial && <MaterialPicker options={materials} value={material} onChange={setMaterial} />}
                        <div className="space-y-1.5">
                            <p className="text-sm font-semibold">Issue (correct it if needed)</p>
                            <ProblemPicker options={Object.keys(PROBLEMS)} value={problem} onChange={setProblem} />
                            <Textarea value={description} onChange={e => setDescription(e.target.value)} rows={2} placeholder={NEEDS_DESCRIPTION.includes(problem) ? 'Describe the problem (needed)' : 'Description'} />
                        </div>
                        <div className="space-y-1.5">
                            <p className="text-sm font-semibold">Your photos (optional)</p>
                            <FilePicker files={photos} onChange={setPhotos} max={5} />
                        </div>
                        <label className="block space-y-1.5 text-sm font-semibold">Remarks for the plant
                            <Textarea value={note} onChange={e => setNote(e.target.value)} rows={3} className="font-normal" placeholder="What you saw, how big the problem is, what is needed" />
                        </label>
                        <Button disabled={busy} className="h-12 w-full sm:w-auto rounded-xl bg-orange-700 hover:bg-orange-800 font-bold px-6"
                            onClick={() => step({ action: 'verify', note, problem, description, ...vehicle, ...(asksMaterial ? { material } : {}) }, 'Verified and sent to the plant', photos)}>
                            {busy ? <Loader2 className="h-5 w-5 animate-spin" /> : 'Verified, send to the plant'}
                        </Button>
                    </section>
                )}

                {c.actions.includes('consent') && (
                    <ConsentBox who="store" busy={busy}
                        onAgree={n => step({ action: 'consent', agree: true, note: n }, 'Agreement recorded: the plant goes ahead')}
                        onDecline={n => step({ action: 'decline', note: n }, 'Recorded that the customer declined')} />
                )}

                {c.actions.includes('fitted') && (
                    <section id={STEP_ID} className="scroll-mt-20 space-y-3">
                        <p className="text-base font-extrabold text-gray-900">{d?.outcome === 'repair_store' ? 'Repaired?' : 'Reached and fitted?'}</p>
                        <FilePicker files={photos} onChange={setPhotos} max={5} hint="A photo after the work (optional)." />
                        <Input value={note} onChange={e => setNote(e.target.value)} placeholder="Note (optional)" className="h-11 max-w-md" />
                        <Button disabled={busy} className="h-12 w-full sm:w-auto rounded-xl bg-orange-700 hover:bg-orange-800 font-bold px-6"
                            onClick={() => step({ action: 'fitted', note }, d?.outcome === 'repair_store' ? 'Marked repaired: claim closed' : 'Marked fitted: claim closed', photos)}>
                            {busy ? <Loader2 className="h-5 w-5 animate-spin" /> : d?.outcome === 'repair_store' ? 'Mark repaired' : 'It reached us and is fitted'}
                        </Button>
                    </section>
                )}
                </div>
            )}

            <details className="rounded-2xl border border-gray-200 bg-white p-4 sm:p-5">
                <summary className="cursor-pointer text-sm font-bold text-gray-900">Full history{c.history?.length ? ` (${c.history.length})` : ''}</summary>
                <div className="mt-3"><ClaimTimeline history={c.history} who="store" /></div>
            </details>
            <StepJump label={c.actions.includes('verify') ? 'Verify and send to the plant'
                : c.actions.includes('consent') ? "Record the customer's answer"
                    : c.actions.includes('fitted') ? (d?.outcome === 'repair_store' ? 'Mark repaired' : 'Mark reached and fitted') : null} />
        </div>
    );
};

/* ─── Request for a customer ─────────────────────────────────────────────── */

/** The icon of each kind of request. */
const KIND_ICON: Record<RequestType, typeof ShieldCheck> = { warranty: ShieldCheck, chargeable: IndianRupee, unregistered: FileQuestion };

/** What the store enters for a customer whose warranty is not on the portal. */
const EMPTY_UNREG = { customer_name: '', customer_phone: '', product_name: '', registration_number: '', purchase_date: '', bill_no: '' };

/** A product of the warranty list, and the warranty's product type for it. */
interface ListProduct { name: string; type: string; brand?: string | null; warranty_years?: string | null }
const PRODUCT_TYPE: Record<string, string> = { seat_cover: 'seat-cover', ev_product: 'ev-products' };
type Unreg = typeof EMPTY_UNREG;

/** What is still missing from those details, in the words a toast shows; null when complete. */
function missingUnregistered(u: Unreg): string | null {
    if (u.customer_name.trim().length < 2) return "Enter the customer's name";
    if (!/^[6-9]\d{9}$/.test(u.customer_phone.replace(/\D/g, '').slice(-10))) return "Enter the customer's 10-digit phone number";
    if (!u.product_name) return 'Choose the product / design';
    if (!u.purchase_date) return 'Enter the fitting date as on the bill';
    return null;
}

/** Those details shaped as a warranty, so the rest of the form reads them as it reads a registration. */
function unregisteredCard(u: Unreg, product?: ListProduct): ClaimWarranty {
    const productType = PRODUCT_TYPE[product?.type ?? ''] ?? 'seat-cover';
    return {
        uid: '', product_type: productType, product_name: u.product_name, customer_name: u.customer_name, customer_phone: u.customer_phone,
        car: null, registration_number: u.registration_number || null, warranty_type: product?.warranty_years ?? '', cover_start: null, cover_end: null, fitted_store: null,
        status: 'validated', store_id: null, covered: false, why: null, claimable: true, problems: Object.keys(PROBLEMS), asks_airbags: productType === 'seat-cover',
    };
}

/** preset: a warranty already chosen (e.g. from Old warranties); backLabel names where Back goes. */
/*
 * forStore: head office raising the claim on a store's behalf (Admin › Claims,
 * 7 Dec 2026): the same form, for that store. The claim then waits for the
 * store to verify it.
 */
export const StoreRaise = ({ onBack, onDone, preset, backLabel, forStore }: { onBack: () => void; onDone: (c: Claim) => void; preset?: ClaimWarranty; backLabel?: string; forStore?: { id: string; name: string; brand?: string | null; by?: 'admin' | 'asm' } }) => {
    /* Head office's raise endpoints, or the ASM's for their own stores (9 Dec 2026). */
    const raiseBase = forStore?.by === 'asm' ? '/asm-portal/claims/raise' : '/claims/admin/raise';
    const raiser = forStore?.by === 'asm' ? 'ASM' : 'Head office';
    const { toast } = useToast();
    const { user } = useAuth();
    // The warranty products, as on the registration form: an Autocruze store sees only Autocruze's.
    const [products, setProducts] = useState<ListProduct[]>([]);
    useEffect(() => {
        api.get('/public/products').then(r => setProducts((r.data.products ?? []).filter((p: ListProduct) => p.type in PRODUCT_TYPE))).catch(() => setProducts([]));
    }, []);
    const brandProducts = useMemo(() => productsForBrand(products, forStore ? forStore.brand : (user as any)?.brand), [products, forStore?.brand, user]);
    const [q, setQ] = useState('');
    const [searching, setSearching] = useState(false);
    // The store's own approved warranties, listed straight away; typing filters them.
    const [own, setOwn] = useState<ClaimWarranty[] | null>(null);
    // Results of a search across all stores, for a car fitted somewhere else.
    const [found, setFound] = useState<ClaimWarranty[] | null>(null);
    const [picked, setW] = useState<ClaimWarranty | null>(preset ?? null);
    // What the store asks for (7 Dec 2026): a warranty claim, a chargeable request, or a customer with no warranty on the portal.
    const [type, setType] = useState<RequestType>('warranty');
    // Head office raises every kind; the store and the ASM only those not paused.
    const kinds = (Object.keys(REQUEST_TYPES) as RequestType[]).filter(k => forStore?.by === 'admin' || !PAUSED_REQUEST_TYPES.includes(k));
    const [unreg, setUnreg] = useState(EMPTY_UNREG);
    const [bill, setBill] = useState<File[]>([]);
    // The bill is asked only where it is the proof: no warranty on the portal (9 Dec 2026).
    const askBill = type === 'unregistered';
    const [agreed, setAgreed] = useState(false);
    // No warranty on the portal: what the store enters stands in for the registration.
    const w: ClaimWarranty | null = type === 'unregistered' ? unregisteredCard(unreg, products.find(p => p.name === unreg.product_name)) : picked;
    const [vehicle, setVehicle] = useState<VehicleValue>(EMPTY_VEHICLE);
    const [problem, setProblem] = useState('');
    const [description, setDescription] = useState('');
    const [media, setMedia] = useState<File[]>([]);
    const [vehiclePhoto, setVehiclePhoto] = useState<File[]>([]);
    const [remarks, setRemarks] = useState('');
    const [sending, setSending] = useState(false);
    const components = useClaimComponents();
    const materials = useClaimMaterials();
    const [material, setMaterial] = useState('');
    const asksMaterial = w?.product_type === 'seat-cover' && materials.length > 0;
    useEffect(() => { setMaterial(guessMaterial(w?.product_name, materials)); }, [w, materials]);

    /* A chargeable request, or one with no registered warranty, may be for any issue: the plant decides. */
    const options = !w ? [] : type === 'warranty' ? w.problems : Object.keys(PROBLEMS);
    useEffect(() => { setProblem(options.length === 1 ? options[0] : ''); setVehicle(EMPTY_VEHICLE); }, [picked, type, w?.product_type]);

    /* A chargeable request lists every warranty, those whose period is over and the old (pre-portal) ones too. */
    const allWarranties = type === 'chargeable';
    useEffect(() => {
        setOwn(null);
        const params = { ...(forStore ? { store: forStore.id } : {}), ...(allWarranties ? { all: '1' } : {}) };
        const req = forStore ? api.get(`${raiseBase}/warranties`, { params }) : api.get('/claims/store/warranties', { params });
        req.then(r => setOwn(r.data.warranties ?? [])).catch(() => setOwn([]));
    }, [forStore?.id, allWarranties, raiseBase]); // eslint-disable-line react-hooks/exhaustive-deps
    const needle = q.trim().toLowerCase();
    const digits = needle.replace(/\D/g, '');
    const shownOwn = (own ?? []).filter(x => !needle
        || [x.customer_name, x.registration_number, x.uid, x.product_name].some(f => String(f ?? '').toLowerCase().includes(needle))
        || (digits.length >= 4 && String(x.customer_phone ?? '').replace(/\D/g, '').includes(digits)));
    const pickRow = (x: ClaimWarranty) => (
        <label key={x.uid} className={cn("flex gap-3 rounded-2xl border bg-white p-4", x.claimable ? "cursor-pointer" : "opacity-60",
            w?.uid === x.uid ? "border-2 border-orange-600" : "border-gray-200")}>
            <input type="radio" name="sw" disabled={!x.claimable} checked={w?.uid === x.uid} onChange={() => setW(x)} className="mt-1 h-4 w-4 accent-orange-600" />
            <span className="min-w-0 flex-1 text-sm">
                <span className="block font-bold text-gray-900">{x.customer_name}</span>
                <span className="block font-semibold text-gray-800">{x.product_name}</span>
                <span className="block text-gray-600">{[vehicleNumberOf(x.registration_number), x.customer_phone, `UID ${x.uid}`].filter(Boolean).join(' · ')}</span>
                <span className={cn("block text-xs font-semibold", x.covered ? "text-emerald-700" : "text-gray-500")}>{x.covered ? `Covered till ${day(x.cover_end)}` : x.cover_unknown ? x.why : x.claimable && type === 'warranty' ? `${x.why} · alteration only` : x.why}{x.fitted_store ? ` · fitted by ${x.fitted_store}` : ''}</span>
            </span>
        </label>
    );

    const search = async () => {
        setSearching(true);
        try {
            const r = forStore
                ? await api.get(`${raiseBase}/search`, { params: { q, store: forStore.id } })
                : await api.get('/claims/store/search', { params: { q } });
            setFound(r.data.warranties ?? []);
            setW(null);
        } catch (e) {
            toast({ variant: "destructive", title: "Search failed", description: getErrorMessage(e, "Try again in a moment.") });
        } finally {
            setSearching(false);
        }
    };
    const send = async () => {
        if (!w) return;
        if (type === 'unregistered') {
            const gap = missingUnregistered(unreg);
            if (gap) return toast({ variant: "destructive", title: gap });
        }
        const missing = missingForRequest({ problem, description, vehicle, airbags: w.asks_airbags, photos: media.filter(f => f.type.startsWith('image/')).length, needComponent: components.length > 0 });
        if (missing) return toast({ variant: "destructive", title: missing });
        if (asksMaterial && !material) return toast({ variant: "destructive", title: "Choose the material" });
        if (askBill && !bill.some(f => f.type.startsWith('image/'))) return toast({ variant: "destructive", title: "Add the photo of the bill / invoice" });
        if (type === 'chargeable' && !agreed) return toast({ variant: "destructive", title: "Tick that the customer has agreed to pay" });
        setSending(true);
        try {
            /* An old warranty says which old portal it is from: Autoform's and Autocruze's reused UIDs. */
            const fd = await claimForm({
                request_type: type,
                ...(type === 'unregistered' ? unreg : { warranty_uid: w.uid, ...(w.old ? { warranty_brand: w.brand ?? 'AF' } : {}) }),
                ...(type === 'chargeable' ? { customer_agreed: agreed ? 'yes' : '' } : {}),
                problem, description, remarks, ...vehicle, ...(asksMaterial ? { material } : {}),
            }, { media, bill: askBill ? bill : [], vehicle_photo: vehiclePhoto });
            if (forStore) fd.append('store_id', forStore.id);
            const r = await api.post(forStore ? raiseBase : '/claims/store', fd);
            toast(forStore
                ? { title: `Claim ${r.data.claim.claim_no} raised for ${forStore.name}`, description: 'The store verifies it next. The store and the customer are told.' }
                : { title: `Claim ${r.data.claim.claim_no} sent to the plant`, description: 'The customer is told too.' });
            onDone(r.data.claim);
        } catch (e) {
            toast({ variant: "destructive", title: "Claim not sent", description: getErrorMessage(e, "Try again in a moment.") });
        } finally {
            setSending(false);
        }
    };

    const photoCount = media.filter(f => f.type.startsWith('image/')).length;
    const billCount = bill.filter(f => f.type.startsWith('image/')).length;
    const setU = (k: keyof typeof EMPTY_UNREG) => (e: React.ChangeEvent<HTMLInputElement | HTMLSelectElement>) => setUnreg(u => ({ ...u, [k]: e.target.value }));
    const sendButton = (
        <Button onClick={send} disabled={sending} className="h-12 w-full sm:w-auto rounded-xl bg-orange-700 hover:bg-orange-800 text-base font-bold sm:px-8">
            {sending ? <Loader2 className="h-5 w-5 animate-spin" /> : forStore ? 'Raise for the store' : 'Send to the plant'}
        </Button>
    );

    return (
        <div className="mx-auto w-full max-w-3xl space-y-4 mb-6 mt-8 md:mt-14">
            <button onClick={onBack} className="inline-flex h-11 items-center gap-1 rounded-xl px-3 text-sm font-semibold hover:bg-gray-100"><ChevronLeft className="h-4 w-4" />{backLabel ?? 'All claims'}</button>
            <div className="px-1">
                <h1 className="text-2xl font-extrabold text-gray-900">{forStore ? `Request for ${forStore.name}` : 'Request for a customer'}</h1>
                <p className="text-sm text-gray-500">Warranty claim / alteration{forStore ? ` · raised by ${forStore.by === 'asm' ? 'you' : 'head office'}, verified by the store` : ''}</p>
            </div>

            {/* Mobile first: the kinds in one row with icons; the chosen one's meaning shows under them. Hidden when only one kind is open. */}
            {kinds.length > 1 && <section className="space-y-2.5 rounded-2xl border border-gray-200 bg-white p-3 sm:space-y-3 sm:p-5">
                <h2 className="px-1 text-base font-extrabold text-gray-900">What kind of request?</h2>
                <div role="radiogroup" aria-label="What kind of request?" className={cn("grid gap-2", kinds.length === 3 ? "grid-cols-3" : "grid-cols-2")}>
                    {kinds.map(k => {
                        const Icon = KIND_ICON[k];
                        const on = type === k;
                        return (
                            <button key={k} type="button" role="radio" aria-checked={on} onClick={() => setType(k)}
                                className={cn("flex min-h-[84px] flex-col items-center justify-center gap-1.5 rounded-xl px-1.5 py-2.5 text-center sm:min-h-[96px] sm:rounded-2xl",
                                    on ? "border-2 border-orange-600 bg-orange-50 text-orange-800" : "border border-gray-300 bg-white text-gray-700 hover:border-orange-300")}>
                                <span className={cn("flex h-9 w-9 items-center justify-center rounded-full", on ? "bg-orange-600 text-white" : "bg-gray-100 text-gray-600")}>
                                    <Icon className="h-5 w-5" aria-hidden />
                                </span>
                                <span className="text-[13px] font-extrabold leading-tight text-gray-900 sm:text-[15px]">{REQUEST_TYPES[k].label}</span>
                            </button>
                        );
                    })}
                </div>
                <p className="px-1 text-[13px] text-gray-600">{REQUEST_TYPES[type].hint}</p>
            </section>}

            {type === 'unregistered' ? (
                <FormStep n={1} title="Customer and product" done={!missingUnregistered(unreg)}>
                    <div className="grid gap-3 sm:grid-cols-2">
                        <label className="space-y-1.5 text-sm font-semibold">Customer name *<Input value={unreg.customer_name} onChange={setU('customer_name')} autoCapitalize="words" autoComplete="off" enterKeyHint="next" className="h-12 rounded-xl text-base" /></label>
                        <label className="space-y-1.5 text-sm font-semibold">Customer phone *<Input type="tel" value={unreg.customer_phone} onChange={setU('customer_phone')} inputMode="tel" autoComplete="off" maxLength={14} enterKeyHint="next" className="h-12 rounded-xl text-base" /></label>
                        <label className="space-y-1.5 text-sm font-semibold">Product / design *
                            <select value={unreg.product_name} onChange={setU('product_name')} className="h-12 w-full rounded-xl border border-gray-300 bg-white px-3 text-base font-semibold sm:text-sm">
                                <option value="">Choose the product</option>
                                {brandProducts.map(p => <option key={p.name} value={p.name}>{p.name}</option>)}
                            </select>
                        </label>
                        <label className="space-y-1.5 text-sm font-semibold">Fitting date (as on the bill) *<Input type="date" value={unreg.purchase_date} max={new Date().toISOString().slice(0, 10)} onChange={setU('purchase_date')} className="h-12 rounded-xl text-base" /></label>
                        <label className="space-y-1.5 text-sm font-semibold">Car number<Input value={unreg.registration_number} onChange={setU('registration_number')} autoCapitalize="characters" autoComplete="off" enterKeyHint="next" className="h-12 rounded-xl text-base uppercase" /></label>
                        <label className="space-y-1.5 text-sm font-semibold">Bill / invoice number<Input value={unreg.bill_no} onChange={setU('bill_no')} autoComplete="off" enterKeyHint="done" className="h-12 rounded-xl text-base" /></label>
                    </div>
                </FormStep>
            ) : (
            <FormStep n={1} title="Warranty" done={!!w}
                action={w && <button type="button" onClick={() => setW(null)} className="h-10 rounded-lg px-3 text-sm font-semibold text-orange-700 hover:bg-orange-50">Change</button>}>
                {/* Once a warranty is chosen the list folds away, so the form is right below it on a phone. */}
                {w ? <WarrantySections w={w}>{asksMaterial && <MaterialPicker options={materials} value={material} onChange={setMaterial} />}</WarrantySections> : <>
                    <form onSubmit={e => { e.preventDefault(); if (q.trim().length >= 4) search(); }} className="flex flex-col gap-2 sm:flex-row">
                        <Input value={q} onChange={e => { setQ(e.target.value); setFound(null); }} className="h-12 flex-1 rounded-xl" aria-label="Customer name, phone, UID or car number"
                            placeholder="Customer name, phone, UID or car number" />
                        <Button type="submit" variant="outline" disabled={searching || q.trim().length < 4} className="h-12 rounded-xl font-bold">
                            {searching ? <Loader2 className="h-4 w-4 animate-spin" /> : <><Search className="h-4 w-4 mr-1" />Search all stores</>}
                        </Button>
                    </form>
                    {found ? (
                        <div className="space-y-2">
                            <div className="flex items-center justify-between gap-2">
                                <p className="text-sm font-bold text-gray-900">Search results, all stores</p>
                                <button type="button" onClick={() => setFound(null)} className="text-sm font-semibold text-orange-700 hover:underline">{forStore ? "Back to the store's list" : 'Back to your list'}</button>
                            </div>
                            {!found.length && <p className="text-sm text-gray-500">No warranty found. Check the number and try again.</p>}
                            {found.map(pickRow)}
                        </div>
                    ) : (
                        <div className="space-y-2">
                            <p className="text-sm font-bold text-gray-900">
                                {forStore ? `${forStore.name}'s approved warranties` : "Your store's approved warranties"}{own ? ` · ${needle ? `${shownOwn.length} of ${own.length}` : own.length}` : ''}
                            </p>
                            {own === null ? <div className="flex justify-center py-6"><Loader2 className="h-5 w-5 animate-spin text-orange-600" /></div>
                                : !shownOwn.length ? (
                                    <p className="text-sm text-gray-500">
                                        {own.length ? (forStore ? "None of the store's warranties match." : 'None of your warranties match.') : (forStore ? 'No approved warranties at this store yet.' : 'No approved warranties at your store yet.')} Fitted somewhere else? Type the phone, UID or car number and press Search all stores.
                                    </p>
                                ) : (
                                    <div className="space-y-2 sm:max-h-[420px] sm:overflow-y-auto sm:pr-1">{shownOwn.slice(0, 100).map(pickRow)}</div>
                                )}
                            {shownOwn.length > 100 && <p className="text-xs text-gray-500">Showing the newest 100. Type to narrow the list.</p>}
                        </div>
                    )}
                </>}
            </FormStep>
            )}

            {w && (
                <>
                    <FormStep n={2} title="Vehicle" done={!!(vehicle.vehicle_make && vehicle.vehicle_model && (!w.asks_airbags || (vehicle.airbags && vehicle.major_colour && (!components.length || vehicle.component))))}>
                        <VehicleFields value={vehicle} onChange={setVehicle} airbags={w.asks_airbags} registered={w.car} plant />
                    </FormStep>
                    <FormStep n={3} title="Issue" done={!!problem}>
                        <ProblemPicker options={options} value={problem} onChange={setProblem} />
                        <Textarea value={description} onChange={e => setDescription(e.target.value)} rows={3} className="rounded-xl"
                            placeholder={NEEDS_DESCRIPTION.includes(problem) ? 'Describe the problem (needed)' : 'What the customer says (optional)'} />
                        {type === 'chargeable' && (
                            <label className={cn("flex min-h-[52px] cursor-pointer items-center gap-3 rounded-xl px-3 text-[15px] font-bold text-gray-900", agreed ? "bg-emerald-50" : "border-2 border-orange-300 bg-orange-50")}>
                                <input type="checkbox" checked={agreed} onChange={e => setAgreed(e.target.checked)} className="h-5 w-5 accent-orange-600" />
                                The customer has agreed to pay
                            </label>
                        )}
                    </FormStep>
                    {/* All the photos in one place: the seat cover and the problem, then the vehicle (30 Nov). */}
                    <FormStep n={4} title="Photos" note={askBill ? "The bill and at least one photo of the problem" : "At least one photo of the problem"} done={photoCount > 0 && (!askBill || billCount > 0)}>
                        {askBill && <div className="space-y-1.5">
                            <p className="text-sm font-semibold">Bill / invoice *</p>
                            <FilePicker files={bill} onChange={setBill} max={1} label="Add bill" hint="The date on it readable." />
                        </div>}
                        <div className="space-y-1.5">
                            <p className="text-sm font-semibold">{w.product_type === "seat-cover" ? "Seat cover and the problem *" : "The problem *"}</p>
                            <FilePicker files={media} onChange={setMedia} max={6} hint="A close-up of the problem and one of the whole seat or part." />
                        </div>
                        <VehiclePhoto files={vehiclePhoto} onChange={setVehiclePhoto} />
                    </FormStep>
                    <FormStep n={5} title={forStore ? `${raiser} remarks` : 'Your remarks for the plant'} done={!!remarks.trim()}>
                        <Textarea value={remarks} onChange={e => setRemarks(e.target.value)} rows={3} className="rounded-xl" placeholder={forStore ? 'Who asked for it and what is needed' : 'What you checked and what is needed'} />
                    </FormStep>
                    <div className="hidden sm:flex justify-end">{sendButton}</div>
                    <MobileActionBar>{sendButton}</MobileActionBar>
                </>
            )}
        </div>
    );
};

export default FranchiseClaims;
