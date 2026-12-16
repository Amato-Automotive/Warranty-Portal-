/**
 * The franchise application (1 Dec 2026), from the 2023 "Franchisee Lead Form":
 * what the applicant fills (on the WhatsApp link, or the ASM for them) and the
 * ASM's own assessment, which only the ASM fills.
 *
 * Pure: reads a submitted body into clean values, or says what is missing.
 */

/** The brand the applicant wants to open (1 Dec): Autoform, Autocruze or both. Stored as the store-brand code. */
export const BRANDS = ['AF', 'AC', 'AFAC'] as const;
export const BRAND_LABEL: Record<string, string> = { AF: 'Autoform', AC: 'Autocruze', AFAC: 'Both (Autoform + Autocruze)' };

export const QUALIFICATIONS = ['10th', '12th', 'Graduate', 'Post graduate', 'Other'] as const;
export const COUNTER_PERSONS = ['Owner', 'Manager'] as const;
export const OWNERSHIP_TYPES = ['Proprietor', 'Partnership', 'Company'] as const;
export const PREMISES = ['Rented', 'Owned'] as const;
export const YES_NO = ['No', 'Yes'] as const;

export const APPROACHES = ['Direct', 'Through distributor', 'Other'] as const;
export const SHOP_CATEGORIES = ['Studio', 'SAM', 'LTL'] as const;
export const AREA_POTENTIAL = ['Good', 'Average', 'Low'] as const;
export const REPUTATION = ['Good', 'Average', 'Poor'] as const;
export const GO_AHEAD = ['Yes', 'No', 'Not asked yet'] as const;
export const LEGAL_AGREEMENT = ['MoU', 'Not yet'] as const;
export const FEE_STATUS = ['Full fee received', 'Partially received', 'Not yet'] as const;

/** Up to 4 store photos: shop front, inside, and the road seen from the shop. */
export const MAX_STORE_IMAGES = 4;
/**
 * At least 3 (16 Dec 2026): the step was optional and an applicant sent the
 * form with none, which left head office nothing to judge the shop by.
 */
export const MIN_STORE_IMAGES = 3;

export interface Application {
    brand: string;
    client_name: string;
    email: string | null;
    qualification: string | null;
    experience_years: number | null;
    counter_person: string | null;
    store_name: string;
    ownership_type: string | null;
    annual_turnover_lakh: number | null;
    monthly_business_lakh: number | null;
    gst_number: string | null;
    gst_certificate: string | null;
    address: string;
    pincode: string;
    landmark: string | null;
    shop_size_sqft: number | null;
    premises: string | null;
    road_distance_m: number | null;
    parking_cars: number | null;
    view_blocked: string | null;
    view_photo: string | null;
    store_images: string[];
}

export interface Assessment {
    approach: string | null;
    shop_category: string | null;
    area_potential: string | null;
    market_reputation: string | null;
    nearest_dealer: string | null;
    nearest_dealer_km: number | null;
    /** Franchise / licence fee, and the amount when only part of it has come in. */
    fee_status?: string | null;
    fee_received_amount?: number | null;
    distributor_go_ahead: string | null;
    legal_agreement: string | null;
}

/** Uploaded files' public URLs, by form field. */
export interface FormFiles {
    gst_certificate?: string | null;
    view_photo?: string | null;
    store_images?: string[];
}

const text = (v: unknown, max = 190): string | null => {
    const s = String(v ?? '').replace(/\s+/g, ' ').trim();
    return s ? s.slice(0, max) : null;
};
/** A choice from its list, or null; anything else is an error. */
const pick = (v: unknown, list: readonly string[], label: string, errors: string[]): string | null => {
    const s = text(v);
    if (!s) return null;
    const hit = list.find(o => o.toLowerCase() === s.toLowerCase());
    if (!hit) errors.push(`${label}: pick one of ${list.join(', ')}`);
    return hit ?? null;
};
/** A number that is not negative, with at most 2 decimals; blank is null. */
const num = (v: unknown, label: string, errors: string[], max = 1e7): number | null => {
    const s = String(v ?? '').replace(/,/g, '').trim();
    if (!s) return null;
    const n = Number(s);
    if (!Number.isFinite(n) || n < 0 || n > max) { errors.push(`${label}: enter a number`); return null; }
    return Math.round(n * 100) / 100;
};
const urls = (v: unknown): string[] => (Array.isArray(v) ? v : v ? [v] : []).map(x => String(x).trim()).filter(x => /^https?:\/\//.test(x));

/**
 * The applicant's part. Kept photos come back in the body (`keep_store_images`,
 * `keep_gst_certificate`, `keep_view_photo`) so an edit does not lose them.
 */
export function readApplication(body: any, files: FormFiles = {}): { value: Application } | { errors: string[] } {
    const errors: string[] = [];
    const client_name = text(body?.client_name, 160);
    const store_name = text(body?.store_name);
    const address = text(body?.address, 500);
    const pincode = String(body?.pincode ?? '').replace(/\D/g, '');
    const brand = String(body?.brand ?? '').trim().toUpperCase();
    if (!(BRANDS as readonly string[]).includes(brand)) errors.push('Applying for brand: pick Autoform, Autocruze or Both');
    if (!client_name) errors.push('Client name is needed');
    if (!store_name) errors.push('Store name is needed');
    if (!address) errors.push('Shop address is needed');
    if (!/^[1-9]\d{5}$/.test(pincode)) errors.push('Pincode: enter the 6-digit pincode');

    const email = text(body?.email);
    if (email && !/^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(email)) errors.push('Email: enter a valid email address');
    const gst = text(body?.gst_number, 20)?.toUpperCase().replace(/\s/g, '') ?? null;
    if (gst && !/^[0-9A-Z]{15}$/.test(gst)) errors.push('GST number: 15 letters and digits');

    const store_images = [...urls(body?.keep_store_images), ...(files.store_images ?? [])];
    if (store_images.length > MAX_STORE_IMAGES) errors.push(`Store images: up to ${MAX_STORE_IMAGES} photos`);
    else if (store_images.length < MIN_STORE_IMAGES) errors.push(`Store images: add at least ${MIN_STORE_IMAGES} photos (shop front, inside the shop and the road view)`);
    const view_blocked = pick(body?.view_blocked, YES_NO, 'Anything blocking the view', errors);

    const value: Application = {
        brand,
        client_name: client_name ?? '',
        email,
        qualification: pick(body?.qualification, QUALIFICATIONS, 'Owner qualification', errors),
        experience_years: num(body?.experience_years, 'Years of experience', errors, 80),
        counter_person: pick(body?.counter_person, COUNTER_PERSONS, 'Who will sit at the counter', errors),
        store_name: store_name ?? '',
        ownership_type: pick(body?.ownership_type, OWNERSHIP_TYPES, 'Ownership type', errors),
        annual_turnover_lakh: num(body?.annual_turnover_lakh, 'Annual turnover', errors),
        monthly_business_lakh: num(body?.monthly_business_lakh, 'Expected monthly business', errors),
        gst_number: gst,
        gst_certificate: files.gst_certificate ?? urls(body?.keep_gst_certificate)[0] ?? null,
        address: address ?? '',
        pincode,
        landmark: text(body?.landmark),
        shop_size_sqft: num(body?.shop_size_sqft, 'Shop size', errors, 1e6),
        premises: pick(body?.premises, PREMISES, 'Premises', errors),
        road_distance_m: num(body?.road_distance_m, 'Distance from main road', errors, 1e5),
        parking_cars: num(body?.parking_cars, 'Parking space', errors, 1000),
        view_blocked,
        view_photo: view_blocked === 'Yes' ? (files.view_photo ?? urls(body?.keep_view_photo)[0] ?? null) : null,
        store_images: store_images.slice(0, MAX_STORE_IMAGES),
    };
    return errors.length ? { errors } : { value };
}

/** The ASM's assessment: every answer optional, each from its list. */
export function readAssessment(body: any): { value: Assessment } | { errors: string[] } {
    const errors: string[] = [];
    const value: Assessment = {
        approach: pick(body?.approach, APPROACHES, 'Approach', errors),
        shop_category: pick(body?.shop_category, SHOP_CATEGORIES, 'Shop category', errors),
        area_potential: pick(body?.area_potential, AREA_POTENTIAL, 'Potential of area', errors),
        market_reputation: pick(body?.market_reputation, REPUTATION, 'Market reputation', errors),
        nearest_dealer: text(body?.nearest_dealer),
        nearest_dealer_km: num(body?.nearest_dealer_km, 'Distance to the nearest dealer', errors, 10000),
        distributor_go_ahead: pick(body?.distributor_go_ahead, GO_AHEAD, 'Distributor go-ahead', errors),
        /* "Agreement" was a choice until 1 Dec 2026; an assessment that still has it saves as not answered. */
        legal_agreement: String(body?.legal_agreement ?? '').trim().toLowerCase() === 'agreement' ? null : pick(body?.legal_agreement, LEGAL_AGREEMENT, 'Agreement on legal policies', errors),
        fee_status: pick(body?.fee_status, FEE_STATUS, 'Franchise / licence fee', errors),
        fee_received_amount: null,
    };
    if (value.fee_status === 'Partially received') {
        value.fee_received_amount = num(body?.fee_received_amount, 'Fee received', errors, 1e9);
        if (value.fee_received_amount == null && !errors.some(e => e.startsWith('Fee received'))) errors.push('Enter the fee amount received so far');
    }
    return errors.length ? { errors } : { value };
}

/** The portal's own steps for an enquiry. The website's New / Contacted is kept apart, read-only. */
export const ENQUIRY_STATUSES = ['new', 'contacted', 'form_sent', 'form_filled', 'approved', 'closed'] as const;
export type EnquiryStatus = typeof ENQUIRY_STATUSES[number];
export const STATUS_LABEL: Record<EnquiryStatus, string> = {
    new: 'New', contacted: 'Contacted', form_sent: 'Form sent', form_filled: 'Form filled', approved: 'Approved', closed: 'Closed',
};
export const readStatus = (v: unknown): EnquiryStatus | null => (ENQUIRY_STATUSES as readonly string[]).includes(String(v)) ? v as EnquiryStatus : null;
