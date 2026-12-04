import * as XLSX from "xlsx";

/*
 * The Lead Management download, as one Excel file with four tabs (six when
 * it has Instagram leads):
 *
 *   Summary         what the file covers and every count, adding up
 *   Customers       one row per customer (phone number): their first enquiry
 *   Repeats         every further enquiry from the same number, and why
 *   All enquiries   every row, as the screen lists them
 *   In Insta sheet / Not in Insta sheet
 *                   the Instagram leads in the Insta sheet, and those from the
 *                   ad straight to WhatsApp that it never had
 *
 * Customer or repeat is decided among the leads the filters selected (the
 * server's `range_repeat`): in a December file a customer's first December
 * enquiry is their lead even if they also wrote in October; `returning_since`
 * says so. Every tab runs oldest first, so an original comes before its repeats.
 *
 * Enquiries = Customers + Repeats, in every table: a customer is counted under
 * their first enquiry in the file (its day, channel, product…), a repeat under
 * its own.
 */

type Lead = any;

export interface SheetReport {
    rows: number; inserted: number; alreadyImported: number; sameEnquiry: number;
    unusable: number; tooOld: number; waiting: number; checked_at: string; since: string | null;
}

export interface WorkbookLabels {
    channel: (s: string | null) => string;
    outcome: (s: string | null) => string;
    stage: (s: string) => string;
    forwardedTo: (l: Lead) => string;
    place: (l: Lead) => string;
    isTwoWheeler: (car: string | null) => boolean;
    model: (car: string | null) => string;
    /* The All enquiries columns, as the screen's old CSV had them. */
    allColumns: (l: Lead) => Record<string, string | number>;
}

const REASON_WORDS: Record<string, string> = {
    same: "Same details again within 3 days (a duplicate)",
    changed: "Something changed",
    "came-back": "Came back after 3+ days, same details",
    campaign: "Replied to a campaign",
};
const FIELD: Record<string, string> = { product: "Product", vehicle: "Vehicle", pincode: "Pincode", name: "Name", channel: "Channel" };

const ordinal = (n: number) => {
    const s = n % 100 >= 11 && n % 100 <= 13 ? "th" : ({ 1: "st", 2: "nd", 3: "rd" } as Record<number, string>)[n % 10] ?? "th";
    return `${n}${s}`;
};
/** "2026-12-03 15:45", IST: sorts and filters as text in Excel. */
export const fileWhen = (iso: string | null | undefined) => {
    if (!iso) return "";
    const t = Date.parse(iso);
    if (Number.isNaN(t)) return "";
    return new Date(t + 5.5 * 3600_000).toISOString().slice(0, 16).replace("T", " ");
};
const gapWords = (h: number | null) =>
    h === null || h === undefined ? "" : h < 1 ? `${Math.max(1, Math.round(h * 60))} min`
        : h < 48 ? `${Math.round(h)} h` : `${Math.round(h / 24)} days`;
const keyOf = (l: Lead) => {
    const d = String(l.customer_phone ?? "").replace(/\D/g, "").slice(-10);
    return d.length === 10 ? d : `lead:${l.id}`;
};
const byTime = (a: Lead, b: Lead) => Date.parse(a.created_at) - Date.parse(b.created_at) || String(a.id).localeCompare(String(b.id));

function sheetOf(rows: Record<string, unknown>[], header?: string[]) {
    const ws = XLSX.utils.json_to_sheet(rows, header ? { header } : undefined);
    const cols = header ?? Object.keys(rows[0] ?? {});
    ws["!cols"] = cols.map(c => ({ wch: Math.min(48, Math.max(c.length + 2, ...rows.slice(0, 300).map(r => String(r[c] ?? "").length + 1))) }));
    if (rows.length) ws["!autofilter"] = { ref: XLSX.utils.encode_range({ s: { r: 0, c: 0 }, e: { r: rows.length, c: cols.length - 1 } }) };
    return ws;
}

export function buildLeadWorkbook(all: Lead[], o: {
    labels: WorkbookLabels;
    filters: string[];
    dates: string;
    sheetReport: SheetReport | null;
}): { wb: XLSX.WorkBook; customers: number; repeats: number } {
    const L = o.labels;
    const leads = [...all].sort(byTime);
    const isRepeat = (l: Lead) => Boolean(l.range_repeat);

    /* Customers: each phone's enquiries in the file, oldest first. */
    const groups = new Map<string, Lead[]>();
    for (const l of leads) { const k = keyOf(l); groups.set(k, [...(groups.get(k) ?? []), l]); }
    const firstOf = (g: Lead[]) => g.find(l => !isRepeat(l)) ?? g[0];
    const pick = (g: Lead[], f: (l: Lead) => unknown) => { for (const l of g) { const v = f(l); if (v) return String(v); } return ""; };

    const customerRows = [...groups.values()].map(g => {
        const first = firstOf(g);
        const latestReviewed = [...g].reverse().find(l => l.review_status);
        const last = g[g.length - 1];
        return {
            "First enquiry": fileWhen(first.created_at),
            Customer: pick(g, l => String(l.customer_name ?? "").trim()),
            Phone: first.customer_phone ?? "",
            Enquiries: g.length,
            "Channels used": [...new Set(g.map(l => L.channel(l.source)))].join(", "),
            "First channel": L.channel(first.source),
            Product: pick(g, l => l.product),
            "Vehicle type": g.some(l => L.isTwoWheeler(l.car_model)) ? "2-Wheeler" : "4-Wheeler",
            Vehicle: pick(g, l => L.model(l.car_model)),
            Pincode: pick(g, l => l.pincode),
            Area: pick(g, l => L.place(l)),
            State: pick(g, l => l.state),
            "Forwarded to": pick(g, l => L.forwardedTo(l)),
            "Last enquiry": g.length > 1 ? fileWhen(last.created_at) : "",
            "Latest review": latestReviewed ? L.outcome(latestReviewed.review_status) : "Not reviewed",
            "Review reason": latestReviewed?.review_reason ?? "",
            "Reviewed at": latestReviewed?.reviewed_at ? fileWhen(latestReviewed.reviewed_at) : "",
            "Internal notes": pick([...g].reverse(), l => l.internal_notes),
            "Enquired before these dates": first.returning_since ? `Yes, first on ${fileWhen(first.returning_since).slice(0, 10)}` : "",
        };
    });

    const why = (l: Lead) => {
        const r = l.range_repeat;
        if (r.reason === "changed") return `Changed: ${r.changed.map((c: any) => {
            const v = (x: string | null) => (c.field === "channel" ? L.channel(x) : x) || "—";
            return `${FIELD[c.field] ?? c.field} ${v(c.from)} → ${v(c.to)}`;
        }).join("; ")}`;
        if (r.reason === "campaign") return `Replied to campaign "${r.campaign?.name ?? ""}"`;
        if (r.reason === "came-back") return `Came back after ${gapWords(r.gap_hours)}, same details`;
        return `Same details again after ${gapWords(r.gap_hours)} (a duplicate)`;
    };
    const repeatRows = leads.filter(isRepeat).map(l => {
        const r = l.range_repeat;
        return {
            Date: fileWhen(l.created_at),
            Customer: String(l.customer_name ?? "").trim(),
            Phone: l.customer_phone ?? "",
            Which: `${ordinal(r.nth)} of ${r.total}`,
            Reason: REASON_WORDS[r.reason] ?? r.reason,
            Why: why(l),
            "Enquiry before": r.prev ? `${fileWhen(r.prev.created_at)} · ${L.channel(r.prev.source)}` : "",
            Gap: gapWords(r.gap_hours),
            Channel: L.channel(l.source),
            Product: l.product ?? "",
            Vehicle: L.model(l.car_model),
            Pincode: l.pincode ?? "",
            Area: L.place(l) ?? "",
            "Forwarded to": L.forwardedTo(l),
            Review: l.review_status ? L.outcome(l.review_status) : "Not reviewed",
        };
    });

    const allRows = leads.map(l => ({
        Type: isRepeat(l) ? `Repeat (${ordinal(l.range_repeat.nth)} of ${l.range_repeat.total})` : "Customer",
        ...L.allColumns(l),
        Date: fileWhen(l.created_at),
        "Why a repeat": isRepeat(l) ? why(l) : "",
        "Enquired before these dates": !isRepeat(l) && l.returning_since ? `Yes, first on ${fileWhen(l.returning_since).slice(0, 10)}` : "",
    }));
    const allHeader = ["Type", "Date", ...Object.keys(L.allColumns(leads[0] ?? {})).filter(k => k !== "Date"), "Why a repeat", "Enquired before these dates"];

    /* ── Summary ─────────────────────────────────────────────────────────── */
    const customers = groups.size;
    const repeats = repeatRows.length;
    const aoa: (string | number)[][] = [];
    const blank = () => aoa.push([]);
    const table = (title: string, keyOfLead: (l: Lead) => string, order?: (a: [string, number[]], b: [string, number[]]) => number) => {
        const m = new Map<string, number[]>(); // [enquiries, customers, repeats]
        for (const l of leads) {
            const k = keyOfLead(l) || "Not given";
            const v = m.get(k) ?? [0, 0, 0];
            v[0]++; if (isRepeat(l)) v[2]++; else v[1]++;
            m.set(k, v);
        }
        aoa.push([title, "Enquiries", "Customers", "Repeats"]);
        const list = [...m].sort(order ?? ((a, b) => b[1][0] - a[1][0] || a[0].localeCompare(b[0])));
        for (const [k, v] of list) aoa.push([k, v[0], v[1], v[2]]);
        aoa.push(["Total", leads.length, customers, repeats]);
        blank();
    };

    aoa.push(["Lead Management download"]);
    aoa.push(["Downloaded", fileWhen(new Date().toISOString())]);
    aoa.push(["Dates", o.dates]);
    aoa.push(["Filters", o.filters.length ? o.filters.join(" · ") : "None"]);
    blank();
    aoa.push(["Enquiries (every row in All enquiries)", leads.length]);
    aoa.push(["Customers (different phone numbers, Customers tab)", customers]);
    aoa.push(["Repeats (the same number again, Repeats tab)", repeats]);
    for (const r of ["same", "changed", "came-back", "campaign"]) {
        aoa.push([`   ${REASON_WORDS[r]}`, leads.filter(l => l.range_repeat?.reason === r).length]);
    }
    aoa.push(["Customers who had also enquired before these dates", leads.filter(l => !isRepeat(l) && l.returning_since).length]);
    blank();
    aoa.push(["A customer is counted under their first enquiry in this file; each repeat under its own. So in every table Enquiries = Customers + Repeats."]);
    blank();

    table("By month", l => fileWhen(l.created_at).slice(0, 7), (a, b) => a[0].localeCompare(b[0]));
    table("By channel", l => L.channel(l.source));

    /* Instagram against the Insta sheet: the sheet's own leads, and the ones from the ad straight to WhatsApp that it never had. */
    const insta = leads.filter(l => l.source === "instagram");
    if (insta.length) {
        const kind = (l: Lead) => l.insta_route === "whatsapp_only" ? 2 : l.insta_route === "sheet_whatsapp" ? 1 : 0;
        aoa.push(["Instagram leads vs the Insta sheet", "In the sheet", "Not in the sheet", "Instagram total"]);
        const months = [...new Set(insta.map(l => fileWhen(l.created_at).slice(0, 7)))].sort();
        for (const m of months) {
            const g = insta.filter(l => fileWhen(l.created_at).startsWith(m));
            const out = g.filter(l => kind(l) === 2).length;
            aoa.push([m, g.length - out, out, g.length]);
        }
        const out = insta.filter(l => kind(l) === 2).length;
        aoa.push(["Total", insta.length - out, out, insta.length]);
        aoa.push(["   In the sheet: filed from a sheet row", insta.filter(l => kind(l) === 0).length]);
        aoa.push(["   In the sheet: wrote on WhatsApp first, the sheet row joined to the same lead (counted once)", insta.filter(l => kind(l) === 1).length]);
        aoa.push(["   Not in the sheet: came from the Instagram/Facebook ad straight to WhatsApp, in no sheet row", out]);
        aoa.push(["Compare \"In the sheet\" with the sheet's own count. \"Not in the sheet\" are real customers too (each its own phone number) — they are why the portal shows more Instagram leads than the sheet."]);
        aoa.push(["Each group is listed in its own tab: \"In Insta sheet\" and \"Not in Insta sheet\"."]);
        aoa.push(["The sheet's dates are in US time (−05:00); the portal's in IST. A few rows near midnight on the 1st fall in the next month here."]);
        blank();
    }
    table("By product", l => l.product ?? "");
    table("By vehicle type", l => (L.isTwoWheeler(l.car_model) ? "2-Wheeler" : "4-Wheeler"));
    table("By state", l => l.state ?? "");
    table("By stage", l => L.stage(l.stage));
    table("By review", l => (l.review_status ? L.outcome(l.review_status) : "Not reviewed"));
    table("By ASM", l => l.asm_name ?? "No ASM");
    table("By day", l => fileWhen(l.created_at).slice(0, 10), (a, b) => a[0].localeCompare(b[0]));

    const s = o.sheetReport;
    if (s) {
        aoa.push([`Instagram form sheet (every row since ${s.since ? fileWhen(s.since).slice(0, 10) : "the start"}, checked ${fileWhen(s.checked_at)}; not filtered)`]);
        aoa.push(["Rows in the sheet", s.rows]);
        aoa.push(["   Became their own lead", s.alreadyImported + s.inserted]);
        aoa.push(["   Same number already wrote on WhatsApp within 3 days: kept as that one lead", s.sameEnquiry]);
        aoa.push(["   No number to call", s.unusable]);
        if (s.waiting) aoa.push(["   Arrived in the last 10 minutes, filed next pass", s.waiting]);
        if (s.tooOld) aoa.push(["   Before the import's start date", s.tooOld]);
    }

    const summary = XLSX.utils.aoa_to_sheet(aoa);
    summary["!cols"] = [{ wch: 62 }, { wch: 12 }, { wch: 12 }, { wch: 10 }];

    const wb = XLSX.utils.book_new();
    XLSX.utils.book_append_sheet(wb, summary, "Summary");
    XLSX.utils.book_append_sheet(wb, sheetOf(customerRows), "Customers");
    XLSX.utils.book_append_sheet(wb, sheetOf(repeatRows.length ? repeatRows : [{ Date: "No repeats in this selection" }]), "Repeats");
    XLSX.utils.book_append_sheet(wb, sheetOf(allRows, allHeader), "All enquiries");
    /* The Instagram leads in two tabs of their own: the Insta sheet's, and the ones from the ad straight to WhatsApp. */
    const instaTab = (keep: (l: Lead) => boolean, title: string, none: string) => {
        const rows = allRows.filter((_, i) => leads[i].source === "instagram" && keep(leads[i]));
        XLSX.utils.book_append_sheet(wb, rows.length ? sheetOf(rows, allHeader) : sheetOf([{ Date: none }]), title);
    };
    if (leads.some(l => l.source === "instagram")) {
        instaTab(l => l.insta_route !== "whatsapp_only", "In Insta sheet", "No Instagram lead in the sheet in this selection");
        instaTab(l => l.insta_route === "whatsapp_only", "Not in Insta sheet", "Every Instagram lead in this selection is in the sheet");
    }
    return { wb, customers, repeats };
}
