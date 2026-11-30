/**
 * Brings Autocruze's old-portal warranties (warranty.autocruze.co.in, a
 * Gravity Forms CSV export) into old_warranties_seatcovers as brand AC
 * (decided 30 Nov 2026):
 *
 *  - Re-runnable: a UID already imported for Autocruze is skipped, so a newer
 *    export adds only what is new (the old portal was still taking entries).
 *  - Skipped: a UID already registered in the new portal for the same customer.
 *  - The export has no store email, so the typed store names are grouped by a
 *    tidied name (or the email typed in the name box). A group whose name
 *    matches exactly one portal store, or whose email is a store's, is placed
 *    on it; the rest wait in Admin › Old Warranties › Autocruze (To confirm
 *    with suggested stores, or Store not found).
 *
 *   npx tsx src/scripts/importAutocruzeOldWarranties.ts <export.csv>           (dry run: counts only)
 *   npx tsx src/scripts/importAutocruzeOldWarranties.ts <export.csv> --apply
 */
import fs from 'fs';
import crypto from 'crypto';
import db from '../config/database.js';
import { emailIn, tidyStoreName } from '../services/oldWarrantyGroups.js';

const file = process.argv[2];
const APPLY = process.argv.includes('--apply');
if (!file) { console.error('Give the CSV export'); process.exit(1); }

/* The export: quoted fields, "" inside quotes, one entry a line. */
function parseCsv(text: string): string[][] {
    const rows: string[][] = []; let row: string[] = []; let f = ''; let q = false;
    for (let i = 0; i < text.length; i++) {
        const ch = text[i];
        if (q) { if (ch === '"') { if (text[i + 1] === '"') { f += '"'; i++; } else q = false; } else f += ch; }
        else if (ch === '"') q = true;
        else if (ch === ',') { row.push(f); f = ''; }
        else if (ch === '\n') { row.push(f.replace(/\r$/, '')); rows.push(row); row = []; f = ''; }
        else f += ch;
    }
    if (f || row.length) { row.push(f); rows.push(row); }
    return rows;
}

const [head, ...body] = parseCsv(fs.readFileSync(file, 'utf8').replace(/^﻿/, '')).filter(r => r.length > 1);
const at = (name: string, nth = 0) => head.map((h, i) => [h.trim(), i] as const).filter(([h]) => h === name)[nth]?.[1] ?? -1;
const I = { uid: at('UID'), name: at('Customer Name'), email: at('Customer Email'), mobile: at('Customer Mobile Number'), product: at('Product Name'), store: at('Enter Your Store Name'), date: at('Purchase Date'), w1: at('Warranty', 0), w2: at('Warranty', 1), file: at('Upload File Proof (Invoice / MRP Sticker)'), store2: at('Store Name or Distributor Name'), entryDate: at('Entry Date') };
for (const [k, i] of Object.entries(I)) if (i < 0 && !['w2', 'store2'].includes(k)) { console.error(`Column missing: ${k}`); process.exit(1); }
const cell = (r: string[], i: number) => (i < 0 ? '' : String(r[i] ?? '').trim());
type Row = { uid: string; name: string; email: string; mobile: string; product: string; store: string; date: string; warranty: string; file: string; entry: string };
const all: Row[] = body.map(r => ({
    uid: cell(r, I.uid), name: cell(r, I.name), email: cell(r, I.email), mobile: cell(r, I.mobile).slice(0, 20), product: cell(r, I.product),
    store: cell(r, I.store) || cell(r, I.store2), date: cell(r, I.date), warranty: cell(r, I.w1) || cell(r, I.w2), file: cell(r, I.file), entry: cell(r, I.entryDate),
})).filter(r => r.uid);

/* What is skipped */
const uids = [...new Set(all.map(r => r.uid))];
const [had]: any = await db.query("SELECT uid FROM old_warranties_seatcovers WHERE brand = 'AC' AND uid IN (?)", [uids]);
const already = new Set(had.map((r: any) => String(r.uid)));
const [reg]: any = await db.query('SELECT uid, customer_name FROM warranty_registrations WHERE uid IN (?)', [uids]);
const sameName = (a: unknown, b: unknown) => String(a ?? '').trim().toLowerCase() === String(b ?? '').trim().toLowerCase();
const inNewPortal = new Set(reg.filter((w: any) => all.some(r => r.uid === w.uid && sameName(r.name, w.customer_name))).map((w: any) => String(w.uid)));
const seen = new Set<string>();
const rows = all.filter(r => !already.has(r.uid) && !inNewPortal.has(r.uid) && !seen.has(r.uid) && seen.add(r.uid));

/*
 * Grouping: the email typed in the name box, else the name's letters and
 * digits (case, spaces and punctuation ignored), so only spellings of one name
 * meet. Dropping trade words (car, accessories…) is for suggesting stores
 * only: it would merge "Om Car Decor" with every other "Om …".
 */
const letters = (s: string) => String(s ?? '').toLowerCase().replace(/[^a-z0-9]+/g, '');
const keyOf = (r: Row) => { const e = emailIn(r.store); if (e) return `email:${e}`; return `name:${letters(r.store) || '(blank)'}`; };
const idOf = (key: string) => 'ac' + crypto.createHash('sha1').update(key).digest('hex').slice(0, 14);
const groups = new Map<string, { key: string; rows: Row[]; spellings: Map<string, number> }>();
for (const r of rows) {
    const key = keyOf(r);
    const g = groups.get(key) ?? { key, rows: [] as Row[], spellings: new Map<string, number>() };
    g.rows.push(r); g.spellings.set(r.store || '(blank)', (g.spellings.get(r.store || '(blank)') ?? 0) + 1);
    groups.set(key, g);
}

/* The portal's stores, by tidied name and by email (the store's, its login's, or its Autoform old entries') */
const [vds]: any = await db.query(`SELECT vd.id, TRIM(vd.store_name) AS name, vd.allowed_brands AS brands, LOWER(TRIM(vd.store_email)) AS e, LOWER(TRIM(p.email)) AS pe FROM vendor_details vd LEFT JOIN profiles p ON p.id = vd.user_id`);
const byTidy = new Map<string, any[]>();
for (const v of vds) { const t = tidyStoreName(v.name ?? ''); if (t) byTidy.set(t, [...(byTidy.get(t) ?? []), v]); }
const byLetters = new Map<string, any[]>();
for (const v of vds) { const l = letters(v.name ?? ''); if (l) byLetters.set(l, [...(byLetters.get(l) ?? []), v]); }
const byEmail = new Map<string, Set<string>>();
const addEmail = (e: string | null, id: string) => { if (!e) return; byEmail.set(e, (byEmail.get(e) ?? new Set()).add(String(id))); };
for (const v of vds) { addEmail(v.e, v.id); addEmail(v.pe, v.id); }
const [afg]: any = await db.query("SELECT LOWER(TRIM(store_email)) AS e, store_id FROM old_warranty_groups WHERE brand = 'AF' AND state = 'placed' AND store_email IS NOT NULL AND store_email <> ''");
for (const g of afg) addEmail(g.e, g.store_id);
const vName = new Map(vds.map((v: any) => [String(v.id), v.name]));
/* Where Autoform's old entries under the same spelling went: the history that settles a name several stores share. */
const [afNames]: any = await db.query("SELECT store_name, store_id FROM old_warranty_groups WHERE brand = 'AF' AND state = 'placed'");
const afPlaced = new Map<string, Set<string>>();
for (const g of afNames) { const l = letters(g.store_name ?? ''); if (l) afPlaced.set(l, (afPlaced.get(l) ?? new Set()).add(String(g.store_id))); }
/* Other portal stores whose name holds this one ("Car fashion" in "Gudu car fashion"): then the name alone does not settle it. */
const alsoFits = (l: string, except: string) => vds.filter((v: any) => String(v.id) !== except && l.length >= 4 && letters(v.name ?? '').includes(l));

/* Suggestions for a name with no exact match: most shared words, or one name inside the other */
/* Two words that are the same but for a typo or two ("gayatri" / "gaytri"). */
function near(a: string, b: string): boolean {
    if (a === b) return true;
    const n = Math.min(a.length, b.length);
    if (n < 5 || Math.abs(a.length - b.length) > 2) return false;
    const d: number[][] = Array.from({ length: a.length + 1 }, (_, i) => [i, ...Array(b.length).fill(0)]);
    for (let j = 1; j <= b.length; j++) d[0][j] = j;
    for (let i = 1; i <= a.length; i++) for (let j = 1; j <= b.length; j++) d[i][j] = Math.min(d[i - 1][j] + 1, d[i][j - 1] + 1, d[i - 1][j - 1] + (a[i - 1] === b[j - 1] ? 0 : 1));
    return d[a.length][b.length] <= (n >= 8 ? 2 : 1);
}
function suggest(tidy: string): { id: string; why: string }[] {
    const words = new Set(tidy.split(' ').filter(w => w.length > 2));
    if (!words.size) return [];
    const scored: { id: string; why: string; s: number }[] = [];
    for (const [t, vs] of byTidy) {
        const tw = new Set(t.split(' ').filter(w => w.length > 2));
        const shared = [...words].filter(w => [...tw].some(x => near(w, x))).length;
        const jacc = tw.size ? (shared / words.size + shared / tw.size) / 2 : 0;
        const inside = tidy.length >= 4 && t.length >= 4 && (t.includes(tidy) || tidy.includes(t));
        const s = Math.max(jacc, inside ? 0.6 : 0);
        if (s >= 0.5) for (const v of vs) scored.push({ id: String(v.id), why: inside ? 'name inside the other' : `name ~${jacc.toFixed(2)}`, s });
    }
    return scored.sort((a, b) => b.s - a.s).slice(0, 4).map(({ id, why }) => ({ id, why }));
}
/* One name inside the other, letters only ("newsrcardecor" in "newsrcardecorjaipur"): the strongest suggestion. */
function inside(name: string): { id: string; why: string }[] {
    const l = letters(name);
    if (l.length < 6) return [];
    const out: { id: string; why: string }[] = [];
    /* The old name inside a longer portal name ("New SR Car Decor" in "NEW S.R CAR DECOR JAIPUR"); a short portal name inside the old one ("Car Deco") says nothing. */
    for (const [vl, vs] of byLetters) if (vl.length > l.length && vl.includes(l)) for (const v of vs) out.push({ id: String(v.id), why: "name inside the portal's" });
    return out;
}

/* Groups already made by an earlier run keep their decision */
const ids = [...groups.keys()].map(idOf);
const [old]: any = ids.length ? await db.query('SELECT id, state, store_id FROM old_warranty_groups WHERE id IN (?)', [ids]) : [[]];
const before = new Map<string, any>(old.map((g: any) => [String(g.id), g]));

type Plan = { id: string; key: string; name: string; email: string | null; rows: Row[]; state: 'placed' | 'open' | 'no_store'; store_id: string | null; grade: string; candidates: { id: string; why: string }[]; note: string; exists: boolean };
const plans: Plan[] = [];
for (const g of groups.values()) {
    const id = idOf(g.key);
    const name = [...g.spellings].sort((a, b) => b[1] - a[1])[0][0];
    const email = g.key.startsWith('email:') ? g.key.slice(6) : null;
    const note = `Autocruze old portal. Written as: ${[...g.spellings.keys()].slice(0, 12).join(' / ')}`.slice(0, 1000);
    const prev = before.get(id);
    if (prev) { plans.push({ id, key: g.key, name, email, rows: g.rows, state: prev.state, store_id: prev.store_id ?? null, grade: 'earlier', candidates: [], note, exists: true }); continue; }
    if (email) {
        const hit = [...(byEmail.get(email) ?? [])];
        if (hit.length === 1) { plans.push({ id, key: g.key, name, email, rows: g.rows, state: 'placed', store_id: hit[0], grade: 'email', candidates: [], note, exists: false }); continue; }
        plans.push({ id, key: g.key, name, email, rows: g.rows, state: hit.length ? 'open' : 'no_store', store_id: null, grade: hit.length ? 'email-several' : 'none', candidates: hit.slice(0, 4).map(i => ({ id: i, why: 'same email' })), note, exists: false });
        continue;
    }
    /* Same letters as one store: placed. Else the same name without trade words, when what is left is long enough to be telling ("chaudhary libas", not "om"). */
    const same = byLetters.get(g.key.slice(5)) ?? [];
    if (same.length === 1) {
        const only = String(same[0].id);
        const others = alsoFits(g.key.slice(5), only);
        const history = afPlaced.get(g.key.slice(5));
        /* Placed when no other store fits; or Autoform's entries under this name all went to this store; or it sells Autocruze (AC, AF+AC) and none of the others does (30 Nov). */
        const sellsAc = (v: any) => v.brands === 'AC' || v.brands === 'AFAC';
        if (!others.length || (history?.size === 1 && history.has(only)) || (sellsAc(same[0]) && !others.some(sellsAc))) { plans.push({ id, key: g.key, name, email, rows: g.rows, state: 'placed', store_id: only, grade: 'exact', candidates: [], note, exists: false }); continue; }
        plans.push({ id, key: g.key, name, email, rows: g.rows, state: 'open', store_id: null, grade: 'unsure', candidates: [{ id: only, why: 'same name' }, ...others.slice(0, 3).map((v: any) => ({ id: String(v.id), why: 'name fits too' }))], note, exists: false });
        continue;
    }
    const tidy = tidyStoreName(name);
    const close = same.length ? [] : byTidy.get(tidy) ?? [];
    if (close.length === 1 && tidy.replace(/s/g, '').length >= 7 && !alsoFits(letters(name), String(close[0].id)).length) { plans.push({ id, key: g.key, name, email, rows: g.rows, state: 'placed', store_id: String(close[0].id), grade: 'tidy', candidates: [], note, exists: false }); continue; }
    const cands = same.length > 1 ? same.map((v: any) => ({ id: String(v.id), why: 'same name' })) : close.length ? close.map((v: any) => ({ id: String(v.id), why: 'same name without car, accessories…' })) : [...new Map([...inside(name), ...suggest(tidy)].map(c => [c.id, c])).values()];
    plans.push({ id, key: g.key, name, email, rows: g.rows, state: cands.length ? 'open' : 'no_store', store_id: null, grade: same.length > 1 ? 'several' : cands.length ? 'suggested' : 'none', candidates: cands.slice(0, 4), note, exists: false });
}

/* The report */
const sum = (ps: Plan[]) => ps.reduce((n, p) => n + p.rows.length, 0);
const of = (s: string) => plans.filter(p => p.state === s);
console.log(`File: ${all.length} rows. Skipped: ${already.size} already imported for Autocruze, ${inNewPortal.size} already in the new portal for the same customer.`);
console.log(`To ${APPLY ? 'import' : 'import (dry run)'}: ${rows.length} warranties under ${plans.length} old store names.`);
console.log(`  Placed on a store: ${sum(of('placed'))} warranties, ${of('placed').length} names (same name ${sum(plans.filter(p => p.grade === 'exact'))}, same name without car/accessories ${sum(plans.filter(p => p.grade === 'tidy'))}, email ${sum(plans.filter(p => p.grade === 'email'))}, earlier decision ${sum(plans.filter(p => p.grade === 'earlier' && p.state === 'placed'))}) on ${new Set(of('placed').map(p => p.store_id)).size} stores`);
console.log(`  To confirm (suggested stores): ${sum(of('open'))} warranties, ${of('open').length} names`);
console.log(`  Store not found: ${sum(of('no_store'))} warranties, ${of('no_store').length} names`);
const top = (ps: Plan[], n: number) => ps.sort((a, b) => b.rows.length - a.rows.length).slice(0, n);
console.log('  Placed by the name without car/accessories:', plans.filter(p => p.grade === 'tidy').map(p => `${[...new Set(p.rows.map(r => r.store))].slice(0, 2).join(' / ')} -> ${vName.get(p.store_id!)} (${p.rows.length})`).join(' | '));
console.log('  Placed by email:', plans.filter(p => p.grade === 'email').map(p => `${p.email} -> ${vName.get(p.store_id!)} (${p.rows.length})`).join(' | '));
console.log('  Largest placed:', top(of('placed'), 10).map(p => `${p.name} -> ${vName.get(p.store_id!)} (${p.rows.length}, ${p.grade})`).join(' | '));
console.log('  Largest to confirm:', top(of('open'), 10).map(p => `${p.name} (${p.rows.length}) ? ${p.candidates.slice(0, 2).map(c => vName.get(c.id)).join(' / ')}`).join(' | '));
console.log('  Largest not found:', top(of('no_store'), 10).map(p => `${p.name} (${p.rows.length})`).join(' | '));
const covers = { recorded: rows.filter(r => /\d/.test(r.warranty)).length, blank: rows.filter(r => !/\d/.test(r.warranty)).length };
console.log(`  Cover: ${covers.recorded} with a cover type, ${covers.blank} not recorded.`);

if (!APPLY) { process.exit(0); }

/* Write */
const ym = (d: string) => (/^\d{4}-\d{2}/.test(d) ? d.slice(0, 7) : null);
let inserted = 0;
for (const p of plans) {
    const months = p.rows.map(r => ym(r.date)).filter(Boolean).sort() as string[];
    if (p.exists) {
        await db.query('UPDATE old_warranty_groups SET rows_count = rows_count + ?, period_first = LEAST(COALESCE(period_first, ?), ?), period_last = GREATEST(COALESCE(period_last, ?), ?) WHERE id = ?',
            [p.rows.length, months[0] ?? null, months[0] ?? null, months.at(-1) ?? null, months.at(-1) ?? null, p.id]);
    } else {
        await db.query(
            `INSERT INTO old_warranty_groups (id, brand, store_name, store_email, rows_count, period_first, period_last, state, store_id, grade, candidates, note, decided_by, decided_at)
             VALUES (?, 'AC', ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)`,
            [p.id, p.name.slice(0, 255), p.email, p.rows.length, months[0] ?? null, months.at(-1) ?? null, p.state, p.store_id, p.grade, JSON.stringify(p.candidates), p.note,
                p.state === 'placed' ? 'Autocruze import' : null, p.state === 'placed' ? new Date() : null]);
    }
    for (let i = 0; i < p.rows.length; i += 200) {
        const chunk = p.rows.slice(i, i + 200);
        const [r]: any = await db.query(
            `INSERT INTO old_warranties_seatcovers (uid, customer_name, customer_email, customer_mobile, product_name, warranty_type, store_email, purchase_date, store_name, file_proof_url, created_at, brand, group_id, store_id, store_linked_at) VALUES ?`,
            [chunk.map(r => [r.uid, r.name || null, r.email || null, r.mobile || null, r.product || null, r.warranty || null, p.email, /^\d{4}-\d{2}-\d{2}$/.test(r.date) ? r.date : null,
                r.store || null, r.file || null, /^\d{4}-\d{2}-\d{2}/.test(r.entry) ? r.entry.slice(0, 19) : new Date(), 'AC', p.id, p.store_id, p.store_id ? new Date() : null])]);
        inserted += r.affectedRows;
    }
}
console.log(`Imported ${inserted} Autocruze warranties.`);
process.exit(0);
