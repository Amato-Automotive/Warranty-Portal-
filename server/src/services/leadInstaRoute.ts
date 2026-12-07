/*
 * How an Instagram lead reached us, so the lead screen and the download can
 * set the portal's count beside the Instagram sheet's.
 *
 *   'sheet'           filed from a row of the Instagram lead sheet
 *   'sheet_whatsapp'  the customer wrote on WhatsApp first; their sheet row
 *                     came later and was joined to this lead (one customer,
 *                     one lead), so it counts once
 *   'whatsapp_only'   came from the ad straight to WhatsApp and is in no row
 *                     of the sheet — a real customer, but one the sheet's
 *                     count does not include
 *
 * The first two are the sheet's leads: their count is the one to compare with
 * the sheet. The third is why the portal shows more Instagram leads than the
 * sheet (about 550 in November 2026).
 *
 * The join is recorded by the sheet import as `raw_payload.sheet_match`
 * (leadSheetImport.markSheetMatches), from the sheet's start date (6 Oct 2026).
 */

export type InstaRoute = 'sheet' | 'sheet_whatsapp' | 'whatsapp_only';

export const INSTA_ROUTE_LABEL: Record<InstaRoute, string> = {
    sheet: 'In the Insta sheet',
    sheet_whatsapp: 'In the Insta sheet (WhatsApp first)',
    whatsapp_only: 'Not in the Insta sheet (ad → WhatsApp)',
};

const payloadOf = (raw: unknown): any => {
    if (!raw) return null;
    if (typeof raw !== 'string') return raw;
    try { return JSON.parse(raw); } catch { return null; }
};

export function instaRoute(row: { source?: string | null; raw_payload?: unknown }): InstaRoute | null {
    if (row.source !== 'instagram') return null;
    const p = payloadOf(row.raw_payload);
    if (p?.sheet) return 'sheet';
    if (p?.sheet_match) return 'sheet_whatsapp';
    return 'whatsapp_only';
}

/** The lead screen's filter: in = the sheet's leads, out = not in the sheet. */
export const inSheet = (r: InstaRoute | null) => r === 'sheet' || r === 'sheet_whatsapp';

/*
 * "Meta day": the Insta sheet's own day. Meta writes every row's time at a
 * fixed -05:00 all year (rows from 6 Oct and from December both carry it), so
 * a sheet day runs from 10:30 AM India time to 10:30 AM the next day. The lead
 * screen can count by it, so its Instagram numbers match the sheet's own
 * per-day counts (user's call, 7 Dec 2026). The portal's normal day stays the
 * India calendar day.
 */
export const META_DAY_STARTS_IST = '10:30:00';

const YMD = /^\d{4}-\d{2}-\d{2}$/;
const nextDay = (d: string) => new Date(Date.parse(`${d}T00:00:00Z`) + 86_400_000).toISOString().slice(0, 10);

/**
 * The IST bounds of a range of Meta days, both days inclusive: created_at at
 * or after `from` and before `to`. A bound that is not a YYYY-MM-DD day is left
 * open.
 */
export function metaDayBounds(dateFrom?: string, dateTo?: string): { from: string | null; to: string | null } {
    return {
        from: dateFrom && YMD.test(dateFrom) ? `${dateFrom} ${META_DAY_STARTS_IST}` : null,
        to: dateTo && YMD.test(dateTo) ? `${nextDay(dateTo)} ${META_DAY_STARTS_IST}` : null,
    };
}
