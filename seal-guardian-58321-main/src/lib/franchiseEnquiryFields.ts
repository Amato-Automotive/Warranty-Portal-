import { brandLabel, placeText, sourceLabel, statusOf, type Enquiry } from "@/lib/franchiseEnquiries";

/**
 * Every field of a franchise enquiry, once: the admin list's optional columns
 * and the Excel/CSV export both read from here (16 Dec 2026). The website's
 * fields, then the applicant's form, then the ASM's assessment.
 */

export type FieldGroup = "Enquiry" | "Application" | "Assessment";
export interface EnquiryField { id: string; label: string; group: FieldGroup; get: (e: Enquiry) => string | number | null }

/** "16 Dec 2026, 10:42 am" in India time, for the sheet. */
const stamp = (iso: string | null | undefined) => {
    if (!iso) return null;
    const d = new Date(iso);
    if (Number.isNaN(d.getTime())) return null;
    return d.toLocaleString("en-IN", { day: "numeric", month: "short", year: "numeric", hour: "numeric", minute: "2-digit", hour12: true, timeZone: "Asia/Kolkata" });
};
const num = (v: unknown) => (v == null || v === "" ? null : Number(v));

export const asmText = (e: Enquiry) => e.asm_name ?? (e.admin_only ? "Head office only" : "No ASM");
export const applicationStage = (e: Enquiry) => (e.filled_at ? "filled" : e.form_sent_at ? "sent" : "not_sent");

export const ENQUIRY_FIELDS: EnquiryField[] = [
    { id: "enquiry_no", label: "Enquiry no.", group: "Enquiry", get: e => e.enquiry_no },
    { id: "received_at", label: "Received", group: "Enquiry", get: e => stamp(e.received_at) },
    { id: "source", label: "Source", group: "Enquiry", get: e => sourceLabel(e.source) },
    { id: "name", label: "Name", group: "Enquiry", get: e => e.name },
    { id: "mobile", label: "Mobile", group: "Enquiry", get: e => e.mobile },
    { id: "email", label: "Email", group: "Enquiry", get: e => e.email },
    { id: "state", label: "State", group: "Enquiry", get: e => e.state ?? null },
    { id: "city", label: "City", group: "Enquiry", get: e => e.city ?? null },
    { id: "place", label: "Place", group: "Enquiry", get: e => placeText(e) },
    { id: "pincode", label: "Pincode", group: "Enquiry", get: e => e.pincode },
    { id: "store_name", label: "Proposed store", group: "Enquiry", get: e => e.store_name },
    { id: "store_area", label: "Store area (sq ft)", group: "Enquiry", get: e => e.store_area },
    { id: "category", label: "Type", group: "Enquiry", get: e => e.category },
    { id: "asm", label: "ASM", group: "Enquiry", get: asmText },
    { id: "status", label: "Status", group: "Enquiry", get: e => statusOf(e.status).label },
    { id: "form_sent_at", label: "Form sent", group: "Enquiry", get: e => stamp(e.form_sent_at) },
    { id: "form_sent_by", label: "Form sent by", group: "Enquiry", get: e => e.form_sent_by ?? null },
    { id: "filled_at", label: "Form filled", group: "Enquiry", get: e => stamp(e.filled_at) },
    { id: "filled_by", label: "Filled by", group: "Enquiry", get: e => (e.filled_by === "asm" ? `ASM${e.filled_by_name ? ` (${e.filled_by_name})` : ""}` : e.filled_by === "applicant" ? "Applicant" : null) },

    { id: "brand", label: "Applying for", group: "Application", get: e => brandLabel(e.application?.brand) || null },
    { id: "client_name", label: "Client name", group: "Application", get: e => e.application?.client_name ?? null },
    { id: "app_email", label: "Official email", group: "Application", get: e => e.application?.email ?? null },
    { id: "qualification", label: "Qualification", group: "Application", get: e => e.application?.qualification ?? null },
    { id: "experience_years", label: "Experience (years)", group: "Application", get: e => num(e.application?.experience_years) },
    { id: "counter_person", label: "At the counter", group: "Application", get: e => e.application?.counter_person ?? null },
    { id: "app_store_name", label: "Store name", group: "Application", get: e => e.application?.store_name ?? null },
    { id: "ownership_type", label: "Ownership", group: "Application", get: e => e.application?.ownership_type ?? null },
    { id: "annual_turnover_lakh", label: "Annual turnover (₹ lakh)", group: "Application", get: e => num(e.application?.annual_turnover_lakh) },
    { id: "monthly_business_lakh", label: "Expected monthly business (₹ lakh)", group: "Application", get: e => num(e.application?.monthly_business_lakh) },
    { id: "gst_number", label: "GST number", group: "Application", get: e => e.application?.gst_number ?? null },
    { id: "gst_certificate", label: "GST certificate", group: "Application", get: e => e.application?.gst_certificate ?? null },
    { id: "address", label: "Shop address", group: "Application", get: e => e.application?.address ?? null },
    { id: "shop_pincode", label: "Shop pincode", group: "Application", get: e => e.application?.pincode ?? null },
    { id: "landmark", label: "Landmark", group: "Application", get: e => e.application?.landmark ?? null },
    { id: "shop_size_sqft", label: "Shop size (sq ft)", group: "Application", get: e => num(e.application?.shop_size_sqft) },
    { id: "premises", label: "Premises", group: "Application", get: e => e.application?.premises ?? null },
    { id: "road_distance_m", label: "From main road (m)", group: "Application", get: e => num(e.application?.road_distance_m) },
    { id: "parking_cars", label: "Parking (cars)", group: "Application", get: e => num(e.application?.parking_cars) },
    { id: "view_blocked", label: "View blocked", group: "Application", get: e => e.application?.view_blocked ?? null },
    { id: "view_photo", label: "View photo", group: "Application", get: e => e.application?.view_photo ?? null },
    { id: "store_images", label: "Store photos", group: "Application", get: e => (e.application?.store_images?.length ? e.application.store_images.join("\n") : null) },

    { id: "approach", label: "Approach", group: "Assessment", get: e => e.assessment?.approach ?? null },
    { id: "shop_category", label: "Shop category", group: "Assessment", get: e => e.assessment?.shop_category ?? null },
    { id: "area_potential", label: "Area potential", group: "Assessment", get: e => e.assessment?.area_potential ?? null },
    { id: "market_reputation", label: "Market reputation", group: "Assessment", get: e => e.assessment?.market_reputation ?? null },
    { id: "nearest_dealer", label: "Nearest dealer", group: "Assessment", get: e => e.assessment?.nearest_dealer ?? null },
    { id: "nearest_dealer_km", label: "Nearest dealer (km)", group: "Assessment", get: e => num(e.assessment?.nearest_dealer_km) },
    { id: "distributor_go_ahead", label: "Distributor go-ahead", group: "Assessment", get: e => e.assessment?.distributor_go_ahead ?? null },
    { id: "legal_agreement", label: "Legal policies", group: "Assessment", get: e => e.assessment?.legal_agreement ?? null },
    { id: "fee_status", label: "Franchise fee", group: "Assessment", get: e => e.assessment?.fee_status ?? null },
    { id: "fee_received_amount", label: "Fee received (₹)", group: "Assessment", get: e => num(e.assessment?.fee_received_amount) },
];

/** The fields the table already shows in its own columns, so the picker leaves them out. */
export const BUILT_IN = new Set(["enquiry_no", "received_at", "source", "name", "mobile", "place", "pincode", "store_name", "store_area", "category", "asm", "status", "form_sent_at", "filled_at"]);
