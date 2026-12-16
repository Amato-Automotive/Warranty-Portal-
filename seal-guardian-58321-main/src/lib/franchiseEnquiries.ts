/**
 * Franchise enquiries from the website (1 Dec 2026): shared by the admin
 * page, the ASM's page and the applicant's form. The lists match the server
 * (server/src/services/franchiseApplication.ts).
 */

/** The brand applied for: stored as AF, AC or AFAC (the store-brand codes). */
export const BRANDS: { id: string; label: string }[] = [
    { id: "AF", label: "Autoform" },
    { id: "AC", label: "Autocruze" },
    { id: "AFAC", label: "Both (Autoform + Autocruze)" },
];
export const brandLabel = (b: string | null | undefined) => BRANDS.find(x => x.id === b)?.label ?? "";

export const QUALIFICATIONS = ["10th", "12th", "Graduate", "Post graduate", "Other"];
export const COUNTER_PERSONS = ["Owner", "Manager"];
export const OWNERSHIP_TYPES = ["Proprietor", "Partnership", "Company"];
export const PREMISES = ["Rented", "Owned"];
export const YES_NO = ["No", "Yes"];

export const APPROACHES = ["Direct", "Through distributor", "Other"];
export const SHOP_CATEGORIES = ["Studio", "SAM", "LTL"];
export const AREA_POTENTIAL = ["Good", "Average", "Low"];
export const REPUTATION = ["Good", "Average", "Poor"];
export const GO_AHEAD = ["Yes", "No", "Not asked yet"];
export const LEGAL_AGREEMENT = ["MoU", "Not yet"];
export const FEE_STATUS = ["Full fee received", "Partially received", "Not yet"];

export const MAX_STORE_IMAGES = 4;
/** At least 3 store photos (16 Dec 2026): shop front, inside, road view. Matches the server. */
export const MIN_STORE_IMAGES = 3;

/** States and union territories, spelt as the server spells them (server: indianStates.ts). */
export const STATES = [
    "Andaman & Nicobar", "Andhra Pradesh", "Arunachal Pradesh", "Assam", "Bihar", "Chandigarh", "Chhattisgarh", "Dadra & Nagar Haveli and Daman & Diu",
    "Delhi", "Goa", "Gujarat", "Haryana", "Himachal Pradesh", "Jammu & Kashmir", "Jharkhand", "Karnataka", "Kerala", "Ladakh", "Lakshadweep",
    "Madhya Pradesh", "Maharashtra", "Manipur", "Meghalaya", "Mizoram", "Nagaland", "Odisha", "Puducherry", "Punjab", "Rajasthan", "Sikkim",
    "Tamil Nadu", "Telangana", "Tripura", "Uttar Pradesh", "Uttarakhand", "West Bengal",
];

export type EnquiryStatus = "new" | "contacted" | "form_sent" | "form_filled" | "approved" | "closed";
export const STATUSES: { id: EnquiryStatus; label: string; tone: string }[] = [
    { id: "new", label: "New", tone: "bg-blue-50 text-blue-700 ring-blue-200" },
    { id: "contacted", label: "Contacted", tone: "bg-violet-50 text-violet-700 ring-violet-200" },
    { id: "form_sent", label: "Form sent", tone: "bg-amber-50 text-amber-700 ring-amber-200" },
    { id: "form_filled", label: "Form filled", tone: "bg-orange-50 text-orange-700 ring-orange-200" },
    { id: "approved", label: "Approved", tone: "bg-emerald-50 text-emerald-700 ring-emerald-200" },
    { id: "closed", label: "Closed", tone: "bg-slate-100 text-slate-600 ring-slate-200" },
];
export const statusOf = (s: string) => STATUSES.find(x => x.id === s) ?? STATUSES[0];

export interface Application {
    brand: string;
    client_name: string; email: string | null; qualification: string | null; experience_years: number | null; counter_person: string | null;
    store_name: string; ownership_type: string | null; annual_turnover_lakh: number | null; monthly_business_lakh: number | null;
    gst_number: string | null; gst_certificate: string | null;
    address: string; pincode: string; landmark: string | null; shop_size_sqft: number | null; premises: string | null;
    road_distance_m: number | null; parking_cars: number | null; view_blocked: string | null; view_photo: string | null; store_images: string[];
}

export interface Assessment {
    approach: string | null; shop_category: string | null; area_potential: string | null; market_reputation: string | null;
    nearest_dealer: string | null; nearest_dealer_km: number | null; distributor_go_ahead: string | null; legal_agreement: string | null; fee_status?: string | null; fee_received_amount?: number | null;
}

export interface HistoryEntry { at: string; what: string; ok?: boolean; by?: string; from?: string; to?: string; note?: string; asm?: string | null; from_asm?: string | null; pincode?: string; place?: string }

export interface Enquiry {
    id: string; enquiry_no: string | null; source: string; name: string | null; mobile: string | null; email: string | null;
    /** Asked since December 2026; older enquiries have a pincode or only a typed place. */
    state?: string | null; city?: string | null;
    pincode: string | null; location: string | null; store_name: string | null; store_area: string | null; category: string | null;
    site_status: string | null; received_at: string | null; asm_id: string | null; asm_name: string | null; asm_by: string | null;
    admin_only: boolean; status: EnquiryStatus; applied_brand?: string | null; filled_by: "applicant" | "asm" | null; filled_at: string | null; form_sent_at: string | null;
    updated_at: string;
    /** Sent with head office's list (16 Dec 2026) for its filters, columns and export; not with the ASM's. */
    application?: Application | null; assessment?: Assessment | null; filled_by_name?: string | null; form_sent_by?: string | null;
}

export interface EnquiryDetail extends Enquiry {
    application: Application | null; assessment: Assessment | null; history: HistoryEntry[];
    filled_by_name: string | null; form_sent_by: string | null; form_link: string | null;
}

export interface SyncState {
    key_set: boolean; enabled: boolean; since: string | null; last_run_at: string | null;
    last_result: { ok?: boolean; error?: string; added?: number; updated?: number; fetched?: number } | null;
    /** Who the form message names when the state has no ASM. */
    contact?: { name: string; phone: string } | null;
}

/** "Jaipur, Rajasthan", else the place as it was typed. */
export const placeText = (e: Pick<Enquiry, "city" | "state" | "location">) => (e.city && e.state ? `${e.city}, ${e.state}` : e.location ?? e.state ?? null);

/** "30 Nov, 10:42 am" in India time. */
export const when = (iso: string | null | undefined) => {
    if (!iso) return "";
    const d = new Date(iso);
    if (Number.isNaN(d.getTime())) return "";
    return d.toLocaleString("en-IN", { day: "numeric", month: "short", hour: "numeric", minute: "2-digit", hour12: true, timeZone: "Asia/Kolkata" }).replace(/\s?(am|pm)$/i, m => m.toLowerCase());
};

/** One line of an enquiry's history, in words. */
export function historyText(h: HistoryEntry): string {
    switch (h.what) {
        case "received": return h.from === "manual" ? "Added by hand" : "Received from the website";
        case "asm": return h.asm ? `Given to ${h.asm}${h.place ? ` by state (${h.place})` : h.pincode ? ` by pincode ${h.pincode}` : ""}` : "ASM removed";
        case "status": return `Status: ${statusOf(h.to ?? "").label}`;
        case "note": return h.note ?? "";
        case "form_sent": return h.by === "Automatic" ? "Application form sent automatically on WhatsApp" : "Application form sent on WhatsApp";
        case "form_filled": return h.by === "Applicant" ? "Applicant filled the form" : "Form filled by the ASM";
        case "form_edited": return "Form changed by the ASM";
        case "assessment": return "ASM assessment saved";
        case "asm_alert": return h.ok ? `WhatsApp alert sent to ${h.asm}` : `WhatsApp alert to ${h.asm} not sent`;
        default: return h.what;
    }
}

export const blankApplication = (): Record<string, string> => ({
    brand: "", client_name: "", email: "", qualification: "", experience_years: "", counter_person: "",
    store_name: "", ownership_type: "", annual_turnover_lakh: "", monthly_business_lakh: "", gst_number: "",
    address: "", pincode: "", landmark: "", shop_size_sqft: "", premises: "", road_distance_m: "", parking_cars: "", view_blocked: "",
});

export const blankAssessment = (): Record<string, string> => ({
    approach: "", shop_category: "", area_potential: "", market_reputation: "", nearest_dealer: "", nearest_dealer_km: "", distributor_go_ahead: "", legal_agreement: "", fee_status: "", fee_received_amount: "",
});

/** Saved answers into the form's text values. */
export const toFields = (src: Record<string, unknown> | null | undefined, blank: Record<string, string>) =>
    Object.fromEntries(Object.keys(blank).map(k => [k, src?.[k] == null ? "" : String(src[k])]));

/** Where an enquiry came from, in words. */
export const sourceLabel = (s: string) => (s === "website" ? "Website" : s === "manual" ? "Added by hand" : s === "example" ? "Example" : s);

/** " by Asha (ASM)", or " automatically" for a form the portal sent by itself. */
export const sentBy = (by: string | null | undefined) => (!by ? "" : by === "Automatic" ? " automatically" : ` by ${by}`);
