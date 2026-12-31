/**
 * The plant's and the Noida office's Google Sheets, read and written as POSM
 * dispatch lines (two-way sync, every 5 minutes).
 *
 *  - Columns are found by their header, so moving a column does not break it.
 *  - Each tab gets a "PORTAL ID" column the portal fills: a plant row holds
 *    its line's id; a Noida row (one dispatch, a quantity per item column)
 *    holds its dispatch group's id.
 *  - The plant writes its status as WIP / READY / HOLD R / DISPATCH.
 *  - Dates come as 01-01-2026, 16-11-2026, 16-January (no year), 06-Jan or
 *    18-Jan-2026; the plant's are written back as DD-MM-YYYY, the Noida
 *    office's as DD-Mon-YYYY, the way each sheet has them.
 *
 * Free of any database or network import, so it is tested directly.
 */

export const PORTAL_ID_HEADER = 'PORTAL ID';

/*
 * PORTAL NOTE: a column the portal alone writes, next to PORTAL ID: who asked
 * for a line and when, whether it is urgent, and the note typed on the
 * request (user, 7 Dec 2026). It is never read back and never used to match a
 * row, and it is written only on a row whose PORTAL ID and store agree, so a
 * sorted or moved tab cannot spread notes onto other stores' rows. Each sync
 * writes it again only where it differs.
 */
export const PORTAL_NOTE_HEADER = 'PORTAL NOTE';

export interface NoteRequest { role: string | null; by: string | null; at: Date | string | null; notes: (string | null | undefined)[] }
export interface NoteUrgent { by: string | null; at: Date | string | null }

const MON = ['Jan', 'Feb', 'Mar', 'Apr', 'May', 'Jun', 'Jul', 'Aug', 'Sep', 'Oct', 'Nov', 'Dec'];
/** "6 Dec 2026, 10:47 PM" in India time; '' when there is no time. */
export function istStamp(v: Date | string | null | undefined): string {
    if (!v) return '';
    const d = v instanceof Date ? v : new Date(String(v));
    if (Number.isNaN(d.getTime())) return '';
    const t = new Date(d.getTime() + 5.5 * 3600_000);
    const h = t.getUTCHours(), m = t.getUTCMinutes();
    return `${t.getUTCDate()} ${MON[t.getUTCMonth()]} ${t.getUTCFullYear()}, ${h % 12 || 12}:${String(m).padStart(2, '0')} ${h < 12 ? 'AM' : 'PM'}`;
}

/** Who raised a request, the way the portal says it. */
function raisedBy(role: string | null, by: string | null): string {
    const name = String(by ?? '').trim();
    switch (role) {
        case 'franchise': case 'vendor': return 'the store';
        case 'admin': return name ? `Head office · ${name}` : 'Head office';
        case 'asm': return name ? `ASM · ${name}` : 'the ASM';
        case 'distributor': return name ? `distributor · ${name}` : 'the distributor';
        default: return name || 'the portal';
    }
}

/** The PORTAL NOTE text for a row: its requests, their notes, and the urgent mark. '' when there is nothing to say. */
export function portalNote(requests: NoteRequest[], urgent: NoteUrgent | null): string {
    const parts: string[] = [];
    const add = (x: string) => { if (x && !parts.includes(x)) parts.push(x); };
    for (const r of requests) {
        const when = istStamp(r.at);
        add(`Requested by ${raisedBy(r.role, r.by)}${when ? `, ${when}` : ''}`);
    }
    for (const r of requests) for (const n of r.notes) {
        const t = String(n ?? '').replace(/\s+/g, ' ').trim();
        if (t) add(`Note: ${t}`);
    }
    if (urgent) add(['URGENT', String(urgent.by ?? '').trim(), istStamp(urgent.at)].filter(Boolean).join(' · '));
    return parts.join(' | ');
}

const MONTHS = ['jan', 'feb', 'mar', 'apr', 'may', 'jun', 'jul', 'aug', 'sep', 'oct', 'nov', 'dec'];

const headerKey = (h: string) => String(h ?? '').toUpperCase().replace(/[^A-Z0-9]/g, '');

/** Column positions by header, matched loosely ("STATUS " = "Status"). `aliases` maps a field to the headers it may have. */
export function columnsOf(header: string[], aliases: Record<string, string[]>): Record<string, number> {
    const keys = header.map(headerKey);
    const out: Record<string, number> = {};
    for (const [field, names] of Object.entries(aliases)) {
        const i = keys.findIndex(k => names.some(n => headerKey(n) === k));
        if (i >= 0) out[field] = i;
    }
    return out;
}

/** A date as the sheets write it, as YYYY-MM-DD; a date with no year takes `year`. Null when it is not a date. */
export function readSheetDate(v: unknown, year = 2026): string | null {
    const s = String(v ?? '').trim();
    if (!s) return null;
    let m = /^(\d{1,2})[-/.](\d{1,2})[-/.](\d{2,4})$/.exec(s);
    if (m) return iso(Number(m[3].length === 2 ? `20${m[3]}` : m[3]), Number(m[2]), Number(m[1]));
    m = /^(\d{1,2})[-\s/.]?([A-Za-z]{3,9})(?:[-\s/.,]+(\d{2,4}))?$/.exec(s);
    if (m) {
        const mon = MONTHS.indexOf(m[2].slice(0, 3).toLowerCase());
        if (mon < 0) return null;
        return iso(m[3] ? Number(m[3].length === 2 ? `20${m[3]}` : m[3]) : year, mon + 1, Number(m[1]));
    }
    m = /^(\d{4})-(\d{2})-(\d{2})/.exec(s);
    if (m) return iso(Number(m[1]), Number(m[2]), Number(m[3]));
    return null;
}
function iso(y: number, mo: number, d: number): string | null {
    if (!(y > 2000 && y < 2100 && mo >= 1 && mo <= 12 && d >= 1 && d <= 31)) return null;
    return `${y}-${String(mo).padStart(2, '0')}-${String(d).padStart(2, '0')}`;
}

/** 2026-11-16 as the plant writes it: 16-11-2026. */
export const plantDate = (d: string | null) => (d ? `${d.slice(8, 10)}-${d.slice(5, 7)}-${d.slice(0, 4)}` : '');
/** 2026-01-18 as the Noida office writes it: 18-Jan-2026. */
export const noidaDate = (d: string | null) => {
    if (!d) return '';
    const m = MONTHS[Number(d.slice(5, 7)) - 1];
    return `${d.slice(8, 10)}-${m[0].toUpperCase()}${m.slice(1)}-${d.slice(0, 4)}`;
};

/* ---------- The plant's status words ---------- */

const PLANT_TO_STATUS: Record<string, string> = {
    '': 'Not updated', DISPATCH: 'Dispatched', DISPATCHED: 'Dispatched', WIP: 'WIP', READY: 'Ready to dispatch',
    'HOLD R': 'On hold', HOLD: 'On hold', 'ON HOLD': 'On hold', 'OUT OF STOCK': 'Out of stock', 'IN TRANSIT': 'In Transit',
    DELIVERED: 'Delivered', RETURN: 'Return',
};
const STATUS_TO_PLANT: Record<string, string> = {
    'Not updated': '', Dispatched: 'DISPATCH', WIP: 'WIP', 'Ready to dispatch': 'READY', 'On hold': 'HOLD R',
    'Out of stock': 'OUT OF STOCK', 'In Transit': 'IN TRANSIT', Delivered: 'DELIVERED', Return: 'RETURN',
};
/** The plant's word as a portal status; an unknown word is kept as "Not updated". */
export const statusFromPlant = (v: unknown) => PLANT_TO_STATUS[String(v ?? '').trim().toUpperCase().replace(/\s+/g, ' ')] ?? 'Not updated';
export const statusToPlant = (s: string) => STATUS_TO_PLANT[s] ?? s.toUpperCase();

/** The Noida office writes statuses in words; the portal's are used as they are. */
const NOIDA_STATUSES = ['Not updated', 'WIP', 'Ready to dispatch', 'On hold', 'Out of stock', 'Dispatched', 'In Transit', 'Delivered', 'Return'];
export function statusFromNoida(v: unknown): string {
    const s = String(v ?? '').trim().toLowerCase();
    if (!s) return 'Not updated';
    if (s === 'in production') return 'WIP';
    return NOIDA_STATUSES.find(x => x.toLowerCase() === s) ?? (s.startsWith('deliver') ? 'Delivered' : s.startsWith('dispatch') ? 'Dispatched' : 'Not updated');
}

/* ---------- Columns ---------- */

export const PLANT_COLUMNS: Record<string, string[]> = {
    request_date: ['DATE', 'AJAS'], key: ['MATCHING KEY'], address: ['PLACE BY CONCERN PERSON'], status: ['STATUS'],
    expected_dispatch: ['Expected Dis. Date (EDD)', 'EDD'], distributor: ['DISTRIBUTER', 'DISTRIBUTOR'], store: ['STORE NAME'],
    store_kind: ['STORE (OLD/NEW)'], item: ['FRP/ SAMPLE JACKETS', 'FRP/SAMPLE JACKETS'], design: ['DESIGN'], minor_colour: ['MINOR'],
    major_colour: ['MAJOR'], qty: ['QTY.', 'QTY'], brand: ['BRANDING'], note: ['NOTE'], remarks: ['REMARKS'],
    dispatch_date: ['DISPATCH DATE'], docket_no: ['DOCKET NUMBER'], courier: ['MODE'], portal_id: [PORTAL_ID_HEADER],
};

/** The plant's cells the portal writes back (the plant's own work on a line). */
export const PLANT_SYNCED = ['status', 'expected_dispatch', 'dispatch_date', 'docket_no', 'courier', 'remarks'] as const;

export const NOIDA_COLUMNS: Record<string, string[]> = {
    dispatch_date: ['DISPATCH DATE'], store: ['STORE NAME'], store_code: ['CODE'], distributor: ['DISTRIBUTOR'], asm: ['ASM'], state: ['STATE'],
    dispatched_by: ['DISPATCHED BY'], courier: ['COURIER / TRANSPORT', 'COURIER'], docket_no: ['DOCKET NO.', 'DOCKET NO'], delivery_date: ['DELIVERY DATE'],
    status: ['STATUS'], remarks: ['ANY REMARKS', 'REMARKS'], portal_id: [PORTAL_ID_HEADER],
};

/** The Noida sheet's item columns, as the portal names the items. */
export const NOIDA_ITEM_COLUMNS: Record<string, string[]> = {
    'T-Shirt': ['T-SHIRT'], 'Push & Pull Sticker': ['PUSH & PULL STICKER'], 'Petrol/Diesel Sticker': ['PETROL/DIESEL STICKER'], 'Demo Sticker': ['DEMO STICKER'],
    'Visiting Card': ['VISITING CARD'], 'Franchise Certificate': ['FRANCHISE CERTIFICATE'], 'QR Code Sticker / Sun': ['QC CODE STICKER/SUN', 'QR CODE STICKER/SUN'],
    'ACP Board': ['ACP BOARDS', 'ACP BOARD'], 'Wobbler / Dangler': ['WOBBLER/ DANGLER', 'WOBBLER/DANGLER'], 'Notepad & Pen': ['NOTEPAD & PEN'], Brochure: ['BROCHURE'],
    Catalogue: ['CATALOG', 'CATALOGUE'], 'Swatch / Shade Book': ['SHADE BOOK'], Calendar: ['CALENDER', 'CALENDAR'], 'Dr. Marq Stand': ['DR. MARQ STAND'],
};

/** A quantity cell: a whole number, or 0 when empty or not a number. */
export const qtyOf = (v: unknown) => { const m = /^\s*(\d+)/.exec(String(v ?? '')); const n = m ? Number(m[1]) : 0; return n > 0 ? n : 0; };

/* ---------- Matching a sheet row to a portal line (once, to fill PORTAL ID) ---------- */

/** Words of a design / colour text, spelled the way the combined sheet cleaned them. */
export function words(...parts: (string | null | undefined)[]): string[] {
    const fix: Record<string, string> = { TURQOISE: 'TURQUOISE', MEHROON: 'MAROON', HCROSS: 'H CROSS', XCROSS: 'X CROSS', ECROSS: 'E CROSS', AMEZ: 'AMAZE', CRYTSA: 'CRYSTA' };
    return parts.join(' ').toUpperCase().replace(/U-\s*/g, 'U ').replace(/[^A-Z0-9 ]+/g, ' ').split(/\s+/).filter(Boolean)
        .flatMap(w => (fix[w] ?? w).split(' ')).filter(w => !['STITCH', 'STITCHES', 'STICH', 'SC', 'WITH'].includes(w));
}

/** How well a plant row's design and colours fit a line's (0 to 1): the share of the line's words found in the row. */
export function designFit(rowWords: string[], lineWords: string[]): number {
    if (!lineWords.length) return rowWords.length ? 0.5 : 1;
    const row = new Set(rowWords);
    return lineWords.filter(w => row.has(w)).length / lineWords.length;
}

/**
 * One synced value after a change, from the sheet's and the portal's values
 * now and each side's own last value. Only a real edit on one side is copied;
 * an edit on both is the portal's; values that never matched (TRACKON /
 * Trackon) are left as they are until one side changes.
 */
export function decide(sheet: string, portal: string, lastSheet: string, lastPortal: string):
    { toPortal?: string; toSheet?: string; clash: boolean } {
    const sheetEdit = sheet !== lastSheet, portalEdit = portal !== lastPortal;
    if (portalEdit) return { ...(sheet !== portal ? { toSheet: portal } : {}), clash: sheetEdit && sheet !== portal };
    if (sheetEdit && sheet !== portal) return { toPortal: sheet, clash: false };
    return { clash: false };
}

/**
 * Whether a line's stored snapshot already says what this sync would write.
 * MySQL returns JSON keys in its own order, so fields are compared by name; a
 * field missing on one side is a difference (it still has to be saved once).
 */
export function sameSnapshot(was: unknown, now: { s: object; p: object }): boolean {
    const old = was as { s?: Record<string, unknown>; p?: Record<string, unknown> } | null;
    if (!old?.s || !old?.p) return false;
    const next = JSON.parse(JSON.stringify(now)) as { s: Record<string, unknown>; p: Record<string, unknown> };
    return ([[old.s, next.s], [old.p, next.p]] as const).every(([a, b]) => {
        const keys = Object.keys(b);
        return keys.length === Object.keys(a).length && keys.every(k => k in a && a[k] === b[k]);
    });
}
