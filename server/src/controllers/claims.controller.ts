import { Response } from 'express';
import { readBrand } from '../services/oldWarrantyGroups.js';
import db from '../config/database.js';
import { modelList } from '../services/carModels.js';
import { PLANT_VEHICLES, parseVehicles } from '../services/plantVehicles.js';
import { AuthRequest } from '../middleware/auth.js';
import { sheetSeen } from './claimSheet.controller.js';
import { vendorRepository } from '../repositories/vendor.repository.js';
import { NotificationService } from '../services/notification.service.js';
import { ActivityLogService } from '../services/activity-log.service.js';
import fs from 'fs';
import path from 'path';
import { APP_URL, UPLOADS_BASE_DIR, urlToDiskPath } from '../config/localUpload.js';
import {
    applyClaimAction, actionsFor, coverage, warrantyYears, problemsFor, kindOf, stepText, waitingOn, readVehicle, readProblem, asksAirbags, parseMaterials, readMaterial, readComponent, readPerforation, DEFAULT_PERFORATIONS, parseComponentGroups,
    STATUS_TEXT, REJECT_REASONS, HOLD_REASONS, PROBLEMS, PLANT_RIGHTS, OLD_PART_ENABLED, REQUEST_TYPES, PAUSED_REQUEST_TYPES, needsBill, readRequestType,
    type Actor, type ChargeAgreed, type RequestType, type ClaimAction, type ClaimStatus, type FlowClaim, type PlantRight, type Who,
} from '../services/claimFlow.js';

/** One line on a claim's timeline. */
interface HistoryEntry {
    action: ClaimAction | 'raised';
    status: ClaimStatus;
    text: string;
    note?: string | null;
    changes?: string[];
    at: string;
    by_role: Actor;
    by: string | null;
    by_name: string | null;
    undone?: boolean;
}

/* Columns stored as JSON, and their names in the flow where they differ. */
const JSON_COLS = ['media', 'bill', 'charge_agreed', 'snapshot', 'vehicle', 'verification', 'hold_info', 'decision', 'consent', 'plan_info', 'dispatch', 'fitted', 'old_part', 'change_request', 'trail', 'history'];
const parse = (v: any) => (typeof v === 'string' ? (() => { try { return JSON.parse(v); } catch { return null; } })() : v ?? null);
const json = (v: any) => (v === null || v === undefined ? null : JSON.stringify(v));

/** A row as the flow reads it. */
function fromRow(row: any) {
    const out: any = { ...row };
    for (const c of JSON_COLS) out[c] = parse(row[c]);
    out.hold = out.hold_info; delete out.hold_info;
    out.plan = out.plan_info; delete out.plan_info;
    out.product_type = out.snapshot?.product_type ?? null;
    return out;
}

/* An ASM is head office staff: what they do on a claim shows as Autoform's (9 Dec 2026). */
const actorOf = (req: AuthRequest): Actor =>
    req.user?.role === 'admin' || req.user?.role === 'asm' ? 'admin' : req.user?.role === 'vendor' ? 'vendor' : 'customer';

/**
 * The plant person's rights, from the admin permissions: one switch per step
 * (Write on "Claims: decide", "Claims: EDD & alteration", …). Super admins
 * have them all; "Warranty Claims" Read alone is a viewer — Anurag sir,
 * Himanshu sir and the depots.
 */
function whoOf(req: AuthRequest): Who {
    const actor = actorOf(req);
    if (actor !== 'admin') return { actor };
    if (req.user?.isSuperAdmin) return { actor, rights: [...PLANT_RIGHTS] };
    const p = req.user?.permissions ?? {};
    return { actor, rights: PLANT_RIGHTS.filter(r => p[`claims_${r}`]?.write) };
}

const entry = (req: AuthRequest, e: Omit<HistoryEntry, 'at' | 'by_role' | 'by' | 'by_name'>): HistoryEntry => ({
    ...e, at: new Date().toISOString(), by_role: actorOf(req), by: req.user?.id ?? null, by_name: (req.user as any)?.name ?? null,
});

const filesOf = (req: AuthRequest, field: string): string[] => {
    const files = (req.files as any[] | undefined) ?? [];
    return files.filter(f => f.fieldname === field).map(f => f.path || f.secure_url || f.url).filter(Boolean);
};
const isPhoto = (url: string) => /\.(jpe?g|png|webp|heic|heif)$/i.test(url);

/** What the claim shows of its warranty, kept as it was when raised. */
function snapshotOf(w: any) {
    const d = parse(w.product_details) ?? {};
    const cov = coverage(w);
    return {
        product_type: w.product_type,
        product_name: d.productName || d.product || w.product_type,
        customer_name: w.customer_name, customer_phone: w.customer_phone, customer_email: w.customer_email || null,
        car: [w.car_make, w.car_model].filter(Boolean).join(' ') || null,
        registration_number: w.registration_number || d.carRegistration || null,
        warranty_type: w.warranty_type, cover_start: cov.start, cover_end: w.__cover_unknown ? null : cov.end,
        fitted_store: d.storeName || null,
        ...(w.__old ? { source: 'old_portal', old_brand: w.__brand ?? 'AF' } : {}),
        ...(w.__cover_unknown ? { cover_unknown: true } : {}),
        /* No warranty on the portal: the store's details, checked against the bill. */
        ...(w.__unreg ? { source: 'unregistered', bill_date: w.purchase_date, bill_no: w.__bill_no ?? null } : {}),
    };
}

/** The warranty's product type for a product in the list. */
const PRODUCT_TYPES: Record<string, string> = { seat_cover: 'seat-cover', ev_product: 'ev-products' };
const istToday = () => new Date(Date.now() + 5.5 * 3600_000).toISOString().slice(0, 10);

/**
 * A customer whose warranty was never put on the portal (7 Dec 2026): the
 * store enters what the registration would have held, and the bill photo is
 * the proof. Shaped as a registration so the claim flow takes it as it is.
 */
async function unregisteredWarranty(storeId: string, storeName: string | null, b: any): Promise<any> {
    const name = String(b.customer_name ?? '').trim().slice(0, 120);
    if (name.length < 2) return { error: "Enter the customer's name" };
    const phone = String(b.customer_phone ?? '').replace(/\D/g, '').slice(-10);
    if (!/^[6-9]\d{9}$/.test(phone)) return { error: "Enter the customer's 10-digit phone number" };
    /* A product from the warranty list; an Autocruze store only Autocruze's, as on its registration form. */
    const [pr]: any = await db.execute(
        `SELECT p.name, p.type, p.warranty_years, p.brand, vd.allowed_brands AS store_brand
           FROM products p JOIN vendor_details vd ON vd.id = ? WHERE p.name = ? LIMIT 1`, [storeId, String(b.product_name ?? '').trim()]);
    const pd = pr[0];
    if (!pd || !PRODUCT_TYPES[pd.type]) return { error: 'Choose the product / design' };
    if (String(pd.store_brand ?? '').toUpperCase() === 'AC' && !['AC', 'AFAC'].includes(String(pd.brand ?? 'AF').toUpperCase())) {
        return { error: 'This store can only claim on Autocruze products' };
    }
    const type = PRODUCT_TYPES[pd.type];
    const product = String(pd.name);
    const date = String(b.purchase_date ?? '');
    if (!/^\d{4}-\d{2}-\d{2}$/.test(date)) return { error: 'Enter the fitting date as on the bill' };
    if (date > istToday()) return { error: 'The fitting date cannot be in the future' };
    const reg = String(b.registration_number ?? '').toUpperCase().replace(/[^A-Z0-9]/g, '').slice(0, 15) || null;
    return {
        /* The product's warranty period, counted from the bill date, so the plant sees whether it is still covered. */
        uid: null, id: null, user_id: null, status: 'validated', warranty_type: pd.warranty_years ?? null, purchase_date: date, created_at: date,
        customer_name: name, customer_phone: phone, customer_email: null, product_type: type,
        product_details: JSON.stringify({ productName: product, storeName }), vendor_details_id: storeId,
        car_make: null, car_model: null, registration_number: reg,
        __unreg: true, __bill_no: String(b.bill_no ?? '').trim().slice(0, 60) || null,
    };
}

/** A warranty as the screens list it: what it is, its cover, and what can be claimed on it. */
function warrantyCard(w: any) {
    const cov = coverage(w);
    return {
        uid: w.uid, ...snapshotOf(w), status: w.status, store_id: w.vendor_details_id ?? null,
        covered: cov.covered, why: cov.why,
        claimable: w.status === 'validated',
        problems: w.status === 'validated' ? problemsFor(w.product_type, cov.covered) : [],
        asks_airbags: asksAirbags(w.product_type),
    };
}

/**
 * An old (pre-portal) seat cover warranty, shaped as a registration so the
 * claim flow takes it as it is. Only the store it was placed with sees it.
 * A blank cover type is "not recorded": the store may still claim, and head
 * office confirms the cover (decided 28 Nov).
 */
/** A DATE column as India's day (the server runs on UTC). */
const istDay = (v: unknown) => (v instanceof Date ? new Date(v.getTime() + 5.5 * 3600_000).toISOString().slice(0, 10) : v ? String(v).slice(0, 10) : null);

function oldAsWarranty(o: any) {
    const coverUnknown = !warrantyYears(o.warranty_type);
    return {
        /* The purchase day as India's date, so the cover ends on the same calendar day (the server runs on UTC). */
        uid: o.uid, id: null, user_id: null, status: 'validated', warranty_type: o.warranty_type, purchase_date: istDay(o.purchase_date), created_at: o.created_at,
        customer_name: o.customer_name, customer_phone: o.customer_mobile, customer_email: o.customer_email || null,
        product_type: 'seat-cover', product_details: JSON.stringify({ productName: o.product_name, storeName: o.store_name }),
        vendor_details_id: o.store_id, car_make: null, car_model: null, registration_number: null,
        __old: true, __cover_unknown: coverUnknown, __brand: o.brand ?? 'AF',
    };
}
function oldCard(o: any) {
    const w = oldAsWarranty(o);
    const card: any = { ...warrantyCard(w), old: true, brand: o.brand ?? 'AF', purchase_date: istDay(o.purchase_date) };
    if (w.__cover_unknown) Object.assign(card, { covered: false, cover_unknown: true, cover_end: null, why: 'Cover not recorded: head office confirms it', problems: problemsFor('seat-cover', true) });
    return card;
}
const OLD_COLS = 'id, uid, customer_name, customer_email, customer_mobile, product_name, warranty_type, purchase_date, store_name, store_id, created_at, brand';
/** Cover now of one old warranty: covered, over, or not recorded (blank type). */
function oldCover(o: any): 'covered' | 'over' | 'not_recorded' {
    if (!warrantyYears(o.warranty_type)) return 'not_recorded';
    return coverage({ status: 'validated', warranty_type: o.warranty_type, purchase_date: o.purchase_date, created_at: o.created_at }).covered ? 'covered' : 'over';
}

/**
 * Old warranties placed on some stores (one store's own page, or an ASM's
 * stores): a page of 50 matching the search, year and cover, plus counts over
 * all of them by year, by cover now, and per store.
 */
async function oldWarrantiesOf(storeIds: string[], query: any) {
    const q = String(query.q ?? '').trim().slice(0, 60);
    const year = /^\d{4}$/.test(String(query.year ?? '')) ? Number(query.year) : null;
    const cover = ['covered', 'over', 'not_recorded'].includes(String(query.cover)) ? String(query.cover) : null;
    const page = Math.max(1, Math.min(500, Number(query.page) || 1));
    const counts = { covered: 0, over: 0, not_recorded: 0 };
    const brand = readBrand(query.brand);
    const brands = { AF: 0, AC: 0 } as Record<string, number>;
    if (!storeIds.length) return { total: 0, found: 0, page, pages: 1, years: [] as { year: number; n: number }[], cover: counts, brands, stores: [] as any[], warranties: [] as any[] };
    const [every]: any = await db.query('SELECT id, store_id, warranty_type, purchase_date, created_at, brand FROM old_warranties_seatcovers WHERE store_id IN (?)', [storeIds]);
    for (const o of every) brands[o.brand === 'AC' ? 'AC' : 'AF']++;
    /* Counts follow the brand chosen (both when none). */
    const all = brand ? every.filter((o: any) => (o.brand ?? 'AF') === brand) : every;
    const byYear = new Map<number, number>();
    const byStore = new Map<string, { n: number; covered: number; over: number; not_recorded: number; first: string | null; last: string | null }>();
    const coverOf = new Map<number, string>();
    for (const o of all) {
        const c = oldCover(o); counts[c]++; coverOf.set(Number(o.id), c);
        const d = istDay(o.purchase_date);
        if (d) byYear.set(Number(d.slice(0, 4)), (byYear.get(Number(d.slice(0, 4))) ?? 0) + 1);
        const s = byStore.get(String(o.store_id)) ?? { n: 0, covered: 0, over: 0, not_recorded: 0, first: null, last: null };
        s.n++; s[c]++;
        if (d && (!s.first || d < s.first)) s.first = d;
        if (d && (!s.last || d > s.last)) s.last = d;
        byStore.set(String(o.store_id), s);
    }
    const ids = query.store && storeIds.includes(String(query.store)) ? [String(query.store)] : storeIds;
    const where = ['store_id IN (?)']; const params: unknown[] = [ids];
    if (brand) { where.push('brand = ?'); params.push(brand); }
    if (year) { where.push('YEAR(purchase_date) = ?'); params.push(year); }
    if (cover) {
        const pick = all.filter((o: any) => coverOf.get(Number(o.id)) === cover && ids.includes(String(o.store_id))).map((o: any) => Number(o.id));
        if (pick.length) { where.push('id IN (?)'); params.push(pick); } else where.push('1 = 0');
    }
    if (q) {
        const digits = q.replace(/\D/g, '');
        where.push("(uid LIKE ? OR customer_name LIKE ? OR product_name LIKE ? OR (? <> '' AND REGEXP_REPLACE(customer_mobile, '[^0-9]', '') LIKE ?))");
        params.push(`%${q}%`, `%${q}%`, `%${q}%`, digits.length >= 4 ? 'y' : '', `%${digits}%`);
    }
    const W = where.join(' AND ');
    const [[t]]: any = await db.query(`SELECT COUNT(*) AS n FROM old_warranties_seatcovers WHERE ${W}`, params);
    const [rows]: any = await db.query(`SELECT ${OLD_COLS} FROM old_warranties_seatcovers WHERE ${W} ORDER BY purchase_date DESC, id DESC LIMIT 50 OFFSET ${(page - 1) * 50}`, params);
    return {
        total: all.length, found: Number(t.n), page, pages: Math.max(1, Math.ceil(Number(t.n) / 50)),
        years: [...byYear].sort((a, b) => a[0] - b[0]).map(([year, n]) => ({ year, n })), cover: counts, brands,
        stores: [...byStore].map(([store_id, s]) => ({ store_id, ...s })),
        warranties: rows.map((o: any) => ({ ...oldCard(o), store_id: String(o.store_id) })),
    };
}

/**
 * One of this store's old warranties by UID, or null. The two old portals
 * reused numbers, so the brand picks between an Autoform and an Autocruze
 * warranty with the same UID (Autoform when not given).
 */
async function oldWarrantyOf(storeId: string, uid: string, brand?: string | null) {
    if (!uid) return null;
    const [rows]: any = await db.execute(`SELECT ${OLD_COLS} FROM old_warranties_seatcovers WHERE uid = ? AND store_id = ? ORDER BY brand = ? DESC LIMIT 1`, [uid, storeId, brand === 'AC' ? 'AC' : 'AF']);
    return rows[0] ?? null;
}

/* Registration photos by product, in the order the warranty screen shows them. */
const REG_PHOTOS: [string, string][] = [
    ['mrpLabel', 'MRP / Taffeta label'], ['seatCover', 'Seat cover'], ['vehicle', 'Car exterior'], ['carOuter', 'Car outer'],
    ['lhs', 'LHS view'], ['rhs', 'RHS view'], ['frontReg', 'Front number plate'], ['backReg', 'Back number plate'], ['warranty', 'Warranty card'],
];
const fullUrl = (raw: unknown) => (typeof raw === 'string' && raw ? (raw.startsWith('http') ? raw : `${APP_URL}/uploads/${raw}`) : null);
const monthsBetween = (a: Date, b: Date) => Math.max(0, (b.getFullYear() - a.getFullYear()) * 12 + b.getMonth() - a.getMonth() - (b.getDate() < a.getDate() ? 1 : 0));

/**
 * The warranty as it was registered, laid out for whoever reviews the claim:
 * its details, its photos and a few checks against the claim. The fraud
 * signals and remarks are the plant's alone.
 */
async function registrationFor(c: any, actor: Actor) {
    const [ws]: any = await db.execute('SELECT * FROM warranty_registrations WHERE uid = ? LIMIT 1', [c.warranty_uid]);
    const w = ws[0];
    if (!w) return null;
    const d = parse(w.product_details) ?? {};
    const photos: { label: string; url: string }[] = [];
    const seen = new Set<string>();
    const add = (label: string, raw: unknown) => { const u = fullUrl(raw); if (u && !seen.has(u)) { seen.add(u); photos.push({ label, url: u }); } };
    for (const [k, label] of REG_PHOTOS) add(label, d.photos?.[k]);
    add('Seat cover', w.seat_cover_photo_url);
    add('Car outer', w.car_outer_photo_url);
    add('Invoice', d.invoiceFileName);

    const [fit]: any = w.vendor_details_id ? await db.execute('SELECT store_name, city FROM vendor_details WHERE id = ?', [w.vendor_details_id]) : [[]];
    const fittedStore = fit[0]?.store_name || d.storeName || null;
    const fittedOn = w.purchase_date || d.installationDate || w.created_at;
    const cov = coverage(w, new Date(c.created_at));

    const checks: { tone: 'ok' | 'warn' | 'info'; text: string }[] = [];
    if (fittedOn) {
        const m = monthsBetween(new Date(fittedOn), new Date(c.created_at));
        checks.push({ tone: 'info', text: `Claimed ${m < 1 ? 'within a month' : `${m} month${m === 1 ? '' : 's'}`} after fitting` });
    }
    if (c.kind === 'warranty') {
        checks.push(cov.covered
            ? { tone: 'ok', text: `In warranty when raised · covered till ${cov.end}` }
            : { tone: 'warn', text: `${cov.why ?? 'Not in warranty'} when raised` });
    }
    if (w.status !== 'validated') checks.push({ tone: 'warn', text: `Registration is ${w.status.replace('_', ' ')}, not approved` });
    const regCar = [w.car_make, w.car_model].filter(Boolean).join(' ').toLowerCase();
    const claimCar = [c.vehicle?.make, c.vehicle?.model].filter(Boolean).join(' ').toLowerCase();
    if (regCar && claimCar && !regCar.includes(String(c.vehicle?.model ?? '').toLowerCase())) {
        checks.push({ tone: 'warn', text: `Vehicle on the claim (${c.vehicle.make} ${c.vehicle.model}) differs from the registration (${[w.car_make, w.car_model].filter(Boolean).join(' ')})` });
    }
    if (w.vendor_details_id && c.store_id && String(w.vendor_details_id) !== String(c.store_id)) {
        checks.push({ tone: 'warn', text: `Claim is at a different store from the one that fitted it (${fittedStore ?? 'another store'})` });
    } else if (w.vendor_details_id) checks.push({ tone: 'ok', text: 'Claim is at the store that fitted it' });
    if (!photos.length) checks.push({ tone: 'warn', text: 'No photos on the registration to compare with' });

    const out: any = {
        uid: w.uid, status: w.status, product_type: w.product_type,
        product_name: d.productName || d.product || w.product_type,
        rolls: Array.isArray(d.rolls) ? d.rolls.map((r: any) => ({ serial: r.serial, sqft: r.sqft, area: r.installArea })) : null,
        customer_name: w.customer_name, customer_phone: w.customer_phone, customer_email: w.customer_email,
        customer_address: w.customer_address || d.customerAddress || null,
        car: [w.car_make, w.car_model].filter(Boolean).join(' ') || null, car_colour: w.car_colour || null,
        registration_number: w.registration_number || d.carRegistration || null,
        warranty_type: w.warranty_type, fitted_on: fittedOn, registered_on: w.created_at,
        approved_on: w.validated_at || w.vendor_approved_at || null,
        cover_start: cov.start, cover_end: cov.end,
        fitted_store: fittedStore, fitted_city: fit[0]?.city ?? null,
        installer: d.manpowerName || w.installer_name || null,
        photos, checks,
    };
    if (actor === 'admin') {
        out.fraud_score = w.fraud_score ?? null;
        out.fraud_flags = parse(w.fraud_flags);
        if (Number(w.fraud_score) >= 50) checks.push({ tone: 'warn', text: `Registration fraud score was ${w.fraud_score}` });
        const [rm]: any = await db.execute('SELECT admin_name, remark, created_at FROM warranty_remarks WHERE warranty_uid = ? ORDER BY created_at DESC LIMIT 10', [w.uid]);
        out.remarks = rm;
        // The whole row, for the full registration sheet.
        out.row = w;
    }
    return out;
}

async function storeOf(userId: string) {
    return vendorRepository.findByUserId(userId);
}

/** The stores a distributor supplies (Sourcing Map), as vendor_details ids. */
async function distributorStoreIds(userId: string): Promise<string[]> {
    const [rows]: any = await db.execute(
        `SELECT DISTINCT vd.id FROM distributors d
           JOIN franchise_distributors fd ON fd.distributor_id = d.id
           JOIN vendor_details vd ON vd.user_id = fd.franchise_user_id
          WHERE d.profile_id = ?`, [userId]);
    return rows.map((r: any) => String(r.id));
}

const DATE_ONLY = /^\d{4}-\d{2}-\d{2}$/;
/** Everything a claim is searched by, as one text: numbers, names, the car, the colours, the issue, the plant's columns. */
/** The brand of a claim's design: for a sheet row what the sync read from it, otherwise a product on the list by the same name. */
const PRODUCT_BRAND = `COALESCE(
    NULLIF(JSON_UNQUOTE(JSON_EXTRACT(c.snapshot, '$.design_brand')), 'null'),
    (SELECT CASE p.brand WHEN 'AC' THEN 'AC' WHEN 'AFAC' THEN 'AFAC' ELSE 'AF' END FROM products p
      WHERE c.raised_via <> 'sheet' AND LOWER(TRIM(p.name)) = LOWER(TRIM(JSON_UNQUOTE(JSON_EXTRACT(c.snapshot, '$.product_name')))) LIMIT 1))`;
/** The brand of the claim's linked store or distributor. Needs `vd` joined on the claim's store. */
const STORE_BRAND = `CASE vd.allowed_brands WHEN 'AC' THEN 'AC' WHEN 'AF' THEN 'AF' WHEN 'AFAC' THEN 'AFAC' END`;
/**
 * A claim's depot. A sheet row carries its own (the sheet's DEPOT NAME). A
 * claim raised on the portal takes its store's: the depot of the store's
 * distributor, the seat cover one first, or of the distributor whose own
 * store it is. Named as the sheet names them, so each depot is one entry.
 */
const DEPOT = `CASE WHEN c.raised_via = 'sheet' THEN JSON_UNQUOTE(JSON_EXTRACT(c.snapshot, '$.depot')) ELSE
    (SELECT CASE dp.id WHEN 'janak' THEN 'JANAK DEPOT' WHEN 'united' THEN 'UNITED LDHN DEPOT' ELSE UPPER(dp.name) END
       FROM vendor_details sv
       JOIN distributors sd ON sd.profile_id = sv.user_id OR sd.id IN (SELECT fd.distributor_id FROM franchise_distributors fd WHERE fd.franchise_user_id = sv.user_id)
       JOIN depots dp ON dp.id = sd.depot_id
       LEFT JOIN franchise_distributors sf ON sf.franchise_user_id = sv.user_id AND sf.distributor_id = sd.id
      WHERE sv.id = c.store_id
      ORDER BY sf.supplies_sam DESC, sd.name LIMIT 1) END`;
/** The brand of a sheet row's depot, when a store on the portal goes by that name. */
const DEPOT_BRAND = `(SELECT CASE v.allowed_brands WHEN 'AC' THEN 'AC' WHEN 'AF' THEN 'AF' WHEN 'AFAC' THEN 'AFAC' END FROM vendor_details v
    WHERE LOWER(TRIM(v.store_name)) = LOWER(TRIM(JSON_UNQUOTE(JSON_EXTRACT(c.snapshot, '$.depot')))) LIMIT 1)`;
/** A claim's brand, for the admin's filter: its design's first, else its store's. */
const CLAIM_BRAND = `COALESCE(${PRODUCT_BRAND}, ${STORE_BRAND})`;
/** What the admin's screens show of them. */
const BRAND_COLUMNS = `${PRODUCT_BRAND} AS product_brand, ${STORE_BRAND} AS store_brand, ${DEPOT_BRAND} AS depot_brand, ${DEPOT} AS depot_name`;

/** The claim's snapshot with its depot filled in, for the screens (never saved). */
const withDepot = (snapshot: any, depot: string | null | undefined) => ({ ...(snapshot ?? {}), depot: depot && depot !== 'null' ? depot : null });

const SEARCH_TEXT = `CONCAT_WS(' ', c.claim_no, c.warranty_uid, vd.store_name, c.problem, c.description,
    JSON_UNQUOTE(JSON_EXTRACT(c.snapshot, '$.customer_name')), JSON_UNQUOTE(JSON_EXTRACT(c.snapshot, '$.customer_phone')),
    JSON_UNQUOTE(JSON_EXTRACT(c.snapshot, '$.registration_number')), JSON_UNQUOTE(JSON_EXTRACT(c.snapshot, '$.product_name')),
    JSON_UNQUOTE(JSON_EXTRACT(c.snapshot, '$.fitted_store')), ${DEPOT},
    JSON_UNQUOTE(JSON_EXTRACT(c.snapshot, '$.car')), JSON_UNQUOTE(JSON_EXTRACT(c.snapshot, '$.foc_note')),
    JSON_UNQUOTE(JSON_EXTRACT(c.vehicle, '$.make')), JSON_UNQUOTE(JSON_EXTRACT(c.vehicle, '$.model')),
    JSON_UNQUOTE(JSON_EXTRACT(c.vehicle, '$.major_colour')), JSON_UNQUOTE(JSON_EXTRACT(c.vehicle, '$.minor_colour')),
    JSON_UNQUOTE(JSON_EXTRACT(c.vehicle, '$.material')), JSON_UNQUOTE(JSON_EXTRACT(c.vehicle, '$.component')), JSON_UNQUOTE(JSON_EXTRACT(c.vehicle, '$.component_remarks')),
    JSON_UNQUOTE(JSON_EXTRACT(c.snapshot, '$.customer_email')),
    JSON_UNQUOTE(JSON_EXTRACT(c.decision, '$.item')), JSON_UNQUOTE(JSON_EXTRACT(c.plan_info, '$.alteration_no')),
    JSON_UNQUOTE(JSON_EXTRACT(c.dispatch, '$.docket')), JSON_UNQUOTE(JSON_EXTRACT(c.dispatch, '$.courier')))`;

/** Whether claims are open to franchises and customers (Admin › Claims › Live); the plant always has them. */
async function claimsLive(): Promise<boolean> {
    const [r]: any = await db.execute("SELECT setting_value FROM system_settings WHERE setting_key = 'claims_live'");
    return r[0]?.setting_value === 'true';
}
const NOT_LIVE = 'Warranty claims are not open yet';

/** The materials a seat cover claim chooses from (Admin › Claims › Materials). */
async function claimMaterials(): Promise<string[]> {
    const [r]: any = await db.execute("SELECT setting_value FROM system_settings WHERE setting_key = 'claim_materials'");
    return parseMaterials(r[0]?.setting_value);
}

/** The perforations a seat cover claim may name (Admin › Claims › Perforation); the defaults until a list is saved. */
async function claimPerforations(): Promise<string[]> {
    const [r]: any = await db.execute("SELECT setting_value FROM system_settings WHERE setting_key = 'claim_perforations'");
    const saved = parseMaterials(r[0]?.setting_value);
    return saved.length ? saved : [...DEFAULT_PERFORATIONS];
}

async function loadClaim(id: unknown) {
    const [rows]: any = await db.execute('SELECT * FROM warranty_claims WHERE id = ?', [Number(id) || 0]);
    return rows[0] ? fromRow(rows[0]) : null;
}

/**
 * Whether the signed-in person may see this claim, and as what: the store on
 * it acts on it; a distributor of that store only watches.
 */
async function access(req: AuthRequest, c: any): Promise<'act' | 'view' | null> {
    const role = req.user?.role;
    if (role === 'admin') return 'act';
    /* A sheet row is the plant's record: the store and its distributors may see it
       (each while Claims › Sheet sync allows), never act on it — the sheet is the master. */
    if (c.raised_via === 'sheet') {
        if (role !== 'vendor' || !c.store_id) return null;
        const seen = await sheetSeen();
        const v = await storeOf(req.user!.id);
        if (seen.store && v && String(v.id) === String(c.store_id)) return 'view';
        return seen.distributor && (await distributorStoreIds(req.user!.id)).includes(String(c.store_id)) ? 'view' : null;
    }
    if (role === 'vendor') {
        const v = await storeOf(req.user!.id);
        if (v && String(v.id) === String(c.store_id)) return 'act';
        return (await distributorStoreIds(req.user!.id)).includes(String(c.store_id)) ? 'view' : null;
    }
    return String(c.customer_user_id) === String(req.user?.id) ? 'act' : null;
}

/** How many claims this warranty and this customer have had, and how they ended. */
async function claimCounts(c: any) {
    // A row from the production sheet has no warranty to count against.
    if (!c.warranty_uid) return { on_warranty: 1, approved_before: 0, rejected_before: 0, customer_total: 0 };
    const [w]: any = await db.execute(
        `SELECT id, status, JSON_UNQUOTE(JSON_EXTRACT(decision, '$.outcome')) AS outcome FROM warranty_claims WHERE warranty_uid = ?`,
        [c.warranty_uid]);
    const phone = String(c.snapshot?.customer_phone ?? '').replace(/\D/g, '').slice(-10);
    let customer = 0;
    if (phone.length === 10) {
        const [p]: any = await db.execute(
            `SELECT COUNT(*) AS n FROM warranty_claims WHERE RIGHT(REGEXP_REPLACE(JSON_UNQUOTE(JSON_EXTRACT(snapshot, '$.customer_phone')), '[^0-9]', ''), 10) = ?`,
            [phone]);
        customer = Number(p[0]?.n || 0);
    }
    const earlier = w.filter((r: any) => r.id !== c.id);
    return {
        on_warranty: w.length,
        approved_before: earlier.filter((r: any) => r.outcome && r.outcome !== 'reject').length,
        rejected_before: earlier.filter((r: any) => r.outcome === 'reject').length,
        customer_total: customer,
    };
}

/** A claim as the screens read it, with the steps open to this person. */
function view(c: any, who: Who, watching = false) {
    const flow: FlowClaim = { ...c, trail: c.trail ?? [] };
    const out: any = {
        ...c, trail: undefined, trail_length: (c.trail ?? []).length,
        actions: watching ? [] : actionsFor(flow, who),
        status_text: STATUS_TEXT[c.status as ClaimStatus] ?? c.status,
        waiting_on: waitingOn(c.status),
        problem_text: PROBLEMS[c.problem]?.label ?? c.problem,
        watching,
    };
    if (who.actor !== 'admin') {
        // Who in the plant did what stays inside; the store, distributor and
        // customer see "Autoform" and the notes meant for them.
        out.history = (c.history ?? []).map((h: HistoryEntry) => ({ ...h, by: undefined, by_name: h.by_role === 'admin' ? 'Autoform' : h.by_name }));
    }
    if (who.actor === 'customer') {
        // Store-side corrections are between the store and the plant.
        out.history = out.history.map((h: HistoryEntry) => ({ ...h, changes: undefined }));
    }
    return out;
}

/** Tells the customer, the store and the plant what they each need to know. */
async function tell(c: any, text: string, who: { customer?: boolean; store?: boolean; plant?: boolean }) {
    const title = `Claim ${c.claim_no}`;
    // A local run uses the live database: nobody real is told about test claims.
    if (process.env.DISABLE_SCHEDULERS === '1') {
        console.log(`[Claims] ${title} — not sent locally (${Object.keys(who).filter(k => (who as any)[k]).join(', ')}): ${text}`);
        return;
    }
    try {
        if (who.customer && c.customer_user_id) {
            await NotificationService.notify(c.customer_user_id, { title, message: text, type: 'warranty', link: '/dashboard/customer/claims' });
        }
        if (who.store && c.store_id) {
            const [s]: any = await db.execute('SELECT user_id FROM vendor_details WHERE id = ?', [c.store_id]);
            if (s[0]?.user_id) await NotificationService.notify(s[0].user_id, { title, message: text, type: 'warranty', link: '/dashboard/vendor' });
        }
        if (who.plant) {
            await NotificationService.broadcast({ title, message: text, type: 'warranty', targetRole: 'admin' });
        }
    } catch (e) {
        console.error('Claim notification failed:', e);
    }
}

async function save(c: any) {
    await db.execute(
        `UPDATE warranty_claims SET kind = ?, status = ?, problem = ?, description = ?, media = ?, vehicle = ?, verification = ?, hold_info = ?, decision = ?,
                consent = ?, plan_info = ?, dispatch = ?, fitted = ?, old_part = ?, change_request = ?, trail = ?, history = ? WHERE id = ?`,
        [c.kind, c.status, c.problem, c.description ?? null, json(c.media ?? []), json(c.vehicle), json(c.verification), json(c.hold), json(c.decision),
            json(c.consent), json(c.plan), json(c.dispatch), json(c.fitted), json(c.old_part), json(c.change_request ?? null), json(c.trail ?? []), json(c.history ?? []), c.id]);
}

/** The vehicle list the screens pick from: the admin's, else the plant's built-in one. */
async function claimVehicles(): Promise<Record<string, string[]>> {
    const [r]: any = await db.execute("SELECT setting_value FROM system_settings WHERE setting_key = 'claim_vehicles'");
    return parseVehicles(r[0]?.setting_value) ?? PLANT_VEHICLES;
}

/** The components a seat cover claim is for (Admin › Claims › Components). */
async function claimComponents(): Promise<string[]> {
    const [r]: any = await db.execute("SELECT setting_value FROM system_settings WHERE setting_key = 'claim_components'");
    return parseComponentGroups(r[0]?.setting_value).flatMap(g => g.items);
}

/** The claim's own fields from what was sent, checked against its warranty. */
function readNew(w: any, b: any, materials: string[], components: string[], perforations: string[], anyIssue = false): { problem: string; description: string | null; vehicle: any } | { error: string } {
    if (w.status !== 'validated') return { error: 'Warranty is not approved yet' };
    const cov = coverage(w);
    /*
     * An old warranty with no cover recorded may still be claimed; head office confirms the cover (decided 28 Nov).
     * A chargeable request, or one with no registered warranty, may be for any issue: the plant decides (7 Dec 2026).
     */
    const p = readProblem(b, anyIssue || cov.covered || Boolean(w.__cover_unknown));
    if ('error' in p) return p;
    const vehicle = readVehicle(b, w.product_type);
    if ('error' in vehicle) return vehicle;
    const m = readMaterial(b, w.product_type, materials);
    if ('error' in m) return m;
    const k = readComponent(b, w.product_type, components);
    if ('error' in k) return k;
    const pf = readPerforation(b, w.product_type, perforations);
    if ('error' in pf) return pf;
    return { ...p, vehicle: { ...vehicle, material: m.material, component: k.component, component_remarks: k.component_remarks, perforation: pf.perforation } };
}

/** Creates a claim on a warranty; the caller has checked who may raise it. */
async function createClaim(req: AuthRequest, w: any, input: {
    problem: string; description: string | null; vehicle: any; storeId: string | null; via: string; media: string[]; text?: string; note?: string | null;
    requestType?: RequestType; bill?: { photo: string; number: string | null } | null; chargeAgreed?: ChargeAgreed | null;
}) {
    const snapshot = snapshotOf(w);
    const raisedBy = actorOf(req);
    const history: HistoryEntry[] = [entry(req, {
        action: 'raised', status: 'verify',
        text: input.text ?? (raisedBy === 'vendor' ? 'Raised by the store' : raisedBy === 'admin' ? 'Raised by the plant' : 'Raised by the customer'),
        note: input.note !== undefined ? input.note : input.description,
    })];
    const [r]: any = await db.execute(
        `INSERT INTO warranty_claims (kind, request_type, warranty_uid, warranty_id, customer_user_id, store_id, raised_by_role, raised_by, raised_via, problem, description, vehicle, media, bill, charge_agreed, snapshot, status, history, trail)
         VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, 'verify', ?, '[]')`,
        [kindOf(input.problem), input.requestType ?? 'warranty', w.uid ?? 'NR', w.id ?? null, w.user_id ?? null, input.storeId, raisedBy, req.user?.id ?? null, input.via,
            input.problem, input.description, json(input.vehicle), json(input.media), json(input.bill ?? null), json(input.chargeAgreed ?? null), json(snapshot), json(history)]);
    const claimNo = `WC-${String(r.insertId).padStart(4, '0')}`;
    /* No registered warranty: the claim is its own "warranty", NR-WC-…, so it never counts with another. */
    await db.execute('UPDATE warranty_claims SET claim_no = ?, warranty_uid = COALESCE(?, warranty_uid) WHERE id = ?', [claimNo, w.uid ? null : `NR-${claimNo}`, r.insertId]);
    return loadClaim(r.insertId);
}

/** A store's approved warranties, newest first, for its claim form (the store's own, or head office raising for it). */
async function warrantiesOfStore(storeId: string, withOld = false) {
    const [ws]: any = await db.execute(
        `SELECT * FROM warranty_registrations WHERE vendor_details_id = ? AND status = 'validated' ORDER BY created_at DESC LIMIT 500`, [storeId]);
    /* A chargeable request may be on any warranty, its period over too: the store's old (pre-portal) ones as well (7 Dec 2026). */
    const [olds]: any = await db.execute(
        `SELECT ${OLD_COLS} FROM old_warranties_seatcovers WHERE store_id = ? ORDER BY purchase_date DESC LIMIT 1000`, [storeId]);
    /* A warranty claim lists the store's old (pre-portal) warranties still in their period too (23 Dec 2026). */
    const oldOnes = withOld ? olds : olds.filter((o: any) => oldCover(o) === 'covered');
    return [...ws.map(warrantyCard), ...oldOnes.map(oldCard)];
}

/** Warranties by phone, UID or car number across all stores, plus the store's own old (pre-portal) ones. */
async function searchWarranties(q: string, storeId: string | null) {
    const digits = q.replace(/\D/g, '');
    const reg = q.toUpperCase().replace(/[^A-Z0-9]/g, '');
    const [ws]: any = await db.execute(
        `SELECT * FROM warranty_registrations
          WHERE uid = ?
             OR (? <> '' AND RIGHT(REGEXP_REPLACE(customer_phone, '[^0-9]', ''), 10) = ?)
             OR (? <> '' AND REGEXP_REPLACE(UPPER(registration_number), '[^A-Z0-9]', '') = ?)
          ORDER BY created_at DESC LIMIT 20`,
        [q, digits.length >= 10 ? 'y' : '', digits.slice(-10), reg.length >= 6 ? 'y' : '', reg]);
    const [olds]: any = storeId ? await db.execute(
        `SELECT ${OLD_COLS} FROM old_warranties_seatcovers
          WHERE store_id = ? AND (uid = ? OR (? <> '' AND RIGHT(REGEXP_REPLACE(customer_mobile, '[^0-9]', ''), 10) = ?))
          ORDER BY purchase_date DESC LIMIT 20`, [storeId, q, digits.length >= 10 ? 'y' : '', digits.slice(-10)]) : [[]];
    return [...ws.map(warrantyCard), ...olds.map(oldCard)];
}

/** The warranty a claim form names: a new registration, or the store's old (pre-portal) one when the form says so. */
async function claimWarranty(storeId: string, b: any) {
    const [ws]: any = await db.execute('SELECT * FROM warranty_registrations WHERE uid = ? LIMIT 1', [String(b.warranty_uid ?? '')]);
    /* An old warranty, when the form says so, is looked up first: its UID can also be a new registration's. */
    const oldBrand = readBrand(b.warranty_brand);
    const old = ws[0] && !oldBrand ? null : await oldWarrantyOf(storeId, String(b.warranty_uid ?? ''), oldBrand);
    return ws[0] ?? (old ? oldAsWarranty(old) : null);
}

/** How the plant and the store read the kind of request in a notice. */
const REQUEST_WORDS: Record<RequestType, string> = { warranty: 'a claim', chargeable: 'a chargeable request', unregistered: 'a claim with no registered warranty' };

/**
 * What a store's form (or head office's, for a store) sends, read and
 * checked: the kind of request, the warranty or the customer's details, the
 * claim's fields, the bill photo (only with no registered warranty) and the problem's
 * photos, and for a chargeable request the customer's agreement to pay.
 */
async function readRequest(req: AuthRequest, store: { id: string; store_name: string | null }, b: any, who: 'store' | 'admin' | 'asm') {
    const type = readRequestType(b.request_type ?? 'warranty');
    if (!type) return { error: 'Choose the kind of request' };
    if (who !== 'admin' && PAUSED_REQUEST_TYPES.includes(type)) return { error: 'Only warranty claims can be raised for now' };
    let w: any;
    if (type === 'unregistered') {
        const u = await unregisteredWarranty(store.id, String(store.store_name ?? '').trim() || null, b);
        if ('error' in u) return u;
        w = u;
    } else {
        w = await claimWarranty(store.id, b);
        if (!w) return { error: 'Warranty not found', status: 404 };
    }
    /* An old warranty with no cover recorded: head office confirms the cover before deciding. */
    if (w.__cover_unknown) b.remarks = ['Old portal warranty, cover not recorded: please confirm the cover.', String(b.remarks ?? '').trim()].filter(Boolean).join(' ');
    const fields = readNew(w, b, await claimMaterials(), await claimComponents(), await claimPerforations(), type !== 'warranty');
    if ('error' in fields) return fields;
    const billPhoto = needsBill(type) ? filesOf(req, 'bill').find(isPhoto) : undefined;
    if (needsBill(type) && !billPhoto) return { error: 'Add the photo of the bill / invoice' };
    const media = filesOf(req, 'media');
    if (!media.some(isPhoto)) return { error: 'Add at least one photo of the problem' };
    const vehiclePhoto = filesOf(req, 'vehicle_photo').find(isPhoto);
    if (vehiclePhoto) fields.vehicle = { ...fields.vehicle, photo: vehiclePhoto };
    let chargeAgreed: ChargeAgreed | null = null;
    if (type === 'chargeable') {
        const agreed = ['true', 'yes', '1', 'on'].includes(String(b.customer_agreed ?? ''));
        if (!agreed) return { error: 'Tick that the customer has agreed to pay' };
        chargeAgreed = { at: new Date().toISOString(), by: (req.user as any)?.name ?? null };
    }
    const kindText = type === 'warranty' ? '' : ` · ${REQUEST_TYPES[type]}`;
    return { type, w, fields, media, bill: billPhoto ? { photo: billPhoto, number: w.__bill_no ?? null } : null, chargeAgreed, kindText };
}

/** A store head office raises a claim for: an active franchise store. */
/** The signed-in ASM's id. */
async function asmIdOf(req: AuthRequest): Promise<string | null> {
    const [[asm]]: any = await db.execute('SELECT id FROM asms WHERE profile_id = ?', [req.user!.id]);
    return asm ? String(asm.id) : null;
}

/** One of the signed-in ASM's stores, or null. */
async function asmStoreOf(req: AuthRequest, id: unknown) {
    const asmId = await asmIdOf(req);
    if (!asmId) return null;
    const [r]: any = await db.execute('SELECT id, user_id, store_name FROM vendor_details WHERE id = ? AND asm_id = ? LIMIT 1', [String(id ?? ''), asmId]);
    return r[0] ?? null;
}

async function storeById(id: unknown) {
    const [r]: any = await db.execute('SELECT id, user_id, store_name FROM vendor_details WHERE id = ? LIMIT 1', [String(id ?? '')]);
    return r[0] ?? null;
}

const ok = (res: Response, data: any, status = 200) => res.status(status).json({ success: true, ...data });
const bad = (res: Response, error: string, status = 400) => res.status(status).json({ success: false, error });

const problemLabel = (c: any) => PROBLEMS[c.problem]?.label ?? c.problem;

export default class ClaimsController {
    /* ─── Customer ─────────────────────────────────────────────────────── */

    /** The customer's warranties (with what can be claimed) and their claims. */
    static async mine(req: AuthRequest, res: Response) {
        try {
            if (!(await claimsLive())) return ok(res, { claims: [], warranties: [], distributor_claims: [], live: false });
            const [ws]: any = await db.execute(
                `SELECT * FROM warranty_registrations WHERE user_id = ? AND status IN ('validated','pending','pending_vendor') ORDER BY created_at DESC LIMIT 50`,
                [req.user!.id]);
            const [cs]: any = await db.execute('SELECT * FROM warranty_claims WHERE customer_user_id = ? ORDER BY id DESC LIMIT 100', [req.user!.id]);
            return ok(res, { warranties: ws.map(warrantyCard), claims: cs.map(fromRow).map((c: any) => view(c, { actor: 'customer' })) });
        } catch (e) {
            console.error('claims.mine', e);
            return bad(res, 'Could not load your claims', 500);
        }
    }

    /** A customer requests a claim on one of their own warranties. */
    static async raise(req: AuthRequest, res: Response) {
        try {
            if (!(await claimsLive())) return bad(res, NOT_LIVE, 403);
            const b = req.body ?? {};
            const [ws]: any = await db.execute('SELECT * FROM warranty_registrations WHERE uid = ? AND user_id = ? LIMIT 1', [String(b.warranty_uid ?? ''), req.user!.id]);
            const w = ws[0];
            if (!w) return bad(res, 'Warranty not found on your account', 404);
            const fields = readNew(w, b, await claimMaterials(), await claimComponents(), await claimPerforations());
            if ('error' in fields) return bad(res, fields.error);
            const media = filesOf(req, 'media');
            if (!media.some(isPhoto)) return bad(res, 'Add at least one photo of the problem');
            const vehiclePhoto = filesOf(req, 'vehicle_photo').find(isPhoto);
            if (!vehiclePhoto) return bad(res, 'Add a photo of the vehicle');
            fields.vehicle = { ...fields.vehicle, photo: vehiclePhoto };
            let storeId: string | null = w.vendor_details_id ?? null;
            if (b.store_id) {
                const [s]: any = await db.execute('SELECT id FROM vendor_details WHERE id = ?', [String(b.store_id)]);
                if (!s[0]) return bad(res, 'Choose the store to check it');
                storeId = s[0].id;
            }
            if (!storeId) return bad(res, 'Choose the store to check it');
            const c = await createClaim(req, w, { ...fields, storeId, via: 'web', media });
            await tell(c, `New claim from ${c.snapshot?.customer_name || 'a customer'}: ${problemLabel(c)}. Please verify it.`, { store: true });
            return ok(res, { claim: view(c, { actor: 'customer' }) }, 201);
        } catch (e) {
            console.error('claims.raise', e);
            return bad(res, 'Could not raise the claim', 500);
        }
    }

    /* ─── Store and distributor ────────────────────────────────────────── */

    /** The store's claims, and for a distributor its stores' claims to watch. */
    static async storeList(req: AuthRequest, res: Response) {
        try {
            if (!(await claimsLive())) return ok(res, { claims: [], warranties: [], distributor_claims: [], live: false });
            const v = await storeOf(req.user!.id);
            // Rows from the production sheet show while Claims › Sheet sync lets them.
            const seen = await sheetSeen();
            const own: any[] = v ? (await db.execute(`SELECT * FROM warranty_claims WHERE store_id = ? ${seen.store ? '' : "AND raised_via <> 'sheet'"} ORDER BY id DESC LIMIT 300`, [v.id]) as any)[0] : [];
            const storeIds = (await distributorStoreIds(req.user!.id)).filter(id => !v || id !== String(v.id));
            let watched: any[] = [];
            if (storeIds.length) {
                const [rows]: any = await db.query(
                    `SELECT c.*, vd.store_name FROM warranty_claims c JOIN vendor_details vd ON vd.id = c.store_id
                      WHERE c.store_id IN (?) ${seen.distributor ? '' : "AND c.raised_via <> 'sheet'"} ORDER BY c.id DESC LIMIT 300`, [storeIds]);
                watched = rows;
            }
            return ok(res, {
                // A sheet row is shown, not worked on: the sheet is the master.
                claims: own.map(fromRow).map((c: any) => view(c, { actor: 'vendor' }, c.raised_via === 'sheet')),
                distributor_claims: watched.map(fromRow).map((c: any) => view(c, { actor: 'vendor' }, true)),
                is_distributor: storeIds.length > 0,
            });
        } catch (e) {
            console.error('claims.storeList', e);
            return bad(res, 'Could not load claims', 500);
        }
    }

    /**
     * The ASM's stores' claims, read-only: the same view a distributor gets of
     * its stores' claims. Shown whether or not claims are switched on for stores,
     * plant sheet rows included (decided 27 Nov): it keeps the ASM informed.
     */
    static async asmList(req: AuthRequest, res: Response) {
        try {
            const [[asm]]: any = await db.execute('SELECT id FROM asms WHERE profile_id = ?', [req.user!.id]);
            if (!asm) return bad(res, 'Your ASM account was not found', 403);
            const [rows]: any = await db.execute(
                `SELECT c.*, vd.store_name FROM warranty_claims c JOIN vendor_details vd ON vd.id = c.store_id
                  WHERE vd.asm_id = ? ORDER BY c.id DESC LIMIT 500`, [asm.id]);
            return ok(res, { live: true, claims: rows.map(fromRow).map((c: any) => ({ ...view(c, { actor: 'vendor' }, true), store_id: String(c.store_id), store_name: String(c.store_name ?? '').trim() })) });
        } catch (e) {
            console.error('claims.asmList', e);
            return bad(res, 'Could not load claims', 500);
        }
    }

    /**
     * The store's own approved warranties, newest first, so it can pick a
     * customer without typing; the screen filters them as the store types.
     */
    static async storeWarranties(req: AuthRequest, res: Response) {
        try {
            const v = await storeOf(req.user!.id);
            if (!v) return bad(res, 'Store not found', 404);
            return ok(res, { warranties: await warrantiesOfStore(String(v.id), req.query.all === '1') });
        } catch (e) {
            console.error('claims.storeWarranties', e);
            return bad(res, 'Could not load your warranties', 500);
        }
    }

    /**
     * GET /api/claims/store/old-warranties?q=&year=&page= — the store's old
     * (pre-portal) warranties, 50 a page, with counts by year and by cover.
     * Shown whether or not claims are switched on.
     */
    static async storeOldWarranties(req: AuthRequest, res: Response) {
        try {
            const v = await storeOf(req.user!.id);
            if (!v) return bad(res, 'Store not found', 404);
            const { stores: _stores, ...data } = await oldWarrantiesOf([String(v.id)], req.query);
            return ok(res, { ...data, claims_live: await claimsLive() });
        } catch (e) {
            console.error('claims.storeOldWarranties', e);
            return bad(res, 'Could not load your old warranties', 500);
        }
    }

    /**
     * GET /api/asm-portal/old-warranties?store=&q=&year=&cover=&page= — the
     * old-portal warranties placed on the ASM's stores, view only (the store
     * raises any claim). Full customer details, as the store sees (28 Nov).
     */
    static async asmOldWarranties(req: AuthRequest, res: Response) {
        try {
            const [[asm]]: any = await db.execute('SELECT id FROM asms WHERE profile_id = ?', [req.user!.id]);
            if (!asm) return bad(res, 'Your ASM account was not found', 403);
            const [stores]: any = await db.execute('SELECT id, TRIM(store_name) AS store_name, city FROM vendor_details WHERE asm_id = ?', [asm.id]);
            const named = new Map<string, any>(stores.map((x: any) => [String(x.id), x]));
            const data = await oldWarrantiesOf([...named.keys()], req.query);
            return ok(res, {
                ...data,
                stores: data.stores.map(x => ({ ...x, store_name: named.get(x.store_id)?.store_name ?? '', city: named.get(x.store_id)?.city ?? null })).sort((x, y) => y.n - x.n),
                warranties: data.warranties.map((w: any) => ({ ...w, store_name: named.get(w.store_id)?.store_name ?? '' })),
            });
        } catch (e) {
            console.error('claims.asmOldWarranties', e);
            return bad(res, 'Could not load the old warranties', 500);
        }
    }

    /** Warranties by the customer's phone, the UID or the car number, across all stores. */
    static async storeSearch(req: AuthRequest, res: Response) {
        try {
            const q = String(req.query.q ?? '').trim();
            if (q.length < 4) return bad(res, 'Enter the phone number, UID or car number');
            /* The store's own old (pre-portal) warranties by UID or phone too. */
            const v = await storeOf(req.user!.id);
            return ok(res, { warranties: await searchWarranties(q, v ? String(v.id) : null) });
        } catch (e) {
            console.error('claims.storeSearch', e);
            return bad(res, 'Search failed', 500);
        }
    }

    /**
     * The store raises a claim for a customer at the counter. It has the
     * customer in front of it, so its verification is done there and then and
     * the claim goes straight to the plant.
     */
    static async storeRaise(req: AuthRequest, res: Response) {
        try {
            if (!(await claimsLive())) return bad(res, NOT_LIVE, 403);
            const v = await storeOf(req.user!.id);
            if (!v) return bad(res, 'Store not found', 404);
            const b = req.body ?? {};
            const r = await readRequest(req, { id: String(v.id), store_name: v.store_name ?? null }, b, 'store');
            if ('error' in r) return bad(res, r.error!, (r as any).status ?? 400);
            const { type, w, fields, media, bill, chargeAgreed, kindText } = r;

            const c = await createClaim(req, w, { ...fields, storeId: v.id, via: 'store', media, requestType: type, bill, chargeAgreed, text: `Raised by the store${kindText}` });
            const done = applyClaimAction(c, 'verify', { actor: 'vendor' }, { note: b.remarks });
            if ('error' in done) return bad(res, done.error);
            const next: any = { ...done.claim, history: [...c.history, entry(req, { action: 'verify', status: 'review', text: stepText('verify', done.claim), note: done.claim.verification?.remarks })] };
            await save(next);
            await tell(next, `Raised for you by ${v.store_name || 'your store'}: ${problemLabel(next)}. The plant will decide next.`, { customer: true });
            await tell(next, `${v.store_name || 'A store'} raised ${REQUEST_WORDS[type as RequestType]}: ${problemLabel(next)}. Waiting for a decision.`, { plant: true });
            return ok(res, { claim: view(next, { actor: 'vendor' }) }, 201);
        } catch (e) {
            console.error('claims.storeRaise', e);
            return bad(res, 'Could not raise the claim', 500);
        }
    }

    /* ─── Head office, for a store ──────────────────────────────────────── */
    /*
     * Head office raises a claim on a store's behalf (user, 7 Dec 2026): the
     * same form as the store's, for a store it picks. The store was not at the
     * counter, so the claim waits at the store's verify step like a
     * customer's, and the store and the customer are told.
     */

    /** GET /api/claims/admin/raise/stores — the stores to pick from (verified franchise stores). */
    static async adminRaiseStores(_req: AuthRequest, res: Response) {
        try {
            const [rows]: any = await db.execute(
                `SELECT vd.id, TRIM(vd.store_name) AS store_name, vd.city, vd.allowed_brands AS brand
                   FROM vendor_details vd JOIN vendor_verification vv ON vv.user_id = vd.user_id
                  WHERE vv.is_verified = 1 AND vv.is_active = 1 AND TRIM(COALESCE(vd.store_name, '')) <> ''
                  ORDER BY vd.store_name`);
            return ok(res, { stores: rows });
        } catch (e) {
            console.error('claims.adminRaiseStores', e);
            return bad(res, 'Could not load the stores', 500);
        }
    }

    /** GET /api/claims/admin/raise/warranties?store= — the store's approved warranties. */
    static async adminStoreWarranties(req: AuthRequest, res: Response) {
        try {
            const v = await storeById(req.query.store);
            if (!v) return bad(res, 'Store not found', 404);
            return ok(res, { warranties: await warrantiesOfStore(String(v.id), req.query.all === '1') });
        } catch (e) {
            console.error('claims.adminStoreWarranties', e);
            return bad(res, "Could not load the store's warranties", 500);
        }
    }

    /** GET /api/claims/admin/raise/search?store=&q= — warranties across all stores, and the store's old ones. */
    static async adminStoreSearch(req: AuthRequest, res: Response) {
        try {
            const q = String(req.query.q ?? '').trim();
            if (q.length < 4) return bad(res, 'Enter the phone number, UID or car number');
            const v = await storeById(req.query.store);
            if (!v) return bad(res, 'Store not found', 404);
            return ok(res, { warranties: await searchWarranties(q, String(v.id)) });
        } catch (e) {
            console.error('claims.adminStoreSearch', e);
            return bad(res, 'Search failed', 500);
        }
    }

    /** POST /api/claims/admin/raise — store_id plus the store form's fields. */
    static async adminRaise(req: AuthRequest, res: Response) {
        try {
            if (!(await claimsLive())) return bad(res, NOT_LIVE, 403);
            const b = req.body ?? {};
            const v = await storeById(b.store_id);
            if (!v) return bad(res, 'Choose the store', 404);
            const r = await readRequest(req, { id: String(v.id), store_name: v.store_name ?? null }, b, 'admin');
            if ('error' in r) return bad(res, r.error!, (r as any).status ?? 400);
            const { type, w, fields, media, bill, chargeAgreed, kindText } = r;

            const by = (req.user as any)?.name ? `Head office · ${(req.user as any).name}` : 'Head office';
            const storeName = String(v.store_name ?? '').trim() || 'the store';
            const c = await createClaim(req, w, {
                ...fields, storeId: String(v.id), via: 'admin', media, requestType: type, bill, chargeAgreed,
                text: `Raised by ${by} for ${storeName}${kindText}`,
                note: [fields.description, b.remarks ? `Head office: ${String(b.remarks).trim()}` : null].filter(Boolean).join('\n') || null,
            });
            await tell(c, `Head office raised ${REQUEST_WORDS[type as RequestType]} for your customer: ${problemLabel(c)}. Please check it and verify.`, { store: true });
            await tell(c, `A claim was raised for you at ${storeName}: ${problemLabel(c)}. The store will check it next.`, { customer: true });
            return ok(res, { claim: view(c, whoOf(req)) }, 201);
        } catch (e) {
            console.error('claims.adminRaise', e);
            return bad(res, 'Could not raise the claim', 500);
        }
    }

    /* ─── The ASM, for one of their stores (9 Dec 2026) ───────────────── */
    /*
     * The same form head office uses, limited to the ASM's own stores. Like
     * head office's, the claim waits at the store's verify step, and the store
     * and the customer are told.
     */

    /** GET /api/asm-portal/claims/raise/stores — the ASM's active stores. */
    static async asmRaiseStores(req: AuthRequest, res: Response) {
        try {
            const asmId = await asmIdOf(req);
            if (!asmId) return bad(res, 'Your ASM account was not found', 403);
            const [rows]: any = await db.execute(
                `SELECT vd.id, TRIM(vd.store_name) AS store_name, vd.city, vd.allowed_brands AS brand
                   FROM vendor_details vd JOIN vendor_verification vv ON vv.user_id = vd.user_id
                  WHERE vd.asm_id = ? AND vv.is_verified = 1 AND vv.is_active = 1 AND TRIM(COALESCE(vd.store_name, '')) <> ''
                  ORDER BY vd.store_name`, [asmId]);
            return ok(res, { stores: rows });
        } catch (e) {
            console.error('claims.asmRaiseStores', e);
            return bad(res, 'Could not load your stores', 500);
        }
    }

    /** GET /api/asm-portal/claims/raise/warranties?store= — the store's approved warranties. */
    static async asmStoreWarranties(req: AuthRequest, res: Response) {
        try {
            const v = await asmStoreOf(req, req.query.store);
            if (!v) return bad(res, 'Store not found', 404);
            return ok(res, { warranties: await warrantiesOfStore(String(v.id), req.query.all === '1') });
        } catch (e) {
            console.error('claims.asmStoreWarranties', e);
            return bad(res, "Could not load the store's warranties", 500);
        }
    }

    /** GET /api/asm-portal/claims/raise/search?store=&q= — warranties across all stores, and the store's old ones. */
    static async asmStoreSearch(req: AuthRequest, res: Response) {
        try {
            const q = String(req.query.q ?? '').trim();
            if (q.length < 4) return bad(res, 'Enter the phone number, UID or car number');
            const v = await asmStoreOf(req, req.query.store);
            if (!v) return bad(res, 'Store not found', 404);
            return ok(res, { warranties: await searchWarranties(q, String(v.id)) });
        } catch (e) {
            console.error('claims.asmStoreSearch', e);
            return bad(res, 'Search failed', 500);
        }
    }

    /** POST /api/asm-portal/claims/raise — store_id (one of the ASM's) plus the store form's fields. */
    static async asmRaise(req: AuthRequest, res: Response) {
        try {
            if (!(await claimsLive())) return bad(res, NOT_LIVE, 403);
            const b = req.body ?? {};
            const v = await asmStoreOf(req, b.store_id);
            if (!v) return bad(res, 'Choose one of your stores', 404);
            const r = await readRequest(req, { id: String(v.id), store_name: v.store_name ?? null }, b, 'asm');
            if ('error' in r) return bad(res, r.error!, (r as any).status ?? 400);
            const { type, w, fields, media, bill, chargeAgreed, kindText } = r;

            const by = (req.user as any)?.name ? `ASM · ${(req.user as any).name}` : 'ASM';
            const storeName = String(v.store_name ?? '').trim() || 'the store';
            const c = await createClaim(req, w, {
                ...fields, storeId: String(v.id), via: 'asm', media, requestType: type, bill, chargeAgreed,
                text: `Raised by ${by} for ${storeName}${kindText}`,
                note: [fields.description, b.remarks ? `ASM: ${String(b.remarks).trim()}` : null].filter(Boolean).join('\n') || null,
            });
            await tell(c, `Your ASM raised ${REQUEST_WORDS[type as RequestType]} for your customer: ${problemLabel(c)}. Please check it and verify.`, { store: true });
            await tell(c, `A claim was raised for you at ${storeName}: ${problemLabel(c)}. The store will check it next.`, { customer: true });
            return ok(res, { claim: view(c, { actor: 'vendor' }, true) }, 201);
        } catch (e) {
            console.error('claims.asmRaise', e);
            return bad(res, 'Could not raise the claim', 500);
        }
    }

    /* ─── Plant ────────────────────────────────────────────────────────── */

    /**
     * Every claim for the plant's sheet, filtered by search, store, dates and
     * charge; the queue counts follow the same filters, so each queue says how
     * many of what is shown are in it.
     */
    static async adminList(req: AuthRequest, res: Response) {
        try {
            const status = String(req.query.status ?? '');
            const q = String(req.query.q ?? '').trim().slice(0, 120);
            const store = String(req.query.store ?? '').trim();
            const depot = String(req.query.depot ?? '').trim().slice(0, 120);
            const brand = String(req.query.brand ?? '');
            const from = String(req.query.from ?? '');
            const to = String(req.query.to ?? '');
            const charge = String(req.query.charge ?? '');
            const where: string[] = [];
            const params: any[] = [];
            // Search: every word must be found somewhere on the claim.
            if (q) {
                for (const word of q.split(/\s+/).filter(Boolean).slice(0, 6)) {
                    where.push(`${SEARCH_TEXT} LIKE ?`);
                    params.push(`%${word}%`);
                }
            }
            // A store is its id, or the sheet's name for a row with no portal store.
            if (store.startsWith('name:')) {
                where.push("c.raised_via = 'sheet' AND JSON_UNQUOTE(JSON_EXTRACT(c.snapshot, '$.fitted_store')) = ?");
                params.push(store.slice(5));
            } else if (store && req.query.sources === 'all') {
                /* The franchise page: every claim placed on the store, the plant sheet's included. */
                where.push('c.store_id = ?'); params.push(store);
            } else if (store) { where.push("c.store_id = ? AND c.raised_via <> 'sheet'"); params.push(store); }
            // The depot: the sheet's DEPOT NAME, or the store's for a portal claim.
            if (depot) { where.push(`${DEPOT} = ?`); params.push(depot); }
            if (brand === 'AF' || brand === 'AC' || brand === 'AFAC') { where.push(`${CLAIM_BRAND} = ?`); params.push(brand); }
            if (DATE_ONLY.test(from)) { where.push('DATE(c.created_at) >= ?'); params.push(from); }
            if (DATE_ONLY.test(to)) { where.push('DATE(c.created_at) <= ?'); params.push(to); }
            if (charge === 'foc' || charge === 'chargeable') {
                where.push("JSON_UNQUOTE(JSON_EXTRACT(c.decision, '$.charge')) = ?");
                params.push(charge);
            }
            /* What the store asked for: a warranty claim, a chargeable request, or no registered warranty. */
            const requestType = readRequestType(req.query.request_type);
            if (requestType) { where.push('c.request_type = ?'); params.push(requestType); }
            const filtered = where.length ? `WHERE ${where.join(' AND ')}` : '';

            const listWhere = [...where];
            const listParams = [...params];
            const statuses = status.split(',').filter(s => s in STATUS_TEXT);
            if (statuses.length) { listWhere.push(`c.status IN (${statuses.map(() => '?').join(',')})`); listParams.push(...statuses); }
            // "change": the claims with a change asked for, waiting for the plant.
            if (status.split(',').includes('change')) listWhere.push('c.change_request IS NOT NULL');

            const FROM = 'FROM warranty_claims c LEFT JOIN vendor_details vd ON vd.id = c.store_id';
            const [cs]: any = await db.execute(
                `SELECT c.*, vd.store_name, ${BRAND_COLUMNS} ${FROM} ${listWhere.length ? `WHERE ${listWhere.join(' AND ')}` : ''} ORDER BY c.created_at DESC, c.id DESC LIMIT 1000`, listParams);
            const [n]: any = await db.execute(
                `SELECT c.status, COUNT(*) AS n, SUM(c.change_request IS NOT NULL) AS ch ${FROM} ${filtered} GROUP BY c.status`, params);
            const counts: Record<string, number> = { change: 0 };
            for (const r of n) { counts[r.status] = Number(r.n); counts.change += Number(r.ch || 0); }
            // The stores to filter by: portal stores, and the sheet's names for rows with none.
            // A sheet claim is filtered by the sheet's party name; a portal claim by its store.
            const [st]: any = await db.execute(
                `SELECT CASE WHEN c.raised_via = 'sheet' THEN NULL ELSE c.store_id END AS id,
                        CASE WHEN c.raised_via = 'sheet' THEN JSON_UNQUOTE(JSON_EXTRACT(c.snapshot, '$.fitted_store')) ELSE vd.store_name END AS name, COUNT(*) AS n
                   ${FROM} GROUP BY id, name HAVING name IS NOT NULL ORDER BY name`);
            const stores = st.map((r: any) => ({ value: r.id ?? `name:${r.name}`, name: r.name, n: Number(r.n), portal: Boolean(r.id) }));
            // The depots to filter by, with how many claims each.
            const [dp]: any = await db.execute(
                `SELECT ${DEPOT} AS name, COUNT(*) AS n
                   FROM warranty_claims c GROUP BY name HAVING name IS NOT NULL AND name <> '' AND name <> 'null' ORDER BY name`);
            const depots = dp.map((r: any) => ({ value: String(r.name), name: String(r.name), n: Number(r.n) }));
            const who = whoOf(req);
            return ok(res, {
                /* The list never shows the timeline (the claim's own page loads it), so it is left out: about an eighth of the payload. */
                claims: cs.map(fromRow).map((c: any) => { const { history: _h, depot_name, ...rest } = view(c, who) as any; return { ...rest, snapshot: withDepot(rest.snapshot, depot_name) }; }), counts, stores, depots,
                total: Object.entries(counts).reduce((a, [k, v]) => (k === 'change' ? a : a + v), 0),
                rights: who.rights ?? [],
            });
        } catch (e) {
            console.error('claims.adminList', e);
            return bad(res, 'Could not load claims', 500);
        }
    }

    /* ─── Everyone ─────────────────────────────────────────────────────── */

    /** One claim with its history counts, for whoever may see it. */
    static async detail(req: AuthRequest, res: Response) {
        try {
            const c = await loadClaim(req.params.id);
            const can = c && await access(req, c);
            if (!c || !can) return bad(res, 'Claim not found', 404);
            const who = whoOf(req);
            const [s]: any = await db.execute(
                'SELECT vd.store_name, vd.city, p.phone_number AS phone FROM vendor_details vd LEFT JOIN profiles p ON p.id = vd.user_id WHERE vd.id = ?', [c.store_id ?? '']);
            const out = view(c, who, can === 'view');
            const [[b]]: any = await db.execute(
                `SELECT ${BRAND_COLUMNS} FROM warranty_claims c LEFT JOIN vendor_details vd ON vd.id = c.store_id WHERE c.id = ?`, [c.id]);
            out.product_brand = b?.product_brand ?? null; out.store_brand = b?.store_brand ?? null; out.depot_brand = b?.depot_brand ?? null;
            if (who.actor !== 'customer') out.snapshot = withDepot(out.snapshot, b?.depot_name);
            out.store_name = s[0]?.store_name ?? null;
            out.store_city = s[0]?.city ?? null;
            out.store_phone = s[0]?.phone ?? null;
            if (who.actor !== 'customer') {
                out.counts = await claimCounts(c);
                out.registration = await registrationFor(c, who.actor);
                if (out.counts.on_warranty > 1 && out.registration) {
                    out.registration.checks.push({ tone: out.counts.approved_before ? 'warn' : 'info', text: `${out.counts.on_warranty - 1} earlier claim${out.counts.on_warranty > 2 ? 's' : ''} on this warranty · ${out.counts.approved_before} approved` });
                }
            } else {
                // The customer sees their own product as fitted, beside the claim; no checks.
                const r = await registrationFor(c, who.actor);
                out.registration = r && {
                    uid: r.uid, product_name: r.product_name, car: r.car, car_colour: r.car_colour, registration_number: r.registration_number,
                    warranty_type: r.warranty_type, fitted_on: r.fitted_on, cover_end: r.cover_end, fitted_store: r.fitted_store, fitted_city: r.fitted_city,
                    photos: r.photos, checks: [],
                };
            }
            return ok(res, { claim: out });
        } catch (e) {
            console.error('claims.detail', e);
            return bad(res, 'Could not load the claim', 500);
        }
    }

    /**
     * One photo of a claim, sent as a download: the claim's own photos, the
     * store's and the plant's, and its warranty's registration photos. Any
     * other address is refused, so this cannot be used to fetch something else.
     */
    static async file(req: AuthRequest, res: Response) {
        try {
            const c = await loadClaim(req.params.id);
            const can = c && await access(req, c);
            if (!c || !can) return bad(res, 'Claim not found', 404);
            const u = String(req.query.u ?? '');
            const reg = await registrationFor(c, whoOf(req).actor);
            const allowed = new Set<string>([
                ...(c.media ?? []), ...(c.bill?.photo ? [c.bill.photo] : []), ...(c.vehicle?.photo ? [c.vehicle.photo] : []), ...(c.verification?.photos ?? []), ...(c.fitted?.photos ?? []), ...(c.change_request?.photos ?? []),
                ...(reg?.photos ?? []).map((p: any) => p.url),
            ]);
            if (!u || !allowed.has(u)) return bad(res, 'File not found', 404);
            const name = path.basename(u.split('?')[0]) || 'photo.jpg';
            // Ours on this server's disk; anything else (older photos) is fetched and passed on.
            if (u.startsWith(`${APP_URL}/uploads/`)) {
                const p = path.resolve(urlToDiskPath(u));
                if (p.startsWith(path.resolve(UPLOADS_BASE_DIR) + path.sep) && fs.existsSync(p)) return res.download(p, name);
            }
            const r = await fetch(u);
            if (!r.ok) return bad(res, 'File not found', 404);
            res.setHeader('Content-Type', r.headers.get('content-type') ?? 'application/octet-stream');
            res.setHeader('Content-Disposition', `attachment; filename="${name.replace(/"/g, '')}"`);
            return res.send(Buffer.from(await r.arrayBuffer()));
        } catch (e) {
            console.error('claims.file', e);
            return bad(res, 'Could not get the file', 500);
        }
    }

    /** A step on a claim by the customer, the store or the plant. */
    static async act(req: AuthRequest, res: Response) {
        try {
            const c = await loadClaim(req.params.id);
            const can = c && await access(req, c);
            if (!c || !can) return bad(res, 'Claim not found', 404);
            if (can === 'view') return bad(res, 'You can only view this claim', 403);
            const who = whoOf(req);
            const action = String(req.body?.action ?? '') as ClaimAction;
            const input = { ...req.body, photos: filesOf(req, 'photos') };
            delete input.action;
            if (action === 'verify') {
                const m = readMaterial(input, c.product_type, await claimMaterials(), c.vehicle?.material);
                if ('error' in m) return bad(res, m.error);
                if (m.material) input.material = m.material; else delete input.material;
                const k = readComponent(input, c.product_type, await claimComponents(), c.vehicle);
                if ('error' in k) return bad(res, k.error);
                input.component = k.component ?? undefined; input.component_remarks = k.component_remarks ?? '';
                if (input.component === undefined) delete input.component;
                const pf = readPerforation(input, c.product_type, await claimPerforations(), c.vehicle?.perforation);
                if ('error' in pf) return bad(res, pf.error);
            }
            // The plant changes it in the list or on the claim; a change must still be from the list.
            if (action === 'edit' && input.material !== undefined) {
                const m = readMaterial(input, c.product_type, await claimMaterials(), c.vehicle?.material);
                if ('error' in m) return bad(res, m.error);
            }
            if (action === 'edit' && (input.component !== undefined || input.component_remarks !== undefined)) {
                const k = readComponent(input, c.product_type, await claimComponents(), c.vehicle);
                if ('error' in k) return bad(res, k.error);
            }
            if (['edit', 'verify', 'change', 'resend'].includes(action) && input.perforation !== undefined) {
                const pf = readPerforation(input, c.product_type, await claimPerforations(), c.vehicle?.perforation);
                if ('error' in pf) return bad(res, pf.error);
            }
            const r = applyClaimAction({ ...c, trail: c.trail ?? [] }, action, who, input);
            if ('error' in r) return bad(res, r.error);
            const next: any = r.claim;
            const vehiclePhoto = filesOf(req, 'vehicle_photo').find(isPhoto);
            if (vehiclePhoto && ['verify', 'change', 'resend'].includes(action)) {
                next.vehicle = { ...(next.vehicle ?? {}), photo: vehiclePhoto };
                r.changes.push('Vehicle photo added');
            }

            const history: HistoryEntry[] = [...(c.history ?? [])];
            if (action === 'undo') {
                for (let i = history.length - 1; i >= 0; i--) {
                    const h = history[i];
                    if (!h.undone && !['undo', 'raised'].includes(h.action)) { history[i] = { ...h, undone: true }; break; }
                }
            }
            const note = action === 'verify' ? next.verification?.remarks
                : action === 'redecide' ? [req.body?.change_reason, req.body?.note].map(x => String(x ?? '').trim()).filter(Boolean).join(' · ').slice(0, 1000) || null
                    : String(req.body?.note ?? '').trim().slice(0, 1000) || null;
            history.push(entry(req, { action, status: next.status, text: stepText(action, next), note, changes: r.changes.length ? r.changes : undefined }));
            next.history = history;
            await save(next);

            if (who.actor === 'admin') {
                await ActivityLogService.log({
                    adminId: req.user!.id, adminName: (req.user as any)?.name, adminEmail: (req.user as any)?.email,
                    actionType: 'WARRANTY_CLAIM_ACTION', targetType: 'warranty_claim', targetId: String(c.id), targetName: c.claim_no,
                    details: { action, status: next.status, note, changes: r.changes },
                } as any);
            }

            const t = stepText(action, next) + (note && !['verify', 'edit', 'undo'].includes(action) ? ` · ${note.slice(0, 160)}` : '');
            switch (action) {
                case 'verify': await tell(next, `${t}: ${problemLabel(next)}. Waiting for a decision.`, { plant: true }); break;
                case 'ask_more': await tell(next, t, { store: true }); break;
                case 'hold': case 'reject': case 'plan': case 'ready': case 'dispatch': await tell(next, t, { store: true, customer: true }); break;
                case 'approve':
                    if (next.status === 'consent') {
                        await tell(next, `${t}. Please agree to the charge so the plant can go ahead.`, { customer: true });
                        await tell(next, `${t}. Get the customer's agreement to the charge.`, { store: true });
                    } else await tell(next, t, { store: true, customer: true });
                    break;
                case 'consent': case 'decline': await tell(next, t, { plant: true, store: who.actor === 'customer', customer: who.actor !== 'customer' }); break;
                case 'fitted':
                    await tell(next, `${t}. Your claim is closed.`, { customer: true });
                    if (who.actor !== 'admin') await tell(next, `${t}: claim closed.`, { plant: true });
                    break;
                case 'dispatch_info':
                    // The moment it becomes dispatched, the store and the customer hear of it.
                    if (next.status === 'dispatched' && c.status !== 'dispatched') await tell(next, t, { store: true, customer: true });
                    break;
                case 'redecide':
                    await tell(next, t, { store: true, customer: next.status !== 'verify' });
                    if (next.status === 'consent') await tell(next, 'Please agree to the charge so the plant can go ahead.', { customer: true });
                    break;
                case 'edit':
                    await tell(next, `Claim details updated: ${r.changes.join('; ').slice(0, 200)}`, { store: true });
                    // A decision changed to chargeable waits for the customer's answer again.
                    if (next.status === 'consent' && c.status !== 'consent') await tell(next, 'This claim is now chargeable. Please agree to the charge so the plant can go ahead.', { customer: true });
                    break;
                case 'undo': await tell(next, t, { store: true }); break;
                case 'change': case 'resend':
                    // A customer's change goes to the store first; the store's to the plant.
                    if (who.actor === 'customer') await tell(next, `${t}: ${r.changes.join('; ').slice(0, 200)}`, { store: true });
                    else await tell(next, `${t}: ${r.changes.join('; ').slice(0, 200)}`, { plant: true, customer: action === 'resend' });
                    break;
                case 'ask_change': await tell(next, `${t}: ${r.changes.join('; ').slice(0, 200)}`, { plant: true }); break;
                case 'change_ok': case 'change_no': await tell(next, t, { store: true, customer: true }); break;
            }
            return ok(res, { claim: view(next, who) });
        } catch (e) {
            console.error('claims.act', e);
            return bad(res, 'Could not save the step', 500);
        }
    }

    /** The lists the screens choose from, and what this person may do. */
    static async meta(req: AuthRequest, res: Response) {
        const vehicles = await claimVehicles();
        return ok(res, {
            problems: PROBLEMS, reasons: REJECT_REASONS, hold_reasons: HOLD_REASONS, statuses: STATUS_TEXT,
            rights: whoOf(req).rights ?? [], old_part: OLD_PART_ENABLED,
            models: modelList(whoOf(req).actor === 'customer'),
            // The plant's own vehicle names. The customer gets them too, but with no Maruti Suzuki models (compliance): they pick that make and type the model.
            plant_vehicles: whoOf(req).actor !== 'customer' ? vehicles : { ...vehicles, 'Maruti Suzuki': [] },
        });
    }
}
