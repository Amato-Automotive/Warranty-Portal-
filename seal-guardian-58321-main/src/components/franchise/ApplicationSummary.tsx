import { FileText } from "lucide-react";
import { brandLabel, type Application, type Assessment } from "@/lib/franchiseEnquiries";
import { StoreTypeTag } from "@/components/posm/StoreTypeTag";

/** A filled application, and the ASM's assessment, to read. Shown to head office and the ASM. */

const join = (...parts: (string | number | null | undefined | false)[]) => parts.filter(p => p !== null && p !== undefined && p !== false && p !== "").join(" · ");
const lakh = (n: number | null) => (n == null ? null : `₹${n} lakh`);
/** A file the applicant skipped: said, so it does not read as one that failed to load. */
const NotAdded = () => <span className="font-semibold text-rose-600">Not added</span>;

function Rows({ rows }: { rows: [string, React.ReactNode][] }) {
    const shown = rows.filter(([, v]) => v !== null && v !== undefined && v !== "");
    if (!shown.length) return null;
    return (
        <dl className="grid grid-cols-[8.5rem_minmax(0,1fr)] gap-x-3 gap-y-2 text-sm">
            {shown.map(([k, v]) => <div key={k} className="contents"><dt className="text-slate-500">{k}</dt><dd className="min-w-0 break-words text-slate-900">{v}</dd></div>)}
        </dl>
    );
}

export function ApplicationSummary({ app }: { app: Application }) {
    return (
        <div className="grid gap-3">
            <Rows rows={[
                ["Applying for", app.brand ? <span>{brandLabel(app.brand)}<StoreTypeTag b={app.brand} /></span> : null],
                ["Client name", app.client_name],
                ["Email", app.email],
                ["Qualification", join(app.qualification, app.experience_years != null && `${app.experience_years} years' experience`)],
                ["At the counter", app.counter_person],
                ["Store name", join(app.store_name, app.ownership_type)],
                ["Turnover", join(app.annual_turnover_lakh != null && `${lakh(app.annual_turnover_lakh)} a year`, app.monthly_business_lakh != null && `expects ${lakh(app.monthly_business_lakh)} a month`)],
                ["GST", app.gst_number || app.gst_certificate ? <span>{app.gst_number}{app.gst_certificate && <> {app.gst_number && "· "}<a href={app.gst_certificate} target="_blank" rel="noreferrer" className="inline-flex items-center gap-1 font-semibold text-orange-700"><FileText className="h-3.5 w-3.5" />Certificate</a></>}{!app.gst_certificate && <> · certificate <NotAdded /></>}</span> : <span>Number and certificate <NotAdded /></span>],
                ["Shop", join(app.address, app.pincode)],
                ["Landmark", app.landmark],
                ["Size", join(app.shop_size_sqft != null && `${app.shop_size_sqft} sq ft`, app.premises, app.road_distance_m != null && `${app.road_distance_m} m from main road`, app.parking_cars != null && `parking for ${app.parking_cars} cars`)],
                ["View blocked", app.view_blocked ? <span>{app.view_blocked}{app.view_photo ? <> · <a href={app.view_photo} target="_blank" rel="noreferrer" className="font-semibold text-orange-700">Photo</a></> : app.view_blocked === "Yes" && <> · photo <NotAdded /></>}</span> : null],
                ["Store photos", app.store_images?.length ? `${app.store_images.length} added` : <NotAdded />],
            ]} />
            {app.store_images?.length > 0 && (
                <div className="grid grid-cols-4 gap-2">
                    {app.store_images.map(u => (
                        <a key={u} href={u} target="_blank" rel="noreferrer" className="block aspect-square overflow-hidden rounded-xl border border-slate-200">
                            <img src={u} alt="Store" className="h-full w-full object-cover" loading="lazy" />
                        </a>
                    ))}
                </div>
            )}
        </div>
    );
}

export function AssessmentSummary({ a }: { a: Assessment }) {
    return (
        <Rows rows={[
            ["Approach", a.approach],
            ["Shop category", a.shop_category],
            ["Area / reputation", join(a.area_potential && `Potential ${a.area_potential.toLowerCase()}`, a.market_reputation && `reputation ${a.market_reputation.toLowerCase()}`)],
            ["Nearest dealer", join(a.nearest_dealer, a.nearest_dealer_km != null && `${a.nearest_dealer_km} km`)],
            ["Distributor", a.distributor_go_ahead && `Go-ahead: ${a.distributor_go_ahead}`],
            ["Legal policies", a.legal_agreement],
            ["Franchise fee", a.fee_status === "Partially received" && a.fee_received_amount != null ? `Partially received · ₹${Number(a.fee_received_amount).toLocaleString("en-IN")}` : a.fee_status],
        ]} />
    );
}
