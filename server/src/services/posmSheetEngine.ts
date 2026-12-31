import axios from 'axios';
import { v4 as uuidv4 } from 'uuid';
import db from '../config/database.js';
import {
    matchNoidaTab, matchPlantTab, readTab, sheetsToken, tabsOf, NOIDA_SHEET, NOIDA_TAB, PLANT_SHEET, PLANT_TABS,
} from './posmSheetSync.service.js';
import {
    NOIDA_COLUMNS, NOIDA_ITEM_COLUMNS, PLANT_COLUMNS, PORTAL_ID_HEADER, PORTAL_NOTE_HEADER, columnsOf, noidaDate, plantDate, qtyOf, readSheetDate,
    statusFromNoida, statusFromPlant, statusToPlant, decide, portalNote, sameSnapshot, type NoteRequest,
} from './posmSheetMap.js';
import { syncDispatchToRequest } from './posmSync.service.js';

/**
 * Two-way sync of POSM dispatch with the plant's and the Noida office's
 * sheets, every 5 minutes.
 *
 *  - Rows are known by their PORTAL ID cell (a plant row: its line's id; a
 *    Noida row: its dispatch group). Rows without one are matched to the
 *    portal's lines once, or, if nothing matches, become new portal lines.
 *  - Each synced value is compared three ways: the sheet now, the portal now,
 *    and each side's own last value (sheet_snapshot { s, p }). Only the sheet
 *    changed: the portal takes it. Only the portal changed: the sheet takes
 *    it. Both: the portal wins. The first time a row and a line are matched,
 *    the sheet wins (the portal's lines were imported from it).
 *  - A line made in the portal (an order, an approved request, a Noida
 *    dispatch) is added to the sheet as a new row.
 *  - An imported line whose row is gone is flagged, never deleted.
 */

const SHEETS = 'https://sheets.googleapis.com/v4/spreadsheets';
const IMPORTED = (batch: unknown) => typeof batch === 'string' && batch.startsWith('combined');
const json = <T>(v: unknown, d: T): T => { if (v == null) return d; if (typeof v !== 'string') return v as T; try { return JSON.parse(v) as T; } catch { return d; } };
const day = (v: unknown) => (v instanceof Date ? new Date(v.getTime() + 5.5 * 3600_000).toISOString().slice(0, 10) : v ? String(v).slice(0, 10) : null);
const txt = (v: unknown) => String(v ?? '').trim();
const norm = (s: unknown) => String(s ?? '').toUpperCase().replace(/[^A-Z0-9]/g, '');
/** The same store, allowing a spelling fix: equal, or one name starting the other (first 8 letters). */
const sameStore = (a: unknown, b: unknown) => { const x = norm(a), y = norm(b); return !x || !y || x === y || x.startsWith(y.slice(0, 8)) || y.startsWith(x.slice(0, 8)); };
const col = (i: number) => { let s = ''; i += 1; while (i > 0) { const m = (i - 1) % 26; s = String.fromCharCode(65 + m) + s; i = Math.floor((i - 1) / 26); } return s; };
const q = (title: string) => `'${title.replace(/'/g, "''")}'`;

export interface SyncReport {
    dryRun: boolean;
    tabs: { tab: string; rows: number; bound: number; matchedNow: number; newFromSheet: number; addedToSheet: number; toPortal: number; toSheet: number; conflicts: number; missing: number; notes: string[]; fields: Record<string, number>; samples: string[]; portalNotes?: number; moved?: number; movedOut?: number }[];
}

/** Cell writes and new rows for one spreadsheet, sent together (or only counted in a dry run). */
class Writer {
    cells: { range: string; values: unknown[][] }[] = [];
    appends: { tab: string; after: number; rows: unknown[][] }[] = [];
    /** Rows to delete (sheet row numbers), each only if its PORTAL ID cell still holds `id` when deleted. */
    deletes: { tab: string; tabId: number; row: number; idCol: number; id: string }[] = [];
    constructor(private sheetId: string, private dry: boolean) {}
    remove(tab: string, tabId: number, row: number, idCol: number, id: string) { this.deletes.push({ tab, tabId, row, idCol, id }); }
    set(tab: string, row: number, c: number, v: unknown) { this.cells.push({ range: `${q(tab)}!${col(c)}${row}`, values: [[v ?? '']] }); }
    /** A new row, written in column A under `after` (the tab's last row with anything in it, as read). */
    add(tab: string, after: number, row: unknown[]) { let a = this.appends.find(x => x.tab === tab); if (!a) { a = { tab, after, rows: [] }; this.appends.push(a); } a.rows.push(row); }
    async flush() {
        if (this.dry) return;
        const t = await sheetsToken();
        const H = { headers: { Authorization: `Bearer ${t}` }, timeout: 120_000 };
        for (let i = 0; i < this.cells.length; i += 500) {
            await axios.post(`${SHEETS}/${this.sheetId}/values:batchUpdate`, { valueInputOption: 'RAW', data: this.cells.slice(i, i + 500) }, H);
        }
        if (this.appends.length) await this.flushAppends(H);
        await this.flushDeletes(H);
    }
    /*
     * Deletes go last, bottom row first, so no other write of this run lands on
     * a shifted row. A row is deleted only if its PORTAL ID cell still holds the
     * line's id when read again just before (someone may have moved rows since).
     */
    private async flushDeletes(H: any) {
        for (const d of [...this.deletes].sort((a, b) => b.row - a.row)) {
            const cell = await axios.get(`${SHEETS}/${this.sheetId}/values/${encodeURIComponent(`${q(d.tab)}!${col(d.idCol)}${d.row}`)}`, H);
            if (String(cell.data?.values?.[0]?.[0] ?? '').trim() !== d.id) { console.warn(`[POSM sheets] ${d.tab} row ${d.row}: PORTAL ID changed, not deleted`); continue; }
            await axios.post(`${SHEETS}/${this.sheetId}:batchUpdate`, { requests: [{ deleteDimension: { range: { sheetId: d.tabId, dimension: 'ROWS', startIndex: d.row - 1, endIndex: d.row } } }] }, H);
        }
    }
    private async flushAppends(H: any) {
        /*
         * New rows go to an explicit A<row> range, never `values:append`: append
         * guesses the "table" itself, and one wrong guess (a row starting in the
         * PORTAL ID column) made every later row start further right — a
         * staircase, and rows the sync could not find again, so it re-added them.
         */
        const meta = await axios.get(`${SHEETS}/${this.sheetId}?fields=sheets(properties(sheetId,title,gridProperties))`, H);
        for (const a of this.appends) {
            const p = meta.data.sheets.find((s: any) => s.properties.title === a.tab)?.properties;
            const first = a.after + 1, last = a.after + a.rows.length;
            if (p && p.gridProperties.rowCount < last) {
                await axios.post(`${SHEETS}/${this.sheetId}:batchUpdate`, { requests: [{ appendDimension: { sheetId: p.sheetId, dimension: 'ROWS', length: last - p.gridProperties.rowCount } }] }, H);
            }
            const width = Math.max(...a.rows.map(r => r.length));
            await axios.post(`${SHEETS}/${this.sheetId}/values:batchUpdate`, {
                valueInputOption: 'RAW', data: [{ range: `${q(a.tab)}!A${first}:${col(width - 1)}${last}`, values: a.rows }],
            }, H);
        }
    }
}

/** Every PORTAL ID-looking value anywhere in a tab, so a row is never added twice even if it sits in the wrong column. */
const idsAnywhere = (rows: string[][]) => new Set(rows.flatMap(r => r.map(v => v.trim()).filter(v => /^[0-9a-f]{8}-[0-9a-f]{4}-/.test(v))));

/** Makes sure a tab has a PORTAL ID column; its position. */
const portalIdColumn = (sheetId: string, tab: { title: string; id: number }, header: string[], width: number, w: Writer, dry: boolean) =>
    portalColumn(sheetId, tab, header, width, w, dry, PORTAL_ID_HEADER);

/** Makes sure a tab has the portal's own column `name` (found by its header, else added at `width`); its position. */
async function portalColumn(sheetId: string, tab: { title: string; id: number }, header: string[], width: number, w: Writer, dry: boolean, name: string): Promise<number> {
    const at = header.findIndex(h => norm(h) === norm(name));
    if (at >= 0) return at;
    const c = Math.max(width, header.length);
    if (!dry) {
        const t = await sheetsToken();
        const meta = await axios.get(`${SHEETS}/${sheetId}?fields=sheets(properties(sheetId,gridProperties))`, { headers: { Authorization: `Bearer ${t}` } });
        const grid = meta.data.sheets.find((s: any) => s.properties.sheetId === tab.id)?.properties.gridProperties;
        if (grid && grid.columnCount <= c) {
            await axios.post(`${SHEETS}/${sheetId}:batchUpdate`, { requests: [{ appendDimension: { sheetId: tab.id, dimension: 'COLUMNS', length: c - grid.columnCount + 1 } }] }, { headers: { Authorization: `Bearer ${t}` } });
        }
    }
    w.set(tab.title, 1, c, name);
    return c;
}

/*
 * PORTAL NOTE (see posmSheetMap): the requests behind the lines, read once a
 * sync, and the note a row's lines make.
 */
type NoteSource = Map<string, { role: string | null; by: string | null; at: unknown; items: any[] }>;
async function loadNoteSource(lines: any[]): Promise<NoteSource> {
    const ids = [...new Set(lines.map(l => l.request_id).filter(Boolean).map(String))];
    if (!ids.length) return new Map();
    const [rows]: any = await db.query(
        `SELECT r.id, r.created_by_role, r.created_at, r.items, p.name FROM posm_requests r LEFT JOIN profiles p ON p.id = r.created_by WHERE r.id IN (?)`, [ids]);
    return new Map(rows.map((r: any) => [String(r.id), { role: r.created_by_role ?? null, by: r.name ?? null, at: r.created_at, items: json<any[]>(r.items, []) ?? [] }]));
}
function noteFor(lines: any[], src: NoteSource): string {
    const requests: NoteRequest[] = [];
    for (const l of lines) {
        const r = l.request_id ? src.get(String(l.request_id)) : null;
        if (!r) continue;
        const item = r.items[Number(l.request_line)] ?? null;
        /* The text typed on the request (the item's Remarks). item.note is head office's reply to the store, not the request. */
        requests.push({ role: r.role, by: r.by, at: r.at as any, notes: [item?.values?.remarks] });
    }
    const u = lines.find(l => Number(l.urgent) === 1);
    return portalNote(requests, u ? { by: u.urgent_by ?? null, at: u.urgent_at ?? null } : null);
}
/** Writes a row's note when it differs from the cell; never clears a cell. */
function writeNote(w: Writer, tab: string, rowIndex: number, cell: unknown, col: number, note: string, rep: SyncReport['tabs'][number]) {
    if (!note || txt(cell) === note) return;
    w.set(tab, rowIndex + 1, col, note);
    rep.portalNotes = (rep.portalNotes ?? 0) + 1;
}

/* ---------------- Plant ---------------- */

/** The plant values kept in step, in the portal's form (ISO dates, portal statuses). */
const PLANT_FIELDS = ['status', 'expected_dispatch', 'dispatch_date', 'docket_no', 'courier', 'reason', 'remarks', 'qty', 'design', 'major_colour', 'minor_colour', 'address', 'distributor', 'store_kind', 'brand'] as const;
type PlantVals = Record<(typeof PLANT_FIELDS)[number], string>;
/** The plant's fields its sheet sets when a row is first linked to a portal line. */
const FIRST_LINK_FROM_SHEET = ['status', 'expected_dispatch', 'dispatch_date', 'docket_no', 'distributor', 'store_kind', 'brand'] as const;

/** Old / New as one spelling, so "OLD" in the sheet and "Old" in the portal are the same. */
const kindOf = (v: unknown) => { const t = txt(v).toLowerCase(); return t ? t.charAt(0).toUpperCase() + t.slice(1) : ''; };

function plantFromRow(row: string[], c: Record<string, number>): PlantVals {
    const req = readSheetDate(row[c.request_date]);
    const year = req ? Number(req.slice(0, 4)) : 2026;
    return {
        status: statusFromPlant(row[c.status]), expected_dispatch: readSheetDate(row[c.expected_dispatch], year) ?? '',
        dispatch_date: readSheetDate(row[c.dispatch_date], year) ?? '', docket_no: txt(row[c.docket_no]), courier: txt(row[c.courier]),
        reason: txt(row[c.note]), remarks: txt(row[c.remarks]), qty: String(qtyOf(row[c.qty]) || ''), design: txt(row[c.design]),
        major_colour: txt(row[c.major_colour]), minor_colour: txt(row[c.minor_colour]), address: txt(row[c.address]),
        distributor: txt(row[c.distributor]), store_kind: kindOf(row[c.store_kind]), brand: txt(row[c.brand]),
    };
}
function plantFromLine(l: any): PlantVals {
    return {
        status: l.status, expected_dispatch: day(l.expected_dispatch) ?? '', dispatch_date: day(l.dispatch_date) ?? '', docket_no: txt(l.docket_no), courier: txt(l.courier),
        reason: txt(l.reason), remarks: txt(l.remarks), qty: String(Number(l.qty) || ''), design: txt(l.design), major_colour: txt(l.major_colour),
        minor_colour: txt(l.minor_colour), address: txt(l.address), distributor: txt(l.distributor), store_kind: kindOf(l.store_kind), brand: txt(l.brand),
    };
}
/** A plant value as the sheet writes it. */
function plantCell(f: keyof PlantVals, v: string): unknown {
    if (f === 'status') return statusToPlant(v);
    if (f === 'expected_dispatch' || f === 'dispatch_date') return plantDate(v || null);
    if (f === 'qty') return v ? Number(v) : '';
    return v;
}
const PLANT_COL: Record<keyof PlantVals, string> = {
    status: 'status', expected_dispatch: 'expected_dispatch', dispatch_date: 'dispatch_date', docket_no: 'docket_no', courier: 'courier', reason: 'note',
    remarks: 'remarks', qty: 'qty', design: 'design', major_colour: 'major_colour', minor_colour: 'minor_colour', address: 'address',
    distributor: 'distributor', store_kind: 'store_kind', brand: 'brand',
};

/** A new plant row for a line made in the portal. */
function plantRow(l: any, c: Record<string, number>, width: number, note = ''): unknown[] {
    const row: unknown[] = Array(width).fill('');
    const put = (k: string, v: unknown) => { if (c[k] !== undefined) row[c[k]] = v ?? ''; };
    const item = l.item === 'Sample Jacket' ? 'SAMPLE JACKET' : 'FRP';
    put('request_date', plantDate(day(l.request_date))); put('status', statusToPlant(l.status)); put('expected_dispatch', plantDate(day(l.expected_dispatch)));
    put('distributor', l.distributor); put('store', l.sheet_store_name); put('store_kind', (l.store_kind ?? '').toUpperCase()); put('item', item);
    put('design', l.design ?? (item === 'SAMPLE JACKET' ? 'SAMPLE JACKETS' : '')); put('minor_colour', l.minor_colour); put('major_colour', l.major_colour);
    put('qty', Number(l.qty)); put('brand', l.brand); put('address', l.address); put('note', l.reason);
    put('remarks', [l.dispatch_to, l.remarks].filter(Boolean).join(' · ')); put('dispatch_date', plantDate(day(l.dispatch_date))); put('docket_no', l.docket_no); put('courier', l.courier);
    put('key', [l.distributor, l.sheet_store_name, l.design, l.minor_colour, l.major_colour, l.qty].map(v => v ?? '').join('|'));
    put('portal_id', l.id); put('portal_note', note);
    return row;
}

async function storeIdForName(name: string): Promise<string | null> {
    const [[hit]]: any = await db.execute('SELECT store_id FROM posm_dispatch_history WHERE store_id IS NOT NULL AND UPPER(TRIM(sheet_store_name)) = ? LIMIT 1', [txt(name).toUpperCase()]);
    return hit?.store_id ? String(hit.store_id) : null;
}

/*
 * Head office changed a line's depot in the portal (15 Dec 2026): the line is
 * flagged depot_moved. Its row leaves the old depot's tab, a new row goes to the
 * new depot's tab, and the flag is cleared only once the sheet writes are done.
 */
const DEPOT_MOVED = 'depot_moved';

async function syncPlantTab(tab: { title: string; id: number }, depot: (typeof PLANT_TABS)[number], w: Writer, dry: boolean, rep: SyncReport['tabs'][number], depotDone: Set<string>) {
    const rows = await readTab(PLANT_SHEET, tab.title);
    const header = rows[0] ?? [];
    const c = columnsOf(header, PLANT_COLUMNS);
    c.portal_id = await portalIdColumn(PLANT_SHEET, tab, header, header.length, w, dry);
    c.portal_note = await portalColumn(PLANT_SHEET, tab, header, Math.max(header.length, c.portal_id + 1), w, dry, PORTAL_NOTE_HEADER);
    const width = Math.max(header.length, c.portal_id + 1, c.portal_note + 1);
    rep.rows = rows.length - 1;

    const [lineRows]: any = await db.execute(`SELECT * FROM posm_dispatch_history WHERE source = ? AND deleted_at IS NULL`, [depot.source]);
    const lines = new Map<string, any>(lineRows.map((l: any) => [String(l.id), l]));
    const rowOf = new Map<string, number>();
    for (let r = 1; r < rows.length; r++) { const id = txt(rows[r][c.portal_id]); if (id && lines.has(id)) rowOf.set(id, r); }

    /*
     * A row cut from the other depot's tab and pasted here keeps its PORTAL ID
     * (15 Dec 2026). It used to be ignored here and flagged missing there; now
     * its line moves to this depot, with its request item, and syncs as usual.
     */
    const foreign = new Map<string, number>();
    for (let r = 1; r < rows.length; r++) { const id = txt(rows[r][c.portal_id]); if (id && !lines.has(id) && /^[0-9a-f-]{36}$/i.test(id) && !foreign.has(id)) foreign.set(id, r); }
    if (foreign.size) {
        const [others]: any = await db.query(
            `SELECT * FROM posm_dispatch_history WHERE id IN (?) AND source <> ? AND source LIKE 'Plant - %' AND deleted_at IS NULL`, [[...foreign.keys()], depot.source]);
        for (const l of others) {
            const id = String(l.id), r = foreign.get(id)!;
            if (json<string[]>(l.flags, []).includes(DEPOT_MOVED)) {
                /* Moved away from this depot in the portal: its old row here is removed. */
                if (!sameStore(rows[r][c.store], l.sheet_store_name)) { rep.conflicts++; rep.notes.push(`Row ${r + 1} "${txt(rows[r][c.store])}" carries the PORTAL ID of ${l.sheet_store_name} ${l.design ?? l.item}, moved to ${l.source}; not removed — check the PORTAL ID column`); continue; }
                w.remove(tab.title, tab.id, r + 1, c.portal_id, id);
                rep.movedOut = (rep.movedOut ?? 0) + 1;
                if (rep.samples.length < 30) rep.samples.push(`Row ${r + 1} ${l.sheet_store_name} ${l.design ?? l.item}: removed, moved to ${l.source} in the portal`);
                continue;
            }
            if (!sameStore(rows[r][c.store], l.sheet_store_name)) {
                rep.conflicts++;
                rep.notes.push(`Row ${r + 1} "${txt(rows[r][c.store])}" carries the PORTAL ID of ${l.sheet_store_name} ${l.design ?? l.item} (${l.source}); skipped — check the PORTAL ID column`);
                continue;
            }
            rep.moved = (rep.moved ?? 0) + 1;
            if (rep.samples.length < 30) rep.samples.push(`Row ${r + 1} ${l.sheet_store_name} ${l.design ?? l.item}: moved from ${l.source} to ${depot.source}`);
            const flags = json<string[]>(l.flags, []).filter(f => f !== 'row_missing' && f !== 'put_back');
            if (!dry) {
                await db.execute('UPDATE posm_dispatch_history SET source = ?, flags = ? WHERE id = ?', [depot.source, JSON.stringify(flags), id]);
                if (l.request_id != null && l.request_line != null)
                    await db.execute(`UPDATE posm_requests SET items = JSON_SET(items, CONCAT('$[', ?, '].depot'), ?) WHERE id = ? AND JSON_EXTRACT(items, CONCAT('$[', ?, ']')) IS NOT NULL`,
                        [Number(l.request_line), depot.depot, l.request_id, Number(l.request_line)]).catch(e => console.error('[POSM sheets] moved line, request depot:', e));
            }
            lines.set(id, { ...l, source: depot.source, flags: JSON.stringify(flags) });
            rowOf.set(id, r);
        }
    }
    const noteSrc = await loadNoteSource([...lines.values()]);
    rep.bound = rowOf.size;

    /*
     * Rows without a PORTAL ID: the line they are (imported, or made in the
     * portal and its PORTAL ID cell later cleared or moved), or a new line.
     */
    const unbound = new Set<number>();
    for (let r = 1; r < rows.length; r++) if (!txt(rows[r][c.portal_id]) && (txt(rows[r][c.store]) || txt(rows[r][c.design]))) unbound.add(r + 1);
    const firstBind = new Set<string>();
    if (unbound.size) {
        const m = await matchPlantTab(rows, depot.source, unbound, new Set(rowOf.keys()));
        for (const x of m.matches) {
            if (!unbound.has(x.row)) continue;
            if (x.lineId) { rowOf.set(x.lineId, x.row - 1); firstBind.add(x.lineId); w.set(tab.title, x.row, c.portal_id, x.lineId); rep.matchedNow++; continue; }
            /* A row typed in the sheet: a new portal line. */
            const row = rows[x.row - 1];
            const v = plantFromRow(row, c);
            const id = uuidv4();
            rep.newFromSheet++;
            if (!dry) {
                await db.execute(
                    `INSERT INTO posm_dispatch_history (id, source, store_id, sheet_store_name, distributor, item, design, major_colour, minor_colour, brand, store_kind, qty, status,
                        request_date, expected_dispatch, dispatch_date, courier, docket_no, reason, remarks, address, flags, import_batch, sheet_snapshot, sheet_synced_at)
                     VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, 'sheet', ?, NOW())`,
                    [id, depot.source, await storeIdForName(row[c.store]), txt(row[c.store]) || null, txt(row[c.distributor]) || null,
                        /JACKET|BAG/i.test(`${row[c.item]} ${row[c.design]}`) ? 'Sample Jacket' : 'FRP', v.design || null, v.major_colour || null, v.minor_colour || null,
                        txt(row[c.brand]) || null, txt(row[c.store_kind]) || null, Number(v.qty) || 1, v.status, readSheetDate(row[c.request_date]),
                        v.expected_dispatch || null, v.dispatch_date || null, v.courier || null, v.docket_no || null, v.reason || null, v.remarks || null, v.address || null,
                        JSON.stringify(Number(v.qty) ? [] : ['qty_not_written']), JSON.stringify({ s: v, p: v })]);
            }
            w.set(tab.title, x.row, c.portal_id, id);
        }
    }

    /*
     * Rows and lines that are each other. The snapshot keeps each side's own
     * last value ({ s, p }): the sheet's raw text and the portal's cleaned one
     * may differ for good (TRACKON / Trackon, "U FOCUS BLACK / WHITE" / U FOCUS
     * + colours). Only a real edit on one side, against that side's own last
     * value, is copied to the other; at the first match nothing is copied.
     */
    for (const [id, r] of rowOf) {
        const l = lines.get(id);
        if (json<string[]>(l.flags, []).includes(DEPOT_MOVED)) depotDone.add(id);
        /*
         * A row whose store is not its line's: the PORTAL ID cell no longer sits
         * on its own row (the tab was sorted or rows moved without that column,
         * 4 Dec). Nothing is copied either way; the admin sees it in the notes.
         */
        if (!sameStore(rows[r][c.store], l.sheet_store_name)) {
            rep.conflicts++;
            rep.notes.push(`Row ${r + 1} "${txt(rows[r][c.store])}" carries the PORTAL ID of ${l.sheet_store_name} ${l.design ?? l.item}; skipped — check the PORTAL ID column`);
            continue;
        }
        writeNote(w, tab.title, r, rows[r][c.portal_note], c.portal_note, noteFor([l], noteSrc), rep);
        const s = plantFromRow(rows[r], c);
        const p = plantFromLine(l);
        const b = firstBind.has(id) ? null : json<{ s: PlantVals; p: PlantVals } | null>(l.sheet_snapshot, null);
        const toPortal: Partial<PlantVals> = {};
        const nextS: PlantVals = { ...s }, nextP: PlantVals = { ...p };
        /*
         * First link: the plant's own work in the sheet wins (decided 27 Nov) — a
         * status, dispatch, docket or EDD the plant already updated must reach the
         * portal, not wait for an edit that may never come.
         */
        if (firstBind.has(id)) for (const f of FIRST_LINK_FROM_SHEET) {
            if (s[f] === p[f]) continue;
            toPortal[f] = s[f]; nextP[f] = s[f];
            rep.fields[f] = (rep.fields[f] ?? 0) + 1;
            if (rep.samples.length < 30) rep.samples.push(`${l.sheet_store_name}: ${f} "${p[f]}" -> "${s[f]}" (from the sheet, first link)`);
        }
        if (b?.s && b?.p) for (const f of PLANT_FIELDS) {
            /* A field the last sync did not carry yet (distributor, Old/New, branding before 27 Nov): the sheet's value is taken once. */
            if (b.s[f] === undefined) {
                if (s[f] !== p[f]) { toPortal[f] = s[f]; nextP[f] = s[f]; rep.fields[f] = (rep.fields[f] ?? 0) + 1; if (rep.samples.length < 30) rep.samples.push(`${l.sheet_store_name}: ${f} "${p[f]}" -> "${s[f]}" (from the sheet, newly synced field)`); }
                continue;
            }
            const d = decide(s[f], p[f], b.s[f] ?? '', b.p[f] ?? '');
            if (d.clash) { rep.conflicts++; rep.notes.push(`${l.sheet_store_name} ${l.design ?? l.item}: ${f} changed in both; the portal's "${p[f]}" kept over the sheet's "${s[f]}"`); }
            if (d.toSheet !== undefined) {
                w.set(tab.title, r + 1, c[PLANT_COL[f]], plantCell(f, p[f])); nextS[f] = p[f]; rep.toSheet++;
                if (rep.samples.length < 30) rep.samples.push(`Row ${r + 1} ${l.sheet_store_name}: ${f} "${s[f]}" -> "${p[f]}" (to the sheet)`);
            }
            else if (d.toPortal !== undefined) {
                toPortal[f] = s[f]; nextP[f] = s[f];
                rep.fields[f] = (rep.fields[f] ?? 0) + 1;
                if (rep.samples.length < 30) rep.samples.push(`${l.sheet_store_name}: ${f} "${p[f]}" -> "${s[f]}" (from the sheet)`);
            }
        }
        if (Object.keys(toPortal).length) rep.toPortal++;
        if (dry) continue;
        const snap = { s: nextS, p: nextP };
        const sets = Object.entries(toPortal).map(([f, v]) => [f, f === 'qty' ? (Number(v) || Number(l.qty)) : (v === '' ? null : v)] as const);
        /* Nothing changed on either side since the last sync: the row is not rewritten (it filled MySQL's logs every 5 minutes). */
        if (!sets.length && sameSnapshot(json(l.sheet_snapshot, null), snap)) continue;
        await db.execute(
            `UPDATE posm_dispatch_history SET ${sets.map(([f]) => `${f} = ?`).concat(['sheet_snapshot = ?', 'sheet_synced_at = NOW()']).join(', ')}
                ${toPortal.status && toPortal.status !== l.status ? ', status_changed_on = CURDATE(), updated_by = NULL' : ''} WHERE id = ?`,
            [...sets.map(([, v]) => v), JSON.stringify(snap), id]);
        if (Object.keys(toPortal).length && l.request_id) await syncDispatchToRequest(id, { id: null, name: 'Plant sheet' }, 'plant').catch(e => console.error('[POSM sheets] -> request:', e));
    }

    /*
     * Lines not in the sheet: made in the portal and never written yet (add a
     * row), or their row is gone (flag): imported, typed in the sheet, or
     * written once (sheet_snapshot) and then deleted by the plant — adding
     * those back made the deleted rows return on every sync (4 Dec).
     */
    const seen = idsAnywhere(rows);
    for (const l of lines.values()) {
        if (rowOf.has(String(l.id))) continue;
        if (seen.has(String(l.id))) { rep.notes.push(`${l.sheet_store_name} ${l.design ?? l.item}: its row is in the sheet but its PORTAL ID is not in the PORTAL ID column; not added again`); continue; }
        // A line head office asked to put back (7 Dec 2026) is written again, once, below.
        const putBack = json<string[]>(l.flags, []).includes('put_back');
        const depotMoved = json<string[]>(l.flags, []).includes(DEPOT_MOVED);
        if (depotMoved) depotDone.add(String(l.id));
        if (!putBack && !depotMoved && (IMPORTED(l.import_batch) || l.import_batch === 'sheet' || l.sheet_snapshot)) {
            const flags = json<string[]>(l.flags, []);
            if (!flags.includes('row_missing')) { rep.missing++; if (!dry) await db.execute('UPDATE posm_dispatch_history SET flags = ? WHERE id = ?', [JSON.stringify([...flags, 'row_missing']), l.id]); }
            continue;
        }
        const newRow = plantRow(l, c, width, noteFor([l], noteSrc));
        if (newRow[c.portal_note]) rep.portalNotes = (rep.portalNotes ?? 0) + 1;
        w.add(tab.title, rows.length, newRow); rep.addedToSheet++;
        if (depotMoved && rep.samples.length < 30) rep.samples.push(`${l.sheet_store_name} ${l.design ?? l.item}: row added, moved here in the portal`);
        if (!dry) await db.execute('UPDATE posm_dispatch_history SET sheet_snapshot = ?, sheet_synced_at = NOW(), flags = ? WHERE id = ?',
            [JSON.stringify({ s: plantFromRow(newRow.map(v => String(v ?? '')), c), p: plantFromLine(l) }), JSON.stringify(json<string[]>(l.flags, []).filter(f => f !== 'put_back' && f !== 'row_missing')), l.id]);
    }
}

/* ---------------- Noida office ---------------- */

const NOIDA_SHARED = ['dispatch_date', 'dispatched_by', 'courier', 'docket_no', 'delivery_date', 'status', 'remarks'] as const;
type NoidaVals = Record<(typeof NOIDA_SHARED)[number], string>;

function noidaFromRow(row: string[], c: Record<string, number>): NoidaVals {
    return {
        dispatch_date: readSheetDate(row[c.dispatch_date]) ?? '', dispatched_by: txt(row[c.dispatched_by]), courier: txt(row[c.courier]), docket_no: txt(row[c.docket_no]),
        delivery_date: readSheetDate(row[c.delivery_date]) ?? '', status: statusFromNoida(row[c.status]), remarks: txt(row[c.remarks]),
    };
}
function noidaFromLine(l: any): NoidaVals {
    return {
        dispatch_date: day(l.dispatch_date) ?? '', dispatched_by: txt(l.dispatched_by), courier: txt(l.courier), docket_no: txt(l.docket_no),
        delivery_date: day(l.delivery_date) ?? '', status: l.status, remarks: txt(l.remarks),
    };
}
const noidaCell = (f: keyof NoidaVals, v: string) => (f === 'dispatch_date' || f === 'delivery_date' ? noidaDate(v || null) : v);
/*
 * A Noida row typed with a store but no item quantities yet still comes into
 * the portal (10 Dec 2026: "it is in the sheet, so it has to be there"): one
 * line of this item, quantity 0, flagged no_items. When the items are typed in
 * the row, their lines are added and this one is removed.
 */
export const NOIDA_NO_ITEMS = 'Items not entered';

const itemsOfRow = (row: string[], ic: Record<string, number>) => { const o: Record<string, number> = {}; for (const [k, i] of Object.entries(ic)) { const n = qtyOf(row[i]); if (n) o[k] = n; } return o; };

function noidaRow(g: any[], c: Record<string, number>, ic: Record<string, number>, width: number, group: string, note = ''): unknown[] {
    const l = g[0];
    const row: unknown[] = Array(width).fill('');
    const put = (k: string, v: unknown) => { if (c[k] !== undefined) row[c[k]] = v ?? ''; };
    put('dispatch_date', noidaDate(day(l.dispatch_date))); put('store', l.sheet_store_name); put('store_code', l.store_code); put('distributor', l.distributor); put('asm', l.asm);
    put('state', l.state); put('dispatched_by', l.dispatched_by); put('courier', l.courier); put('docket_no', l.docket_no); put('delivery_date', noidaDate(day(l.delivery_date)));
    put('status', l.status); put('remarks', l.remarks); put('portal_id', group); put('portal_note', note);
    for (const x of g) if (ic[x.item] !== undefined) row[ic[x.item]] = Number(x.qty);
    return row;
}

async function syncNoidaTab(tab: { title: string; id: number }, w: Writer, dry: boolean, rep: SyncReport['tabs'][number]) {
    const rows = await readTab(NOIDA_SHEET, tab.title);
    const header = rows[0] ?? [];
    const c = columnsOf(header, NOIDA_COLUMNS);
    const ic = columnsOf(header, NOIDA_ITEM_COLUMNS);
    c.portal_id = await portalIdColumn(NOIDA_SHEET, tab, header, header.length, w, dry);
    c.portal_note = await portalColumn(NOIDA_SHEET, tab, header, Math.max(header.length, c.portal_id + 1), w, dry, PORTAL_NOTE_HEADER);
    const width = Math.max(header.length, c.portal_id + 1, c.portal_note + 1);
    rep.rows = rows.length - 1;

    const [lineRows]: any = await db.execute(`SELECT * FROM posm_dispatch_history WHERE source = 'Noida office' AND deleted_at IS NULL`);
    const noteSrc = await loadNoteSource(lineRows);
    const groups = new Map<string, any[]>();
    for (const l of lineRows) if (l.dispatch_group) groups.set(String(l.dispatch_group), [...(groups.get(String(l.dispatch_group)) ?? []), l]);
    const rowOf = new Map<string, number>();
    for (let r = 1; r < rows.length; r++) { const id = txt(rows[r][c.portal_id]); if (id && groups.has(id)) rowOf.set(id, r); }
    rep.bound = rowOf.size;

    const firstBind = new Set<string>();
    const matchedIds = new Set<string>();
    const unbound = new Set<number>();
    for (let r = 1; r < rows.length; r++) {
        if (txt(rows[r][c.portal_id])) continue;
        if (Object.keys(itemsOfRow(rows[r], ic)).length || txt(rows[r][c.store]) || txt(rows[r][c.store_code])) unbound.add(r + 1);
    }
    if (unbound.size) {
        /* Only lines whose row is found are off the table: a dispatch whose PORTAL ID was cleared must find its row again, not become a second dispatch. */
        const taken = new Set<string>(lineRows.filter((l: any) => l.dispatch_group && rowOf.has(String(l.dispatch_group))).map((l: any) => String(l.id)));
        const m = await matchNoidaTab(rows, unbound, taken);
        for (const x of m.matches) {
            if (!unbound.has(x.row)) continue;
            const group = uuidv4();
            if (x.lineIds.length) {
                for (const id of x.lineIds) matchedIds.add(String(id));
                if (!dry) await db.query('UPDATE posm_dispatch_history SET dispatch_group = ? WHERE id IN (?)', [group, x.lineIds]);
                groups.set(group, lineRows.filter((l: any) => x.lineIds.includes(String(l.id))).map((l: any) => ({ ...l, dispatch_group: group })));
                rowOf.set(group, x.row - 1); firstBind.add(group); rep.matchedNow++;
            } else {
                /* A dispatch typed in the sheet: new portal lines, one per item. */
                const row = rows[x.row - 1];
                const v = noidaFromRow(row, c);
                const storeId = await storeIdForName(row[c.store]);
                rep.newFromSheet++;
                const typed = Object.entries(itemsOfRow(row, ic));
                if (!typed.length) rep.notes.push(`Row ${x.row} ${txt(row[c.store])}: no items on the row yet; added as "${NOIDA_NO_ITEMS}"`);
                if (!dry) {
                    for (const [item, qty] of typed.length ? typed : [[NOIDA_NO_ITEMS, 0] as [string, number]]) {
                        await db.execute(
                            `INSERT INTO posm_dispatch_history (id, source, store_id, store_code, sheet_store_name, distributor, asm, state, item, qty, status, dispatch_date, delivery_date,
                                dispatched_by, courier, docket_no, remarks, flags, import_batch, dispatch_group, sheet_snapshot, sheet_synced_at)
                             VALUES (?, 'Noida office', ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, 'sheet', ?, ?, NOW())`,
                            [uuidv4(), storeId, txt(row[c.store_code]) || null, txt(row[c.store]) || null, txt(row[c.distributor]) || null, txt(row[c.asm]) || null, txt(row[c.state]) || null,
                                item, qty, v.status, v.dispatch_date || null, v.delivery_date || null, v.dispatched_by || null, v.courier || null, v.docket_no || null, v.remarks || null,
                                JSON.stringify(typed.length ? [] : ['no_items']), group, JSON.stringify({ s: { ...v, qty: String(qty) }, p: { ...v, qty: String(qty) } })]);
                    }
                }
            }
            w.set(tab.title, x.row, c.portal_id, group);
        }
    }

    /*
     * Rows and dispatches that are each other. Each line keeps { s, p }: the
     * sheet's and the portal's own last values (shared columns, and its item's
     * quantity). Only a real edit on one side is copied; at the first match nothing is.
     */
    for (const [group, r] of rowOf) {
        const g = groups.get(group) ?? [];
        if (!g.length) continue;
        /* The note only where the row is its dispatch's own (same store), as on the plant tabs. */
        if (sameStore(rows[r][c.store], g[0].sheet_store_name)) writeNote(w, tab.title, r, rows[r][c.portal_note], c.portal_note, noteFor(g, noteSrc), rep);
        const s = noidaFromRow(rows[r], c);
        const p = noidaFromLine(g[0]);
        const bs = firstBind.has(group) ? null : (g.map(l => json<any>(l.sheet_snapshot, null)).find(x => x?.s && x?.p) ?? null);
        const toPortal: Partial<NoidaVals> = {};
        const nextS: NoidaVals = { ...s }, nextP: NoidaVals = { ...p };
        if (bs) for (const f of NOIDA_SHARED) {
            const d = decide(s[f], p[f], bs.s[f] ?? '', bs.p[f] ?? '');
            if (d.clash) { rep.conflicts++; rep.notes.push(`${g[0].sheet_store_name} ${s.dispatch_date}: ${f} changed in both; the portal's kept`); }
            if (d.toSheet !== undefined) {
                w.set(tab.title, r + 1, c[f], noidaCell(f, p[f])); nextS[f] = p[f]; rep.toSheet++;
                if (rep.samples.length < 30) rep.samples.push(`Row ${r + 1} ${g[0].sheet_store_name}: ${f} "${s[f]}" -> "${p[f]}" (to the sheet)`);
            }
            else if (d.toPortal !== undefined) {
                toPortal[f] = s[f]; nextP[f] = s[f];
                rep.fields[f] = (rep.fields[f] ?? 0) + 1;
                if (rep.samples.length < 30) rep.samples.push(`${g[0].sheet_store_name}: ${f} "${p[f]}" -> "${s[f]}" (from the sheet)`);
            }
        }
        /* Items: each column's quantity against its line's, the same way. */
        const sheetItems = itemsOfRow(rows[r], ic);
        const portalItems: Record<string, any> = Object.fromEntries(g.map(l => [l.item, l]));
        const sheetQtyAfter: Record<string, number> = { ...sheetItems };
        const itemChanges: { line?: any; item: string; qty: number }[] = [];
        if (bs) for (const item of new Set([...Object.keys(sheetItems), ...Object.keys(portalItems)])) {
            const line = portalItems[item];
            const sq = sheetItems[item] ?? 0, pq = line ? Number(line.qty) : 0;
            const ls = line ? json<any>(line.sheet_snapshot, null) : null;
            const bsq = Number(ls?.s?.qty ?? 0), bpq = Number(ls?.p?.qty ?? 0);
            const sheetEdit = sq !== bsq, portalEdit = line ? pq !== bpq : false;
            if (portalEdit) {
                if (sq !== pq && ic[item] !== undefined) {
                    w.set(tab.title, r + 1, ic[item], pq || ''); sheetQtyAfter[item] = pq; rep.toSheet++;
                    if (rep.samples.length < 30) rep.samples.push(`Row ${r + 1} ${g[0].sheet_store_name}: ${item} quantity ${sq} -> ${pq} (to the sheet)`);
                }
            } else if (sheetEdit && sq !== pq) {
                if (line?.request_id && !sq) { if (ic[item] !== undefined) { w.set(tab.title, r + 1, ic[item], pq); sheetQtyAfter[item] = pq; rep.toSheet++; } continue; } // a request line is removed on the request
                itemChanges.push({ line, item, qty: sq });
                rep.fields[`qty:${item}`] = (rep.fields[`qty:${item}`] ?? 0) + 1;
            }
        }
        if (Object.keys(toPortal).length || itemChanges.length) rep.toPortal++;
        if (dry) continue;
        const sets = Object.entries(toPortal).map(([f, v]) => [f, v === '' ? null : v] as const);
        for (const l of g) {
            const ch = itemChanges.find(x => x.line?.id === l.id);
            if (ch && !ch.qty) { await db.execute('UPDATE posm_dispatch_history SET deleted_at = NOW(), updated_by = NULL WHERE id = ?', [l.id]); continue; }
            const qtyNow = ch ? ch.qty : Number(l.qty);
            const snap = { s: { ...nextS, qty: String(sheetQtyAfter[l.item] ?? 0) }, p: { ...nextP, qty: String(qtyNow) } };
            if (!sets.length && !ch && sameSnapshot(json(l.sheet_snapshot, null), snap)) continue; // unchanged: not rewritten
            await db.execute(
                `UPDATE posm_dispatch_history SET ${sets.map(([f]) => `${f} = ?`).concat(['qty = ?', 'sheet_snapshot = ?', 'sheet_synced_at = NOW()']).join(', ')}
                    ${toPortal.status && toPortal.status !== l.status ? ', status_changed_on = CURDATE(), updated_by = NULL' : ''} WHERE id = ?`,
                [...sets.map(([, v]) => v), qtyNow, JSON.stringify(snap), l.id]);
            if ((sets.length || ch) && l.request_id) await syncDispatchToRequest(String(l.id), { id: null, name: 'Noida sheet' }, 'noida').catch(e => console.error('[POSM sheets] -> request:', e));
        }
        for (const ch of itemChanges.filter(x => !x.line && x.qty)) {
            const l = g[0];
            const v = { ...nextP, qty: String(ch.qty) };
            await db.execute(
                `INSERT INTO posm_dispatch_history (id, source, store_id, store_code, sheet_store_name, city, state, distributor, asm, item, qty, status, dispatch_date, delivery_date,
                    dispatched_by, courier, docket_no, remarks, flags, import_batch, dispatch_group, sheet_snapshot, sheet_synced_at)
                 VALUES (?, 'Noida office', ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, '[]', 'sheet', ?, ?, NOW())`,
                [uuidv4(), l.store_id, l.store_code, l.sheet_store_name, l.city, l.state, l.distributor, l.asm, ch.item, ch.qty, nextP.status, nextP.dispatch_date || null,
                    nextP.delivery_date || null, nextP.dispatched_by || null, nextP.courier || null, nextP.docket_no || null, nextP.remarks || null, group,
                    JSON.stringify({ s: { ...nextS, qty: String(ch.qty) }, p: v })]);
        }
        /* The items are on the row now: the "Items not entered" line goes. */
        if (Object.keys(sheetItems).length) {
            const holders = g.filter(l => l.item === NOIDA_NO_ITEMS).map(l => String(l.id));
            if (holders.length) await db.query('UPDATE posm_dispatch_history SET deleted_at = NOW(), updated_by = NULL WHERE id IN (?)', [holders]);
        }
    }

    /* Lines not in the sheet: portal-made dispatches never written get a row; those whose row is gone (imported, typed in the sheet, or written once and deleted) are flagged. */
    const fresh = new Map<string, any[]>();
    const seen = idsAnywhere(rows);
    for (const l of lineRows) {
        if (matchedIds.has(String(l.id)) || (l.dispatch_group && rowOf.has(String(l.dispatch_group)))) continue;
        if (l.dispatch_group && seen.has(String(l.dispatch_group))) { rep.notes.push(`${l.sheet_store_name} ${l.item}: its row is in the sheet but its PORTAL ID is not in the PORTAL ID column; not added again`); continue; }
        if (IMPORTED(l.import_batch) || l.import_batch === 'sheet' || l.sheet_snapshot) {
            const flags = json<string[]>(l.flags, []);
            if (!flags.includes('row_missing')) { rep.missing++; if (!dry) await db.execute('UPDATE posm_dispatch_history SET flags = ? WHERE id = ?', [JSON.stringify([...flags, 'row_missing']), l.id]); }
            continue;
        }
        const g = l.dispatch_group ? String(l.dispatch_group) : `new:${l.id}`;
        fresh.set(g, [...(fresh.get(g) ?? []), l]);
    }
    for (const [g, ls] of fresh) {
        const group = g.startsWith('new:') ? uuidv4() : g;
        const note = noteFor(ls, noteSrc);
        w.add(tab.title, rows.length, noidaRow(ls, c, ic, width, group, note)); rep.addedToSheet++;
        if (note) rep.portalNotes = (rep.portalNotes ?? 0) + 1;
        if (dry) continue;
        for (const l of ls) { const v = { ...noidaFromLine(l), qty: String(Number(l.qty)) }; await db.execute('UPDATE posm_dispatch_history SET dispatch_group = ?, sheet_snapshot = ?, sheet_synced_at = NOW() WHERE id = ?', [group, JSON.stringify({ s: v, p: v }), l.id]); }
    }
}

let running = false;

/** One sync of both sheets. With `dryRun`, reports what it would do and writes nothing anywhere. */
export async function runPosmSheetSync(opts: { dryRun?: boolean } = {}): Promise<SyncReport> {
    const dry = Boolean(opts.dryRun);
    if (running) throw new Error('A sheet sync is already running');
    running = true;
    const [[lock]]: any = await db.query("SELECT GET_LOCK('posm_sheet_sync', 0) AS ok");
    if (!lock?.ok) { running = false; throw new Error('A sheet sync is already running elsewhere'); }
    const report: SyncReport = { dryRun: dry, tabs: [] };
    const [run]: any = dry ? [{ insertId: null }] : await db.execute('INSERT INTO posm_sheet_sync_runs () VALUES ()');
    try {
        const blank = (tab: string) => ({ tab, rows: 0, bound: 0, matchedNow: 0, newFromSheet: 0, addedToSheet: 0, toPortal: 0, toSheet: 0, conflicts: 0, missing: 0, notes: [] as string[], fields: {} as Record<string, number>, samples: [] as string[] });
        const plantTabs = await tabsOf(PLANT_SHEET);
        const pw = new Writer(PLANT_SHEET, dry);
        const depotDone = new Set<string>();
        const tabsFound = PLANT_TABS.filter(d => plantTabs.some(t => d.match.test(t.title))).length;
        for (const d of PLANT_TABS) {
            const tab = plantTabs.find(t => d.match.test(t.title));
            if (!tab) continue;
            const rep = blank(tab.title.trim()); report.tabs.push(rep);
            await syncPlantTab(tab, d, pw, dry, rep, depotDone);
        }
        await pw.flush();
        /* Depot moves whose new row is in place and old row removed: done (only when both depot tabs were read). */
        if (!dry && depotDone.size && tabsFound === PLANT_TABS.length) {
            const [moved]: any = await db.query('SELECT id, flags FROM posm_dispatch_history WHERE id IN (?)', [[...depotDone]]);
            for (const m of moved) await db.execute('UPDATE posm_dispatch_history SET flags = ? WHERE id = ?', [JSON.stringify(json<string[]>(m.flags, []).filter(f => f !== DEPOT_MOVED)), m.id]);
        }
        const noidaTab = (await tabsOf(NOIDA_SHEET)).find(t => NOIDA_TAB.test(t.title));
        if (noidaTab) {
            const nw = new Writer(NOIDA_SHEET, dry);
            const rep = blank(noidaTab.title.trim()); report.tabs.push(rep);
            await syncNoidaTab(noidaTab, nw, dry, rep);
            await nw.flush();
        }
        for (const t of report.tabs) t.notes = t.notes.slice(0, 50);
        if (!dry) await db.execute('UPDATE posm_sheet_sync_runs SET finished_at = NOW(), ok = 1, report = ? WHERE id = ?', [JSON.stringify(report), run.insertId]);
        return report;
    } catch (e: any) {
        const msg = e?.response?.data?.error?.message ?? e?.message ?? String(e);
        if (!dry) await db.execute('UPDATE posm_sheet_sync_runs SET finished_at = NOW(), ok = 0, error = ? WHERE id = ?', [String(msg).slice(0, 2000), run.insertId]).catch(() => {});
        throw new Error(msg);
    } finally {
        running = false;
        await db.query("SELECT RELEASE_LOCK('posm_sheet_sync')").catch(() => {});
    }
}
