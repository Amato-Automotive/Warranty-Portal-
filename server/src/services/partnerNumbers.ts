/**
 * Sign-in numbers of a store that is both a franchise and a distributor
 * (12 Dec 2026). One account, two sides: the franchise side signs in with
 * profiles.phone_number, the distributor side with distributors.phone_number.
 * They may be the same number or two different ones, as the store likes.
 */

type Run = (sql: string, params: any[]) => Promise<any>;

/** A typed mobile number as it is stored: ten digits, no country code or leading 0. */
export function cleanMobile(raw: unknown): string {
    const d = String(raw ?? '').replace(/[\s\-+]/g, '');
    if (d.length === 12 && d.startsWith('91')) return d.slice(2);
    if (d.length === 11 && d.startsWith('0')) return d.slice(1);
    return d;
}

export const isMobile = (n: string) => /^[6-9]\d{9}$/.test(n);

/*
 * A distributor-only account that shares its number and email with a
 * franchise-only account (15 Dec 2026: Avs Motors / Avs Motors & Car
 * Accessories). Each login profile needs its own unique number, so the
 * distributor's profile holds "d:<number>" and no email; it signs in and
 * gets its messages on distributors.phone_number, and shows distributors.email.
 */
export const SHARED_MARK = 'd:';
export const sharedPlaceholder = (number: string) => `${SHARED_MARK}${number}`;
/** SQL: the number to show for profile `p` joined to its distributor record `d`. */
export const shownPhoneSql = (p = 'p', d = 'd') => `CASE WHEN ${p}.phone_number LIKE '${SHARED_MARK}%' THEN ${d}.phone_number ELSE ${p}.phone_number END`;

/** Whether the account holding this number or email is franchise only (so a distributor-only account may share it). */
export async function heldByFranchiseOnly(run: Run, field: 'phone_number' | 'email', value: string, exceptProfileId: string): Promise<boolean> {
    const [rows]: any = await run(
        `SELECT COALESCE(vd.is_franchise, 1) AS f, COALESCE(vd.is_distributor, 0) AS d FROM profiles p
           LEFT JOIN vendor_details vd ON vd.user_id = p.id WHERE p.${field} = ? AND p.id <> ?`,
        [value, exceptProfileId]);
    return rows.length > 0 && rows.every((r: any) => Number(r.f) === 1 && Number(r.d) === 0);
}

/** The account whose distributor side signs in with this number; its phone_number is that number. */
export async function distributorAccount(run: Run, phone: string): Promise<any | null> {
    const [rows]: any = await run(
        `SELECT p.*, d.phone_number AS side_number
           FROM distributors d
           JOIN profiles p ON p.id = d.profile_id
           JOIN vendor_details vd ON vd.user_id = p.id AND vd.is_distributor = 1
          WHERE d.phone_number = ? LIMIT 1`,
        [phone]
    );
    if (!rows.length) return null;
    const { side_number, ...account } = rows[0];
    return { ...account, phone_number: side_number };
}

/** Whether another account already signs in with this number, on either side. */
export async function numberTaken(run: Run, phone: string, exceptProfileId: string | null = null): Promise<boolean> {
    const [rows]: any = await run(
        `SELECT id FROM profiles WHERE phone_number = ? AND id <> ?
         UNION ALL
         SELECT profile_id FROM distributors WHERE phone_number = ? AND profile_id IS NOT NULL AND profile_id <> ? LIMIT 1`,
        [phone, exceptProfileId ?? '', phone, exceptProfileId ?? '']
    );
    return rows.length > 0;
}

/**
 * The distributor-side number to keep after head office edits a store:
 * - a pure distributor has one number, the account's own;
 * - a store that is both keeps its distributor number unless one is sent.
 */
export function distributorNumberAfter(o: { isFranchise: boolean; accountNumber: string; current: string | null; sent: string | undefined }): string {
    if (!o.isFranchise) return o.accountNumber;
    return o.sent || o.current || o.accountNumber;
}
