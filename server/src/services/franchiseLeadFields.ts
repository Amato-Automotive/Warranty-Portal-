import { canonicalState } from './asmTerritory.js';

/** A franchise lead from the website's feed, and its fields as the portal keeps them. Pure. */

export interface SiteLead {
    id: number; name: string | null; mobile: string | null; email: string | null; pincode: string | null; location: string | null;
    /** Asked since December 2026, in place of the pincode. */
    state?: string | null; city?: string | null;
    store_name: string | null; store_area_sqft: string | number | null; category: string | null; status: string | null;
    created_at: string | null; updated_at: string | null;
}

const clean = (v: unknown, max = 190) => { const s = String(v ?? '').replace(/\s+/g, ' ').trim(); return s ? s.slice(0, max) : null; };
export const tenDigits = (v: unknown) => { const d = String(v ?? '').replace(/\D/g, ''); return d.length >= 10 ? d.slice(-10) : d || null; };
const pin = (v: unknown) => { const d = String(v ?? '').replace(/\D/g, ''); return /^[1-9]\d{5}$/.test(d) ? d : null; };
const when = (v: unknown) => { const t = v ? new Date(String(v)) : null; return t && !Number.isNaN(t.getTime()) ? t : null; };

/** A state in the portal's spelling, or as it was typed when it is not one we know. */
const stateOf = (v: unknown) => { const s = clean(v, 60); return s ? canonicalState(s) ?? s : null; };

/** The website's fields as the portal keeps them. */
export function siteFields(l: SiteLead) {
    const state = stateOf(l.state), city = clean(l.city, 120);
    return {
        state, city,
        name: clean(l.name, 160), mobile: tenDigits(l.mobile), email: clean(l.email), pincode: pin(l.pincode),
        location: clean(l.location, 255) ?? ([city, state].filter(Boolean).join(', ') || null),
        store_name: clean(l.store_name), store_area: clean(l.store_area_sqft, 60), category: clean(l.category, 20), site_status: clean(l.status, 30),
        received_at: when(l.created_at), site_updated_at: when(l.updated_at),
    };
}


export interface ManualLead { name: string; mobile: string; email: string | null; state: string | null; city: string | null; pincode: string | null; location: string | null; store_name: string | null; store_area: string | null; category: string | null }

/**
 * An enquiry the ASM or head office adds by hand (a call, a walk-in), with
 * the website form's questions: name, WhatsApp number, state and city are
 * needed (a screen from before 14 Dec 2026 sends the pincode instead); email, proposed store, its area and the type are optional.
 */
export function readManualLead(body: Record<string, unknown>): { value: ManualLead } | { errors: string[] } {
    const errors: string[] = [];
    const name = clean(body.name, 160);
    if (!name) errors.push('Enter the name');
    const digits = String(body.mobile ?? '').replace(/\D/g, '');
    const mobile = digits.length === 12 && digits.startsWith('91') ? digits.slice(2) : digits.length === 11 && digits.startsWith('0') ? digits.slice(1) : digits;
    if (!/^[6-9]\d{9}$/.test(mobile)) errors.push('Enter a 10-digit WhatsApp number');
    const pincode = pin(String(body.pincode ?? '').trim());
    if (!pincode && String(body.pincode ?? '').trim()) errors.push('The pincode must be 6 digits');
    const state = canonicalState(String(body.state ?? '')), city = clean(body.city, 120);
    if (!String(body.pincode ?? '').trim() || state || city) {
        if (!state) errors.push('Pick the state');
        if (!city) errors.push('Enter the city');
    }
    const email = clean(body.email);
    if (email && !/^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(email)) errors.push('The email does not look right');
    const category = body.category === '4-Wheeler' || body.category === '2-Wheeler' ? body.category : null;
    const area = String(body.store_area ?? '').replace(/[^\d.]/g, '');
    if (errors.length) return { errors };
    return { value: { name: name!, mobile, email, state, city, pincode, location: clean(body.location, 255) ?? ([city, state].filter(Boolean).join(', ') || null), store_name: clean(body.store_name), store_area: area ? area.slice(0, 12) : null, category } };
}

/** The ASM's number as the applicant reads it in the form message: "+91 98765 43210", or null when there is no 10-digit number. */
export function phoneForMessage(v: unknown): string | null {
    const d = String(v ?? '').replace(/\D/g, '');
    const ten = d.length === 12 && d.startsWith('91') ? d.slice(2) : d.length === 11 && d.startsWith('0') ? d.slice(1) : d;
    return /^[6-9]\d{9}$/.test(ten) ? `+91 ${ten.slice(0, 5)} ${ten.slice(5)}` : null;
}
