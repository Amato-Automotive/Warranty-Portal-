/*
 * The Thailand scheme of 24 Nov 2026.
 *
 * It was never set up as a scheme of its own, so stores and distributors sent
 * those invoices (invoice date 24 Nov 2026) into Buy More Get More. Every
 * invoice stays in Buy More until the admin moves it, in the admin's Thailand
 * tab, which lists the 24 Nov invoices. `scheme_buy_invoices.track` says where
 * it counts:
 *
 *   'thailand'   moved by the admin to the Thailand scheme: out of the
 *                store's Buy More balance and out of every Buy More screen
 *   'buy_more'   Buy More Get More (also NULL: every invoice until moved)
 *
 * The admin moves invoice by invoice or store by store, and can move back.
 * Stores and distributors are not shown the Thailand scheme.
 */

export const THAILAND = {
    track: 'thailand',
    name: 'Thailand Scheme',
    /** The invoice date that puts an invoice in it. */
    invoice_date: '2026-11-24',
} as const;

export type Track = 'thailand' | 'buy_more';

/** SQL: a Buy More Get More invoice (not the Thailand scheme's). */
export const BUY_MORE_ONLY = "(track IS NULL OR track <> 'thailand')";
