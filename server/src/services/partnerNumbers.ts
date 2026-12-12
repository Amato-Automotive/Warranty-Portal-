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
