/** Quick date ranges for lists, as India's YYYY-MM-DD days. */

export type RangeKey = "today" | "yesterday" | "7d" | "30d" | "month" | "last_month";

/** India's day of a timestamp, or of now. */
export const istDay = (at?: string | number | Date) => new Date(new Date(at ?? Date.now()).getTime() + 5.5 * 3600_000).toISOString().slice(0, 10);

const shift = (day: string, days: number) => new Date(Date.parse(`${day}T00:00:00Z`) + days * 86400_000).toISOString().slice(0, 10);

export function rangeOf(key: RangeKey): { from: string; to: string } {
    const today = istDay();
    switch (key) {
        case "today": return { from: today, to: today };
        case "yesterday": { const y = shift(today, -1); return { from: y, to: y }; }
        case "7d": return { from: shift(today, -6), to: today };
        case "30d": return { from: shift(today, -29), to: today };
        case "month": return { from: `${today.slice(0, 7)}-01`, to: today };
        case "last_month": {
            const first = `${today.slice(0, 7)}-01`;
            const end = shift(first, -1);
            return { from: `${end.slice(0, 7)}-01`, to: end };
        }
    }
}

/** Which quick range these dates are, if any. */
export const rangeKeyOf = (from: string, to: string) =>
    (["today", "yesterday", "7d", "30d", "month", "last_month"] as RangeKey[]).find(k => { const r = rangeOf(k); return r.from === from && r.to === to; }) ?? null;
