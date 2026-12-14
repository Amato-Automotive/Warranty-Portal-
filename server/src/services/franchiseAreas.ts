import { canonicalState, norm } from './asmTerritory.js';

/**
 * Who a franchise enquiry goes to, by its state (14 Dec 2026, head office's
 * list). For franchise enquiries only: customer leads and the store locator
 * keep the ASM areas (asm_areas), which differ in places.
 *
 * The state decides; the city matters only in Haryana, where Faridabad and
 * Gurugram are with Delhi.
 * A state that is not here has no ASM and stays with head office: Andhra
 * Pradesh, Telangana, Karnataka, Kerala, Goa, Andaman & Nicobar and Lakshadweep.
 */
const ANIL = '2e1b0c98-3aed-45ee-ba10-046568ce102e';
const ANURAG = 'a47c9205-b854-4bac-a779-f50f706403da';
const ATUL = 'ac9042c7-0a3a-4aea-a59c-f6bb83b49ff0';
const HAIDER = '0456edce-14dc-4dfa-88aa-7a6053c76a1c';
const MANOJ = '61803d74-28f7-4b84-a4db-00e6a40e18bd';
const PROSENJIT = '94b7aff7-79dd-48d6-924f-563b809272dd';
const RAHEMAN = 'c92ed72c-af91-4734-a6ab-518db4ba7f71';
const SHAILENDRA = 'cecef4e2-a797-4909-b206-46092faadda3';
const TARIQ = 'd2301e79-07ec-4922-aefa-93e05fec5b45';

export const FRANCHISE_STATE_ASM: Record<string, string> = {
    'Punjab': MANOJ, 'Haryana': MANOJ, 'Himachal Pradesh': MANOJ, 'Chandigarh': MANOJ,
    'Jammu & Kashmir': TARIQ, 'Ladakh': TARIQ,
    'Madhya Pradesh': ATUL, 'Chhattisgarh': ATUL, 'Maharashtra': ATUL,
    'Rajasthan': ANIL,
    'Gujarat': SHAILENDRA, 'Dadra & Nagar Haveli and Daman & Diu': SHAILENDRA,
    'West Bengal': PROSENJIT, 'Odisha': PROSENJIT, 'Bihar': PROSENJIT, 'Jharkhand': PROSENJIT,
    'Assam': PROSENJIT, 'Arunachal Pradesh': PROSENJIT, 'Manipur': PROSENJIT, 'Meghalaya': PROSENJIT,
    'Mizoram': PROSENJIT, 'Nagaland': PROSENJIT, 'Sikkim': PROSENJIT, 'Tripura': PROSENJIT,
    'Uttar Pradesh': HAIDER, 'Delhi': HAIDER,
    'Uttarakhand': ANURAG,
    'Tamil Nadu': RAHEMAN, 'Puducherry': RAHEMAN,
};
/** Faridabad and Gurugram, in Haryana. */
export const DELHI_SIDE_ASM = HAIDER;

/** Faridabad as people write it: "Old Faridabad", "FBD", "Ballabgarh" (a town of the district). */
export const isFaridabad = (city: string | null | undefined) => {
    const c = norm(city);
    return c === 'fbd' || c.includes('faridabad') || /^bal+abh?garh/.test(c);
};

/** Gurugram as people write it: "Gurgaon", and the district's other towns. */
export const isGurugram = (city: string | null | undefined) => {
    const c = norm(city);
    return /gurugram|gurgaon|gurgoan|guragaon|manesar|pataudi/.test(c) || c === 'ggn' || c === 'sohna';
};

/** The ASM id for a place, or null when the state has no ASM for franchise enquiries. */
export function franchiseAsmIdFor(place: { state: string | null | undefined; city?: string | null }): string | null {
    const state = canonicalState(place.state);
    if (!state) return null;
    /* Only in Haryana: a place of the same name elsewhere is not it. */
    if (state === 'Haryana' && (isFaridabad(place.city) || isGurugram(place.city))) return DELHI_SIDE_ASM;
    return FRANCHISE_STATE_ASM[state] ?? null;
}
