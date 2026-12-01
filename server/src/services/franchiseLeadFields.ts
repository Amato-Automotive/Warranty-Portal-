/** A franchise lead from the website's feed, and its fields as the portal keeps them. Pure. */

export interface SiteLead {
    id: number; name: string | null; mobile: string | null; email: string | null; pincode: string | null; location: string | null;
    store_name: string | null; store_area_sqft: string | number | null; category: string | null; status: string | null;
    created_at: string | null; updated_at: string | null;
}

const clean = (v: unknown, max = 190) => { const s = String(v ?? '').replace(/\s+/g, ' ').trim(); return s ? s.slice(0, max) : null; };
export const tenDigits = (v: unknown) => { const d = String(v ?? '').replace(/\D/g, ''); return d.length >= 10 ? d.slice(-10) : d || null; };
const pin = (v: unknown) => { const d = String(v ?? '').replace(/\D/g, ''); return /^[1-9]\d{5}$/.test(d) ? d : null; };
const when = (v: unknown) => { const t = v ? new Date(String(v)) : null; return t && !Number.isNaN(t.getTime()) ? t : null; };

/** The website's fields as the portal keeps them. */
export function siteFields(l: SiteLead) {
    return {
        name: clean(l.name, 160), mobile: tenDigits(l.mobile), email: clean(l.email), pincode: pin(l.pincode), location: clean(l.location, 255),
        store_name: clean(l.store_name), store_area: clean(l.store_area_sqft, 60), category: clean(l.category, 20), site_status: clean(l.status, 30),
        received_at: when(l.created_at), site_updated_at: when(l.updated_at),
    };
}

