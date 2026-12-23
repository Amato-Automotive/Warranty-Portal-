import * as XLSX from "xlsx";

/**
 * The detailed view's download (18 Dec 2026): one Excel file per scheme, with
 * its stores, every invoice one by one, and what the stores asked for.
 */
export type Row = Record<string, string | number | null | undefined>;
export interface SheetPart {
    name: string; rows: Row[];
    /** Lines under the data (totals): left out of the filter, so filtering or sorting never mixes them in. */
    totals?: Row[];
    /** Columns holding a web address, shown as a link with this text. */
    links?: Record<string, string>;
}

export function programBook(parts: SheetPart[]) {
    const wb = XLSX.utils.book_new();
    for (const p of parts) {
        const all = [...p.rows, ...(p.totals ?? [])];
        const cols = [...new Set(all.flatMap(r => Object.keys(r)))];
        const ws = XLSX.utils.json_to_sheet(all.map(r => Object.fromEntries(cols.map(c => [c, r[c] ?? ""]))), { header: cols });
        if (!all.length) XLSX.utils.sheet_add_aoa(ws, [["Nothing yet"]]);
        cols.forEach((c, x) => {
            if (!p.links?.[c]) return;
            p.rows.forEach((r, y) => { if (r[c]) ws[XLSX.utils.encode_cell({ r: y + 1, c: x })] = { t: "s", v: p.links![c], l: { Target: String(r[c]) } }; });
        });
        ws["!cols"] = cols.map(c => ({ wch: p.links?.[c] ? 10 : Math.min(45, Math.max(c.length + 2, ...all.map(r => String(r[c] ?? "").length + 1))) }));
        if (p.rows.length) ws["!autofilter"] = { ref: XLSX.utils.encode_range({ s: { r: 0, c: 0 }, e: { r: p.rows.length, c: cols.length - 1 } }) };
        XLSX.utils.book_append_sheet(wb, ws, p.name);
    }
    return wb;
}
/** Added to every download's name while the detailed view shows one month ("_2026-11"). */
let fileTag = "";
export const setProgramFileTag = (tag: string) => { fileTag = tag; };
export const saveProgram = (file: string, parts: SheetPart[]) =>
    XLSX.writeFile(programBook(parts), `${file}${fileTag}_${new Date(Date.now() + 5.5 * 3600_000).toISOString().slice(0, 10)}.xlsx`);

/** "2026-12-03 15:45" in IST: sorts as text in Excel. */
export const when = (v: string | null | undefined) => {
    const t = v ? Date.parse(v) : NaN;
    return Number.isNaN(t) ? "" : new Date(t + 5.5 * 3600_000).toISOString().slice(0, 16).replace("T", " ");
};
