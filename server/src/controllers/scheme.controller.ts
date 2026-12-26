import { Request, Response } from 'express';
import { v4 as uuidv4 } from 'uuid';
import db from '../config/database.js';
import { NotificationService } from '../services/notification.service.js';
import { ActivityLogService } from '../services/activity-log.service.js';
import {
    schemeProblems, schemeState, canSubmit, isEligible, entryProblems, entryScore, standings,
    windowSpan, openWindow, nextWindow, istNow, linesScore, monthlyPoints, istMonth, planImport, sellThrough, productForWarranty, invoiceKey, billClash, type BillInScheme, invoicesScore,
    type SchemeField, type ScoreRule, type RewardRule, type Eligibility, type SchemeStatus, type EntryFile,
    type SchemeWindow, type EntryLine, type Club, type ImportRow, type InvoiceIn,
} from '../services/schemeRules.js';
import { correctEntry, type EntryEdit } from '../services/schemeCorrection.js';
import { THAILAND, BUY_MORE_ONLY, offerDateProblem, readThailandSets, thailandQualifications, amazeFor, COVERS_PER_QUALIFICATION, thailandStanding, thailandClaimProblem, thailandApprovalProblem, type ThailandClaim, type ThailandSets, type Track } from '../services/thailandScheme.js';
import { buySold, foc, mergeSold, oldSplit, sellSold, thailandSold, valueSplit } from '../services/programReport.js';
import { lineOfScheme } from '../services/distributorLines.js';
import { storesSupplying } from '../services/distributorScope.js';
import {
    readSettings, settingsProblems, stepProblems, readSteps, periodsOf, targetResult, planTargetImport,
    stepsFor, growthTarget, windowPeriods, basisRange, averagePerMonth, pointsByProduct, roundPoints, tierOf,
    type TargetStep, type TargetImportRow, type TargetChange, type StoreTerms, type Period, type AverageBasis,
} from '../services/schemeTargets.js';
import { addSets, earned, eligibility, groupOf, inAudience, invoiceProblems, isOffer, isSellMore, noSets, offerCount, readPick, pickTotal, pickSize, pickProblem, pickLimits, setsForPick, type Pick, optionAllowed, optionOf, readAudience, readSets, redeemProblem, SELL_MORE_PROGRAM, seriesInMonth, setsForOffer, setsTotal, subtractSets, tierIdForMonth, approvalProblem, overused, worthOf, rewardSlab, setsForPoints, type AssignedOption, type Sets, type WarrantyRow } from '../services/sellMoreEarnMore.js';

/**
 * Offers & Schemes. The admin builds and runs schemes; franchises join them
 * and submit entries; the admin approves entries, and the score is what was
 * approved. The rules are in services/schemeRules.ts.
 */


const json = <T>(v: unknown, fallback: T): T => {
    if (v === null || v === undefined) return fallback;
    if (typeof v === 'string') { try { return JSON.parse(v) as T; } catch { return fallback; } }
    return v as T;
};
const day = (v: unknown): string | null => {
    if (!v) return null;
    if (v instanceof Date) return new Date(v.getTime() + 5.5 * 3600_000).toISOString().slice(0, 10);
    return String(v).slice(0, 10);
};

/** A scheme row with its JSON read, its windows, and where it stands now. */
function readScheme(r: any) {
    const starts_on = day(r.starts_on)!;
    const ends_on = day(r.ends_on)!;
    /* A scheme saved before windows existed runs its whole days. */
    const saved = json<SchemeWindow[]>(r.windows, []);
    const windows = saved.length ? saved : [{ start: `${starts_on}T00:00`, end: `${ends_on}T23:59` }];
    const now = istNow();
    return {
        id: r.id as string,
        title: (isSellMore(r.id) ? SELL_MORE_PROGRAM : r.title) as string,
        category: r.category as string,
        summary: r.summary as string | null,
        banner_url: r.banner_url as string | null,
        instructions: r.instructions as string | null,
        terms: r.terms as string | null,
        starts_on, ends_on,
        windows,
        open_window: r.status === 'published' ? openWindow(windows, now) : null,
        next_window: r.status === 'published' ? nextWindow(windows, now) : null,
        eligibility: json<Eligibility>(r.eligibility, { mode: 'all' }),
        fields: json<SchemeField[]>(r.fields, []),
        entries_per_store: (r.entries_per_store || 'many') as 'one' | 'many',
        score_rule: json<ScoreRule>(r.score_rule, { mode: 'none' }),
        rewards: json<RewardRule>(r.rewards, { mode: 'none' }),
        leaderboard: json<{ show: boolean; names: boolean }>(r.leaderboard, { show: true, names: false }),
        clubs: json<Club[]>(r.clubs, []),
        contact: json<{ name: string; role: string; phone: string; email: string } | null>(r.contact, null),
        settings: readSettings(r.settings),
        status: r.status as SchemeStatus,
        state: schemeState(r.status, windows, now),
        published_at: r.published_at,
        created_at: r.created_at,
        updated_at: r.updated_at,
    };
}
type Scheme = ReturnType<typeof readScheme>;

/** What the admin sent, shaped for the rules and the database. */
function schemeFromBody(b: any) {
    const fields: SchemeField[] = (Array.isArray(b.fields) ? b.fields : []).map((f: any) => ({
        id: String(f.id ?? '').trim(),
        label: String(f.label ?? '').trim().slice(0, 120),
        type: f.type,
        required: Boolean(f.required),
        ...(f.type === 'select' ? { options: (f.options ?? []).map((o: any) => String(o).trim()).filter(Boolean).slice(0, 50) } : {}),
        ...(f.type === 'file' ? {
            formats: (f.formats ?? []).map(String),
            max_files: Math.min(Math.max(Number(f.max_files) || 1, 1), 10),
            max_mb: Math.min(Math.max(Number(f.max_mb) || 10, 1), 50),
        } : {}),
    }));
    return {
        title: String(b.title ?? '').trim().slice(0, 160),
        category: String(b.category ?? ''),
        summary: String(b.summary ?? '').trim().slice(0, 500) || null,
        banner_url: String(b.banner_url ?? '').trim().slice(0, 500) || null,
        instructions: String(b.instructions ?? '').trim().slice(0, 20000) || null,
        terms: String(b.terms ?? '').trim().slice(0, 20000) || null,
        windows: (Array.isArray(b.windows) ? b.windows : []).slice(0, 60).map((w: any) => ({
            start: String(w?.start ?? '').slice(0, 16),
            end: String(w?.end ?? '').slice(0, 16),
        })) as SchemeWindow[],
        eligibility: {
            mode: ['all', 'states', 'stores'].includes(b.eligibility?.mode) ? b.eligibility.mode : 'all',
            states: (b.eligibility?.states ?? []).map(String),
            store_ids: (b.eligibility?.store_ids ?? []).map(String),
            brand: ['AF', 'AC', 'AFAC'].includes(b.eligibility?.brand) ? b.eligibility.brand : null,
        } as Eligibility,
        fields,
        entries_per_store: b.entries_per_store === 'one' ? 'one' : 'many',
        score: (b.score_rule?.mode === 'products'
            ? {
                mode: 'products',
                products: (Array.isArray(b.score_rule.products) ? b.score_rule.products : []).slice(0, 200).map((p: any) => ({
                    id: String(p?.id ?? '').trim().slice(0, 40) || `m_${uuidv4().slice(0, 8)}`,
                    name: String(p?.name ?? '').trim().slice(0, 120),
                    points: Number(p?.points),
                })),
            }
            : (b.score_rule ?? { mode: 'none' })) as ScoreRule,
        rewards: (b.rewards ?? { mode: 'none' }) as RewardRule,
        leaderboard: { show: b.leaderboard?.show !== false, names: Boolean(b.leaderboard?.names) },
        clubs: (Array.isArray(b.clubs) ? b.clubs : []).slice(0, 20).map((c: any) => ({
            id: String(c?.id ?? '').trim().slice(0, 40) || `k_${uuidv4().slice(0, 8)}`,
            name: String(c?.name ?? '').trim().slice(0, 40),
            min: Number(c?.min),
            icon: String(c?.icon ?? 'award').replace(/[^a-z0-9-]/gi, '').slice(0, 30) || 'award',
            color: String(c?.color ?? 'slate').replace(/[^a-z0-9-]/gi, '').slice(0, 20) || 'slate',
            reward: String(c?.reward ?? '').trim().slice(0, 160),
        })) as Club[],
        contact: (() => {
            const c = b.contact ?? {};
            const out = {
                name: String(c.name ?? '').trim().slice(0, 80), role: String(c.role ?? '').trim().slice(0, 80),
                phone: String(c.phone ?? '').trim().slice(0, 30), email: String(c.email ?? '').trim().slice(0, 120),
            };
            return out.name || out.phone || out.email ? out : null;
        })(),
        settings: readSettings(b.settings),
    };
}

/** Every approved score plus adjustments, per store, for one scheme. */
async function schemeStandings(scheme: Scheme) {
    const [rows]: any = await db.execute(
        `SELECT store_id, SUM(score) AS score, SUM(approved) AS approved FROM (
             SELECT store_id, score, 1 AS approved FROM scheme_entries WHERE scheme_id = ? AND status = 'approved'
             UNION ALL
             SELECT store_id, points AS score, 0 AS approved FROM scheme_adjustments WHERE scheme_id = ?
         ) t GROUP BY store_id`,
        [scheme.id, scheme.id]
    );
    return standings(
        rows.map((r: any) => ({ store_id: String(r.store_id), score: Number(r.score) || 0, approved: Number(r.approved) || 0 })),
        scheme.rewards,
        scheme.clubs,
    );
}

async function storesById(ids: string[]) {
    const map = new Map<string, { name: string; city: string | null; state: string | null; user_id: string }>();
    if (!ids.length) return map;
    const [rows]: any = await db.execute(
        `SELECT id, store_name, city, state, user_id FROM vendor_details WHERE id IN (${ids.map(() => '?').join(',')})`,
        ids
    );
    for (const r of rows) map.set(String(r.id), { name: r.store_name, city: r.city, state: r.state, user_id: r.user_id });
    return map;
}

/**
 * The distributors a store can say it bought from: those mapped to it on the
 * Sourcing Map, or — when it has none — every active distributor in its state.
 */
async function distributorChoices(store: { user_id: string; state: string | null }) {
    const [mapped]: any = await db.execute(
        `SELECT d.id, d.name, d.city FROM franchise_distributors fd JOIN distributors d ON d.id = fd.distributor_id
          WHERE fd.franchise_user_id = ? ORDER BY d.name`, [store.user_id]
    );
    if (mapped.length) return mapped.map((d: any) => ({ id: String(d.id), name: d.name, city: d.city }));
    const [all]: any = await db.execute(
        `SELECT d.id, d.name, d.city, d.state FROM distributors d JOIN vendor_details vd ON vd.user_id = d.profile_id
          WHERE vd.is_distributor = TRUE ORDER BY d.name`
    );
    const mine = String(store.state ?? '').trim().toLowerCase();
    return all.filter((d: any) => String(d.state ?? '').trim().toLowerCase() === mine).map((d: any) => ({ id: String(d.id), name: d.name, city: d.city }));
}

/**
 * In-app reminders: the day before a window opens, every store the scheme is
 * for is told the date. Run hourly; each window is reminded once
 * (scheme_reminders). Skipped on a local run against the live database.
 */
export async function runSchemeReminders(): Promise<number> {
    if (process.env.DISABLE_SCHEDULERS === '1') return 0;
    const now = istNow();
    const tomorrow = istNow(Date.now() + 24 * 3600_000);
    const [rows]: any = await db.execute("SELECT * FROM schemes WHERE status = 'published' AND deleted_at IS NULL");
    let sent = 0;
    for (const r of rows) {
        const s = readScheme(r);
        if (s.settings.run === 'targets') continue;
        const due = s.windows.filter(w => w.start > now && w.start <= tomorrow);
        for (const w of due) {
            const [claim]: any = await db.execute('INSERT IGNORE INTO scheme_reminders (scheme_id, window_start) VALUES (?, ?)', [s.id, w.start]);
            if (!claim.affectedRows) continue;               // already reminded
            const [stores]: any = await db.execute(
                `SELECT vd.id, vd.state, vd.allowed_brands, vd.user_id FROM vendor_details vd
                   JOIN vendor_verification vv ON vv.user_id = vd.user_id AND vv.is_verified = 1
                  WHERE vd.is_franchise = 1`
            );
            let n = 0;
            const when = w.start.replace('T', ' ');
            for (const st of stores) {
                if (!isEligible(s.eligibility, { id: String(st.id), state: st.state, allowed_brands: st.allowed_brands })) continue;
                await NotificationService.notify(st.user_id, {
                    title: `Tomorrow: ${s.title}`,
                    message: `Entries open ${when} — have your invoices ready.`,
                    type: 'scheme', metadata: { scheme_id: s.id, window: w.start },
                });
                n++;
            }
            await db.execute('UPDATE scheme_reminders SET stores = ? WHERE scheme_id = ? AND window_start = ?', [n, s.id, w.start]);
            sent += n;
        }
    }
    if (sent) console.log(`[Schemes] reminders sent: ${sent}`);
    return sent;
}

/** The signed-in franchise's store, or null. */
async function myStore(req: Request) {
    const userId = (req as any).user?.id;
    if (!userId) return null;
    const [[s]]: any = await db.execute(
        'SELECT id, store_name, state, allowed_brands, user_id, is_franchise FROM vendor_details WHERE user_id = ? LIMIT 1',
        [userId]
    );
    return s ? { id: String(s.id), name: s.store_name, state: s.state, allowed_brands: s.allowed_brands, user_id: s.user_id, is_franchise: Boolean(s.is_franchise) } : null;
}

async function loadScheme(id: string): Promise<Scheme | null> {
    const [[r]]: any = await db.execute('SELECT * FROM schemes WHERE id = ? AND deleted_at IS NULL', [id]);
    return r ? readScheme(r) : null;
}

const dayOf = (d: unknown) => new Date(new Date(d as any).getTime() + 5.5 * 3600_000).toISOString().slice(0, 10);

/**
 * The files of an upload, by field, each with its fingerprint. A file sent
 * twice in the same upload is kept once.
 */
function uploadedFiles(req: Request) {
    const files: Record<string, EntryFile[]> = {};
    const seen = new Set<string>();
    for (const f of ((req as any).files ?? []) as any[]) {
        if (f.sha256 && seen.has(f.sha256)) continue;
        if (f.sha256) seen.add(f.sha256);
        (files[f.fieldname] ??= []).push({
            name: String(f.originalname).slice(0, 120),
            url: f.path,
            size: Number(f.size) || 0,
            ext: String(f.originalname).split('.').pop()?.toLowerCase() ?? '',
            ...(f.sha256 ? { sha256: f.sha256 } : {}),
        });
    }
    return files;
}

/**
 * Whether a store already sent one of these files, or already has this
 * invoice number approved, on the scheme — so one invoice counts once, however
 * many entries a store sends in a day. Rejected entries do not count: a store
 * may send a rejected invoice again. Returns what to tell the sender, or null.
 */
async function alreadyCounted(schemeId: string, storeId: string, opts: { files?: Record<string, EntryFile[]>; invoiceNos?: string[]; except?: string }) {
    const hashes = new Set(Object.values(opts.files ?? {}).flat().map(f => f.sha256).filter(Boolean) as string[]);
    const wanted = new Map((opts.invoiceNos ?? []).map(n => [invoiceKey(n), String(n).trim()] as const).filter(([k]) => k));
    if (!hashes.size && !wanted.size) return null;
    const [rows]: any = await db.execute(
        "SELECT id, files, invoice_no, invoices, status, created_at FROM scheme_entries WHERE scheme_id = ? AND store_id = ? AND status <> 'rejected'",
        [schemeId, storeId]
    );
    for (const r of rows) {
        if (r.id === opts.except) continue;
        const same = Object.values(json<Record<string, EntryFile[]>>(r.files, {})).flat().find(f => f.sha256 && hashes.has(f.sha256));
        if (same) return `"${same.name}" was already sent on ${dayOf(r.created_at)} — the same invoice counts once`;
        if (r.status !== 'approved' || !wanted.size) continue;
        /* An entry read invoice by invoice has every number; an older one has one in invoice_no. */
        const theirs = json<{ invoice_no: string }[]>(r.invoices, []).map(i => i.invoice_no);
        for (const no of theirs.length ? theirs : [r.invoice_no]) {
            const hit = wanted.get(invoiceKey(no));
            if (hit) return `Invoice ${hit} is already approved for this store (entry of ${dayOf(r.created_at)})`;
        }
    }
    return null;
}

/**
 * Why a bill can't go in this scheme because the store has it in another one, or
 * null. Buy More and Thailand share `scheme_buy_invoices`, which already takes a
 * bill once; `from` 'buy' skips that table and looks only at the entry schemes.
 */
async function inAnotherScheme(from: 'buy' | string, storeId: string, numbers: unknown[], files: EntryFile[]): Promise<string | null> {
    const bills: BillInScheme[] = [];
    const [entries]: any = await db.execute(
        `SELECT e.files, e.invoice_no, e.invoices, s.title FROM scheme_entries e JOIN schemes s ON s.id = e.scheme_id
          WHERE e.store_id = ? AND e.scheme_id <> ? AND e.status <> 'rejected' AND s.deleted_at IS NULL`, [storeId, from]);
    for (const e of entries) {
        bills.push({
            scheme: e.title, numbers: [e.invoice_no, ...json<{ invoice_no: string }[]>(e.invoices, []).map(i => i.invoice_no)],
            hashes: Object.values(json<Record<string, EntryFile[]>>(e.files, {})).flat().map(f => f.sha256),
        });
    }
    if (from !== 'buy') {
        const [buy]: any = await db.execute("SELECT invoice_no, files, track FROM scheme_buy_invoices WHERE store_id = ? AND status <> 'rejected'", [storeId]);
        for (const b of buy) bills.push({ scheme: b.track === THAILAND.track ? 'the Thailand scheme' : 'Buy More Get More', numbers: [b.invoice_no], hashes: json<EntryFile[]>(b.files, []).map(f => f.sha256) });
    }
    return billClash(bills, numbers, files.map(f => f.sha256));
}

const log = (req: Request, actionType: string, scheme: { id: string; title: string }, details: Record<string, unknown> = {}) => {
    const admin = (req as any).user;
    ActivityLogService.log({
        adminId: admin?.id, adminName: admin?.name, adminEmail: admin?.email,
        actionType, targetType: 'SCHEME', targetId: scheme.id, targetName: scheme.title,
        details, ipAddress: req.ip || req.socket?.remoteAddress,
    }).catch(err => console.error('[Schemes] activity log failed:', err?.message));
};

/** Tell every eligible store a scheme is live. Skipped on a local run against the live database. */
async function announce(scheme: Scheme) {
    if (process.env.DISABLE_SCHEDULERS === '1') {
        console.log(`[Schemes] "${scheme.title}" published locally — store notifications skipped (DISABLE_SCHEDULERS=1)`);
        return 0;
    }
    const [rows]: any = await db.execute(
        `SELECT vd.id, vd.state, vd.allowed_brands, vd.user_id
           FROM vendor_details vd
           JOIN vendor_verification vv ON vv.user_id = vd.user_id AND vv.is_verified = 1
          WHERE vd.is_franchise = 1`
    );
    let sent = 0;
    for (const r of rows) {
        if (!isEligible(scheme.eligibility, { id: String(r.id), state: r.state, allowed_brands: r.allowed_brands })) continue;
        await NotificationService.notify(r.user_id, {
            title: `New scheme: ${scheme.title}`,
            message: scheme.summary || `Runs ${scheme.starts_on} to ${scheme.ends_on}. Open Offers & Schemes to join.`,
            type: 'scheme',
            metadata: { scheme_id: scheme.id },
        });
        sent++;
    }
    return sent;
}

/* ─── Schemes run by targets ──────────────────────────────────────────────── */

interface TargetHistory { at: string; by: string | null; field: 'target' | 'achieved' | 'paid'; from: number | string | null; to: number | string | null; reason: string | null }
const dec = (v: unknown) => (v === null || v === undefined ? null : Number(v));

/** The warranty date a scheme counts by: registration (IST via the pool's session) or the purchase date on it. */
const dateCol = (scheme: Scheme) => (scheme.settings.date_by === 'purchase' ? 'purchase_date' : 'created_at');

type DayCount = { approved: number; pending: number; rejected: number };

/** A warranty's product name, as the forms save it (seat covers: productName; others: product). */
const PRODUCT_NAME = `LOWER(TRIM(COALESCE(JSON_UNQUOTE(JSON_EXTRACT(product_details, '$.productName')), JSON_UNQUOTE(JSON_EXTRACT(product_details, '$.product')), '')))`;

/**
 * Warranties by store and day ("YYYY-MM-DD"): approved, waiting and rejected.
 * On a scheme counted in points, each warranty adds its series' points
 * instead of 1 (the store type's multiplier comes later). `null` means every
 * store (for the list of franchises to add).
 */
async function warrantyDaily(storeIds: string[] | null, scheme: Scheme) {
    const col = dateCol(scheme);
    const out = new Map<string, Record<string, DayCount>>();
    if (storeIds && !storeIds.length) return out;
    if (scheme.settings.measure === 'points') {
        const worth = pointsByProduct(scheme.settings.points);
        const [rows]: any = await db.execute(
            `SELECT vendor_details_id AS store_id, DATE_FORMAT(${col}, '%Y-%m-%d') AS d, ${PRODUCT_NAME} AS pn,
                    SUM(status = 'validated') AS approved, SUM(status = 'rejected') AS rejected,
                    SUM(status NOT IN ('validated', 'rejected')) AS pending
               FROM warranty_registrations
              WHERE vendor_details_id IS NOT NULL ${storeIds ? `AND vendor_details_id IN (${storeIds.map(() => '?').join(',')})` : ''}
              GROUP BY vendor_details_id, d, pn`,
            storeIds ?? []
        );
        for (const r of rows) {
            const pts = worth.get(String(r.pn ?? '')) ?? 0;
            if (!pts) continue;
            const m = out.get(String(r.store_id)) ?? {};
            const c = m[r.d] ?? { approved: 0, pending: 0, rejected: 0 };
            c.approved = roundPoints(c.approved + pts * (Number(r.approved) || 0));
            c.pending = roundPoints(c.pending + pts * (Number(r.pending) || 0));
            c.rejected = roundPoints(c.rejected + pts * (Number(r.rejected) || 0));
            m[r.d] = c;
            out.set(String(r.store_id), m);
        }
        return out;
    }
    const [rows]: any = await db.execute(
        `SELECT vendor_details_id AS store_id, DATE_FORMAT(${col}, '%Y-%m-%d') AS d,
                SUM(status = 'validated') AS approved, SUM(status = 'rejected') AS rejected,
                SUM(status NOT IN ('validated', 'rejected')) AS pending
           FROM warranty_registrations
          WHERE vendor_details_id IS NOT NULL ${storeIds ? `AND vendor_details_id IN (${storeIds.map(() => '?').join(',')})` : ''}
          GROUP BY vendor_details_id, d`,
        storeIds ?? []
    );
    for (const r of rows) {
        const m = out.get(String(r.store_id)) ?? {};
        m[r.d] = { approved: Number(r.approved) || 0, pending: Number(r.pending) || 0, rejected: Number(r.rejected) || 0 };
        out.set(String(r.store_id), m);
    }
    return out;
}

/** What one day adds to a count: approved only, or waiting ones too. */
const countOf = (scheme: Scheme, c: DayCount) => c.approved + (scheme.settings.count === 'registered' ? c.pending : 0);

/** A scheme's periods: its windows on a target scheme counted from warranties, else months/quarters/whole. */
function periodsFor(scheme: Scheme): (Period & { from?: string; to?: string })[] {
    return scheme.settings.period === 'window' ? windowPeriods(scheme.windows) : periodsOf(scheme.starts_on, scheme.ends_on, scheme.settings.period);
}
const inPeriod = (p: Period & { from?: string; to?: string }, d: string) => (p.from && p.to ? d >= p.from && d <= p.to : p.months.includes(d.slice(0, 7)));

/** The basis an admin sent: overall, the last 3 or 6 months, or a range of days. */
function readBasis(raw: any): AverageBasis {
    const mode = ['overall', 'm3', 'm6', 'custom'].includes(raw?.mode) ? raw.mode : 'm3';
    const ok = (v: unknown) => (typeof v === 'string' && /^\d{4}-\d{2}-\d{2}$/.test(v) ? v : undefined);
    return mode === 'custom' ? { mode, from: ok(raw?.from), to: ok(raw?.to) } : { mode };
}

/** A store's average a month on one basis, from its days. */
function averageFor(scheme: Scheme, daily: Record<string, DayCount>, basis: AverageBasis) {
    const counts = Object.fromEntries(Object.entries(daily).map(([d, c]) => [d, countOf(scheme, c)]));
    const first = Object.keys(daily).sort()[0] ?? null;
    return averagePerMonth(counts, basisRange(basis, istNow().slice(0, 10), first));
}

/** A store's warranties: the last 12 months by status, and its average on every basis the admin can look at. */
function warrantyStats(scheme: Scheme, daily: Record<string, DayCount> = {}, custom: AverageBasis | null = null) {
    const now = istNow().slice(0, 7);
    let [y, m] = now.split('-').map(Number);
    const months: string[] = [];
    for (let i = 0; i < 12; i++) { months.unshift(`${y}-${String(m).padStart(2, '0')}`); m--; if (m < 1) { m = 12; y--; } }
    const byMonth = new Map<string, DayCount>();
    for (const [d, c] of Object.entries(daily)) {
        const k = d.slice(0, 7);
        const t = byMonth.get(k) ?? { approved: 0, pending: 0, rejected: 0 };
        t.approved += c.approved; t.pending += c.pending; t.rejected += c.rejected;
        byMonth.set(k, t);
    }
    return {
        months: months.map(k => ({ month: k, ...(byMonth.get(k) ?? { approved: 0, pending: 0, rejected: 0 }) })),
        averages: {
            overall: averageFor(scheme, daily, { mode: 'overall' }),
            m3: averageFor(scheme, daily, { mode: 'm3' }),
            m6: averageFor(scheme, daily, { mode: 'm6' }),
            custom: custom ? averageFor(scheme, daily, custom) : null,
        },
        first_day: Object.keys(daily).sort()[0] ?? null,
        /* As the scheme counts (approved, or all registered): the last full month, and the best of the 12. */
        last_month: (() => { const c = byMonth.get(months[months.length - 2]); return c ? countOf(scheme, c) : 0; })(),
        best_month: Math.max(0, ...months.map(k => { const c = byMonth.get(k); return c ? countOf(scheme, c) : 0; })),
    };
}

/** Targets a growth makes for every period, from the average the admin chose. */
function growthTargets(periods: Period[], average: number, growthPct: number) {
    return Object.fromEntries(periods.map(p => [p.key, growthTarget(average, growthPct, p.months.length)]));
}

/** Every franchise on a target scheme, its own terms, and its figures per period with the result. */
async function schemeTargets(scheme: Scheme, custom: AverageBasis | null = null) {
    const periods = periodsFor(scheme);
    const [members]: any = await db.execute('SELECT store_id, joined_at, terms FROM scheme_participants WHERE scheme_id = ? ORDER BY joined_at', [scheme.id]);
    const [rows]: any = await db.execute('SELECT * FROM scheme_targets WHERE scheme_id = ?', [scheme.id]);
    const ids = members.map((m: any) => String(m.store_id));
    const stores = await storesById(ids);
    const fromWarranties = scheme.settings.source === 'warranties';
    const inPoints = scheme.settings.measure === 'points';
    const daily = fromWarranties ? await warrantyDaily(ids, scheme) : new Map<string, Record<string, DayCount>>();
    const registered = scheme.settings.count === 'registered';
    const byStore = new Map<string, any[]>();
    for (const r of rows) byStore.set(String(r.store_id), [...(byStore.get(String(r.store_id)) ?? []), r]);
    return {
        periods,
        stores: members.map((m: any) => {
            const id = String(m.store_id);
            const terms = json<StoreTerms>(m.terms, {});
            const { steps, benefit } = stepsFor(terms, scheme.settings);
            const days = daily.get(id) ?? {};
            /* In points, the store's type multiplies everything it earns. */
            const tier = inPoints ? tierOf(scheme.settings.points, terms.tier) : null;
            const times = tier?.times ?? 1;
            const saved = new Map((byStore.get(id) ?? []).map((r: any) => [r.period, r]));
            const figures: Record<string, unknown> = {};
            for (const p of periods) {
                const r: any = saved.get(p.key);
                if (!r && !fromWarranties) continue;
                /* With warranties, achieved is counted live: those dated in the period (a window's days). */
                let approved = 0, pending = 0;
                for (const [d, c] of Object.entries(days)) if (inPeriod(p, d)) { approved += c.approved; pending += c.pending; }
                /* A points target typed once holds for every period, those added later too. */
                const target = dec(r?.target) ?? (inPoints ? terms.target ?? null : null);
                const achieved = fromWarranties ? roundPoints((approved + (registered ? pending : 0)) * times) : dec(r?.achieved);
                figures[p.key] = {
                    target, achieved, pending: fromWarranties && !registered ? roundPoints(pending * times) : null,
                    paid_at: r?.paid_at ?? null, updated_at: r?.updated_at ?? null,
                    history: json<TargetHistory[]>(r?.history, []),
                    result: targetResult(target, achieved, steps, benefit),
                };
            }
            return {
                store_id: id, store_name: stores.get(id)?.name ?? 'Store (removed)',
                city: stores.get(id)?.city ?? null, state: stores.get(id)?.state ?? null,
                own_steps: terms.steps?.length ? terms.steps : null, note: terms.note ?? null,
                growth_pct: terms.growth_pct ?? null, reward: terms.reward ?? null,
                basis: terms.basis ?? null, basis_average: terms.average ?? null,
                tier: tier?.id ?? null, times, target_points: terms.target ?? null,
                stats: fromWarranties ? warrantyStats(scheme, days, custom) : null,
                joined_at: m.joined_at, figures,
            };
        }),
    };
}

/** The period today falls in, else the last one started, else the first. */
function currentPeriod(scheme: Scheme, periods: (Period & { from?: string; to?: string })[]) {
    if (!periods.length) return null;
    if (periods.length === 1) return periods[0].key;
    const today = istNow().slice(0, 10);
    const hit = [...periods].reverse().find(p => (p.from ? p.from <= today : (p.key.startsWith('Q') ? p.key.slice(1) : p.key) <= today.slice(0, 7)));
    return (hit ?? periods[0]).key;
}

/**
 * A store's points: what each series is worth to it (its type's multiplier
 * included), and for every period how many of each it registered and the
 * points they made.
 */
async function storePoints(scheme: Scheme, storeId: string, periods: (Period & { from?: string; to?: string })[], times: number, tierId: string | undefined) {
    const rule = scheme.settings.points;
    const seriesOf = new Map<string, string>();
    for (const x of rule.series) for (const prod of x.products) if (!seriesOf.has(prod.toLowerCase())) seriesOf.set(prod.toLowerCase(), x.id);
    const [rows]: any = await db.execute(
        `SELECT DATE_FORMAT(${dateCol(scheme)}, '%Y-%m-%d') AS d, ${PRODUCT_NAME} AS pn,
                SUM(status = 'validated') AS approved, SUM(status NOT IN ('validated', 'rejected')) AS pending
           FROM warranty_registrations WHERE vendor_details_id = ? GROUP BY d, pn`,
        [storeId]
    );
    const registered = scheme.settings.count === 'registered';
    const breakdown: Record<string, { name: string; count: number; points: number }[]> = {};
    for (const p of periods) {
        const n = new Map<string, number>();
        for (const r of rows) {
            const sid = seriesOf.get(String(r.pn ?? ''));
            if (!sid || !r.d || !inPeriod(p, r.d)) continue;
            n.set(sid, (n.get(sid) ?? 0) + (Number(r.approved) || 0) + (registered ? Number(r.pending) || 0 : 0));
        }
        breakdown[p.key] = rule.series.map(x => ({ name: x.name, count: n.get(x.id) ?? 0, points: roundPoints((n.get(x.id) ?? 0) * x.points * times) }));
    }
    return {
        tier: tierOf(rule, tierId)?.name ?? null, times,
        series: rule.series.map(x => ({ name: x.name, points: roundPoints(x.points * times) })),
        breakdown,
    };
}

/** One store's own targets on a target scheme, showing only what the scheme lets it see. */
async function storeTargets(scheme: Scheme, storeId: string) {
    const all = await schemeTargets(scheme);
    const me = all.stores.find((x: any) => x.store_id === storeId);
    const show = scheme.settings.show;
    const { steps, benefit } = stepsFor({ steps: me?.own_steps ?? undefined, reward: me?.reward ?? undefined }, scheme.settings);
    const periods = all.periods.map(p => {
        const f: any = me?.figures[p.key];
        const r = f?.result;
        return {
            key: p.key, label: p.label, from: (p as any).from ?? null, to: (p as any).to ?? null,
            /* The reward it is working towards, before it has earned it. */
            reward: steps.length === 1 ? steps[0].reward ?? null : null,
            target: show.target ? f?.target ?? null : null,
            achieved: show.achieved ? f?.achieved ?? null : null,
            pending: show.achieved ? f?.pending ?? null : null,
            pct: show.percent ? r?.pct ?? null : null,
            step_no: r?.step_no ?? null,
            benefit: r?.benefit ?? null,
            to_next: show.to_next ? r?.to_next ?? null : null,
            paid: Boolean(f?.paid_at),
            updated_at: f?.updated_at ?? null,
        };
    });
    const nowKey = currentPeriod(scheme, all.periods);
    return {
        points: scheme.settings.measure === 'points' ? await storePoints(scheme, storeId, all.periods, me?.times ?? 1, me?.tier ?? undefined) : null,
        unit: scheme.settings.unit, benefit, show,
        steps: show.steps ? steps : [],
        periods,
        now: periods.find(p => p.key === nowKey) ?? null,
    };
}

/* ─── Sell More Earn More ─────────────────────────────────────────────────── */

/**
 * Sell More is admin-assignment only: a store must have an explicit option
 * assignment before the scheme appears in its portal. Paused schemes retain
 * the existing preview rule for an assigned/test store.
 */
/**
 * Plan Karo Save Karo is scored on seat cover series, so a distributor works
 * with the stores it supplies seat covers to (16 Dec 2026). Another scheme
 * shows a distributor no store until head office sets its line.
 */
const PLAN_KARO_ID = '8ecf2030-ff0b-437b-88a1-81ac354df46a';

/** A distributor's stores in another scheme: mapped, on the scheme's line, eligible; joined or not. Never its own store (that one adds its invoices from its franchise side). */
type OtherStore = { store_id: string; store_name: string; store_code: string | null; city: string | null; joined: boolean };
async function otherSchemeStores(scheme: Scheme, distributorId: string): Promise<OtherStore[]> {
    const line = lineOfScheme(scheme, scheme.id === PLAN_KARO_ID);
    if (!line) return [];
    const supplies = await storesSupplying(distributorId, line);
    if (!supplies.size) return [];
    const [rows]: any = await db.query(
        `SELECT vd.id AS store_id, vd.store_name, vd.store_code, vd.city, vd.state, vd.allowed_brands, vd.is_franchise, sp.store_id AS joined
           FROM vendor_details vd LEFT JOIN scheme_participants sp ON sp.scheme_id = ? AND sp.store_id = vd.id
          WHERE vd.id IN (?) AND vd.user_id NOT IN (SELECT profile_id FROM distributors WHERE id = ? AND profile_id IS NOT NULL)
          ORDER BY vd.store_name`, [scheme.id, [...supplies], distributorId]);
    return rows
        .filter((r: any) => r.is_franchise && isEligible(scheme.eligibility, { id: String(r.store_id), state: r.state, allowed_brands: r.allowed_brands }))
        .map((r: any) => ({ store_id: String(r.store_id), store_name: String(r.store_name ?? '').trim(), store_code: r.store_code ?? null, city: r.city ?? null, joined: Boolean(r.joined) }));
}

/**
 * Stores that are a distributor's own store (its login's store). The rule
 * (16 Dec 2026): a distributor's own store goes on Sell More Earn More, never
 * Buy More Get More.
 */
async function distributorOwnStores(storeIds?: string[]): Promise<Map<string, string>> {
    if (storeIds && !storeIds.length) return new Map();
    const [rows]: any = await db.query(
        `SELECT vd.id, TRIM(vd.store_name) AS name FROM vendor_details vd JOIN distributors d ON d.profile_id = vd.user_id${storeIds ? ' WHERE vd.id IN (?)' : ''}`,
        storeIds ? [storeIds] : []);
    return new Map(rows.map((r: any) => [String(r.id), String(r.name ?? '')]));
}

/** A scheme other than the Sell More programme, as a distributor's card shows it. */
const otherSchemeCard = (s: Scheme) => ({
    id: s.id, title: s.title, summary: s.summary ?? null, banner_url: s.banner_url ?? null, starts_on: s.starts_on, ends_on: s.ends_on, state: s.state,
});

const canSee = (scheme: Scheme, store: NonNullable<Awaited<ReturnType<typeof myStore>>>) => {
    if (!isSellMore(scheme.id)) return store.is_franchise && isEligible(scheme.eligibility, store);
    const audience = readAudience(scheme.settings.audience);
    if (audience.exclude.includes(store.id)) return false;
    return Boolean(audience.assignments[store.id]) && (scheme.settings.live || isEligible(scheme.eligibility, store));
};

const assignedOption = (scheme: Scheme, storeId: string): AssignedOption | null =>
    readAudience(scheme.settings.audience).assignments[storeId] ?? null;

/** Materialise an admin assignment as the store's permanent option. */
async function ensureAssignedOption(scheme: Scheme, storeId: string) {
    const option = assignedOption(scheme, storeId);
    if (!option) return null;
    await db.execute('INSERT IGNORE INTO scheme_participants (scheme_id, store_id) VALUES (?, ?)', [scheme.id, storeId]);
    await db.execute(
        `UPDATE scheme_participants SET terms = JSON_SET(COALESCE(terms, '{}'), '$.option', ?, '$.source', 'admin', '$.opted_at', COALESCE(JSON_UNQUOTE(JSON_EXTRACT(terms, '$.opted_at')), ?))
         WHERE scheme_id = ? AND store_id = ? AND (terms IS NULL OR JSON_EXTRACT(terms, '$.source') = '"admin"' OR JSON_EXTRACT(terms, '$.option') IS NULL)`,
        [option, new Date().toISOString(), scheme.id, storeId]
    );
    return option;
}

/** Every verified store the program could be open to, franchises and distributors alike. */
async function programStores() {
    const [rows]: any = await db.execute(
        `SELECT vd.id, vd.store_code, vd.store_name, vd.city, vd.state, vd.is_franchise, vd.is_distributor, COALESCE(vd.allowed_brands, 'AF') AS allowed_brands
           FROM vendor_details vd JOIN vendor_verification vv ON vv.user_id = vd.user_id AND vv.is_verified = 1
          WHERE vd.is_franchise = 1 OR vd.is_distributor = 1 ORDER BY vd.store_name`
    );
    return rows.map((r: any) => ({
        id: String(r.id), code: r.store_code ?? null, name: String(r.store_name ?? '').trim(), city: r.city ?? null, state: r.state ?? null,
        is_franchise: Boolean(r.is_franchise), allowed_brands: r.allowed_brands,
    }));
}

/** The scheme's months up to this one (just its first before it starts). */
function sellMoreMonths(scheme: Scheme) {
    const all = periodsOf(scheme.starts_on, scheme.ends_on, 'month');
    const thisMonth = dayOf(new Date()).slice(0, 7);
    const sofar = all.filter(m => m.key <= thisMonth);
    return sofar.length ? sofar : all.slice(0, 1);
}

/** Warranties by store, day and product within the scheme's dates; rejected ones don't count. */
async function sellMoreRows(scheme: Scheme, storeIds: string[]) {
    const out = new Map<string, WarrantyRow[]>();
    if (!storeIds.length) return out;
    const [rows]: any = await db.query(
        `SELECT vendor_details_id AS store_id, DATE_FORMAT(created_at, '%Y-%m-%d') AS d, ${PRODUCT_NAME} AS pn, COUNT(*) AS n
           FROM warranty_registrations
          WHERE vendor_details_id IN (?) AND status <> 'rejected' AND created_at >= ? AND created_at < DATE_ADD(?, INTERVAL 1 DAY)
          GROUP BY store_id, d, pn`,
        [storeIds, scheme.starts_on, scheme.ends_on]
    );
    for (const r of rows) {
        const k = String(r.store_id);
        out.set(k, [...(out.get(k) ?? []), { d: r.d, pn: r.pn, n: Number(r.n) }]);
    }
    return out;
}

/** Each store's category and target, by store then month. */
async function sellMoreMonthTerms(schemeId: string, storeIds: string[]) {
    const out = new Map<string, Map<string, { tier: string | null; target: number | null }>>();
    if (!storeIds.length) return out;
    const [rows]: any = await db.query('SELECT store_id, month, tier, target FROM scheme_store_months WHERE scheme_id = ? AND store_id IN (?)', [schemeId, storeIds]);
    for (const r of rows) {
        const k = String(r.store_id);
        if (!out.has(k)) out.set(k, new Map());
        out.get(k)!.set(String(r.month), { tier: r.tier ?? null, target: r.target === null ? null : Number(r.target) });
    }
    return out;
}

/** One store's month as the admin sees it: its category, target, calculated score and plain points. */
function adminMonth(scheme: Scheme, rows: WarrantyRow[], m: Period, months: Period[], terms: Map<string, { tier: string | null; target: number | null }> | undefined) {
    const rule = scheme.settings.points;
    const set = Object.fromEntries([...(terms?.entries() ?? [])].map(([k, v]) => [k, v.tier]));
    const tier = tierOf(rule, tierIdForMonth(set, months, m.key, undefined));
    const calc = earned(rows, worthOf(rule, tier), [m], scheme.starts_on, scheme.ends_on).months[0];
    const plain = earned(rows, worthOf(rule), [m], scheme.starts_on, scheme.ends_on).months[0];
    return { tier_obj: tier, tier: tier?.id ?? null, target: terms?.get(m.key)?.target ?? null, calc, plain };
}

/** Each store's reward rows, by store then month. */
async function sellMoreRewards(schemeId: string, storeIds: string[]) {
    const out = new Map<string, Map<string, any[]>>();
    if (!storeIds.length) return out;
    const [rows]: any = await db.query(
        'SELECT id, store_id, month, slab_no, points, sets, status, source, note, requested_at, sent_at FROM scheme_reward_requests WHERE scheme_id = ? AND store_id IN (?) ORDER BY slab_no ASC, requested_at ASC',
        [schemeId, storeIds]
    );
    for (const r of rows) {
        const k = String(r.store_id);
        if (!out.has(k)) out.set(k, new Map());
        const m = out.get(k)!;
        const key = String(r.month);
        m.set(key, [...(m.get(key) ?? []), { ...r, store_id: k, points: Number(r.points), slab_no: Number(r.slab_no ?? 1), sets: r.sets == null ? 1 : Number(r.sets) }]);
    }
    return out;
}

const readInvoice = (r: any) => ({
    id: r.id, store_id: String(r.store_id), invoice_no: r.invoice_no, invoice_date: day(r.invoice_date),
    files: json<EntryFile[]>(r.files, []).map(f => ({ name: f.name, url: f.url, sha256: f.sha256 })),
    sets: readSets(json(r.sets, {})), read_sets: r.read_sets ? readSets(json(r.read_sets, {})) : null,
    status: r.status as 'pending' | 'approved' | 'rejected', review_note: r.review_note, reviewed_at: r.reviewed_at, created_at: r.created_at,
    added_by_distributor_id: r.added_by_distributor_id ? String(r.added_by_distributor_id) : null,
    added_by_admin: r.added_by_admin_id ? String(r.added_by_admin_name ?? '').trim() || 'Admin' : null,
});

/** Every Option 1 store with its months as the admin sees them: category, target, points, reward. */
async function sellMoreAdminStores(scheme: Scheme, withProducts = false) {
    const [parts]: any = await db.execute(
        `SELECT sp.store_id, sp.joined_at, sp.terms, vd.store_name, vd.store_code, vd.city, vd.state, COALESCE(vd.allowed_brands, 'AF') AS brand
           FROM scheme_participants sp JOIN vendor_details vd ON vd.id = sp.store_id
          WHERE sp.scheme_id = ?`,
        [scheme.id]
    );
    const opted = parts.map((p: any) => ({ ...p, terms: json<any>(p.terms, {}) })).filter((p: any) => optionOf(p.terms) === 'sell_more');
    const rule = scheme.settings.points;
    const months = sellMoreMonths(scheme);
    const ids = opted.map((p: any) => String(p.store_id));
    const rows = await sellMoreRows(scheme, ids);
    const rewards = await sellMoreRewards(scheme.id, ids);
    const monthTerms = await sellMoreMonthTerms(scheme.id, ids);
    /* Each product's own spelling and series, for the detailed view. */
    const known = new Map<string, { name: string; series: string }>();
    for (const s of rule.series) for (const n of s.products) { const k = n.trim().toLowerCase(); if (k && !known.has(k)) known.set(k, { name: n.trim(), series: s.name }); }
    const productsIn = (list: WarrantyRow[], m: Period, tier: ReturnType<typeof tierOf>) => {
        const worth = worthOf(rule, tier), n = new Map<string, number>();
        for (const r of list) if (r.d && r.d >= scheme.starts_on && r.d <= scheme.ends_on && r.d.slice(0, 7) === m.key) { const k = String(r.pn ?? '').trim().toLowerCase(); n.set(k, (n.get(k) ?? 0) + r.n); }
        return [...n].map(([k, w]) => ({ series: known.get(k)?.series ?? null, product: known.get(k)?.name ?? (k || 'No product name'), warranties: w, points: roundPoints((worth.get(k) ?? 0) * w) }));
    };
    const stores = opted.map((p: any) => {
        const id = String(p.store_id);
        const data = months.map(m => [m, adminMonth(scheme, rows.get(id) ?? [], m, months, monthTerms.get(id))] as const);
        const mine = rewards.get(id);
        return {
            store_id: id, store_name: String(p.store_name ?? '').trim(), store_code: p.store_code ?? null, city: p.city ?? null, state: p.state ?? null, brand: p.brand,
            opted_at: p.terms.opted_at ?? p.joined_at,
            months: Object.fromEntries(data.map(([m, d]) => [m.key, {
                tier: d.tier, target: d.target, calculated: d.calc.points, store_points: d.plain.points,
                warranties: d.calc.warranties, no_series: d.calc.no_series, reward: mine?.get(m.key)?.at(-1)?.status ?? null,
                /* The sets on its latest reward, and the sets it could ask for now by the table. */
                reward_sets: mine?.get(m.key)?.at(-1)?.sets ?? null,
                due_sets: (() => { const rs = mine?.get(m.key) ?? []; const s = rewardSlab(d.target, d.calc.points, rs.reduce((n: number, r: any) => n + r.sets, 0), rs.length); return s && s.to_next === 0 ? s.sets : 0; })(),
                /* Sets the month has earned in all, by the table, once its target is reached (0 with no target). */
                earned_sets: d.target && d.calc.points >= d.target ? Math.max(setsForPoints(d.target), setsForPoints(d.calc.points)) : 0,
                claimed_sets: (mine?.get(m.key) ?? []).reduce((n: number, r: any) => n + (Number(r.sets) || 0), 0),
                sent_sets: (mine?.get(m.key) ?? []).filter((r: any) => r.status === 'sent').reduce((n: number, r: any) => n + (Number(r.sets) || 0), 0),
                ...(withProducts ? { products: productsIn(rows.get(id) ?? [], m, d.tier_obj) } : {}),
            }])),
        };
    });
    return { months: months.map(m => ({ key: m.key, label: m.label })), tiers: rule.tiers.map(t => ({ id: t.id, name: t.name })), stores };
}

/** The seat cover names the invoice reader looks for: every warranty product and every series' products. */
async function seatCoverNames(scheme: Scheme) {
    const [rows]: any = await db.execute("SELECT name FROM products WHERE type = 'seat_cover' ORDER BY name");
    return [...new Set<string>([...rows.map((r: any) => String(r.name).trim()), ...scheme.settings.points.series.flatMap(s => s.products)])];
}

/** The free sets a request asks for (or gave), of each offer, from its row. */
const pickOf = (c: { offer1_qty?: unknown; offer2_qty?: unknown }): Pick => readPick({ offer1: c.offer1_qty, offer2: c.offer2_qty });

/** What a store has: sets approved, sets used by approved rewards, what is left, and what it stands at. */
function buyBalance(invoices: { status: string; sets: Sets }[], claims: { status: string; used?: unknown; offer1_qty?: unknown; offer2_qty?: unknown }[]) {
    const approved = invoices.filter(i => i.status === 'approved').reduce((t, i) => addSets(t, i.sets), noSets());
    const used = claims.filter(c => c.status === 'approved').reduce((t, c) => addSets(t, readSets(json(c.used, {}))), noSets());
    const available = subtractSets(approved, used);
    /* One request can give several free sets: rewards counts the free sets given, not the requests. */
    return { approved, used, available, eligibility: eligibility(available), rewards: claims.filter(c => c.status === 'approved').reduce((n, c) => n + pickTotal(pickOf(c)), 0) };
}

/** A store's Option 2: its invoices, its balance, where it stands on each offer, its rewards. */
async function buyMoreForStore(scheme: Scheme, storeId: string) {
    /* The Thailand scheme's invoices (24 Nov) are not the store's Buy More: neither listed nor counted. */
    const [rows]: any = await db.execute(`SELECT * FROM scheme_buy_invoices WHERE scheme_id = ? AND store_id = ? AND ${BUY_MORE_ONLY} ORDER BY created_at DESC`, [scheme.id, storeId]);
    const invoices = rows.map(readInvoice);
    const [claimRows]: any = await db.execute(
        'SELECT id, offer, offer1_qty, offer2_qty, used, status, note, requested_at, sent_at FROM scheme_free_sets WHERE scheme_id = ? AND store_id = ? ORDER BY requested_at DESC', [scheme.id, storeId]);
    return {
        invoices: invoices.map((i: any) => ({ ...i, files: i.files.map(({ sha256: _h, ...f }: any) => f) })),
        ...buyBalance(invoices, claimRows),
        waiting_sets: invoices.filter((i: any) => i.status === 'pending').reduce((n: number, i: any) => n + setsTotal(i.sets), 0),
        claims: claimRows.map((c: any) => ({ ...c, used: c.used ? readSets(json(c.used, {})) : null })),
        products: await seatCoverNames(scheme),
    };
}

/* ─── The Thailand scheme: what a store qualifies for, and its reward requests ─── */

const readThailandClaim = (c: any) => ({
    id: String(c.id), store_id: String(c.store_id), status: c.status as ThailandClaim['status'],
    qualifications: Number(c.qualifications) || 0, trips: Number(c.trips) || 0, amaze: Number(c.amaze) || 0,
    note: c.note ?? null, requested_at: c.requested_at, reviewed_at: c.reviewed_at ?? null, reviewed_by_name: c.reviewed_by_name ?? null,
});

/** Approved Thailand invoices, added up as head office counted them. */
const thailandSetsOf = (invoices: { status: string; thailand_sets: ThailandSets | null }[]): ThailandSets =>
    invoices.filter(i => i.status === 'approved' && i.thailand_sets)
        .reduce((t, i) => ({ sportz: t.sportz + i.thailand_sets!.sportz, any: t.any + i.thailand_sets!.any }), { sportz: 0, any: 0 });

/** The Thailand scheme for each of these stores that has an invoice in it; the others are left out. */
/** Thailand scheme invoices are added by head office only; stores and distributors no longer add them (26 Dec 2026). */
const THAILAND_ADD_BY_STORES = false;
const THAILAND_ADMIN_ONLY = 'Thailand scheme invoices are added by head office only';

async function thailandForStores(scheme: Scheme, storeIds: string[]) {
    const out = new Map<string, any>();
    if (!storeIds.length) return out;
    const [rows]: any = await db.query("SELECT * FROM scheme_buy_invoices WHERE scheme_id = ? AND store_id IN (?) AND track = 'thailand' ORDER BY created_at DESC", [scheme.id, storeIds]);
    const [claimRows]: any = await db.query('SELECT * FROM scheme_thailand_claims WHERE scheme_id = ? AND store_id IN (?) ORDER BY requested_at DESC', [scheme.id, storeIds]);
    const claims = claimRows.map(readThailandClaim);
    for (const id of storeIds) {
        const invoices = rows.filter((x: any) => String(x.store_id) === id).map((x: any) => {
            const i = readInvoice(x);
            return {
                id: i.id, invoice_no: i.invoice_no, invoice_date: i.invoice_date, status: i.status, review_note: i.review_note, created_at: i.created_at,
                files: i.files.map(({ sha256: _h, ...f }: any) => f), thailand_sets: readThailandSets(x.thailand_sets),
            };
        });
        if (!invoices.length) continue;
        const mine = claims.filter((c: any) => c.store_id === id);
        out.set(id, { ...thailandStanding(thailandSetsOf(invoices), mine), invoices, claims: mine.map(({ reviewed_by_name: _by, store_id: _s, ...c }: any) => c) });
    }
    return out;
}

/** The Thailand scheme on a store's scheme list: where it stands, or null with no invoice in it. */
async function thailandCard(scheme: Scheme, storeId: string) {
    const t = (await thailandForStores(scheme, [storeId])).get(storeId);
    return t ? { sets: t.sportz + t.any, qualifications: t.qualifications, left: t.left, waiting: t.invoices.filter((i: any) => i.status === 'pending').length } : null;
}

/** One change at a time to a store's rewards, so two clicks or two admins can't spend the same sets twice. */
async function withStoreLock<T>(storeId: string, run: () => Promise<T>): Promise<T> {
    const conn = await (db as any).getConnection();
    const name = `scheme-reward:${storeId}`;
    try {
        const [[l]]: any = await conn.query('SELECT GET_LOCK(?, 10) AS ok', [name]);
        if (Number(l?.ok) !== 1) throw new Error('This store is being updated, try again');
        try { return await run(); } finally { await conn.query('SELECT RELEASE_LOCK(?)', [name]); }
    } finally { conn.release(); }
}

/**
 * Why these invoices can't change, or null. An approved reward has used its
 * invoices: rejecting one, cutting its sets or moving it to the other scheme
 * must leave enough behind, or the same sets would pay twice.
 */
async function rewardBlocks(scheme: Scheme, storeId: string, changes: Map<string, { status?: string; sets?: Sets; thailand_sets?: ThailandSets | null; track?: string }>): Promise<string | null> {
    const [freeRows]: any = await db.execute("SELECT used FROM scheme_free_sets WHERE scheme_id = ? AND store_id = ? AND status = 'approved'", [scheme.id, storeId]);
    const [thaiRows]: any = await db.execute("SELECT * FROM scheme_thailand_claims WHERE scheme_id = ? AND store_id = ? AND status = 'approved'", [scheme.id, storeId]);
    if (!freeRows.length && !thaiRows.length) return null;
    const [rows]: any = await db.execute('SELECT id, status, sets, thailand_sets, track FROM scheme_buy_invoices WHERE scheme_id = ? AND store_id = ?', [scheme.id, storeId]);
    const after = rows.map((x: any) => ({ status: x.status, sets: readSets(json(x.sets, {})), thailand_sets: readThailandSets(x.thailand_sets), track: x.track, ...changes.get(String(x.id)) }));
    const approved = after.filter((i: any) => i.track !== 'thailand' && i.status === 'approved').reduce((t: Sets, i: any) => addSets(t, i.sets), noSets());
    const used = freeRows.reduce((t: Sets, c: any) => addSets(t, readSets(json(c.used, {}))), noSets());
    if (overused(approved, used)) return 'These sets were already used for a free set in Buy More. Undo that reward first';
    const given = thaiRows.map(readThailandClaim);
    const q = thailandQualifications(thailandSetsOf(after.filter((i: any) => i.track === 'thailand')));
    const sum = (k: 'qualifications' | 'amaze') => given.reduce((n: number, c: any) => n + c[k], 0);
    if (given.length && (q.total < sum('qualifications') || amazeFor(q) < sum('amaze'))) return 'This store already has an approved Thailand reward on these sets. Undo that reward first';
    return null;
}

/** The distributor record of the signed-in user, if they are one. */
async function myDistributor(req: Request) {
    const userId = (req as any).user?.id;
    if (!userId) return null;
    const [[d]]: any = await db.execute('SELECT id, name FROM distributors WHERE profile_id = ? LIMIT 1', [userId]);
    return d ? { id: String(d.id), name: String(d.name) } : null;
}

/**
 * A distributor's stores on one option. On Option 2, those the admin has switched
 * on for it; on Option 1, every store whose seat covers it supplies, for Thailand invoices only
 * (14 Dec 2026): the admin's switches are for Buy More stores. Either way only
 * stores whose seat covers it supplies (16 Dec 2026).
 */
async function distributorStores(scheme: Scheme, distributorId: string, option: 'buy_more' | 'sell_more' = 'buy_more') {
    const [rows]: any = await db.execute(
        `SELECT vd.id AS store_id, vd.store_name, vd.store_code, vd.city, vd.state, sp.terms
           FROM franchise_distributors fd
           JOIN vendor_details vd ON vd.user_id = fd.franchise_user_id
           JOIN scheme_participants sp ON sp.store_id = vd.id AND sp.scheme_id = ?
           ${option === 'buy_more' ? '' : 'LEFT '}JOIN scheme_distributor_stores sds ON sds.scheme_id = sp.scheme_id AND sds.distributor_id = fd.distributor_id AND sds.store_id = vd.id
          WHERE fd.distributor_id = ?${option === 'buy_more' ? '' : ' AND fd.supplies_sam = 1'} ORDER BY vd.store_name`,
        [scheme.id, distributorId]
    );
    /*
     * 16 Dec 2026: only stores whose line of this scheme it supplies (Buy More
     * too: seat covers only). A scheme with no line set shows no store at all.
     */
    const line = lineOfScheme(scheme, isSellMore(scheme.id));
    if (!line) return [];
    const supplies = await storesSupplying(distributorId, line);
    /* Its own store is never one of its Buy More stores. */
    const own = option === 'buy_more' ? await distributorOwnStores(rows.map((r: any) => String(r.store_id))) : new Map();
    return rows.filter((r: any) => optionOf(json<any>(r.terms, {})) === option && supplies.has(String(r.store_id)) && !own.has(String(r.store_id)))
        .map((r: any) => ({ store_id: String(r.store_id), store_name: String(r.store_name ?? '').trim(), store_code: r.store_code ?? null, city: r.city ?? null, state: r.state ?? null }));
}

/** Whether the admin lets this distributor add invoices in this scheme (on unless switched off). */
async function distributorMayAdd(schemeId: string, distributorId: string) {
    const [[a]]: any = await db.execute('SELECT can_add FROM scheme_distributor_access WHERE scheme_id = ? AND distributor_id = ?', [schemeId, distributorId]);
    return a ? Boolean(a.can_add) : true;
}

/**
 * Checks and saves one Buy More invoice for a store. `addedBy` is the distributor
 * that sent it (or that the admin says it came from). `admin` is set when head
 * office adds it; `approve` then saves it already approved.
 */
async function saveBuyInvoice(req: Request, res: Response, scheme: Scheme, storeId: string, addedBy: string | null, thailand: boolean, admin?: { approve: boolean }) {
    const files = (uploadedFiles(req).invoice ?? []);
    const allowed = ['jpg', 'jpeg', 'png', 'webp', 'heic', 'heif', 'pdf'];
    const bad = files.find(f => !allowed.includes(f.ext) || f.size > 10 * 1024 * 1024);
    if (bad) return res.status(400).json({ error: `${bad.name}: send a photo or PDF of up to 10 MB` });
    if (files.length > 10) return res.status(400).json({ error: 'Up to 10 files' });
    const invoice_no = String(req.body?.invoice_no ?? '').trim().slice(0, 60);
    const invoice_date = String(req.body?.invoice_date ?? '').trim();
    /* A Thailand scheme invoice is counted as Sportz series and any other series sets, not the Buy More kinds (9 Dec 2026). */
    const thaiSets = thailand ? readThailandSets(req.body?.thailand_sets) ?? { sportz: 0, any: 0 } : null;
    const sets = thaiSets ? readSets({}) : readSets(req.body?.sets);
    const problems = invoiceProblems({ invoice_no, invoice_date, sets: thaiSets ? { ...sets, other: thaiSets.sportz + thaiSets.any } : sets, files: files.length }, scheme.starts_on, scheme.ends_on, dayOf(new Date()))
        .map(p => thaiSets && p === 'Enter the sets on this invoice' ? 'Enter the Sportz series and any other series sets' : p);
    const wrongDate = admin ? null : offerDateProblem(thailand ? 'thailand' : 'buy_more', invoice_date);
    if (problems.length || wrongDate) return res.status(400).json({ error: problems[0] ?? wrongDate });

    /* One invoice counts once: the same file or number again is refused, unless it was rejected. */
    const [mine]: any = await db.execute("SELECT invoice_no, files, created_at FROM scheme_buy_invoices WHERE scheme_id = ? AND store_id = ? AND status <> 'rejected'", [scheme.id, storeId]);
    const hashes = new Set(files.map(f => f.sha256).filter(Boolean));
    for (const r of mine) {
        if (invoiceKey(r.invoice_no) === invoiceKey(invoice_no)) return res.status(400).json({ error: `Invoice ${invoice_no} was already sent on ${dayOf(r.created_at)}` });
        const same = json<EntryFile[]>(r.files, []).find(f => f.sha256 && hashes.has(f.sha256));
        if (same) return res.status(400).json({ error: `"${same.name}" was already sent on ${dayOf(r.created_at)}` });
    }
    const elsewhere = await inAnotherScheme('buy', storeId, [invoice_no], files);
    if (elsewhere) return res.status(400).json({ error: elsewhere });
    const id = uuidv4();
    const user = (req as any).user;
    const approved = Boolean(admin?.approve);
    /* A Thailand scheme invoice goes straight to the Thailand scheme, never into Buy More (7 Dec 2026). What a store or distributor counted waits for head office. */
    const counter = thailand ? (admin ? String(user?.name ?? '').slice(0, 120) || null : addedBy ? 'Distributor' : 'Store') : null;
    await db.execute(
        `INSERT INTO scheme_buy_invoices (id, scheme_id, store_id, invoice_no, invoice_date, files, sets, read_sets, added_by_distributor_id, added_by_admin_id, added_by_admin_name, status, reviewed_by, reviewed_at, track, track_note, track_by_name, track_at, thailand_sets, thailand_sets_by, thailand_sets_at)
         VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ${approved ? 'NOW()' : 'NULL'}, ?, ?, ?, ${thailand ? 'NOW()' : 'NULL'}, ?, ?, ${thaiSets ? 'NOW()' : 'NULL'})`,
        [id, scheme.id, storeId, invoice_no, invoice_date, JSON.stringify(files), JSON.stringify(sets), req.body?.read_sets ? JSON.stringify(readSets(req.body.read_sets)) : null, addedBy,
            admin ? (user?.id ?? null) : null, admin ? String(user?.name ?? '').slice(0, 120) || null : null, approved ? 'approved' : 'pending', approved ? (user?.id ?? null) : null,
            thailand ? 'thailand' : null, thailand ? `Added to the Thailand scheme by ${admin ? 'head office' : addedBy ? 'the distributor' : 'the store'}` : null, counter,
            thaiSets ? JSON.stringify(thaiSets) : null, counter]
    );
    if (admin) log(req, 'SCHEME_BUY_INVOICE_ADDED_BY_ADMIN', scheme, { invoice_id: id, store_id: storeId, invoice_no, invoice_date, sets: thaiSets ?? sets, distributor_id: addedBy, approved, thailand });
    res.json({ success: true, id, status: approved ? 'approved' : 'pending' });
}

/** Head office adds an invoice for a store on Option 2; `thailand` puts it in the Thailand scheme instead of Buy More. */
async function adminAddInvoice(req: Request, res: Response, thailand: boolean) {
    try {
        const scheme = await loadScheme(req.params.id);
        if (!scheme || !isSellMore(scheme.id) || scheme.status === 'draft') return res.status(404).json({ error: 'Scheme not found' });
        const storeId = String(req.body?.store_id ?? '');
        const [[p]]: any = await db.execute(
            'SELECT sp.terms, vd.user_id FROM scheme_participants sp JOIN vendor_details vd ON vd.id = sp.store_id WHERE sp.scheme_id = ? AND sp.store_id = ?',
            [scheme.id, storeId]
        );
        if (!p || optionOf(json<any>(p.terms, {})) !== 'buy_more') return res.status(400).json({ error: 'This store is not on Buy More Get More' });
        /* Credited to a distributor only if it is one of this store's distributors. */
        const distributorId = String(req.body?.distributor_id ?? '').trim() || null;
        if (distributorId) {
            const [[m]]: any = await db.execute('SELECT 1 FROM franchise_distributors WHERE franchise_user_id = ? AND distributor_id = ? LIMIT 1', [p.user_id, distributorId]);
            if (!m) return res.status(400).json({ error: "That distributor is not one of this store's distributors" });
        }
        const approve = ['1', 'true', 'yes'].includes(String(req.body?.approve ?? '').toLowerCase());
        await saveBuyInvoice(req, res, scheme, storeId, distributorId, thailand, { approve });
    } catch (error: any) {
        console.error('[Schemes] admin buy more add:', error);
        res.status(500).json({ error: 'Could not add the invoice' });
    }
}

/** One store's own view: its choice, its warranty points and its category points (the ones its target is in) by day and month, each month's reward. */
async function sellMoreForStore(scheme: Scheme, storeId: string) {
    await ensureAssignedOption(scheme, storeId);
    const [[p]]: any = await db.execute('SELECT terms FROM scheme_participants WHERE scheme_id = ? AND store_id = ?', [scheme.id, storeId]);
    const terms = json<StoreTerms & { option?: string; opted_at?: string }>(p?.terms, {});
    const option = optionOf(terms);
    if (option !== 'sell_more') {
        return {
            option, opted_at: terms.opted_at ?? null, assigned: Boolean(assignedOption(scheme, storeId)), total: 0, warranties: 0, months: [],
            buy_more: option === 'buy_more' ? await buyMoreForStore(scheme, storeId) : null,
        };
    }
    const months = sellMoreMonths(scheme);
    const rows = (await sellMoreRows(scheme, [storeId])).get(storeId) ?? [];
    const e = earned(rows, worthOf(scheme.settings.points), months, scheme.starts_on, scheme.ends_on);
    const rewards = (await sellMoreRewards(scheme.id, [storeId])).get(storeId);
    const monthTerms = (await sellMoreMonthTerms(scheme.id, [storeId])).get(storeId);
    const shown = new Set(months.map(m => m.key));
    const perMonth = e.months.map(m => [m, adminMonth(scheme, rows, months.find(x => x.key === m.key)!, months, monthTerms)] as const);
    return {
        option, opted_at: terms.opted_at ?? null, assigned: Boolean(assignedOption(scheme, storeId)), total: e.total, warranties: e.warranties,
        /* Across all months, each month at that month's category. */
        category_total: roundPoints(perMonth.reduce((n, [, d]) => n + d.calc.points, 0)),
        months: [
            ...perMonth.map(([m, d]) => {
                const rewardRows = rewards?.get(m.key) ?? [];
                /* Sets already claimed this month (requested or sent); the table pays the rest. */
                const claimedSets = rewardRows.reduce((n: number, r: any) => n + r.sets, 0);
                const slab = rewardSlab(d.target, d.calc.points, claimedSets, rewardRows.length);
                const lastReward = rewardRows[rewardRows.length - 1] ?? null;
                const calcDay = new Map(d.calc.days.map(x => [x.date, x.points]));
                const calcSeries = new Map(seriesInMonth(rows, scheme.settings.points, m.key, scheme.starts_on, scheme.ends_on, d.tier_obj).map(s => [s.name, s.points]));
                return {
                    key: m.key, label: m.label, warranties: m.warranties, points: m.points, future: false,
                    /* Its category (e.g. Big Daddy ×2) and the points at that category, which the target is in. */
                    category: d.tier_obj ? { name: d.tier_obj.name, times: d.tier_obj.times } : null,
                    category_points: d.calc.points,
                    target: d.target,
                    pct: d.target ? Math.floor((d.calc.points / d.target) * 100) : null,
                    days: m.days.filter(x => x.warranties > 0).map(({ no_series: _n, ...x }) => ({ ...x, category_points: calcDay.get(x.date) ?? 0 })),
                    series: seriesInMonth(rows, scheme.settings.points, m.key, scheme.starts_on, scheme.ends_on).map(s => ({ ...s, category_points: calcSeries.get(s.name) ?? 0 })),
                    /* Requests open once the calculated points reach the target. */
                    can_request: Boolean(slab && slab.to_next === 0 && !lastReward || slab && slab.to_next === 0 && lastReward?.status === 'sent'),
                    reward: lastReward ? { status: lastReward.status, note: lastReward.note, requested_at: lastReward.requested_at, sent_at: lastReward.sent_at, sets: lastReward.sets } : null,
                    reward_slab: slab,
                    rewards_claimed: rewardRows.length,
                    sets_claimed: claimedSets,
                };
            }),
            ...periodsOf(scheme.starts_on, scheme.ends_on, 'month').filter(m => !shown.has(m.key)).map(m => ({
                key: m.key, label: m.label, warranties: 0, points: 0, future: true, category: null, category_points: 0, target: null, pct: null, days: [], series: [], can_request: false, reward: null, reward_slab: null, rewards_claimed: 0,
            })),
        ],
    };
}

/** The scheme as a store may see it: no store types or multipliers. */
const sellMoreVisible = (scheme: Scheme) => {
    const { eligibility: _e, ...visible } = scheme;
    return { ...visible, settings: { ...visible.settings, points: { series: [], tiers: [] } } };
};

/** The verified franchises an admin can add, with what an import matches them by. */
async function allFranchises() {
    const [rows]: any = await db.execute(
        `SELECT vd.id, vd.store_code, vd.store_name, vd.city, vd.state, COALESCE(vd.allowed_brands, 'AF') AS brand, p.email
           FROM vendor_details vd
           JOIN vendor_verification vv ON vv.user_id = vd.user_id AND vv.is_verified = 1
           LEFT JOIN profiles p ON p.id = vd.user_id
          WHERE vd.is_franchise = 1 ORDER BY vd.store_name`
    );
    return rows.map((r: any) => ({
        id: String(r.id), code: r.store_code ?? null, name: String(r.store_name ?? '').trim(),
        city: r.city ?? null, state: r.state ?? null, brand: r.brand ?? 'AF', email: r.email ?? null,
    }));
}

/** Put a franchise on a target scheme (it sees the scheme from now on), or update its own terms. */
async function enrol(scheme: Scheme, storeId: string, terms: StoreTerms | null) {
    await db.execute(
        `INSERT INTO scheme_participants (scheme_id, store_id, terms) VALUES (?, ?, ?)
         ON DUPLICATE KEY UPDATE terms = VALUES(terms)`,
        [scheme.id, storeId, terms ? JSON.stringify(terms) : null]
    );
    const ids = new Set(scheme.eligibility.store_ids ?? []);
    if (!ids.has(storeId)) {
        ids.add(storeId);
        scheme.eligibility = { mode: 'stores', store_ids: [...ids], brand: null };
        await db.execute('UPDATE schemes SET eligibility = ? WHERE id = ?', [JSON.stringify(scheme.eligibility), scheme.id]);
        return true;
    }
    return false;
}

/**
 * Write target and achieved figures, keeping each change (who, when, old →
 * new, why). Changing a figure already set needs a reason; a first figure does not.
 */
async function writeFigures(req: Request, scheme: Scheme, changes: TargetChange[], reason: string | null) {
    const by = (req as any).user?.id ?? null;
    const byName = (req as any).user?.name ?? null;
    const [rows]: any = await db.execute('SELECT store_id, period, target, achieved, history FROM scheme_targets WHERE scheme_id = ?', [scheme.id]);
    const now = new Map<string, any>(rows.map((r: any) => [`${r.store_id}|${r.period}`, r]));
    const plan: { c: TargetChange; history: TargetHistory[] }[] = [];
    for (const c of changes) {
        const old = now.get(`${c.store_id}|${c.period}`);
        const history = json<TargetHistory[]>(old?.history, []);
        for (const field of ['target', 'achieved'] as const) {
            if (!(field in c)) continue;
            const from = dec(old?.[field]), to = c[field] ?? null;
            if (from === to) continue;
            if (from !== null && !reason) throw new Error(`Give a reason for changing ${field === 'target' ? 'a target' : 'an achieved figure'} already set`);
            history.push({ at: new Date().toISOString(), by: byName ?? by, field, from, to, reason });
        }
        plan.push({ c, history });
    }
    for (const { c, history } of plan) {
        await db.execute(
            `INSERT INTO scheme_targets (scheme_id, store_id, period, target, achieved, history, updated_by)
             VALUES (?, ?, ?, ?, ?, ?, ?)
             ON DUPLICATE KEY UPDATE
                target = ${'target' in c ? 'VALUES(target)' : 'target'},
                achieved = ${'achieved' in c ? 'VALUES(achieved)' : 'achieved'},
                history = VALUES(history), updated_by = VALUES(updated_by)`,
            [scheme.id, c.store_id, c.period, c.target ?? null, c.achieved ?? null, JSON.stringify(history.slice(-200)), by]
        );
    }
    return plan.length;
}

/** The figures an admin sent, read: numbers or blanks, for this scheme's stores and periods only. */
function readChanges(raw: unknown, scheme: Scheme, storeIds: Set<string>): TargetChange[] {
    const periods = new Set(periodsFor(scheme).map(p => p.key));
    const out: TargetChange[] = [];
    for (const c of (Array.isArray(raw) ? raw : []).slice(0, 5000)) {
        const store_id = String(c?.store_id ?? ''), period = String(c?.period ?? '');
        if (!storeIds.has(store_id)) throw new Error('A figure is for a franchise not on this scheme');
        if (!periods.has(period)) throw new Error(`"${period}" is not a period of this scheme`);
        const one: TargetChange = { store_id, period };
        for (const field of ['target', 'achieved'] as const) {
            if (!(field in (c ?? {}))) continue;
            /* Counted from warranties, achievement is never typed. */
            if (field === 'achieved' && scheme.settings.source === 'warranties') continue;
            const v = c[field];
            if (v === null || v === '') { one[field] = null; continue; }
            const n = Number(v);
            if (!Number.isFinite(n) || n < 0) throw new Error(`${field === 'target' ? 'Target' : 'Achieved'} must be a number`);
            one[field] = Math.round(n * 100) / 100;
        }
        out.push(one);
    }
    return out;
}

export class SchemeController {
    /* ─── Admin ──────────────────────────────────────────────────────────── */

    /** A target scheme's franchises, their figures per period, and the franchises that can be added. */
    static async adminTargets(req: Request, res: Response) {
        try {
            const scheme = await loadScheme(req.params.id);
            if (!scheme || scheme.settings.run !== 'targets') return res.status(404).json({ error: 'Target scheme not found' });
            const custom = req.query.avg_from ? readBasis({ mode: 'custom', from: req.query.avg_from, to: req.query.avg_to }) : null;
            const t = await schemeTargets(scheme, custom);
            const on = new Set(t.stores.map((x: any) => x.store_id));
            const free = (await allFranchises()).filter((f: any) => !on.has(f.id));
            const daily = scheme.settings.source === 'warranties' ? await warrantyDaily(null, scheme) : new Map<string, Record<string, DayCount>>();
            res.json({
                success: true, ...t, settings: scheme.settings, current: currentPeriod(scheme, t.periods),
                franchises: free.map((f: any) => {
                    if (scheme.settings.source !== 'warranties') return { ...f, averages: null, last_month: null, best_month: null };
                    const st = warrantyStats(scheme, daily.get(f.id) ?? {}, custom);
                    return { ...f, averages: st.averages, last_month: st.last_month, best_month: st.best_month };
                }),
            });
        } catch (error: any) {
            console.error('[Schemes] targets:', error);
            res.status(500).json({ error: 'Could not load the targets' });
        }
    }

    /** Add a franchise (or update it): its own steps (none = the scheme's), a note, and targets per period. */
    static async adminTargetStore(req: Request, res: Response) {
        try {
            const scheme = await loadScheme(req.params.id);
            if (!scheme || scheme.settings.run !== 'targets') return res.status(404).json({ error: 'Target scheme not found' });
            const storeId = String(req.body?.store_id ?? '');
            const known = (await allFranchises()).some((f: any) => f.id === storeId)
                || (scheme.eligibility.store_ids ?? []).includes(storeId);
            if (!known) return res.status(400).json({ error: 'Choose a verified franchise' });
            const steps = req.body?.steps ? readSteps(req.body.steps) : [];
            if (steps.length) {
                const p = stepProblems(steps, scheme.settings.benefit);
                if (p.length) return res.status(400).json({ error: p[0], problems: p });
            }
            const note = String(req.body?.note ?? '').trim().slice(0, 300);
            const growth = req.body?.growth_pct === '' || req.body?.growth_pct == null ? null : Number(req.body.growth_pct);
            if (growth !== null && (!Number.isFinite(growth) || growth < -100 || growth > 1000)) return res.status(400).json({ error: 'Growth must be a % between -100 and 1000' });
            const reward = String(req.body?.reward ?? '').trim().slice(0, 160);
            const terms: StoreTerms = {
                ...(steps.length ? { steps } : {}), ...(note ? { note } : {}),
                ...(growth !== null ? { growth_pct: growth } : {}), ...(reward ? { reward } : {}),
            };
            let typed: Record<string, unknown> = req.body?.targets ?? {};
            if (growth !== null && scheme.settings.source === 'warranties') {
                const basis = readBasis(req.body?.basis);
                const average = averageFor(scheme, (await warrantyDaily([storeId], scheme)).get(storeId) ?? {}, basis);
                Object.assign(terms, { basis, average });
                typed = growthTargets(periodsFor(scheme), average, growth);
            }
            const added = await enrol(scheme, storeId, Object.keys(terms).length ? terms : null);
            const targets = Object.entries(typed).filter(([, v]) => v !== '' && v !== null && v !== undefined)
                .map(([period, target]) => ({ store_id: storeId, period, target }));
            const changes = readChanges(targets, scheme, new Set([storeId]));
            await writeFigures(req, scheme, changes, String(req.body?.reason ?? '').trim() || null);
            log(req, added ? 'SCHEME_TARGET_STORE_ADDED' : 'SCHEME_TARGET_STORE_UPDATED', scheme, { store_id: storeId, steps: steps.length ? steps : 'scheme', targets: changes.length });
            if (added && scheme.status === 'published' && process.env.DISABLE_SCHEDULERS !== '1') {
                const [[st]]: any = await db.execute('SELECT user_id FROM vendor_details WHERE id = ?', [storeId]);
                if (st?.user_id) await NotificationService.notify(st.user_id, {
                    title: `You're in: ${scheme.title}`, message: 'Your target is set. Open Offers & Schemes to see it.',
                    type: 'scheme', metadata: { scheme_id: scheme.id },
                });
            }
            res.json({ success: true, added });
        } catch (error: any) {
            console.error('[Schemes] target store:', error);
            res.status(/must|period|franchise/i.test(error?.message) ? 400 : 500).json({ error: error?.message || 'Could not save' });
        }
    }

    /** A franchise's warranty history and average, to set its growth before adding it. */
    static async adminTargetStats(req: Request, res: Response) {
        try {
            const scheme = await loadScheme(req.params.id);
            if (!scheme || scheme.settings.run !== 'targets') return res.status(404).json({ error: 'Target scheme not found' });
            const storeId = String(req.query.store_id ?? '');
            const daily = (await warrantyDaily([storeId], scheme)).get(storeId) ?? {};
            const custom = req.query.avg_from ? readBasis({ mode: 'custom', from: req.query.avg_from, to: req.query.avg_to }) : null;
            res.json({ success: true, stats: warrantyStats(scheme, daily, custom), periods: periodsFor(scheme) });
        } catch (error: any) {
            console.error('[Schemes] target stats:', error);
            res.status(500).json({ error: 'Could not load the warranties' });
        }
    }

    /**
     * Growth and reward for many franchises at once, typed in the grid. A growth
     * sets every period's target from the store's average; changing targets
     * already set needs a reason.
     */
    static async adminTargetTerms(req: Request, res: Response) {
        try {
            const scheme = await loadScheme(req.params.id);
            if (!scheme || scheme.settings.run !== 'targets') return res.status(404).json({ error: 'Target scheme not found' });
            const on = new Set(scheme.eligibility.store_ids ?? []);
            const list = (Array.isArray(req.body?.stores) ? req.body.stores : []).slice(0, 2000);
            const [members]: any = await db.execute('SELECT store_id, terms FROM scheme_participants WHERE scheme_id = ?', [scheme.id]);
            const termsOf = new Map(members.map((m: any) => [String(m.store_id), json<StoreTerms>(m.terms, {})]));
            const periods = periodsFor(scheme);
            const basis = readBasis(req.body?.basis);
            const daily = await warrantyDaily([...on], scheme);
            const changes: TargetChange[] = [];
            const updates: [string, StoreTerms][] = [];
            for (const x of list) {
                const id = String(x?.store_id ?? '');
                if (!on.has(id)) return res.status(400).json({ error: 'A row is for a franchise not on this scheme' });
                const t: StoreTerms = { ...(termsOf.get(id) ?? {}) };
                if ('growth_pct' in (x ?? {})) {
                    if (x.growth_pct === '' || x.growth_pct === null) delete t.growth_pct;
                    else {
                        const g = Number(x.growth_pct);
                        if (!Number.isFinite(g) || g < -100 || g > 1000) return res.status(400).json({ error: 'Growth must be a % between -100 and 1000' });
                        t.growth_pct = g;
                        if (scheme.settings.source === 'warranties') {
                            const avg = averageFor(scheme, daily.get(id) ?? {}, basis);
                            t.basis = basis; t.average = avg;
                            for (const [period, target] of Object.entries(growthTargets(periods, avg, g))) changes.push({ store_id: id, period, target });
                        }
                    }
                }
                if ('tier' in (x ?? {})) {
                    const tier = String(x.tier ?? '');
                    if (scheme.settings.points.tiers.some(z => z.id === tier)) t.tier = tier; else delete t.tier;
                }
                if ('target' in (x ?? {}) && scheme.settings.measure === 'points') {
                    if (x.target === '' || x.target === null) delete t.target;
                    else {
                        const n = Number(x.target);
                        if (!Number.isFinite(n) || n <= 0 || n > 10_000_000) return res.status(400).json({ error: 'A target must be a number of points above 0' });
                        t.target = roundPoints(n);
                        for (const p of periods) changes.push({ store_id: id, period: p.key, target: t.target });
                    }
                }
                if ('reward' in (x ?? {})) {
                    const r = String(x.reward ?? '').trim().slice(0, 160);
                    if (r) t.reward = r; else delete t.reward;
                }
                updates.push([id, t]);
            }
            const reason = String(req.body?.reason ?? '').trim().slice(0, 300) || null;
            await writeFigures(req, scheme, changes, reason);
            for (const [id, t] of updates) {
                await db.execute('UPDATE scheme_participants SET terms = ? WHERE scheme_id = ? AND store_id = ?', [Object.keys(t).length ? JSON.stringify(t) : null, scheme.id, id]);
            }
            log(req, 'SCHEME_TARGET_TERMS_UPDATED', scheme, { stores: list, reason });
            res.json({ success: true, saved: updates.length });
        } catch (error: any) {
            res.status(/reason|must|period|franchise/i.test(error?.message) ? 400 : 500).json({ error: error?.message || 'Could not save' });
        }
    }

    /** Targets and achieved figures typed in the grid (or many at once). */
    static async adminTargetFigures(req: Request, res: Response) {
        try {
            const scheme = await loadScheme(req.params.id);
            if (!scheme || scheme.settings.run !== 'targets') return res.status(404).json({ error: 'Target scheme not found' });
            const changes = readChanges(req.body?.changes, scheme, new Set(scheme.eligibility.store_ids ?? []));
            const n = await writeFigures(req, scheme, changes, String(req.body?.reason ?? '').trim().slice(0, 300) || null);
            log(req, 'SCHEME_TARGETS_UPDATED', scheme, { changes, reason: req.body?.reason ?? null });
            res.json({ success: true, saved: n });
        } catch (error: any) {
            res.status(/reason|must|period|franchise/i.test(error?.message) ? 400 : 500).json({ error: error?.message || 'Could not save' });
        }
    }

    /** Mark one franchise's benefit for a period paid, or not paid. */
    static async adminTargetPaid(req: Request, res: Response) {
        try {
            const scheme = await loadScheme(req.params.id);
            if (!scheme || scheme.settings.run !== 'targets') return res.status(404).json({ error: 'Target scheme not found' });
            const { store_id, period, paid } = req.body ?? {};
            const [[row]]: any = await db.execute('SELECT history, paid_at FROM scheme_targets WHERE scheme_id = ? AND store_id = ? AND period = ?', [scheme.id, String(store_id), String(period)]);
            if (!row) return res.status(404).json({ error: 'No figures for that franchise and period' });
            const history = json<TargetHistory[]>(row.history, []);
            history.push({ at: new Date().toISOString(), by: (req as any).user?.name ?? null, field: 'paid', from: row.paid_at ? 'paid' : 'to pay', to: paid ? 'paid' : 'to pay', reason: String(req.body?.reason ?? '').trim() || null });
            await db.execute(
                'UPDATE scheme_targets SET paid_at = ?, paid_by = ?, history = ? WHERE scheme_id = ? AND store_id = ? AND period = ?',
                [paid ? new Date() : null, paid ? (req as any).user?.id ?? null : null, JSON.stringify(history), scheme.id, String(store_id), String(period)]
            );
            log(req, paid ? 'SCHEME_TARGET_PAID' : 'SCHEME_TARGET_UNPAID', scheme, { store_id, period });
            res.json({ success: true });
        } catch (error: any) {
            console.error('[Schemes] target paid:', error);
            res.status(500).json({ error: 'Could not save' });
        }
    }

    /** Take a franchise off a target scheme: it no longer sees it. Its figures go into the activity log. */
    static async adminTargetRemove(req: Request, res: Response) {
        try {
            const scheme = await loadScheme(req.params.id);
            if (!scheme || scheme.settings.run !== 'targets') return res.status(404).json({ error: 'Target scheme not found' });
            const storeId = String(req.params.storeId);
            const reason = String(req.body?.reason ?? '').trim();
            if (reason.length < 3) return res.status(400).json({ error: 'Give a reason for removing the franchise' });
            const [rows]: any = await db.execute('SELECT * FROM scheme_targets WHERE scheme_id = ? AND store_id = ?', [scheme.id, storeId]);
            await db.execute('DELETE FROM scheme_targets WHERE scheme_id = ? AND store_id = ?', [scheme.id, storeId]);
            await db.execute('DELETE FROM scheme_participants WHERE scheme_id = ? AND store_id = ?', [scheme.id, storeId]);
            const ids = (scheme.eligibility.store_ids ?? []).filter(x => x !== storeId);
            await db.execute('UPDATE schemes SET eligibility = ? WHERE id = ?', [JSON.stringify({ mode: 'stores', store_ids: ids, brand: null }), scheme.id]);
            log(req, 'SCHEME_TARGET_STORE_REMOVED', scheme, { store_id: storeId, reason, figures: rows });
            res.json({ success: true });
        } catch (error: any) {
            console.error('[Schemes] target remove:', error);
            res.status(500).json({ error: 'Could not remove the franchise' });
        }
    }

    /**
     * Targets and achievement from a sheet: rows of store, period, target,
     * achieved. `dry_run` shows what would change; otherwise franchises not yet
     * on the scheme are added (with the scheme's steps) and the figures saved.
     */
    static async adminTargetImport(req: Request, res: Response) {
        try {
            const scheme = await loadScheme(req.params.id);
            if (!scheme || scheme.settings.run !== 'targets') return res.status(404).json({ error: 'Target scheme not found' });
            const rows: TargetImportRow[] = (Array.isArray(req.body?.rows) ? req.body.rows : []).slice(0, 5000).map((r: any, i: number) => ({
                row: Number(r?.row) || i + 2, store: String(r?.store ?? ''), period: r?.period ?? '', target: r?.target ?? '', achieved: r?.achieved ?? '',
            }));
            if (!rows.length) return res.status(400).json({ error: 'The sheet has no rows' });
            const franchises = await allFranchises();
            const periods = periodsFor(scheme);
            const { changes, problems } = planTargetImport(rows, franchises, periods);
            const on = new Set(scheme.eligibility.store_ids ?? []);
            const newStores = [...new Set(changes.map(c => c.store_id).filter(id => !on.has(id)))];
            const names = new Map(franchises.map((f: any) => [f.id, f.name]));
            const summary = {
                rows: rows.length, changes: changes.length, problems,
                new_stores: newStores.map(id => names.get(id) ?? id),
            };
            if (req.body?.dry_run) return res.json({ success: true, dry_run: true, ...summary });
            for (const id of newStores) await enrol(scheme, id, null);
            await writeFigures(req, scheme, changes, String(req.body?.reason ?? '').trim() || 'Imported from a sheet');
            log(req, 'SCHEME_TARGETS_IMPORTED', scheme, { rows: rows.length, changes: changes.length, new_stores: newStores.length });
            res.json({ success: true, ...summary });
        } catch (error: any) {
            console.error('[Schemes] target import:', error);
            res.status(500).json({ error: error?.message || 'Could not import' });
        }
    }

    /** Sell More Earn More: every store that opted, its type, points by month and reward requests. */
    static async adminSellMore(req: Request, res: Response) {
        try {
            const scheme = await loadScheme(req.params.id);
            if (!scheme || !isSellMore(scheme.id)) return res.status(404).json({ error: 'Scheme not found' });
            res.json({ success: true, ...(await sellMoreAdminStores(scheme)) });
        } catch (error: any) {
            console.error('[Schemes] sell more:', error);
            res.status(500).json({ error: 'Could not load the stores' });
        }
    }

    /** One opted store's points day by day. */
    static async adminSellMoreStore(req: Request, res: Response) {
        try {
            const scheme = await loadScheme(req.params.id);
            if (!scheme || !isSellMore(scheme.id)) return res.status(404).json({ error: 'Scheme not found' });
            const [[p]]: any = await db.execute('SELECT terms FROM scheme_participants WHERE scheme_id = ? AND store_id = ?', [scheme.id, req.params.storeId]);
            const terms = json<any>(p?.terms, {});
            if (optionOf(terms) !== 'sell_more') return res.status(404).json({ error: 'This store has not opted' });
            const rows = (await sellMoreRows(scheme, [req.params.storeId])).get(req.params.storeId) ?? [];
            const rule = scheme.settings.points;
            const months = sellMoreMonths(scheme);
            const monthTerms = (await sellMoreMonthTerms(scheme.id, [req.params.storeId])).get(req.params.storeId);
            const rewards = (await sellMoreRewards(scheme.id, [req.params.storeId])).get(req.params.storeId);
            res.json({
                success: true,
                months: months.map(m => {
                    const d = adminMonth(scheme, rows, m, months, monthTerms);
                    const storeDay = new Map(d.plain.days.map(x => [x.date, x.points]));
                    return {
                        key: m.key, label: m.label, points: d.calc.points, store_points: d.plain.points, warranties: d.calc.warranties, no_series: d.calc.no_series,
                        reward: rewards?.get(m.key)?.at(-1) ?? null,
                        series: seriesInMonth(rows, rule, m.key, scheme.starts_on, scheme.ends_on, d.tier_obj),
                        days: d.calc.days.map(x => ({ ...x, store_points: storeDay.get(x.date) ?? 0 })),
                    };
                }),
            });
        } catch (error: any) {
            console.error('[Schemes] sell more store:', error);
            res.status(500).json({ error: 'Could not load the store' });
        }
    }

    /** For the edit form: every store a target can be set for, Option 1 first, with its targets by month. */
    static async adminSellMoreTargets(req: Request, res: Response) {
        try {
            const scheme = await loadScheme(req.params.id);
            if (!scheme || !isSellMore(scheme.id)) return res.status(404).json({ error: 'Scheme not found' });
            const [parts]: any = await db.execute('SELECT store_id, terms FROM scheme_participants WHERE scheme_id = ?', [scheme.id]);
            const optionFor = new Map<string, string | null>(parts.map((p: any) => [String(p.store_id), optionOf(json<any>(p.terms, {}))]));
            const stores = (await allFranchises()).filter((f: any) => optionFor.get(f.id) !== 'buy_more');
            const [rows]: any = await db.execute('SELECT store_id, month, target FROM scheme_store_months WHERE scheme_id = ? AND target IS NOT NULL', [scheme.id]);
            const targets = new Map<string, Record<string, number>>();
            for (const r of rows) targets.set(String(r.store_id), { ...(targets.get(String(r.store_id)) ?? {}), [r.month]: Number(r.target) });
            const sofar = sellMoreMonths(scheme);
            res.json({
                success: true,
                months: periodsOf(scheme.starts_on, scheme.ends_on, 'month').map(m => ({ key: m.key, label: m.label })),
                current: sofar[sofar.length - 1].key,
                stores: stores
                    .map((f: any) => ({ store_id: f.id, store_name: f.name, store_code: f.code, city: f.city, state: f.state, option: optionFor.get(f.id) ?? null, targets: targets.get(f.id) ?? {} }))
                    .sort((a: any, b: any) => Number(Boolean(b.option)) - Number(Boolean(a.option)) || a.store_name.localeCompare(b.store_name)),
            });
        } catch (error: any) {
            console.error('[Schemes] targets:', error);
            res.status(500).json({ error: 'Could not load the stores' });
        }
    }

    /** Save targets typed in the edit form: { month: { storeId: number or blank } }. A blank clears the target. */
    static async adminSellMoreTargetsSave(req: Request, res: Response) {
        try {
            const scheme = await loadScheme(req.params.id);
            if (!scheme || !isSellMore(scheme.id)) return res.status(404).json({ error: 'Scheme not found' });
            const months = new Set(periodsOf(scheme.starts_on, scheme.ends_on, 'month').map(m => m.key));
            const [parts]: any = await db.execute('SELECT store_id, terms FROM scheme_participants WHERE scheme_id = ?', [scheme.id]);
            const optionFor = new Map<string, string | null>(parts.map((p: any) => [String(p.store_id), optionOf(json<any>(p.terms, {}))]));
            const allowed = new Set((await allFranchises()).map((f: any) => f.id as string).filter((id: string) => optionFor.get(id) !== 'buy_more'));

            const changes: { store: string; month: string; target: number | null }[] = [];
            for (const [month, forMonth] of Object.entries((req.body?.targets ?? {}) as Record<string, Record<string, unknown>>)) {
                if (!months.has(month)) return res.status(400).json({ error: 'That month is not in the program' });
                for (const [store, raw] of Object.entries(forMonth ?? {})) {
                    if (!allowed.has(store)) return res.status(400).json({ error: "A target can't be set for one of these stores" });
                    const blank = raw === null || String(raw).trim() === '';
                    const n = Number(raw);
                    if (!blank && (!Number.isFinite(n) || n <= 0 || n > 1000000)) return res.status(400).json({ error: 'A target should be a number above 0' });
                    changes.push({ store, month, target: blank ? null : Math.round(n * 100) / 100 });
                }
            }
            const by = (req as any).user?.id ?? null;
            for (const c of changes) {
                await db.execute(
                    `INSERT INTO scheme_store_months (scheme_id, store_id, month, target, updated_by) VALUES (?, ?, ?, ?, ?)
                     ON DUPLICATE KEY UPDATE target = VALUES(target), updated_by = VALUES(updated_by)`,
                    [scheme.id, c.store, c.month, c.target, by]
                );
            }
            if (changes.length) log(req, 'SCHEME_TARGETS_SET', scheme, { changes });
            res.json({ success: true, saved: changes.length });
        } catch (error: any) {
            console.error('[Schemes] targets save:', error);
            res.status(500).json({ error: 'Could not save the targets' });
        }
    }

    /** Set an opted store's category and/or target for one month. Reaching the target opens the store's request for that month. */
    static async adminSellMoreMonth(req: Request, res: Response) {
        try {
            const scheme = await loadScheme(req.params.id);
            if (!scheme || !isSellMore(scheme.id)) return res.status(404).json({ error: 'Scheme not found' });
            const storeId = String(req.body?.store_id ?? '');
            const month = String(req.body?.month ?? '');
            const [[p]]: any = await db.execute('SELECT terms FROM scheme_participants WHERE scheme_id = ? AND store_id = ?', [scheme.id, storeId]);
            if (optionOf(json<any>(p?.terms, {})) !== 'sell_more') return res.status(404).json({ error: 'This store has not opted' });
            if (!sellMoreMonths(scheme).some(m => m.key === month)) return res.status(400).json({ error: 'That month is not open' });

            const [[now]]: any = await db.execute('SELECT tier, target FROM scheme_store_months WHERE scheme_id = ? AND store_id = ? AND month = ?', [scheme.id, storeId, month]);
            let tier: string | null = now?.tier ?? null;
            let target: number | null = now?.target == null ? null : Number(now.target);
            if (req.body?.tier !== undefined) {
                const t = scheme.settings.points.tiers.find(x => x.id === req.body.tier);
                if (!t) return res.status(400).json({ error: 'Pick a category' });
                tier = t.id;
            }
            if (req.body?.target !== undefined) {
                if (req.body.target === null || req.body.target === '') target = null;
                else {
                    const n = Number(req.body.target);
                    if (!Number.isFinite(n) || n <= 0 || n > 1000000) return res.status(400).json({ error: 'The target should be a number above 0' });
                    target = Math.round(n * 100) / 100;
                }
            }
            await db.execute(
                `INSERT INTO scheme_store_months (scheme_id, store_id, month, tier, target, updated_by) VALUES (?, ?, ?, ?, ?, ?)
                 ON DUPLICATE KEY UPDATE tier = VALUES(tier), target = VALUES(target), updated_by = VALUES(updated_by)`,
                [scheme.id, storeId, month, tier, target, (req as any).user?.id ?? null]
            );
            log(req, 'SCHEME_STORE_MONTH_SET', scheme, { store_id: storeId, month, tier, target, was: now ?? null });
            res.json({ success: true });
        } catch (error: any) {
            console.error('[Schemes] sell more month:', error);
            res.status(500).json({ error: 'Could not save' });
        }
    }

    /** Open the program to every franchise, or pause it so only the scheme's own stores can see it. */
    static async adminSellMoreLive(req: Request, res: Response) {
        try {
            const scheme = await loadScheme(req.params.id);
            if (!scheme || !isSellMore(scheme.id)) return res.status(404).json({ error: 'Scheme not found' });
            const live = req.body?.live === true;
            const { live: _was, ...rest } = scheme.settings;
            await db.execute('UPDATE schemes SET settings = ? WHERE id = ?', [JSON.stringify(live ? { ...rest, live: true } : rest), scheme.id]);
            log(req, live ? 'SCHEME_MADE_LIVE' : 'SCHEME_PAUSED', scheme, {});
            res.json({ success: true, live });
        } catch (error: any) {
            console.error('[Schemes] program live:', error);
            res.status(500).json({ error: 'Could not change it' });
        }
    }

    /** Which groups and single stores the program is open to. */
    static async adminSellMoreAudience(req: Request, res: Response) {
        try {
            const scheme = await loadScheme(req.params.id);
            if (!scheme || !isSellMore(scheme.id)) return res.status(404).json({ error: 'Scheme not found' });
            const audience = readAudience(req.body);
            // Stores are assigned manually now; the distributor group must stay
            // off so stale admin-screen payloads cannot reopen it.
            audience.groups.distributors = false;
            const stores = await programStores();
            const valid = new Set(stores.filter((s: any) => inAudience(s, audience) || audience.assignments[s.id]).map((s: any) => s.id));
            for (const [storeId, option] of Object.entries(audience.assignments)) {
                const store = stores.find((s: any) => s.id === storeId);
                if (!store || !valid.has(storeId) || !optionAllowed(option, store)) delete audience.assignments[storeId];
            }
            // An explicit option assignment also makes the store visible. This
            // lets the admin bulk-hide unassigned stores with “Never show” and
            // later reveal one simply by assigning Option 1 or 2.
            const assignedIds = new Set(Object.keys(audience.assignments));
            audience.exclude = audience.exclude.filter(id => !assignedIds.has(id));
            audience.include = [...new Set([...audience.include, ...assignedIds])];
            const previous = readAudience(scheme.settings.audience);
            /* A distributor's own store can't be newly put on Buy More (an existing assignment stays until changed). */
            const own = await distributorOwnStores(Object.keys(audience.assignments));
            const wrong = Object.entries(audience.assignments)
                .filter(([id, option]) => option === 'buy_more' && own.has(id) && previous.assignments[id] !== 'buy_more').map(([id]) => own.get(id)!);
            if (wrong.length) return res.status(400).json({ error: `${wrong.join(', ')} ${wrong.length === 1 ? 'is a distributor\'s own store' : 'are distributors\' own stores'}: put ${wrong.length === 1 ? 'it' : 'them'} on Sell More Earn More, not Buy More` });
            for (const storeId of Object.keys(previous.assignments)) {
                if (audience.assignments[storeId]) continue;
                await db.execute(
                    `UPDATE scheme_participants SET terms = JSON_REMOVE(COALESCE(terms, '{}'), '$.option', '$.source', '$.opted_at')
                     WHERE scheme_id = ? AND store_id = ? AND JSON_EXTRACT(terms, '$.source') = '"admin"'`,
                    [scheme.id, storeId]
                );
            }
            await db.execute('UPDATE schemes SET settings = ? WHERE id = ?', [JSON.stringify({ ...scheme.settings, audience }), scheme.id]);
            for (const [storeId, option] of Object.entries(audience.assignments)) {
                await db.execute('INSERT IGNORE INTO scheme_participants (scheme_id, store_id) VALUES (?, ?)', [scheme.id, storeId]);
                await db.execute(
                    `UPDATE scheme_participants SET terms = JSON_SET(COALESCE(terms, '{}'), '$.option', ?, '$.source', 'admin', '$.opted_at', ?)
                     WHERE scheme_id = ? AND store_id = ?`,
                    [option, new Date().toISOString(), scheme.id, storeId]
                );
            }
            log(req, 'SCHEME_AUDIENCE_SET', scheme, { was: readAudience(scheme.settings.audience), now: audience });
            res.json({ success: true });
        } catch (error: any) {
            console.error('[Schemes] audience:', error);
            res.status(500).json({ error: 'Could not save' });
        }
    }

    /** The whole program at a glance: what's waiting, who chose what, and the totals. */
    static async adminSellMoreProgram(req: Request, res: Response) {
        try {
            const scheme = await loadScheme(req.params.id);
            if (!scheme || !isSellMore(scheme.id)) return res.status(404).json({ error: 'Scheme not found' });
            const [parts]: any = await db.execute('SELECT store_id, terms FROM scheme_participants WHERE scheme_id = ?', [scheme.id]);
            const audience = readAudience(scheme.settings.audience);
            const optionFor = new Map<string, string | null>(parts.map((p: any) => [String(p.store_id), optionOf(json<any>(p.terms, {})) ?? audience.assignments[String(p.store_id)] ?? null]));
            const everyone = await programStores();
            const franchises = everyone.filter((s: any) => inAudience(s, audience) || Boolean(audience.assignments[s.id]));
            const months = sellMoreMonths(scheme);
            const current = months[months.length - 1];
            const sell = franchises.filter((f: any) => optionFor.get(f.id) === 'sell_more').map((f: any) => f.id as string);
            const rows = await sellMoreRows(scheme, sell);
            const monthTerms = await sellMoreMonthTerms(scheme.id, sell);
            let points = 0, noSeries = 0, noTarget = 0;
            for (const id of sell) {
                const d = adminMonth(scheme, rows.get(id) ?? [], current, months, monthTerms.get(id));
                points += d.calc.points; noSeries += d.calc.no_series;
                if (d.target === null) noTarget++;
            }
            const [[invoices]]: any = await db.execute(
                `SELECT SUM(status = 'pending') AS waiting, MIN(CASE WHEN status = 'pending' THEN created_at END) AS oldest FROM scheme_buy_invoices WHERE scheme_id = ? AND ${BUY_MORE_ONLY}`, [scheme.id]);
            const [[thai]]: any = await db.execute(
                "SELECT SUM(status = 'pending') AS waiting, MIN(CASE WHEN status = 'pending' THEN created_at END) AS oldest FROM scheme_buy_invoices WHERE scheme_id = ? AND track = 'thailand'", [scheme.id]);
            const [approved]: any = await db.execute(`SELECT sets FROM scheme_buy_invoices WHERE scheme_id = ? AND status = 'approved' AND ${BUY_MORE_ONLY}`, [scheme.id]);
            const [[free]]: any = await db.execute(
                `SELECT SUM(status = 'requested') AS waiting, SUM(CASE WHEN status = 'approved' THEN offer1_qty + offer2_qty ELSE 0 END) AS given FROM scheme_free_sets WHERE scheme_id = ?`, [scheme.id]);
            const [[rewards]]: any = await db.execute(
                `SELECT SUM(status = 'requested') AS waiting, SUM(status = 'sent') AS sent FROM scheme_reward_requests WHERE scheme_id = ?`, [scheme.id]);
            res.json({
                success: true,
                live: scheme.settings.live === true,
                preview_stores: everyone.filter((f: any) => (scheme.eligibility.store_ids ?? []).includes(f.id)).map((f: any) => f.name),
                audience,
                stores: everyone.map((s: any) => ({ id: s.id, name: s.name, code: s.code, city: s.city, state: s.state, group: groupOf(s), option: optionFor.get(s.id) ?? null, assignment: audience.assignments[s.id] ?? null })),
                month_label: current.label,
                franchises: franchises.length, option1: sell.length,
                option2: franchises.filter((f: any) => optionFor.get(f.id) === 'buy_more').length,
                not_chosen: franchises.filter((f: any) => !optionFor.get(f.id)).map((f: any) => ({ id: f.id, name: f.name, code: f.code, city: f.city, state: f.state, brand: f.brand })),
                invoices_waiting: Number(invoices?.waiting) || 0, oldest_invoice: invoices?.oldest ?? null,
                thailand_waiting: Number(thai?.waiting) || 0, oldest_thailand: thai?.oldest ?? null,
                redeem_waiting: Number(free?.waiting) || 0, free_given: Number(free?.given) || 0,
                reward_waiting: Number(rewards?.waiting) || 0, rewards_sent: Number(rewards?.sent) || 0,
                no_target: noTarget, month_points: Math.round(points * 100) / 100, no_series: noSeries,
                sets_approved: approved.reduce((n: number, r: any) => n + setsTotal(readSets(json(r.sets, {}))), 0),
            });
        } catch (error: any) {
            console.error('[Schemes] program:', error);
            res.status(500).json({ error: 'Could not load the program' });
        }
    }

    /**
     * The detailed view (11 Dec 2026): everything about the program on one
     * screen, read only. Option 1 by month, Option 2 counted by the old rule
     * and by the value rule side by side, the Thailand scheme, every
     * invoice, and who takes part in what.
     */
    static async adminProgramReport(req: Request, res: Response) {
        try {
            const scheme = await loadScheme(req.params.id);
            if (!scheme || !isSellMore(scheme.id)) return res.status(404).json({ error: 'Scheme not found' });
            const [parts]: any = await db.execute(
                `SELECT sp.store_id, sp.terms, vd.user_id, a.name AS asm, vd.store_name, vd.store_code, vd.city, vd.state, vd.is_franchise, COALESCE(vd.allowed_brands, 'AF') AS brand
                   FROM scheme_participants sp JOIN vendor_details vd ON vd.id = sp.store_id LEFT JOIN asms a ON a.id = vd.asm_id WHERE sp.scheme_id = ?`, [scheme.id]);
            const [invRows]: any = await db.execute('SELECT * FROM scheme_buy_invoices WHERE scheme_id = ? ORDER BY created_at DESC', [scheme.id]);
            const [claimRows]: any = await db.execute('SELECT id, store_id, offer, offer1_qty, offer2_qty, used, status, note, requested_at, sent_at FROM scheme_free_sets WHERE scheme_id = ?', [scheme.id]);
            const [thaiClaimRows]: any = await db.execute('SELECT * FROM scheme_thailand_claims WHERE scheme_id = ? ORDER BY requested_at DESC', [scheme.id]);
            const thaiClaims = thaiClaimRows.map(readThailandClaim);
            const [dists]: any = await db.execute('SELECT id, name FROM distributors');
            const distName = new Map<string, string>(dists.map((d: any) => [String(d.id), String(d.name)]));
            /* For the download: each store's distributors, and who reviewed an invoice. */
            const [maps]: any = await db.execute('SELECT fd.franchise_user_id AS u, TRIM(d.name) AS name FROM franchise_distributors fd JOIN distributors d ON d.id = fd.distributor_id ORDER BY d.name');
            const distsOf = new Map<string, string[]>();
            for (const m of maps) distsOf.set(String(m.u), [...(distsOf.get(String(m.u)) ?? []), String(m.name)]);
            const [reviewers]: any = await db.execute('SELECT DISTINCT p.id, p.name FROM scheme_buy_invoices i JOIN profiles p ON p.id = i.reviewed_by WHERE i.scheme_id = ?', [scheme.id]);
            const reviewer = new Map<string, string>(reviewers.map((x: any) => [String(x.id), String(x.name ?? '').trim()]));
            const store = new Map<string, any>(parts.map((p: any) => [String(p.store_id), p]));
            const info = (id: string) => {
                const p = store.get(id);
                return { store_id: id, store_name: String(p?.store_name ?? 'Store').trim(), store_code: p?.store_code ?? null, city: p?.city ?? null, state: p?.state ?? null,
                    type: !p ? null : p.is_franchise ? String(p.brand ?? 'AF').toUpperCase() : 'Distributor', option: p ? optionOf(json<any>(p.terms, {})) : null,
                    distributors: distsOf.get(String(p?.user_id)) ?? [], asm: p?.asm ?? null };
            };
            const invoices = invRows.map((r: any) => {
                const i = readInvoice(r);
                return {
                    ...info(i.store_id), id: i.id, track: r.track === 'thailand' ? 'thailand' : 'buy_more', invoice_no: i.invoice_no, invoice_date: i.invoice_date,
                    status: i.status, sets: i.sets, thailand_sets: readThailandSets(r.thailand_sets), review_note: i.review_note, reviewed_at: i.reviewed_at, reviewed_by: reviewer.get(String(r.reviewed_by)) || null, created_at: i.created_at,
                    files: i.files.map(({ sha256: _h, ...f }: any) => f),
                    added_by: i.added_by_admin ? `Head office (${i.added_by_admin})` : i.added_by_distributor_id ? (distName.get(i.added_by_distributor_id) ?? 'Distributor') : 'Store',
                };
            });
            const ids = [...new Set<string>([...parts.map((p: any) => String(p.store_id)), ...invoices.map((i: any) => i.store_id)])];

            /* Stores on Option 2 that never sent a Buy More invoice have nothing to count: they are only in `stores`. */
            const buy = ids.filter(id => info(id).option === 'buy_more' && invoices.some((i: any) => i.store_id === id && i.track === 'buy_more')).map(id => {
                const mine = invoices.filter((i: any) => i.store_id === id && i.track === 'buy_more');
                const claims = claimRows.filter((c: any) => String(c.store_id) === id);
                const b = buyBalance(mine, claims);
                const count = (st: string) => mine.filter((i: any) => i.status === st).length;
                const now = valueSplit(b.available);
                const requested = claims.filter((c: any) => c.status === 'requested').reduce((n: number, c: any) => n + pickTotal(pickOf(c)), 0);
                /* A waiting request's sets are still in the free sets the rule counts now. */
                const asked = Math.min(now.free, requested);
                const given = claims.filter((c: any) => c.status === 'approved').map((c: any) => ({ sets: pickTotal(pickOf(c)), used: readSets(json(c.used, {})) }));
                return {
                    ...info(id), sent: mine.length, approved_invoices: count('approved'), waiting: count('pending'), rejected: count('rejected'),
                    approved: b.approved, used: b.used, available: b.available, old: oldSplit(b.available), new: now,
                    requested, given: b.rewards,
                    foc: foc(b.rewards, asked, now.free - asked), sold: buySold(b.approved, given, now),
                };
            });

            const thai = ids.map(id => {
                const mine = invoices.filter((i: any) => i.store_id === id && i.track === 'thailand');
                if (!mine.length) return null;
                const claims = thaiClaims.filter((c: any) => c.store_id === id);
                const q = thailandStanding(thailandSetsOf(mine), claims);
                const sum = (st: ThailandClaim['status'], k: 'qualifications' | 'trips' | 'amaze') => claims.filter((c: any) => c.status === st).reduce((n: number, c: any) => n + c[k], 0);
                const chosen = (st: ThailandClaim['status']) => ({ trips: sum(st, 'trips'), covers: (sum(st, 'qualifications') - sum(st, 'trips')) * COVERS_PER_QUALIFICATION });
                const got = foc(sum('approved', 'amaze'), sum('requested', 'amaze'), q.amaze_left);
                return {
                    ...info(id), sent: mine.length, approved_invoices: mine.filter((i: any) => i.status === 'approved').length,
                    waiting: mine.filter((i: any) => i.status === 'pending').length, rejected: mine.filter((i: any) => i.status === 'rejected').length,
                    sportz: q.sportz, any: q.any, option1: q.option1, option2: q.option2, qualifications: q.qualifications,
                    amaze: q.amaze, left: q.left, approved_reward: chosen('approved'), waiting_reward: chosen('requested'),
                    foc: got, sold: thailandSold(q, got.total),
                    buy_more_invoices: invoices.filter((i: any) => i.store_id === id && i.track === 'buy_more' && i.status !== 'rejected').length,
                };
            }).filter(Boolean);

            const sell = await sellMoreAdminStores(scheme, true);
            const sellStores = sell.stores.map((s: any) => {
                const list = Object.values(s.months) as any[];
                /* A month never owes less than what was already asked for or sent. */
                const ready = (m: any) => Math.max(0, m.earned_sets - m.claimed_sets);
                const add = (f: (m: any) => number) => list.reduce((n, m) => n + f(m), 0);
                return {
                    ...s, months: Object.fromEntries(Object.entries(s.months).map(([k, { products: _p, ...m }]: any) => [k, m])),
                    foc: foc(add(m => m.sent_sets), add(m => m.claimed_sets - m.sent_sets), add(ready)),
                    sold: mergeSold(list.flatMap(m => sellSold(m.products, m.claimed_sets + ready(m)))),
                };
            });

            const rewardRows = [...(await sellMoreRewards(scheme.id, sell.stores.map((s: any) => s.store_id))).values()].flatMap(m => [...m.values()].flat());
            res.json({
                success: true, generated_at: new Date().toISOString(),
                sell: {
                    ...sell, stores: sellStores,
                    products: sell.stores.flatMap((s: any) => Object.entries(s.months).flatMap(([month, m]: any) => m.products.map((x: any) => ({ store_id: s.store_id, month, ...x })))),
                    requests: rewardRows.map((x: any) => ({ store_id: x.store_id, month: x.month, sets: x.sets, points: x.points, status: x.status, note: x.note ?? null, requested_at: x.requested_at, sent_at: x.sent_at })),
                },
                free_requests: claimRows.map((c: any) => ({ store_id: String(c.store_id), offer1: pickOf(c).offer1, offer2: pickOf(c).offer2, used: c.used ? readSets(json(c.used, {})) : null, status: c.status, note: c.note ?? null, requested_at: c.requested_at, sent_at: c.sent_at })),
                thailand_requests: thaiClaims,
                buy, thailand: thai, invoices,
                stores: ids.map(id => info(id)),
            });
        } catch (error: any) {
            console.error('[Schemes] program report:', error);
            res.status(500).json({ error: 'Could not load the detailed view' });
        }
    }

    /**
     * Mark one store's month as sent, asked for or not. Undoing goes back to the
     * store's request, or removes the row when the store never asked.
     */
    static async adminSellMoreReward(req: Request, res: Response) {
        try {
            const scheme = await loadScheme(req.params.id);
            if (!scheme || !isSellMore(scheme.id)) return res.status(404).json({ error: 'Scheme not found' });
            const storeId = String(req.body?.store_id ?? '');
            const month = String(req.body?.month ?? '');
            const [[p]]: any = await db.execute('SELECT terms FROM scheme_participants WHERE scheme_id = ? AND store_id = ?', [scheme.id, storeId]);
            if (optionOf(json<any>(p?.terms, {})) !== 'sell_more') return res.status(404).json({ error: 'This store has not opted' });
            const months = sellMoreMonths(scheme);
            if (!months.some(m => m.key === month)) return res.status(400).json({ error: 'That month is not open' });
            const by = (req as any).user?.id ?? null;
            const [[latest]]: any = await db.execute('SELECT MAX(slab_no) AS slab_no FROM scheme_reward_requests WHERE scheme_id = ? AND store_id = ? AND month = ?', [scheme.id, storeId, month]);
            const slabNo = Math.max(1, Number(req.body?.slab_no) || Number(latest?.slab_no) || 1);
            if (req.body?.status === 'sent') {
                const note = String(req.body?.note ?? '').trim().slice(0, 500) || null;
                const rows = (await sellMoreRows(scheme, [storeId])).get(storeId) ?? [];
                const plain = earned(rows, worthOf(scheme.settings.points), months, scheme.starts_on, scheme.ends_on).months.find(m => m.key === month)?.points ?? 0;
                /* Sent without a request: it is for the sets due now by the table (a request keeps its own). */
                const due = ((await sellMoreForStore(scheme, storeId)).months as any[]).find(m => m.key === month)?.reward_slab;
                const sets = due && due.to_next === 0 ? Math.max(1, Number(due.sets) || 1) : 1;
                await db.execute(
                    `INSERT INTO scheme_reward_requests (id, scheme_id, store_id, month, slab_no, points, sets, status, source, note, sent_at, sent_by)
                     VALUES (?, ?, ?, ?, ?, ?, ?, 'sent', 'admin', ?, NOW(), ?)
                     ON DUPLICATE KEY UPDATE status = 'sent', note = VALUES(note), sent_at = NOW(), sent_by = VALUES(sent_by)`,
                    [uuidv4(), scheme.id, storeId, month, slabNo, plain, sets, note, by]
                );
            } else {
                await db.execute(`DELETE FROM scheme_reward_requests WHERE scheme_id = ? AND store_id = ? AND month = ? AND slab_no = ? AND source = 'admin'`, [scheme.id, storeId, month, slabNo]);
                await db.execute(
                    `UPDATE scheme_reward_requests SET status = 'requested', note = NULL, sent_at = NULL, sent_by = NULL WHERE scheme_id = ? AND store_id = ? AND month = ? AND slab_no = ?`,
                    [scheme.id, storeId, month, slabNo]
                );
            }
            log(req, req.body?.status === 'sent' ? 'SCHEME_REWARD_SENT' : 'SCHEME_REWARD_UNDONE', scheme, { store_id: storeId, month, note: req.body?.note ?? null });
            res.json({ success: true });
        } catch (error: any) {
            console.error('[Schemes] sell more reward:', error);
            res.status(500).json({ error: 'Could not update the reward' });
        }
    }

    /** Option 2 for the admin: every store that opted, every invoice, every free set. */
    static async adminBuyMore(req: Request, res: Response) {
        try {
            const scheme = await loadScheme(req.params.id);
            if (!scheme || !isSellMore(scheme.id)) return res.status(404).json({ error: 'Scheme not found' });
            const [parts]: any = await db.execute(
                `SELECT sp.store_id, sp.joined_at, sp.terms, vd.user_id, vd.store_name, vd.store_code, vd.city, vd.state, COALESCE(vd.allowed_brands, 'AF') AS brand
                   FROM scheme_participants sp JOIN vendor_details vd ON vd.id = sp.store_id WHERE sp.scheme_id = ?`,
                [scheme.id]
            );
            const opted = parts.map((p: any) => ({ ...p, terms: json<any>(p.terms, {}) })).filter((p: any) => optionOf(p.terms) === 'buy_more');
            const names = new Map<string, any>(opted.map((p: any) => [String(p.store_id), p]));
            const [invoiceRows]: any = await db.execute(`SELECT * FROM scheme_buy_invoices WHERE scheme_id = ? AND ${BUY_MORE_ONLY} ORDER BY created_at DESC`, [scheme.id]);
            const invoices = invoiceRows.map(readInvoice);
            const [claimRows]: any = await db.execute("SELECT id, store_id, offer, offer1_qty, offer2_qty, used, status, note, requested_at, sent_at FROM scheme_free_sets WHERE scheme_id = ? ORDER BY status = 'requested' DESC, requested_at DESC", [scheme.id]);
            const label = (id: string) => ({ store_name: String(names.get(id)?.store_name ?? 'Store').trim(), city: names.get(id)?.city ?? null });
            /* Which distributors each store is mapped to, and who added each invoice. */
            const [maps]: any = await db.execute('SELECT fd.franchise_user_id, d.id, d.name, d.city FROM franchise_distributors fd JOIN distributors d ON d.id = fd.distributor_id');
            const distsOf = new Map<string, { id: string; name: string; city: string | null }[]>();
            for (const m of maps) distsOf.set(String(m.franchise_user_id), [...(distsOf.get(String(m.franchise_user_id)) ?? []), { id: String(m.id), name: m.name, city: m.city ?? null }]);
            const [allDists]: any = await db.execute('SELECT d.id, d.name, vd.is_franchise, vd.store_name FROM distributors d LEFT JOIN vendor_details vd ON vd.user_id = d.profile_id');
            /* A distributor that is also a franchise, for its tag. */
            /* A distributor with its own name, apart from its store's (15 Dec 2026: Avs Motors), is shown as the distributor only. */
            const alsoFranchise = new Set<string>(allDists.filter((d: any) => Boolean(d.is_franchise) && String(d.name ?? '').trim().toLowerCase() === String(d.store_name ?? '').trim().toLowerCase()).map((d: any) => String(d.id)));
            /* The stores switched on for each distributor: its numbers count only those. */
            const [shownRows]: any = await db.execute('SELECT distributor_id, store_id FROM scheme_distributor_stores WHERE scheme_id = ?', [scheme.id]);
            const shownSet = new Map<string, Set<string>>();
            for (const r of shownRows) shownSet.set(String(r.distributor_id), (shownSet.get(String(r.distributor_id)) ?? new Set()).add(String(r.store_id)));
            const [addRows]: any = await db.execute('SELECT distributor_id, can_add FROM scheme_distributor_access WHERE scheme_id = ?', [scheme.id]);
            const addBy = new Map<string, boolean>(addRows.map((r: any) => [String(r.distributor_id), Boolean(r.can_add)]));
            const distName = new Map<string, string>(allDists.map((d: any) => [String(d.id), String(d.name)]));
            /* Thailand FOC Amaze sets are given through Buy More (16 Dec 2026): admin sees them with the store's Buy More free sets. */
            const thai = await thailandForStores(scheme, opted.map((p: any) => String(p.store_id)));
            const balances = new Map<string, ReturnType<typeof buyBalance>>();
            const balanceOf = (id: string) => {
                if (!balances.has(id)) balances.set(id, buyBalance(invoices.filter((i: any) => i.store_id === id), claimRows.filter((c: any) => String(c.store_id) === id)));
                return balances.get(id)!;
            };
            res.json({
                success: true,
                /* The seat cover names the invoice reader looks for when the admin adds an invoice. */
                products: await seatCoverNames(scheme),
                stores: opted.map((p: any) => {
                    const id = String(p.store_id);
                    const claims = claimRows.filter((c: any) => String(c.store_id) === id);
                    const b = balanceOf(id);
                    return {
                        store_id: id, store_name: String(p.store_name ?? '').trim(), store_code: p.store_code ?? null, city: p.city ?? null, state: p.state ?? null, brand: p.brand,
                        distributors: (distsOf.get(String(p.user_id)) ?? []).map(d => d.name),
                        distributor_list: (distsOf.get(String(p.user_id)) ?? []).map(d => ({ id: d.id, name: d.name })),
                        opted_at: p.terms.opted_at ?? p.joined_at, approved: b.approved, used: b.used, available: b.available, eligibility: b.eligibility, rewards: b.rewards,
                        waiting_sets: invoices.filter((i: any) => i.store_id === id && i.status === 'pending').reduce((n: number, i: any) => n + setsTotal(i.sets), 0),
                        requests: claims.filter((c: any) => c.status === 'requested').length,
                        thailand: (() => {
                            const t = thai.get(id);
                            return t ? { amaze_left: t.amaze_left, claims: t.claims.map((c: any) => ({ status: c.status, amaze: c.amaze })) } : null;
                        })(),
                    };
                }),
                invoices: invoices.map((i: any) => ({ ...i, ...label(i.store_id), added_by: i.added_by_distributor_id ? (distName.get(i.added_by_distributor_id) ?? 'Distributor') : null, files: i.files.map(({ sha256: _h, ...f }: any) => f) })),
                distributors: (() => {
                    const rows = new Map<string, { id: string; name: string; city: string | null; stores: Set<string> }>();
                    for (const p of opted) for (const d of distsOf.get(String(p.user_id)) ?? []) {
                        if (!rows.has(d.id)) rows.set(d.id, { ...d, stores: new Set() });
                        rows.get(d.id)!.stores.add(String(p.store_id));
                    }
                    return [...rows.values()].map(r => {
                        const ids = [...r.stores].filter(id => shownSet.get(r.id)?.has(id));
                        const mine = invoices.filter((i: any) => ids.includes(i.store_id));
                        const approved = ids.reduce((n, id) => n + setsTotal(balanceOf(id).approved), 0);
                        return {
                            id: r.id, name: r.name, city: r.city, also_franchise: alsoFranchise.has(r.id), stores: r.stores.size, shown: ids.length, can_add: addBy.get(r.id) ?? true,
                            /* Its stores in the scheme, for the admin's store-by-store view; the totals count only those shown to it. */
                            store_ids: [...r.stores], shown_ids: ids,
                            stores_active: ids.filter(id => mine.some((i: any) => i.store_id === id && i.status === 'approved')).length,
                            approved_sets: approved,
                            waiting_sets: mine.filter((i: any) => i.status === 'pending').reduce((n: number, i: any) => n + setsTotal(i.sets), 0),
                            available_sets: ids.reduce((n, id) => n + balanceOf(id).eligibility.total, 0),
                            ready: ids.filter(id => balanceOf(id).eligibility.split.free > 0).length,
                            free_sets: ids.reduce((n, id) => n + balanceOf(id).rewards, 0),
                            invoices_added: invoices.filter((i: any) => i.added_by_distributor_id === r.id).length,
                            invoices_by_stores: mine.filter((i: any) => !i.added_by_distributor_id && !i.added_by_admin).length,
                        };
                    });
                })(),
                free_sets: claimRows.map((c: any) => {
                    const id = String(c.store_id);
                    const b = balanceOf(id);
                    const pick = pickOf(c);
                    return {
                        ...c, store_id: id, ...label(id), available: b.available, pick,
                        /* The most of each offer the store's sets make now, taking that offer alone. */
                        limits: pickLimits(b.available, { offer1: 0, offer2: 0 }),
                        used: c.used ? readSets(json(c.used, {})) : setsForPick(b.available, pick),
                    };
                }),
            });
        } catch (error: any) {
            console.error('[Schemes] buy more:', error);
            res.status(500).json({ error: 'Could not load the invoices' });
        }
    }

    /**
     * The Thailand scheme tab: every invoice dated 24 Nov 2026, those still in
     * the Thailand scheme and those the admin moved to Buy More Get More, with
     * the store, who sent it, its sets, and whether the store has a Buy More
     * reward request that leaned on it.
     */
    static async adminThailand(req: Request, res: Response) {
        try {
            const scheme = await loadScheme(req.params.id);
            if (!scheme || !isSellMore(scheme.id)) return res.status(404).json({ error: 'Scheme not found' });
            const [rows]: any = await db.execute(
                `SELECT b.*, vd.store_name, vd.store_code, vd.city, vd.state, COALESCE(vd.allowed_brands, 'AF') AS brand
                   FROM scheme_buy_invoices b LEFT JOIN vendor_details vd ON vd.id = b.store_id COLLATE utf8mb4_unicode_ci
                  WHERE b.scheme_id = ? AND (b.track = 'thailand' OR b.invoice_date = ?)
                  ORDER BY vd.store_name, b.created_at`,
                [scheme.id, THAILAND.invoice_date]
            );
            const [dists]: any = await db.execute('SELECT id, name FROM distributors');
            const distName = new Map<string, string>(dists.map((d: any) => [String(d.id), String(d.name)]));
            const [open]: any = await db.execute("SELECT store_id, COUNT(*) AS n FROM scheme_free_sets WHERE scheme_id = ? AND status IN ('requested', 'approved') GROUP BY store_id", [scheme.id]);
            const requests = new Map<string, number>(open.map((r: any) => [String(r.store_id), Number(r.n)]));
            const [claimRows]: any = await db.execute(
                `SELECT c.*, vd.store_name, vd.store_code, vd.city FROM scheme_thailand_claims c LEFT JOIN vendor_details vd ON vd.id = c.store_id COLLATE utf8mb4_unicode_ci
                  WHERE c.scheme_id = ? ORDER BY c.status = 'requested' DESC, c.requested_at DESC`, [scheme.id]);
            const setsFor = (id: string) => thailandSetsOf(rows.filter((r: any) => String(r.store_id) === id && r.track === 'thailand').map((r: any) => ({ status: r.status, thailand_sets: readThailandSets(r.thailand_sets) })));
            const allClaims = claimRows.map(readThailandClaim);
            res.json({
                success: true,
                scheme: { name: THAILAND.name, invoice_date: THAILAND.invoice_date },
                claims: claimRows.map((r: any) => {
                    const c = readThailandClaim(r);
                    /* What the store's approved invoices leave for this request, beside its other ones. */
                    const s = thailandStanding(setsFor(c.store_id), allClaims.filter((x: any) => x.store_id === c.store_id && x.id !== c.id));
                    return { ...c, store_name: String(r.store_name ?? 'Store').trim(), store_code: r.store_code ?? null, city: r.city ?? null, sportz: s.sportz, any: s.any, option1: s.option1, option2: s.option2, max_amaze: s.amaze_left };
                }),
                invoices: rows.map((r: any) => {
                    const i = readInvoice(r);
                    return {
                        ...i,
                        files: i.files.map(({ sha256: _h, ...f }: any) => f),
                        track: (r.track === 'thailand' ? 'thailand' : 'buy_more') as Track,
                        track_note: r.track_note ?? null, track_by_name: r.track_by_name ?? null, track_at: r.track_at ?? null,
                        thailand_sets: readThailandSets(r.thailand_sets), thailand_sets_by: r.thailand_sets_by ?? null, thailand_sets_at: r.thailand_sets_at ?? null,
                        store_name: String(r.store_name ?? 'Store').trim(), store_code: r.store_code ?? null, city: r.city ?? null, state: r.state ?? null, brand: r.brand,
                        added_by: r.added_by_distributor_id ? (distName.get(String(r.added_by_distributor_id)) ?? 'Distributor') : null,
                        added_by_admin_name: r.added_by_admin_name ?? null,
                        buy_more_requests: requests.get(String(r.store_id)) ?? 0,
                    };
                }),
            });
        } catch (error: any) {
            console.error('[Schemes] thailand:', error);
            res.status(500).json({ error: 'Could not load the Thailand scheme invoices' });
        }
    }

    /** Move invoices between the Thailand scheme and Buy More Get More (one, or a whole store's), with an optional note. */
    static async adminThailandMove(req: Request, res: Response) {
        try {
            const scheme = await loadScheme(req.params.id);
            if (!scheme || !isSellMore(scheme.id)) return res.status(404).json({ error: 'Scheme not found' });
            const to = String(req.body?.to ?? '');
            if (to !== 'thailand' && to !== 'buy_more') return res.status(400).json({ error: 'Pick where the invoices go' });
            const ids = (Array.isArray(req.body?.invoice_ids) ? req.body.invoice_ids : []).map(String).filter(Boolean).slice(0, 500);
            if (!ids.length) return res.status(400).json({ error: 'Pick the invoices to move' });
            const note = String(req.body?.note ?? '').trim().slice(0, 1000) || null;
            const [found]: any = await db.query(
                'SELECT id, store_id, invoice_no, track FROM scheme_buy_invoices WHERE scheme_id = ? AND id IN (?)', [scheme.id, ids]);
            if (found.length !== ids.length) return res.status(404).json({ error: 'Some of those invoices were not found' });
            const user = (req as any).user;
            for (const storeId of new Set<string>(found.map((f: any) => String(f.store_id)))) {
                const problem = await rewardBlocks(scheme, storeId, new Map(found.filter((f: any) => String(f.store_id) === storeId).map((f: any) => [String(f.id), { track: to }])));
                if (problem) return res.status(400).json({ error: problem });
            }
            await db.query(
                'UPDATE scheme_buy_invoices SET track = ?, track_note = ?, track_by_name = ?, track_at = NOW() WHERE scheme_id = ? AND id IN (?)',
                [to, note, String(user?.name ?? '').slice(0, 120) || null, scheme.id, ids]
            );
            log(req, 'SCHEME_BUY_INVOICE_TRACK', scheme, {
                to, note, invoices: found.map((f: any) => ({ id: f.id, store_id: f.store_id, invoice_no: f.invoice_no, was: f.track ?? 'buy_more' })),
            });
            res.json({ success: true, moved: found.length });
        } catch (error: any) {
            console.error('[Schemes] thailand move:', error);
            res.status(500).json({ error: 'Could not move the invoices' });
        }
    }

    /** Approve an invoice (with the sets corrected if need be), reject it with a reason, or put it back to waiting. */
    static async adminBuyMoreInvoice(req: Request, res: Response) {
        try {
            const scheme = await loadScheme(req.params.id);
            if (!scheme || !isSellMore(scheme.id)) return res.status(404).json({ error: 'Scheme not found' });
            const status = String(req.body?.status ?? '');
            if (!['approved', 'rejected', 'pending'].includes(status)) return res.status(400).json({ error: 'Pick a status' });
            const note = String(req.body?.note ?? '').trim().slice(0, 3000) || null; // room for head office's standard rejection messages
            if (status === 'rejected' && !note) return res.status(400).json({ error: 'Give a reason; the store sees it' });
            const [[inv]]: any = await db.execute('SELECT id, store_id, status, invoice_no, files, sets, track, thailand_sets FROM scheme_buy_invoices WHERE id = ? AND scheme_id = ?', [req.params.invoiceId, scheme.id]);
            if (!inv) return res.status(404).json({ error: 'Invoice not found' });
            /* Approving it now: it may have gone in another scheme since it was sent. Correcting an approved one is not checked again. */
            if (status === 'approved' && inv.status !== 'approved') {
                const elsewhere = await inAnotherScheme('buy', String(inv.store_id), [inv.invoice_no], json<EntryFile[]>(inv.files, []));
                if (elsewhere) return res.status(400).json({ error: elsewhere });
            }
            /* A Thailand scheme invoice: head office approves it with the Sportz series and any other series sets it counted (9 Dec 2026). */
            if (inv.track === 'thailand') {
                const thai = status === 'approved' ? readThailandSets(req.body?.thailand_sets) : null;
                if (status === 'approved' && (!thai || thai.sportz + thai.any <= 0)) return res.status(400).json({ error: 'Enter the Sportz series and any other series sets' });
                const blocked = await rewardBlocks(scheme, String(inv.store_id), new Map([[String(inv.id), { status, ...(thai ? { thailand_sets: thai } : {}) }]]));
                if (blocked) return res.status(400).json({ error: blocked });
                const name = String((req as any).user?.name ?? '').slice(0, 120) || null;
                await db.execute(
                    `UPDATE scheme_buy_invoices SET status = ?, review_note = ?, reviewed_by = ?, reviewed_at = ${status === 'pending' ? 'NULL' : 'NOW()'}${thai ? ', thailand_sets = ?, thailand_sets_by = ?, thailand_sets_at = NOW()' : ''} WHERE id = ?`,
                    [status, status === 'rejected' ? note : null, status === 'pending' ? null : ((req as any).user?.id ?? null), ...(thai ? [JSON.stringify(thai), name] : []), inv.id]
                );
                log(req, 'SCHEME_BUY_INVOICE_REVIEWED', scheme, { invoice_id: inv.id, status, thailand_sets: thai, was: readThailandSets(inv.thailand_sets), note, track: 'thailand' });
                return res.json({ success: true });
            }
            const sets = status === 'approved' ? readSets(req.body?.sets) : readSets(json(inv.sets, {}));
            if (status === 'approved' && setsTotal(sets) <= 0) return res.status(400).json({ error: 'Enter the sets on this invoice' });
            const blocked = await rewardBlocks(scheme, String(inv.store_id), new Map([[String(inv.id), { status, sets }]]));
            if (blocked) return res.status(400).json({ error: blocked });
            const by = (req as any).user?.id ?? null;
            await db.execute(
                `UPDATE scheme_buy_invoices SET status = ?, sets = ?, review_note = ?, reviewed_by = ?, reviewed_at = ${status === 'pending' ? 'NULL' : 'NOW()'} WHERE id = ?`,
                [status, JSON.stringify(sets), status === 'rejected' ? note : null, status === 'pending' ? null : by, inv.id]
            );
            log(req, 'SCHEME_BUY_INVOICE_REVIEWED', scheme, { invoice_id: inv.id, status, sets, was: json(inv.sets, {}), note });
            res.json({ success: true });
        } catch (error: any) {
            console.error('[Schemes] buy more invoice:', error);
            res.status(500).json({ error: 'Could not update the invoice' });
        }
    }

    /**
     * Head office corrects an invoice's number or date (26 Dec 2026). The status
     * and sets stay as they are. The new number must not already be on another of
     * the store's invoices here or in another scheme; the date stays in the period.
     */
    static async adminBuyMoreInvoiceDetails(req: Request, res: Response) {
        try {
            const scheme = await loadScheme(req.params.id);
            if (!scheme || !isSellMore(scheme.id)) return res.status(404).json({ error: 'Scheme not found' });
            const [[inv]]: any = await db.execute('SELECT id, store_id, status, invoice_no, invoice_date, files FROM scheme_buy_invoices WHERE id = ? AND scheme_id = ?', [req.params.invoiceId, scheme.id]);
            if (!inv) return res.status(404).json({ error: 'Invoice not found' });
            const invoice_no = String(req.body?.invoice_no ?? '').trim().slice(0, 60);
            const invoice_date = String(req.body?.invoice_date ?? '').trim();
            const wasDate = day(inv.invoice_date);
            if (!invoice_no) return res.status(400).json({ error: 'Enter the invoice number' });
            if (!/^\d{4}-\d{2}-\d{2}$/.test(invoice_date)) return res.status(400).json({ error: 'Enter the invoice date' });
            if (invoice_date < scheme.starts_on || invoice_date > scheme.ends_on) return res.status(400).json({ error: 'The invoice date is outside the program period' });
            if (invoice_date > dayOf(new Date())) return res.status(400).json({ error: "The invoice date can't be in the future" });
            const numberChanged = invoiceKey(invoice_no) !== invoiceKey(inv.invoice_no);
            if (!numberChanged && invoice_no === inv.invoice_no && invoice_date === wasDate) return res.json({ success: true });
            /* A rejected invoice doesn't hold its number, so only a live one is checked. */
            if (numberChanged && inv.status !== 'rejected') {
                const [others]: any = await db.execute("SELECT invoice_no, created_at FROM scheme_buy_invoices WHERE scheme_id = ? AND store_id = ? AND id <> ? AND status <> 'rejected'", [scheme.id, inv.store_id, inv.id]);
                const same = others.find((r: any) => invoiceKey(r.invoice_no) === invoiceKey(invoice_no));
                if (same) return res.status(400).json({ error: `Invoice ${invoice_no} was already sent on ${dayOf(same.created_at)}` });
                const elsewhere = await inAnotherScheme('buy', String(inv.store_id), [invoice_no], []);
                if (elsewhere) return res.status(400).json({ error: elsewhere });
            }
            await db.execute('UPDATE scheme_buy_invoices SET invoice_no = ?, invoice_date = ? WHERE id = ?', [invoice_no, invoice_date, inv.id]);
            log(req, 'SCHEME_BUY_INVOICE_DETAILS_EDITED', scheme, {
                invoice_id: inv.id, store_id: String(inv.store_id),
                was: { invoice_no: inv.invoice_no, invoice_date: wasDate }, now: { invoice_no, invoice_date },
            });
            res.json({ success: true });
        } catch (error: any) {
            console.error('[Schemes] buy more invoice details:', error);
            res.status(500).json({ error: 'Could not change the invoice' });
        }
    }

    /**
     * Head office adds an invoice for a store on Option 2: the store sent it on
     * WhatsApp or by email, or a distributor handed it in. Same checks as a
     * store's own invoice (period, no future date, the same number or file only
     * once). It can be saved approved straight away or left in the review queue.
     */
    static async adminBuyMoreAdd(req: Request, res: Response) { return adminAddInvoice(req, res, false); }

    /** Head office adds an invoice straight to the Thailand scheme, for a store on Buy More Get More (same checks). */
    static async adminThailandAdd(req: Request, res: Response) { return adminAddInvoice(req, res, true); }

    /**
     * Approve a redeem request, which uses up the sets (the admin may change how
     * many) and leaves the rest as balance; reject it with a reason; or undo.
     */
    static async adminDistributorStores(req: Request, res: Response) {
        try {
            const scheme = await loadScheme(req.params.id);
            if (!scheme || !isSellMore(scheme.id)) return res.status(404).json({ error: 'Scheme not found' });
            const [[dist]]: any = await db.execute('SELECT id, name FROM distributors WHERE id = ?', [req.params.distributorId]);
            if (!dist) return res.status(404).json({ error: 'Distributor not found' });
            const [rows]: any = await db.execute(
                `SELECT vd.id AS store_id, vd.store_name, vd.store_code, vd.city, sp.terms, fd.supplies_sam,
                        (SELECT GROUP_CONCAT(d2.name ORDER BY d2.name SEPARATOR '||') FROM franchise_distributors f2 JOIN distributors d2 ON d2.id = f2.distributor_id
                          WHERE f2.franchise_user_id = fd.franchise_user_id AND f2.distributor_id <> fd.distributor_id) AS others,
                        EXISTS(SELECT 1 FROM scheme_distributor_stores sds WHERE sds.scheme_id = sp.scheme_id AND sds.distributor_id = fd.distributor_id AND sds.store_id = vd.id) AS shown
                   FROM franchise_distributors fd
                   JOIN vendor_details vd ON vd.user_id = fd.franchise_user_id
                   JOIN scheme_participants sp ON sp.store_id = vd.id AND sp.scheme_id = ?
                  WHERE fd.distributor_id = ? AND vd.user_id NOT IN (SELECT profile_id FROM distributors WHERE id = ? AND profile_id IS NOT NULL)
                  ORDER BY vd.store_name`,
                [scheme.id, dist.id, dist.id]
            );
            const stores = rows.filter((r: any) => optionOf(json<any>(r.terms, {})) === 'buy_more')
                .map((r: any) => ({ store_id: String(r.store_id), store_name: String(r.store_name ?? '').trim(), store_code: r.store_code ?? null, city: r.city ?? null, shown: Boolean(r.shown), sam: Boolean(r.supplies_sam), others: r.others ? String(r.others).split('||') : [] }));
            res.json({ success: true, distributor: dist.name, can_add: await distributorMayAdd(scheme.id, dist.id), stores });
        } catch (error: any) {
            console.error('[Schemes] distributor stores:', error);
            res.status(500).json({ error: 'Could not load the stores' });
        }
    }

    /**
     * A scheme other than the Sell More programme (16 Dec 2026): each distributor
     * that has stores in it, the invoices it added, and whether it may add them.
     */
    static async adminSchemeDistributors(req: Request, res: Response) {
        try {
            const scheme = await loadScheme(req.params.id);
            if (!scheme || isSellMore(scheme.id)) return res.status(404).json({ error: 'Scheme not found' });
            const [dists]: any = await db.execute('SELECT id, name, city FROM distributors ORDER BY name');
            const [added]: any = await db.execute(
                'SELECT added_by_distributor_id AS id, status, COUNT(*) AS n FROM scheme_entries WHERE scheme_id = ? AND added_by_distributor_id IS NOT NULL GROUP BY added_by_distributor_id, status', [scheme.id]);
            const [access]: any = await db.execute('SELECT distributor_id, can_add FROM scheme_distributor_access WHERE scheme_id = ?', [scheme.id]);
            const canAdd = new Map<string, boolean>(access.map((r: any) => [String(r.distributor_id), Boolean(r.can_add)]));
            const rows = [];
            for (const d of dists) {
                const stores = await otherSchemeStores(scheme, String(d.id));
                const mine = added.filter((a: any) => String(a.id) === String(d.id));
                const count = (st: string) => mine.filter((a: any) => a.status === st).reduce((n: number, a: any) => n + Number(a.n), 0);
                if (!stores.length && !mine.length) continue;
                rows.push({
                    id: String(d.id), name: String(d.name ?? '').trim(), city: d.city ?? null, can_add: canAdd.get(String(d.id)) ?? true,
                    stores: stores.length, joined: stores.filter(s => s.joined).length,
                    added: { pending: count('pending'), approved: count('approved'), rejected: count('rejected') },
                });
            }
            res.json({ success: true, distributors: rows });
        } catch (error: any) {
            console.error('[Schemes] scheme distributors:', error);
            res.status(500).json({ error: 'Could not load the distributors' });
        }
    }

    /** Lets a distributor add invoices to this scheme for its stores, or stops it. */
    static async adminSchemeDistributorSave(req: Request, res: Response) {
        try {
            const scheme = await loadScheme(req.params.id);
            if (!scheme || isSellMore(scheme.id)) return res.status(404).json({ error: 'Scheme not found' });
            const [[dist]]: any = await db.execute('SELECT id, name FROM distributors WHERE id = ?', [req.params.distributorId]);
            if (!dist) return res.status(404).json({ error: 'Distributor not found' });
            const canAdd = Boolean(req.body?.can_add);
            await db.execute(
                'INSERT INTO scheme_distributor_access (scheme_id, distributor_id, can_add) VALUES (?, ?, ?) ON DUPLICATE KEY UPDATE can_add = VALUES(can_add)',
                [scheme.id, dist.id, canAdd ? 1 : 0]);
            log(req, 'SCHEME_DISTRIBUTOR_ACCESS', scheme, { distributor_id: dist.id, distributor: dist.name, can_add: canAdd });
            res.json({ success: true, can_add: canAdd });
        } catch (error: any) {
            console.error('[Schemes] scheme distributor save:', error);
            res.status(500).json({ error: 'Could not save' });
        }
    }

    /** Sets which of a distributor's Buy More stores it sees, and whether it may add invoices. */
    static async adminDistributorStoresSave(req: Request, res: Response) {
        try {
            const scheme = await loadScheme(req.params.id);
            if (!scheme || !isSellMore(scheme.id)) return res.status(404).json({ error: 'Scheme not found' });
            const [[dist]]: any = await db.execute('SELECT id, name FROM distributors WHERE id = ?', [req.params.distributorId]);
            if (!dist) return res.status(404).json({ error: 'Distributor not found' });
            const wanted: string[] = Array.isArray(req.body?.store_ids) ? req.body.store_ids.map(String) : [];
            const canAdd = req.body?.can_add === undefined ? true : Boolean(req.body.can_add);
            /* Only stores that are this distributor's and on Option 2 can be switched on. */
            const [rows]: any = await db.execute(
                `SELECT vd.id AS store_id, sp.terms FROM franchise_distributors fd
                   JOIN vendor_details vd ON vd.user_id = fd.franchise_user_id
                   JOIN scheme_participants sp ON sp.store_id = vd.id AND sp.scheme_id = ?
                  WHERE fd.distributor_id = ? AND vd.user_id NOT IN (SELECT profile_id FROM distributors WHERE id = ? AND profile_id IS NOT NULL)`, [scheme.id, dist.id, dist.id]);
            const allowed = new Set<string>(rows.filter((r: any) => optionOf(json<any>(r.terms, {})) === 'buy_more').map((r: any) => String(r.store_id)));
            const ids = [...new Set(wanted)].filter(id => allowed.has(id));
            const conn = await (db as any).getConnection();
            try {
                await conn.beginTransaction();
                await conn.execute('DELETE FROM scheme_distributor_stores WHERE scheme_id = ? AND distributor_id = ?', [scheme.id, dist.id]);
                for (const id of ids) await conn.execute('INSERT INTO scheme_distributor_stores (scheme_id, distributor_id, store_id) VALUES (?, ?, ?)', [scheme.id, dist.id, id]);
                await conn.execute(
                    'INSERT INTO scheme_distributor_access (scheme_id, distributor_id, can_add) VALUES (?, ?, ?) ON DUPLICATE KEY UPDATE can_add = VALUES(can_add)',
                    [scheme.id, dist.id, canAdd ? 1 : 0]);
                await conn.commit();
            } catch (e) { await conn.rollback(); throw e; } finally { conn.release(); }
            log(req, 'SCHEME_BUY_DISTRIBUTOR_STORES', scheme, { distributor_id: dist.id, distributor: dist.name, stores: ids.length, can_add: canAdd });
            res.json({ success: true, shown: ids.length });
        } catch (error: any) {
            console.error('[Schemes] distributor stores save:', error);
            res.status(500).json({ error: 'Could not save' });
        }
    }

    /**
     * Approve a store's Thailand reward request (with the Amaze sets to send, the
     * rule's number or fewer), reject it with a reason, or undo either.
     */
    static async adminThailandClaim(req: Request, res: Response) {
        try {
            const scheme = await loadScheme(req.params.id);
            if (!scheme || !isSellMore(scheme.id)) return res.status(404).json({ error: 'Scheme not found' });
            const status = String(req.body?.status ?? '');
            if (!['approved', 'rejected', 'requested'].includes(status)) return res.status(400).json({ error: 'Pick a status' });
            const note = status === 'requested' ? null : String(req.body?.note ?? '').trim().slice(0, 500) || null;
            if (status === 'rejected' && !note) return res.status(400).json({ error: 'Give a reason; the store sees it' });
            const [[found]]: any = await db.execute('SELECT store_id FROM scheme_thailand_claims WHERE id = ? AND scheme_id = ?', [req.params.claimId, scheme.id]);
            if (!found) return res.status(404).json({ error: 'Not found' });
            const storeId = String(found.store_id);
            await withStoreLock(storeId, async () => {
                const mine = (await thailandForStores(scheme, [storeId])).get(storeId);
                const claims: any[] = mine?.claims ?? [];
                const claim = claims.find(c => c.id === req.params.claimId);
                if (!claim) return res.status(400).json({ error: 'This store has no Thailand invoices now' });
                if ((claim.status === 'requested') === (status === 'requested')) return res.status(400).json({ error: status === 'requested' ? 'This request is already waiting' : 'This request was already decided. Undo it first' });
                const others = claims.filter(c => c.id !== claim.id);
                const sets = { sportz: mine.sportz, any: mine.any };
                let amaze = claim.amaze;
                if (status === 'approved') {
                    amaze = Number(req.body?.amaze);
                    if (!Number.isInteger(amaze) || amaze < 0) return res.status(400).json({ error: 'Enter the Amaze sets to send' });
                }
                /* Undone: the request goes back to the full number the rule gives. */
                if (status === 'requested') amaze = thailandStanding(sets, others).amaze_left;
                if (status !== 'rejected') {
                    const problem = thailandApprovalProblem(sets, others, { ...claim, status: 'approved', amaze });
                    if (problem) return res.status(400).json({ error: problem });
                }
                const user = (req as any).user;
                const undo = status === 'requested';
                await db.execute(
                    `UPDATE scheme_thailand_claims SET status = ?, amaze = ?, note = ?, reviewed_at = ${undo ? 'NULL' : 'NOW()'}, reviewed_by_name = ? WHERE id = ?`,
                    [status, amaze, note, undo ? null : String(user?.name ?? '').slice(0, 120) || null, claim.id]);
                log(req, 'SCHEME_THAILAND_REWARD_REVIEWED', scheme, { claim_id: claim.id, store_id: storeId, status, was: claim.status, qualifications: claim.qualifications, trips: claim.trips, amaze, amaze_asked: claim.amaze, note });
                res.json({ success: true });
            });
        } catch (error: any) {
            console.error('[Schemes] thailand reward:', error);
            res.status(500).json({ error: 'Could not update the request' });
        }
    }

    static async adminBuyMoreFreeSet(req: Request, res: Response) {
        try {
            const scheme = await loadScheme(req.params.id);
            if (!scheme || !isSellMore(scheme.id)) return res.status(404).json({ error: 'Scheme not found' });
            const status = String(req.body?.status ?? '');
            if (!['approved', 'rejected', 'requested'].includes(status)) return res.status(400).json({ error: 'Pick a status' });
            const note = status === 'requested' ? null : String(req.body?.note ?? '').trim().slice(0, 500) || null;
            if (status === 'rejected' && !note) return res.status(400).json({ error: 'Give a reason; the store sees it' });
            const [[claim]]: any = await db.execute('SELECT id, store_id, status, offer, offer1_qty, offer2_qty FROM scheme_free_sets WHERE id = ? AND scheme_id = ?', [req.params.claimId, scheme.id]);
            if (!claim) return res.status(404).json({ error: 'Not found' });
            await withStoreLock(String(claim.store_id), async () => {
            const [[now]]: any = await db.execute('SELECT status FROM scheme_free_sets WHERE id = ?', [claim.id]);
            if (now?.status !== 'requested' && status !== 'requested') return res.status(400).json({ error: 'This request was already decided. Undo it first' });
            let used: Sets | null = null;
            /* The free sets this request gives, of each offer; the admin may change them when approving. */
            let pick = pickOf(claim);
            if (status === 'approved') {
                const mine = await buyMoreForStore(scheme, String(claim.store_id));
                used = readSets(req.body?.used);
                if (req.body?.offer1 !== undefined || req.body?.offer2 !== undefined) pick = readPick(req.body);
                const problem = approvalProblem(used, mine.available, pick);
                if (problem) return res.status(400).json({ error: problem });
            }
            const by = (req as any).user?.id ?? null;
            await db.execute(
                `UPDATE scheme_free_sets SET status = ?, used = ?, offer1_qty = ?, offer2_qty = ?, offer = ?, note = ?, sent_at = ${status === 'approved' ? 'NOW()' : 'NULL'}, sent_by = ? WHERE id = ?`,
                [status, used ? JSON.stringify(used) : null, pick.offer1, pick.offer2, pick.offer1 ? 'offer1' : 'offer2', note, status === 'requested' ? null : by, claim.id]
            );
            log(req, 'SCHEME_BUY_REWARD_REVIEWED', scheme, { claim_id: claim.id, store_id: String(claim.store_id), status, pick, used, note });
            res.json({ success: true });
            });
        } catch (error: any) {
            console.error('[Schemes] buy reward:', error);
            res.status(500).json({ error: 'Could not update the request' });
        }
    }

    static async adminList(_req: Request, res: Response) {
        try {
            const [rows]: any = await db.execute(
                `SELECT s.*,
                        (SELECT COUNT(*) FROM scheme_participants p WHERE p.scheme_id = s.id) AS participants,
                        (SELECT COUNT(*) FROM scheme_entries e WHERE e.scheme_id = s.id AND e.status = 'pending') AS pending,
                        (SELECT COUNT(*) FROM scheme_entries e WHERE e.scheme_id = s.id) AS entries,
                        (SELECT COALESCE(SUM(e.score), 0) FROM scheme_entries e WHERE e.scheme_id = s.id AND e.status = 'approved') AS approved_points
                   FROM schemes s WHERE s.deleted_at IS NULL
                  ORDER BY s.starts_on DESC, s.created_at DESC`
            );
            /* Entries per day over the last 30 days, for each scheme's trend line.
               created_at already reads in IST (the pool's session zone). */
            const [daily]: any = await db.execute(
                `SELECT scheme_id, DATE_FORMAT(created_at, '%Y-%m-%d') AS day, COUNT(*) AS n
                   FROM scheme_entries WHERE created_at >= CURDATE() - INTERVAL 29 DAY
                  GROUP BY scheme_id, day`
            );
            const trend = new Map<string, Record<string, number>>();
            for (const d of daily) {
                const m = trend.get(String(d.scheme_id)) ?? {};
                m[d.day] = Number(d.n);
                trend.set(String(d.scheme_id), m);
            }
            res.json({
                success: true,
                schemes: rows.map((r: any) => ({
                    ...readScheme(r),
                    participants: Number(r.participants), pending: Number(r.pending), entries: Number(r.entries),
                    approved_points: Number(r.approved_points), daily: trend.get(String(r.id)) ?? {},
                })),
            });
        } catch (error: any) {
            console.error('[Schemes] admin list:', error);
            res.status(500).json({ error: 'Could not load schemes' });
        }
    }

    static async adminGet(req: Request, res: Response) {
        try {
            const scheme = await loadScheme(req.params.id);
            if (!scheme) return res.status(404).json({ error: 'Scheme not found' });

            const [entries]: any = await db.execute(
                'SELECT * FROM scheme_entries WHERE scheme_id = ? ORDER BY created_at DESC LIMIT 2000', [scheme.id]
            );
            const [participants]: any = await db.execute(
                'SELECT store_id, joined_at FROM scheme_participants WHERE scheme_id = ? ORDER BY joined_at', [scheme.id]
            );
            const [adjustments]: any = await db.execute(
                'SELECT * FROM scheme_adjustments WHERE scheme_id = ? ORDER BY created_at DESC', [scheme.id]
            );
            const [payouts]: any = await db.execute('SELECT * FROM scheme_payouts WHERE scheme_id = ?', [scheme.id]);
            const board = await schemeStandings(scheme);
            /* Every verified franchise that has not joined, and whether the scheme is open to it. */
            const joinedIds = new Set(participants.map((p: any) => String(p.store_id)));
            const [franchises]: any = await db.execute(
                `SELECT vd.id, vd.store_code, vd.store_name, vd.city, vd.state, vd.allowed_brands
                   FROM vendor_details vd
                   JOIN vendor_verification vv ON vv.user_id = vd.user_id AND vv.is_verified = 1
                  WHERE vd.is_franchise = 1 ORDER BY vd.store_name`
            );
            const notJoined = franchises.filter((f: any) => !joinedIds.has(String(f.id))).map((f: any) => ({
                store_id: String(f.id), store_code: f.store_code ?? null, store_name: String(f.store_name ?? '').trim(),
                city: f.city ?? null, state: f.state ?? null,
                can_see: isEligible(scheme.eligibility, { id: String(f.id), state: f.state, allowed_brands: f.allowed_brands }),
            }));

            const ids = [...new Set([
                ...entries.map((e: any) => String(e.store_id)),
                ...participants.map((p: any) => String(p.store_id)),
                ...board.map(b => b.store_id),
            ])];
            const stores = await storesById(ids);
            const name = (id: string) => stores.get(id)?.name ?? 'Store (removed)';
            /* Entries a distributor added for its store, by its name. */
            const distIds = [...new Set(entries.map((e: any) => e.added_by_distributor_id).filter(Boolean).map(String))];
            const [dists]: any = distIds.length ? await db.query('SELECT id, TRIM(name) AS name FROM distributors WHERE id IN (?)', [distIds]) : [[]];
            const distName = new Map<string, string>(dists.map((x: any) => [String(x.id), String(x.name)]));
            const paid = new Map(payouts.map((p: any) => [String(p.store_id), p]));

            res.json({
                success: true,
                scheme,
                participants: participants.map((p: any) => ({
                    store_id: String(p.store_id), store_name: name(String(p.store_id)),
                    city: stores.get(String(p.store_id))?.city ?? null, state: stores.get(String(p.store_id))?.state ?? null, joined_at: p.joined_at,
                })),
                not_joined: notJoined,
                entries: entries.map((e: any) => ({
                    id: e.id, store_id: String(e.store_id), store_name: name(String(e.store_id)),
                    city: stores.get(String(e.store_id))?.city ?? null, state: stores.get(String(e.store_id))?.state ?? null,
                    answers: json(e.answers, {}), files: json(e.files, {}),
                    score: Number(e.score), lines: json(e.lines, null), claimed_lines: json(e.claimed_lines, null),
                    source: e.source || 'store', invoice_no: e.invoice_no ?? null, invoices: json(e.invoices, null),
                    added_by: e.added_by_distributor_id ? (distName.get(String(e.added_by_distributor_id)) ?? 'Distributor') : null,
                    status: e.status, review_note: e.review_note,
                    reviewed_at: e.reviewed_at, created_at: e.created_at, edits: json(e.edits, []),
                })),
                adjustments: adjustments.map((a: any) => ({
                    id: a.id, store_id: String(a.store_id), store_name: name(String(a.store_id)),
                    points: Number(a.points), note: a.note, created_at: a.created_at,
                })),
                leaderboard: board.map(b => {
                    const p: any = paid.get(b.store_id);
                    return {
                        ...b, store_name: name(b.store_id),
                        city: stores.get(b.store_id)?.city ?? null, state: stores.get(b.store_id)?.state ?? null,
                        paid_at: p?.paid_at ?? null, payout_note: p?.note ?? null,
                        delivery: p?.delivery ?? null, dispatched_at: p?.dispatched_at ?? null, delivered_at: p?.delivered_at ?? null,
                        months: monthlyPoints([
                            ...entries.filter((e: any) => String(e.store_id) === b.store_id).map((e: any) => ({ created_at: e.created_at, score: Number(e.score), status: e.status })),
                            ...adjustments.filter((a: any) => String(a.store_id) === b.store_id).map((a: any) => ({ created_at: a.created_at, score: Number(a.points), status: 'approved' })),
                        ]),
                    };
                }),
            });
        } catch (error: any) {
            console.error('[Schemes] admin get:', error);
            res.status(500).json({ error: 'Could not load the scheme' });
        }
    }

    /** Create, or update when an id is given. `publish: true` publishes after saving. */
    static async adminSave(req: Request, res: Response) {
        try {
            const id = req.params.id;
            const s = schemeFromBody(req.body ?? {});
            const existing = id ? await loadScheme(id) : null;
            if (id && !existing) return res.status(404).json({ error: 'Scheme not found' });
            if (existing && existing.status !== 'draft' && existing.settings.run !== s.settings.run) {
                return res.status(400).json({ error: 'A published scheme keeps the way it runs. Copy it to run it the other way.' });
            }
            /* A target scheme is for the franchises the admin adds to it: no store
               submits, nothing is scored from entries, and its eligibility is
               the list of those franchises (so every store screen reads it as
               before). */
            if (s.settings.run === 'targets') {
                s.fields = []; s.score = { mode: 'none' }; s.rewards = { mode: 'none' }; s.clubs = [];
                s.eligibility = { mode: 'stores', store_ids: existing?.settings.run === 'targets' ? existing.eligibility.store_ids ?? [] : [], brand: null };
            }
            /* A target scheme gets its stores after it is saved, from its own page. */
            const problems = [...schemeProblems(s), ...settingsProblems(s.settings)]
                .filter(p => !(s.settings.run === 'targets' && p === 'Pick at least one store'));
            if (problems.length) return res.status(400).json({ error: problems[0], problems });

            const span = windowSpan(s.windows);

            const cols = {
                title: s.title, category: s.category, summary: s.summary, banner_url: s.banner_url,
                instructions: s.instructions, terms: s.terms,
                starts_on: span!.starts_on, ends_on: span!.ends_on, submit_until: null, windows: JSON.stringify(s.windows),
                eligibility: JSON.stringify(s.eligibility), fields: JSON.stringify(s.fields),
                entries_per_store: s.entries_per_store, score_rule: JSON.stringify(s.score),
                rewards: JSON.stringify(s.rewards), leaderboard: JSON.stringify(s.leaderboard), clubs: JSON.stringify(s.clubs),
                contact: s.contact ? JSON.stringify(s.contact) : null,
                settings: JSON.stringify(s.settings),
            };
            const schemeId = id ?? uuidv4();
            if (existing) {
                await db.execute(
                    `UPDATE schemes SET ${Object.keys(cols).map(c => `${c} = ?`).join(', ')} WHERE id = ?`,
                    [...Object.values(cols), schemeId]
                );
            } else {
                await db.execute(
                    `INSERT INTO schemes (id, ${Object.keys(cols).join(', ')}, status, created_by)
                     VALUES (?, ${Object.keys(cols).map(() => '?').join(', ')}, 'draft', ?)`,
                    [schemeId, ...Object.values(cols), (req as any).user?.id ?? null]
                );
            }
            log(req, existing ? 'SCHEME_UPDATED' : 'SCHEME_CREATED', { id: schemeId, title: s.title });

            let notified: number | null = null;
            if (req.body?.publish && (!existing || existing.status === 'draft')) {
                await db.execute("UPDATE schemes SET status = 'published', published_at = NOW() WHERE id = ?", [schemeId]);
                const saved = (await loadScheme(schemeId))!;
                notified = await announce(saved);
                log(req, 'SCHEME_PUBLISHED', saved, { notified });
            }
            res.json({ success: true, scheme: await loadScheme(schemeId), notified });
        } catch (error: any) {
            console.error('[Schemes] save:', error);
            res.status(500).json({ error: 'Could not save the scheme' });
        }
    }

    static async adminPublish(req: Request, res: Response) {
        try {
            const scheme = await loadScheme(req.params.id);
            if (!scheme) return res.status(404).json({ error: 'Scheme not found' });
            if (scheme.status !== 'draft') return res.status(400).json({ error: 'Only a draft can be published' });
            const problems = [...schemeProblems({ ...scheme, score: scheme.score_rule }), ...settingsProblems(scheme.settings)]
                .map(p => (scheme.settings.run === 'targets' && p === 'Pick at least one store' ? 'Add at least one franchise before publishing' : p));
            if (problems.length) return res.status(400).json({ error: problems[0], problems });
            await db.execute("UPDATE schemes SET status = 'published', published_at = NOW() WHERE id = ?", [scheme.id]);
            const saved = (await loadScheme(scheme.id))!;
            const notified = await announce(saved);
            log(req, 'SCHEME_PUBLISHED', saved, { notified });
            res.json({ success: true, scheme: saved, notified });
        } catch (error: any) {
            console.error('[Schemes] publish:', error);
            res.status(500).json({ error: 'Could not publish the scheme' });
        }
    }

    /** End now: closes it early. Entries stop; standings and payouts stay. */
    static async adminEnd(req: Request, res: Response) {
        try {
            const scheme = await loadScheme(req.params.id);
            if (!scheme) return res.status(404).json({ error: 'Scheme not found' });
            await db.execute("UPDATE schemes SET status = 'ended' WHERE id = ?", [scheme.id]);
            log(req, 'SCHEME_ENDED', scheme);
            res.json({ success: true });
        } catch (error: any) {
            console.error('[Schemes] end:', error);
            res.status(500).json({ error: 'Could not end the scheme' });
        }
    }

    /** A copy as a new draft — the usual way to run last month's scheme again. */
    static async adminCopy(req: Request, res: Response) {
        try {
            const scheme = await loadScheme(req.params.id);
            if (!scheme) return res.status(404).json({ error: 'Scheme not found' });
            const id = uuidv4();
            await db.execute(
                `INSERT INTO schemes (id, title, category, summary, banner_url, instructions, terms, starts_on, ends_on,
                                      submit_until, windows, eligibility, fields, entries_per_store, score_rule, rewards, leaderboard, clubs, contact, settings,
                                      status, created_by)
                 SELECT ?, CONCAT('Copy of ', title), category, summary, banner_url, instructions, terms, starts_on, ends_on,
                        submit_until, windows, eligibility, fields, entries_per_store, score_rule, rewards, leaderboard, clubs, contact, settings, 'draft', ?
                   FROM schemes WHERE id = ?`,
                [id, (req as any).user?.id ?? null, scheme.id]
            );
            /* A target scheme's copy keeps its franchises and their own steps; the targets start empty. */
            if (scheme.settings.run === 'targets') {
                await db.execute(
                    'INSERT INTO scheme_participants (scheme_id, store_id, terms) SELECT ?, store_id, terms FROM scheme_participants WHERE scheme_id = ?',
                    [id, scheme.id]
                );
            }
            log(req, 'SCHEME_COPIED', scheme, { copy: id });
            res.json({ success: true, scheme: await loadScheme(id) });
        } catch (error: any) {
            console.error('[Schemes] copy:', error);
            res.status(500).json({ error: 'Could not copy the scheme' });
        }
    }

    /** Removed from every list; its entries are kept, so nothing a store sent is lost. */
    static async adminDelete(req: Request, res: Response) {
        try {
            const scheme = await loadScheme(req.params.id);
            if (!scheme) return res.status(404).json({ error: 'Scheme not found' });
            await db.execute('UPDATE schemes SET deleted_at = NOW() WHERE id = ?', [scheme.id]);
            log(req, 'SCHEME_DELETED', scheme);
            res.json({ success: true });
        } catch (error: any) {
            console.error('[Schemes] delete:', error);
            res.status(500).json({ error: 'Could not delete the scheme' });
        }
    }

    static async adminBanner(req: Request, res: Response) {
        const file = (req as any).file;
        if (!file) return res.status(400).json({ error: 'No image uploaded' });
        if (!/^image\//.test(file.mimetype)) return res.status(400).json({ error: 'The banner must be an image' });
        res.json({ success: true, url: file.path });
    }

    /** Approve or reject an entry; on approval the admin may correct its score. */
    static async adminReview(req: Request, res: Response) {
        try {
            const { status, score, note } = req.body ?? {};
            if (!['approved', 'rejected', 'pending'].includes(status)) return res.status(400).json({ error: 'Status must be approved, rejected or pending' });
            const [[entry]]: any = await db.execute('SELECT * FROM scheme_entries WHERE id = ?', [req.params.entryId]);
            if (!entry) return res.status(404).json({ error: 'Entry not found' });
            const scheme = await loadScheme(entry.scheme_id);
            if (!scheme) return res.status(404).json({ error: 'Scheme not found' });
            if (status === 'rejected' && !String(note ?? '').trim()) return res.status(400).json({ error: 'Say why it was rejected — the store sees this' });
            /* The invoice numbers read off the invoices: one invoice is approved once per store. */
            let invoiceNo: string | null = req.body?.invoice_no === undefined ? entry.invoice_no : String(req.body.invoice_no ?? '').trim().slice(0, 80) || null;
            let invoices: ReturnType<typeof invoicesScore>['invoices'] | null = json(entry.invoices, null);
            let byInvoice: ReturnType<typeof invoicesScore> | null = null;
            if (status === 'approved' && scheme.score_rule.mode === 'products' && Array.isArray(req.body?.invoices)) {
                byInvoice = invoicesScore(scheme.score_rule.products, req.body.invoices as InvoiceIn[]);
                if (byInvoice.problems.length) return res.status(400).json({ error: byInvoice.problems[0], problems: byInvoice.problems });
                invoices = byInvoice.invoices;
                invoiceNo = byInvoice.invoices.map(i => i.invoice_no).join(', ').slice(0, 80);
            }
            if (status === 'approved') {
                const nos = invoices?.length ? invoices.map(i => i.invoice_no) : invoiceNo ? [invoiceNo] : [];
                /* An approved entry is checked against the other schemes only for the numbers it did not have. */
                const had = entry.status === 'approved' ? new Set([entry.invoice_no, ...json<{ invoice_no: string }[]>(entry.invoices, []).map(i => i.invoice_no)].map(invoiceKey)) : null;
                const dup = await alreadyCounted(scheme.id, String(entry.store_id), { invoiceNos: nos, except: entry.id })
                    ?? await inAnotherScheme(scheme.id, String(entry.store_id), had ? nos.filter(n => !had.has(invoiceKey(n))) : nos, had ? [] : Object.values(json<Record<string, EntryFile[]>>(entry.files, {})).flat());
                if (dup) return res.status(409).json({ error: dup, problems: [dup] });
            }

            let newScore = score === undefined || score === null || score === '' ? Number(entry.score) : Number(score);
            let lines: ReturnType<typeof linesScore>['lines'] | null = json(entry.lines, null);
            if (byInvoice) {
                newScore = byInvoice.score;
                lines = byInvoice.lines;
            } else if (status === 'approved' && scheme.score_rule.mode === 'products') {
                invoices = null;                        // approved as one total: no per-invoice breakdown
                const given: EntryLine[] = Array.isArray(req.body?.lines) ? req.body.lines : [];
                const r = linesScore(scheme.score_rule.products, given);
                if (r.problems.length) return res.status(400).json({ error: r.problems[0], problems: r.problems });
                newScore = r.score;
                lines = r.lines;
            }
            if (!Number.isFinite(newScore) || newScore < 0) return res.status(400).json({ error: 'The score must be a number' });

            await db.execute(
                `UPDATE scheme_entries SET status = ?, score = ?, \`lines\` = ?, invoice_no = ?, invoices = ?, review_note = ?, reviewed_by = ?, reviewed_at = NOW() WHERE id = ?`,
                [status, newScore, lines ? JSON.stringify(lines) : null, invoiceNo, invoices ? JSON.stringify(invoices) : null, String(note ?? '').trim().slice(0, 500) || null, (req as any).user?.id ?? null, entry.id]
            );
            log(req, 'SCHEME_ENTRY_REVIEWED', scheme, { entry: entry.id, status, score: newScore });

            const [[store]]: any = await db.execute('SELECT user_id FROM vendor_details WHERE id = ?', [entry.store_id]);
            if (store?.user_id && status !== 'pending' && process.env.DISABLE_SCHEDULERS !== '1') {
                NotificationService.notify(store.user_id, {
                    title: status === 'approved' ? `Entry approved — ${scheme.title}` : `Entry not approved — ${scheme.title}`,
                    message: status === 'approved' ? `Your entry was approved${scheme.score_rule.mode !== 'none' ? ` (${newScore})` : ''}.` : String(note).trim(),
                    type: 'scheme',
                    metadata: { scheme_id: scheme.id, entry_id: entry.id },
                }).catch(() => undefined);
            }
            res.json({ success: true });
        } catch (error: any) {
            console.error('[Schemes] review:', error);
            res.status(500).json({ error: 'Could not save the review' });
        }
    }

    /** Points added or taken away by hand, with a note — for things settled outside the app. */
    static async adminAdjust(req: Request, res: Response) {
        try {
            const scheme = await loadScheme(req.params.id);
            if (!scheme) return res.status(404).json({ error: 'Scheme not found' });
            const points = Number(req.body?.points);
            const storeId = String(req.body?.store_id ?? '');
            const note = String(req.body?.note ?? '').trim();
            if (!storeId || !Number.isFinite(points) || points === 0) return res.status(400).json({ error: 'Pick a store and the points to add or remove' });
            if (!note) return res.status(400).json({ error: 'Add a note saying why' });
            await db.execute(
                'INSERT INTO scheme_adjustments (id, scheme_id, store_id, points, note, created_by) VALUES (?, ?, ?, ?, ?, ?)',
                [uuidv4(), scheme.id, storeId, points, note.slice(0, 300), (req as any).user?.id ?? null]
            );
            log(req, 'SCHEME_ADJUSTED', scheme, { store_id: storeId, points });
            res.json({ success: true });
        } catch (error: any) {
            console.error('[Schemes] adjust:', error);
            res.status(500).json({ error: 'Could not save the adjustment' });
        }
    }

    static async adminPayout(req: Request, res: Response) {
        try {
            const scheme = await loadScheme(req.params.id);
            if (!scheme) return res.status(404).json({ error: 'Scheme not found' });
            const storeId = String(req.params.storeId);
            const paid = Boolean(req.body?.paid);
            const note = String(req.body?.note ?? '').trim().slice(0, 300) || null;
            const reward = String(req.body?.reward ?? '').slice(0, 160) || null;
            const delivery = ['dispatched', 'delivered'].includes(req.body?.delivery) ? req.body.delivery : null;
            if (req.body?.delivery !== undefined) {
                await db.execute(
                    `INSERT INTO scheme_payouts (scheme_id, store_id, reward, delivery, dispatched_at, delivered_at)
                     VALUES (?, ?, ?, ?, ${delivery ? 'NOW()' : 'NULL'}, ${delivery === 'delivered' ? 'NOW()' : 'NULL'})
                     ON DUPLICATE KEY UPDATE reward = COALESCE(VALUES(reward), reward), delivery = VALUES(delivery),
                         dispatched_at = ${delivery ? 'COALESCE(dispatched_at, NOW())' : 'NULL'},
                         delivered_at = ${delivery === 'delivered' ? 'COALESCE(delivered_at, NOW())' : 'NULL'}`,
                    [scheme.id, storeId, reward, delivery]
                );
                log(req, 'SCHEME_DELIVERY', scheme, { store_id: storeId, delivery });
                return res.json({ success: true });
            }
            await db.execute(
                `INSERT INTO scheme_payouts (scheme_id, store_id, reward, note, paid_at, paid_by)
                 VALUES (?, ?, ?, ?, ${paid ? 'NOW()' : 'NULL'}, ?)
                 ON DUPLICATE KEY UPDATE reward = VALUES(reward), note = VALUES(note),
                                         paid_at = ${paid ? 'NOW()' : 'NULL'}, paid_by = VALUES(paid_by)`,
                [scheme.id, storeId, reward, note, paid ? (req as any).user?.id ?? null : null]
            );
            log(req, paid ? 'SCHEME_PAID' : 'SCHEME_UNPAID', scheme, { store_id: storeId, reward });
            res.json({ success: true });
        } catch (error: any) {
            console.error('[Schemes] payout:', error);
            res.status(500).json({ error: 'Could not save the payout' });
        }
    }

    /**
     * Products an admin can put points on: the warranty products, and the
     * product catalogue (B2B, with its brand). Ids are prefixed by source —
     * "w:12", "c:40" — so a scheme's product list says where each came from.
     */
    static async adminProducts(_req: Request, res: Response) {
        try {
            const [warranty]: any = await db.execute('SELECT id, name, type, brand FROM products ORDER BY name');
            const [catalogue]: any = await db.execute(
                'SELECT id, name, brand, product_code FROM store_products WHERE is_active = 1 ORDER BY name'
            );
            res.json({
                success: true,
                warranty: warranty.map((p: any) => ({ id: `w:${p.id}`, name: String(p.name).trim(), group: p.type ? String(p.type).replace(/_/g, ' ') : null, brand: p.brand ?? null })),
                catalogue: catalogue.map((p: any) => ({ id: `c:${p.id}`, name: String(p.name).trim(), group: p.brand || null, code: p.product_code || null })),
            });
        } catch (error: any) {
            console.error('[Schemes] products:', error);
            res.status(500).json({ error: 'Could not load products' });
        }
    }

    /** Stores to pick from when a scheme is for named stores. */
    static async adminStores(_req: Request, res: Response) {
        try {
            const [rows]: any = await db.execute(
                `SELECT vd.id, vd.store_name, vd.city, vd.state, vd.allowed_brands
                   FROM vendor_details vd
                   JOIN vendor_verification vv ON vv.user_id = vd.user_id AND vv.is_verified = 1
                  WHERE vd.is_franchise = 1 ORDER BY vd.store_name`
            );
            res.json({ success: true, stores: rows.map((r: any) => ({ ...r, id: String(r.id) })) });
        } catch (error: any) {
            console.error('[Schemes] stores:', error);
            res.status(500).json({ error: 'Could not load stores' });
        }
    }

    /**
     * An entry added by the admin for a store — an invoice phoned or mailed
     * in, or a past month. Approved straight away, outside the windows; the
     * store is joined if it was not. `date` (YYYY-MM-DD) dates it, at noon IST.
     */
    /** The distributors a store can name, for correcting a distributor answer. */
    static async adminDistributors(req: Request, res: Response) {
        try {
            const [[store]]: any = await db.execute('SELECT user_id, state FROM vendor_details WHERE id = ?', [String(req.query.store_id ?? '')]);
            res.json({ success: true, distributors: store ? await distributorChoices(store) : [] });
        } catch (error: any) {
            console.error('[Schemes] distributors:', error);
            res.status(500).json({ error: 'Could not load distributors' });
        }
    }

    /**
     * Head office correcting an entry: the store's answers, its files, or the
     * store it is under. The review (status, points from products) is left as
     * it was; a score worked out from a field is worked out again. What
     * changed is kept on the entry and in the activity log.
     */
    static async adminCorrectEntry(req: Request, res: Response) {
        try {
            const [[entry]]: any = await db.execute('SELECT * FROM scheme_entries WHERE id = ?', [req.params.entryId]);
            if (!entry) return res.status(404).json({ error: 'Entry not found' });
            const scheme = await loadScheme(entry.scheme_id);
            if (!scheme) return res.status(404).json({ error: 'Scheme not found' });

            const fromStore = String(entry.store_id);
            const toStore = String(req.body?.store_id ?? '').trim() || fromStore;
            const names = new Map<string, string>();
            const [stores]: any = await db.execute('SELECT id, store_name FROM vendor_details WHERE id IN (?, ?)', [fromStore, toStore]);
            for (const s of stores) names.set(String(s.id), s.store_name);
            if (!names.has(toStore)) return res.status(400).json({ error: 'Pick the store' });

            const before = { answers: json<Record<string, string>>(entry.answers, {}), files: json<Record<string, EntryFile[]>>(entry.files, {}), store_id: fromStore };
            const added = uploadedFiles(req);
            const r = correctEntry(scheme.fields, before, {
                answers: json<Record<string, unknown>>(req.body?.answers, {}),
                remove: json<string[]>(req.body?.remove, []),
                added, store_id: toStore,
                store_names: { from: names.get(fromStore) ?? 'the store', to: names.get(toStore) ?? 'another store' },
            });
            /* Only what this correction breaks is refused: an entry added by
               head office without every field can still be corrected. */
            const was = new Set(entryProblems(scheme.fields, before.answers, before.files));
            const problems = [...r.problems, ...entryProblems(scheme.fields, r.answers, r.files).filter(p => !was.has(p))];
            if (problems.length) return res.status(400).json({ error: problems[0], problems });

            /* Points on an approved entry: the products read off its invoices
               (invoice by invoice when it was approved that way), or the score. */
            const rule = scheme.score_rule;
            const pts = json<{ lines?: EntryLine[]; invoices?: InvoiceIn[]; score?: unknown } | null>(req.body?.points, null);
            let score = entry.status === 'approved' && (rule.mode === 'sum' || rule.mode === 'count') ? entryScore(rule, r.answers) : Number(entry.score);
            let lines = json<ReturnType<typeof linesScore>['lines'] | null>(entry.lines, null);
            let invoices = json<ReturnType<typeof invoicesScore>['invoices'] | null>(entry.invoices, null);
            let invoiceNo: string | null = entry.invoice_no ?? null;
            const said = (ls: { name: string; qty: number }[] | null) => (ls ?? []).map(l => `${l.name} × ${l.qty}`).join(', ') || 'none';
            if (pts) {
                if (entry.status !== 'approved') return res.status(400).json({ error: 'Points are set when the entry is approved: approve it from the review' });
                if (rule.mode === 'products' && Array.isArray(pts.invoices)) {
                    const b = invoicesScore(rule.products, pts.invoices);
                    if (b.problems.length) return res.status(400).json({ error: b.problems[0], problems: b.problems });
                    if (JSON.stringify(b.invoices.map(i => [i.invoice_no, i.lines.map(l => [l.product_id, l.qty])])) !== JSON.stringify((invoices ?? []).map(i => [i.invoice_no, i.lines.map(l => [l.product_id, l.qty])]))) {
                        b.invoices.forEach((inv, i) => {
                            const was = invoices?.[i];
                            if (!was || was.invoice_no !== inv.invoice_no || said(was.lines) !== said(inv.lines)) r.changes.push(`Invoice ${inv.invoice_no}: ${was ? said(was.lines) : 'new'} → ${said(inv.lines)}`);
                        });
                    }
                    score = b.score; lines = b.lines; invoices = b.invoices;
                    invoiceNo = b.invoices.map(i => i.invoice_no).join(', ').slice(0, 80);
                } else if (rule.mode === 'products') {
                    const b = linesScore(rule.products, Array.isArray(pts.lines) ? pts.lines : []);
                    if (b.problems.length) return res.status(400).json({ error: b.problems[0], problems: b.problems });
                    if (said(b.lines) !== said(lines)) r.changes.push(`Products: ${said(lines)} → ${said(b.lines)}`);
                    score = b.score; lines = b.lines;
                } else if (rule.mode !== 'none') {
                    const n = Number(pts.score);
                    if (!Number.isFinite(n) || n < 0) return res.status(400).json({ error: 'The score must be a number' });
                    score = n;
                }
            }
            if (score !== Number(entry.score)) r.changes.push(`Points: ${Number(entry.score)} → ${score}`);
            /* Only what this correction breaks is checked again. */
            if (!r.changes.length) return res.status(400).json({ error: 'Nothing was changed' });

            /* The same invoice still counts once: new files, new invoice numbers, and the whole entry when it moves store. */
            const moved = toStore !== fromStore;
            const nos = entry.status !== 'approved' ? [] : invoices?.length ? invoices.map(i => i.invoice_no) : invoiceNo ? [invoiceNo] : [];
            const checkFiles = moved ? r.files : added, checkNos = moved || invoiceNo !== (entry.invoice_no ?? null) ? nos : [];
            const dup = await alreadyCounted(scheme.id, toStore, { files: checkFiles, invoiceNos: checkNos, except: entry.id })
                ?? await inAnotherScheme(scheme.id, toStore, checkNos, Object.values(checkFiles ?? {}).flat());
            if (dup) return res.status(409).json({ error: dup, problems: [dup] });
            const admin = (req as any).user;
            const edit: EntryEdit = {
                at: new Date().toISOString(), by: admin?.id ?? null, by_name: admin?.name ?? null,
                changes: r.changes, note: String(req.body?.note ?? '').trim().slice(0, 500) || null,
            };
            if (moved && !edit.note) return res.status(400).json({ error: 'Say why the entry is moving to another store' });

            if (moved) await db.execute('INSERT IGNORE INTO scheme_participants (scheme_id, store_id) VALUES (?, ?)', [scheme.id, toStore]);
            await db.execute(
                'UPDATE scheme_entries SET store_id = ?, answers = ?, files = ?, score = ?, `lines` = ?, invoices = ?, invoice_no = ?, edits = ? WHERE id = ?',
                [toStore, JSON.stringify(r.answers), JSON.stringify(r.files), score, lines ? JSON.stringify(lines) : null,
                 invoices ? JSON.stringify(invoices) : null, invoiceNo, JSON.stringify([...json<EntryEdit[]>(entry.edits, []), edit]), entry.id]
            );
            log(req, 'SCHEME_ENTRY_CORRECTED', scheme, { entry: entry.id, store_id: toStore, ...(moved ? { from_store: fromStore } : {}), changes: r.changes, note: edit.note });
            res.json({ success: true, changes: r.changes });
        } catch (error: any) {
            console.error('[Schemes] correct entry:', error);
            res.status(500).json({ error: 'Could not save the correction' });
        }
    }

    /**
     * A wrong entry taken off the scheme — a duplicate, or one sent by
     * mistake. The reason and the whole entry are kept in the activity log.
     */
    static async adminDeleteEntry(req: Request, res: Response) {
        try {
            const reason = String(req.body?.reason ?? '').trim().slice(0, 500);
            if (reason.length < 3) return res.status(400).json({ error: 'Say why the entry is being deleted' });
            const [[entry]]: any = await db.execute('SELECT * FROM scheme_entries WHERE id = ?', [req.params.entryId]);
            if (!entry) return res.status(404).json({ error: 'Entry not found' });
            const scheme = await loadScheme(entry.scheme_id);
            if (!scheme) return res.status(404).json({ error: 'Scheme not found' });
            await db.execute('DELETE FROM scheme_entries WHERE id = ?', [entry.id]);
            log(req, 'SCHEME_ENTRY_DELETED', scheme, {
                reason, entry: {
                    ...entry, answers: json(entry.answers, {}), files: json(entry.files, {}), lines: json(entry.lines, null),
                    claimed_lines: json(entry.claimed_lines, null), invoices: json(entry.invoices, null), edits: json(entry.edits, []),
                },
            });
            res.json({ success: true });
        } catch (error: any) {
            console.error('[Schemes] delete entry:', error);
            res.status(500).json({ error: 'Could not delete the entry' });
        }
    }

    static async adminAddEntry(req: Request, res: Response) {
        try {
            const scheme = await loadScheme(req.params.id);
            if (!scheme) return res.status(404).json({ error: 'Scheme not found' });
            const storeId = String(req.body?.store_id ?? '');
            const [[store]]: any = await db.execute('SELECT id FROM vendor_details WHERE id = ?', [storeId]);
            if (!store) return res.status(400).json({ error: 'Pick the store' });
            const date = String(req.body?.date ?? '').slice(0, 10);
            if (date && !/^\d{4}-\d{2}-\d{2}$/.test(date)) return res.status(400).json({ error: 'The date is not valid' });

            const answers = json<Record<string, unknown>>(req.body?.answers, {});
            const files = uploadedFiles(req);
            const dup = await alreadyCounted(scheme.id, storeId, { files, invoiceNos: [String(req.body?.invoice_no ?? '')] })
                ?? await inAnotherScheme(scheme.id, storeId, [req.body?.invoice_no], Object.values(files).flat());
            if (dup) return res.status(409).json({ error: dup, problems: [dup] });
            const clean: Record<string, string> = {};
            for (const f of scheme.fields) if (f.type !== 'file' && answers[f.id] !== undefined) clean[f.id] = String(answers[f.id]).trim();

            let score = Number(req.body?.score ?? entryScore(scheme.score_rule, clean));
            let lines: ReturnType<typeof linesScore>['lines'] | null = null;
            if (scheme.score_rule.mode === 'products') {
                const r = linesScore(scheme.score_rule.products, json<EntryLine[]>(req.body?.lines, []));
                if (r.problems.length) return res.status(400).json({ error: r.problems[0], problems: r.problems });
                score = r.score; lines = r.lines;
            }
            if (!Number.isFinite(score) || score < 0) return res.status(400).json({ error: 'The score must be a number' });

            const id = uuidv4();
            await db.execute('INSERT IGNORE INTO scheme_participants (scheme_id, store_id) VALUES (?, ?)', [scheme.id, storeId]);
            await db.execute(
                `INSERT INTO scheme_entries (id, scheme_id, store_id, answers, files, score, \`lines\`, status, source, invoice_no, reviewed_by, reviewed_at, created_at)
                 VALUES (?, ?, ?, ?, ?, ?, ?, 'approved', 'admin', ?, ?, NOW(), ${date ? '?' : 'NOW()'})`,
                [id, scheme.id, storeId, JSON.stringify(clean), JSON.stringify(files), score, lines ? JSON.stringify(lines) : null,
                 String(req.body?.invoice_no ?? '').trim().slice(0, 80) || null, (req as any).user?.id ?? null, ...(date ? [`${date} 12:00:00`] : [])]
            );
            log(req, 'SCHEME_ENTRY_ADDED', scheme, { entry: id, store_id: storeId, score, date: date || null });
            res.json({ success: true, id });
        } catch (error: any) {
            console.error('[Schemes] add entry:', error);
            res.status(500).json({ error: 'Could not add the entry' });
        }
    }

    /**
     * Past months from a sheet: rows of store, date, product, quantity and
     * invoice. `dry_run` reports what would be added and every row that
     * cannot be used; without it, the entries are added, approved, each dated
     * at noon IST on its day. A store-day-invoice already imported is skipped,
     * so the same sheet can be sent twice without counting twice.
     */
    static async adminImport(req: Request, res: Response) {
        try {
            const scheme = await loadScheme(req.params.id);
            if (!scheme) return res.status(404).json({ error: 'Scheme not found' });
            if (scheme.score_rule.mode !== 'products') return res.status(400).json({ error: 'Importing needs a scheme scored by products' });
            const rows: ImportRow[] = (Array.isArray(req.body?.rows) ? req.body.rows : []).slice(0, 20000).map((r: any, i: number) => ({
                row: Number(r?.row) || i + 2, store: String(r?.store ?? ''), date: r?.date, product: String(r?.product ?? ''),
                qty: r?.qty, invoice: r?.invoice === undefined || r?.invoice === null ? '' : String(r.invoice),
            }));
            if (!rows.length) return res.status(400).json({ error: 'The sheet has no rows' });

            const [storeRows]: any = await db.execute('SELECT id, store_code, store_name, state, allowed_brands FROM vendor_details WHERE is_franchise = 1');
            const eligible = storeRows.filter((r: any) => isEligible(scheme.eligibility, { id: String(r.id), state: r.state, allowed_brands: r.allowed_brands }));
            const plan = planImport(rows, eligible.map((r: any) => ({ id: String(r.id), code: r.store_code, name: r.store_name })), scheme.score_rule.products);
            const names = new Map<string, string>(eligible.map((r: any) => [String(r.id), r.store_name]));
            const keyOf = (e: typeof plan.entries[number]) => `${e.store_id}|${e.day}|${e.invoice ?? ''}`.slice(0, 200);

            const [done]: any = await db.execute('SELECT import_key FROM scheme_entries WHERE scheme_id = ? AND import_key IS NOT NULL', [scheme.id]);
            const already = new Set(done.map((d: any) => d.import_key));
            /* A bill the store has in another scheme is left out and reported, like any other row that can't go in. */
            const planned: typeof plan.entries = [];
            for (const e of plan.entries) {
                const elsewhere = e.invoice && !already.has(keyOf(e)) ? await inAnotherScheme(scheme.id, e.store_id, [e.invoice], []) : null;
                if (elsewhere) plan.problems.push({ row: e.rows[0], message: `${names.get(e.store_id) ?? 'Store'}: ${elsewhere}` });
                else planned.push(e);
            }
            const summary = planned.map(e => {
                const r = linesScore((scheme.score_rule as any).products, e.lines);
                return { store_id: e.store_id, store_name: names.get(e.store_id) ?? e.store_id, day: e.day, invoice: e.invoice, lines: r.lines, points: r.score, rows: e.rows, duplicate: already.has(keyOf(e)) };
            });

            if (req.body?.dry_run) return res.json({ success: true, dry_run: true, entries: summary, problems: plan.problems });

            let added = 0;
            for (const e of summary) {
                if (e.duplicate) continue;
                await db.execute('INSERT IGNORE INTO scheme_participants (scheme_id, store_id) VALUES (?, ?)', [scheme.id, e.store_id]);
                await db.execute(
                    `INSERT INTO scheme_entries (id, scheme_id, store_id, answers, files, score, \`lines\`, status, source, invoice_no, import_key, reviewed_by, reviewed_at, created_at)
                     VALUES (?, ?, ?, '{}', '{}', ?, ?, 'approved', 'import', ?, ?, ?, NOW(), ?)`,
                    [uuidv4(), scheme.id, e.store_id, e.points, JSON.stringify(e.lines), e.invoice, `${e.store_id}|${e.day}|${e.invoice ?? ''}`.slice(0, 200),
                     (req as any).user?.id ?? null, `${e.day} 12:00:00`]
                );
                added++;
            }
            log(req, 'SCHEME_IMPORTED', scheme, { added, skipped: summary.length - added, problems: plan.problems.length });
            res.json({ success: true, added, skipped: summary.length - added, problems: plan.problems });
        } catch (error: any) {
            console.error('[Schemes] import:', error);
            res.status(500).json({ error: 'Could not import the sheet' });
        }
    }

    /**
     * Sell-through per store and month: units bought on approved invoices
     * against warranties the store registered for the scheme's products in
     * the same month — what it actually sold to customers.
     */
    static async adminSellThrough(req: Request, res: Response) {
        try {
            const scheme = await loadScheme(req.params.id);
            if (!scheme) return res.status(404).json({ error: 'Scheme not found' });
            if (scheme.score_rule.mode !== 'products') return res.json({ success: true, stores: [] });
            const products = scheme.score_rule.products;

            const [entries]: any = await db.execute(
                "SELECT store_id, `lines`, created_at FROM scheme_entries WHERE scheme_id = ? AND status = 'approved'", [scheme.id]
            );
            const bought = new Map<string, { month: string; product_id: string; qty: number }[]>();
            for (const e of entries) {
                const list = bought.get(String(e.store_id)) ?? [];
                for (const l of json<EntryLine[]>(e.lines, [])) list.push({ month: istMonth(e.created_at), product_id: l.product_id, qty: Number(l.qty) || 0 });
                bought.set(String(e.store_id), list);
            }
            const ids = [...bought.keys()];
            if (!ids.length) return res.json({ success: true, stores: [] });

            const [reg]: any = await db.execute(
                `SELECT vendor_details_id AS store_id, DATE_FORMAT(created_at, '%Y-%m') AS month,
                        JSON_UNQUOTE(JSON_EXTRACT(product_details, '$.productName')) AS product, COUNT(*) AS n
                   FROM warranty_registrations
                  WHERE status = 'validated' AND vendor_details_id IN (${ids.map(() => '?').join(',')})
                    AND created_at >= ? AND created_at < DATE_ADD(?, INTERVAL 1 MONTH)
                  GROUP BY 1, 2, 3`,
                [...ids, `${scheme.starts_on.slice(0, 7)}-01`, `${scheme.ends_on.slice(0, 7)}-01`]
            );
            const sold = new Map<string, { month: string; product: string; count: number }[]>();
            for (const r of reg) {
                const list = sold.get(String(r.store_id)) ?? [];
                list.push({ month: r.month, product: r.product, count: Number(r.n) });
                sold.set(String(r.store_id), list);
            }
            const stores = await storesById(ids);
            res.json({
                success: true,
                stores: ids.map(id => ({
                    store_id: id, store_name: stores.get(id)?.name ?? id, city: stores.get(id)?.city ?? null, state: stores.get(id)?.state ?? null,
                    months: sellThrough(bought.get(id) ?? [], sold.get(id) ?? [], products),
                })).sort((a, b) => a.store_name.localeCompare(b.store_name)),
            });
        } catch (error: any) {
            console.error('[Schemes] sell-through:', error);
            res.status(500).json({ error: 'Could not work out sell-through' });
        }
    }

    /* ─── Franchise ──────────────────────────────────────────────────────── */

    /** The schemes this store can see: published, for it, and not deleted. */
    static async storeList(req: Request, res: Response) {
        try {
            const store = await myStore(req);
            if (!store) return res.status(404).json({ error: 'Store not found' });
            const [rows]: any = await db.execute(
                "SELECT * FROM schemes WHERE status IN ('published', 'ended') AND deleted_at IS NULL ORDER BY starts_on DESC"
            );
            const mine = rows.map(readScheme).filter((s: Scheme) => canSee(s, store));
            const [joined]: any = await db.execute('SELECT scheme_id FROM scheme_participants WHERE store_id = ?', [store.id]);
            const joinedSet = new Set(joined.map((j: any) => String(j.scheme_id)));

            const out = [];
            for (const s of mine) {
                if (isSellMore(s.id)) {
                    const sm = await sellMoreForStore(s, store.id);
                    const latest = (sm.months as { label: string; points: number; future: boolean }[]).filter(m => !m.future).pop();
                    const buy = (sm as { buy_more?: Awaited<ReturnType<typeof buyMoreForStore>> | null }).buy_more ?? null;
                    /* Each part with its own creative (16 Dec 2026): Sell More = option 1, Buy More = option 2, else the programme poster. */
                    const ob = s.settings.option_banners;
                    const own = sm.option === 'sell_more' ? ob?.option1 : sm.option === 'buy_more' ? ob?.option2 : null;
                    out.push({
                        id: s.id, title: s.title, category: s.category, summary: s.summary, banner_url: own || s.banner_url,
                        thailand_banner: ob?.thailand || null,
                        starts_on: s.starts_on, ends_on: s.ends_on, windows: s.windows, open_window: null, next_window: null, state: s.state,
                        has_score: false, joined: Boolean(sm.option), achieved: null, run: 'sell_more',
                        sell_more: {
                            opted: Boolean(sm.option), option: sm.option, total: sm.total, month_label: latest?.label ?? null, month_points: latest?.points ?? 0,
                            free_sets: buy?.rewards ?? 0, approved_sets: buy?.eligibility.total ?? 0,
                            thailand: await thailandCard(s, store.id),
                            can_add_thailand: THAILAND_ADD_BY_STORES && s.status === 'published' && Boolean(sm.option),
                        },
                    });
                    continue;
                }
                if (s.settings.run === 'targets') {
                    const t = await storeTargets(s, store.id);
                    out.push({
                        id: s.id, title: s.title, category: s.category, summary: s.summary, banner_url: s.banner_url,
                        starts_on: s.starts_on, ends_on: s.ends_on, windows: s.windows, open_window: null, next_window: null, state: s.state,
                        has_score: false, joined: true, achieved: null, run: 'targets', target_now: t.now,
                    });
                    continue;
                }
                const board = joinedSet.has(s.id) ? await schemeStandings(s) : [];
                const me = board.find(b => b.store_id === store.id);
                out.push({
                    id: s.id, title: s.title, category: s.category, summary: s.summary, banner_url: s.banner_url,
                    starts_on: s.starts_on, ends_on: s.ends_on, windows: s.windows, open_window: s.open_window, next_window: s.next_window, state: s.state,
                    has_score: s.score_rule.mode !== 'none',
                    joined: joinedSet.has(s.id),
                    achieved: me ? { score: me.score, approved: me.approved, rank: me.rank, of: board.length, reward: me.reward, slab: me.slab, club: me.club } : null,
                });
            }
            res.json({ success: true, schemes: out });
        } catch (error: any) {
            console.error('[Schemes] store list:', error);
            res.status(500).json({ error: 'Could not load schemes' });
        }
    }

    static async storeGet(req: Request, res: Response) {
        try {
            const store = await myStore(req);
            if (!store) return res.status(404).json({ error: 'Store not found' });
            const scheme = await loadScheme(req.params.id);
            if (!scheme || scheme.status === 'draft' || !canSee(scheme, store)) {
                return res.status(404).json({ error: 'Scheme not found' });
            }
            if (isSellMore(scheme.id)) {
                const sm = await sellMoreForStore(scheme, store.id);
                return res.json({ success: true, scheme: sellMoreVisible(scheme), joined: true, can_submit: false, sell_more: { ...sm, can_add_thailand: THAILAND_ADD_BY_STORES && scheme.status === 'published' && Boolean(sm.option), thailand: (await thailandForStores(scheme, [store.id])).get(store.id) ?? null, only_option: store.is_franchise ? null : 'buy_more' } });
            }
            if (scheme.settings.run === 'targets') {
                const { eligibility: _e, ...visible } = scheme;
                return res.json({ success: true, scheme: visible, joined: true, can_submit: false, targets: await storeTargets(scheme, store.id) });
            }
            const [[joined]]: any = await db.execute(
                'SELECT joined_at FROM scheme_participants WHERE scheme_id = ? AND store_id = ?', [scheme.id, store.id]
            );
            const [entries]: any = await db.execute(
                'SELECT id, answers, files, score, `lines`, claimed_lines, invoices, status, review_note, created_at, reviewed_at FROM scheme_entries WHERE scheme_id = ? AND store_id = ? ORDER BY created_at DESC',
                [scheme.id, store.id]
            );
            const board = await schemeStandings(scheme);
            const me = board.find(b => b.store_id === store.id) ?? null;

            /* The leaderboard as the scheme allows: the top ten and this store,
               with other stores' names only if the admin turned names on. */
            let leaderboard: { rank: number; name: string; score: number; me: boolean; club: Club | null }[] | null = null;
            if (scheme.leaderboard.show && scheme.score_rule.mode !== 'none') {
                const shown = board.filter(b => b.rank <= 10 || b.store_id === store.id);
                const names = scheme.leaderboard.names ? await storesById(shown.map(b => b.store_id)) : new Map();
                leaderboard = shown.map(b => ({
                    rank: b.rank,
                    name: b.store_id === store.id ? 'You' : (scheme.leaderboard.names ? names.get(b.store_id)?.name ?? 'Store' : `Store #${b.rank}`),
                    score: b.score,
                    me: b.store_id === store.id,
                    club: b.club,
                }));
            }

            const { eligibility: _e, ...visible } = scheme;
            res.json({
                success: true,
                scheme: visible,
                joined: Boolean(joined), joined_at: joined?.joined_at ?? null,
                can_submit: Boolean(joined) && canSubmit(scheme.status, scheme.windows, istNow())
                    && !(scheme.entries_per_store === 'one' && entries.some((e: any) => e.status !== 'rejected')),
                achieved: me ? { score: me.score, approved: me.approved, rank: me.rank, of: board.length, reward: me.reward, slab: me.slab, club: me.club } : null,
                months: monthlyPoints(entries.map((e: any) => ({ created_at: e.created_at, score: Number(e.score), status: e.status }))),
                distributors: scheme.fields.some(f => f.type === 'distributor') ? await distributorChoices(store) : [],
                entries: entries.map((e: any) => ({
                    id: e.id, answers: json(e.answers, {}), files: json(e.files, {}),
                    score: Number(e.score), lines: json(e.lines, null), claimed_lines: json(e.claimed_lines, null),
                    invoices: e.status === 'approved' ? json(e.invoices, null) : null,
                    status: e.status, review_note: e.review_note,
                    created_at: e.created_at, reviewed_at: e.reviewed_at,
                })),
                leaderboard,
            });
        } catch (error: any) {
            console.error('[Schemes] store get:', error);
            res.status(500).json({ error: 'Could not load the scheme' });
        }
    }

    static async storeJoin(req: Request, res: Response) {
        try {
            const store = await myStore(req);
            if (!store) return res.status(404).json({ error: 'Store not found' });
            const scheme = await loadScheme(req.params.id);
            if (!scheme || scheme.status !== 'published' || !isEligible(scheme.eligibility, store)) {
                return res.status(404).json({ error: 'Scheme not found' });
            }
            if (scheme.state === 'closed') return res.status(400).json({ error: 'This scheme has closed' });
            if (scheme.terms && !req.body?.accept_terms) return res.status(400).json({ error: 'Accept the terms to join' });
            await db.execute('INSERT IGNORE INTO scheme_participants (scheme_id, store_id) VALUES (?, ?)', [scheme.id, store.id]);
            res.json({ success: true });
        } catch (error: any) {
            console.error('[Schemes] join:', error);
            res.status(500).json({ error: 'Could not join the scheme' });
        }
    }

    /** Sell More Earn More: opt for an option; admins can later reassign or release it. */
    static async storeOpt(req: Request, res: Response) {
        try {
            const store = await myStore(req);
            if (!store) return res.status(404).json({ error: 'Store not found' });
            const scheme = await loadScheme(req.params.id);
            if (!scheme || !isSellMore(scheme.id) || scheme.status !== 'published' || !canSee(scheme, store)) {
                return res.status(404).json({ error: 'Scheme not found' });
            }
            if (scheme.state === 'closed') return res.status(400).json({ error: 'This scheme has closed' });
            if (assignedOption(scheme, store.id)) return res.status(400).json({ error: 'Head office has already assigned your option' });
            if (!optionAllowed(req.body?.option, store)) return res.status(400).json({ error: 'Choose an option' });
            if (req.body?.option === 'buy_more' && (await distributorOwnStores([store.id])).size) return res.status(400).json({ error: 'As a distributor, your own store is on Sell More Earn More' });
            if (req.body?.accept_terms !== true) return res.status(400).json({ error: 'Accept the terms to choose' });
            await db.execute('INSERT IGNORE INTO scheme_participants (scheme_id, store_id) VALUES (?, ?)', [scheme.id, store.id]);
            /* Only a store with no option yet is written, so a second choice can't replace the first. */
            const [r]: any = await db.execute(
                `UPDATE scheme_participants
                    SET terms = JSON_SET(COALESCE(terms, '{}'), '$.option', ?, '$.opted_at', ?)
                  WHERE scheme_id = ? AND store_id = ? AND (terms IS NULL OR JSON_EXTRACT(terms, '$.option') IS NULL)`,
                [req.body.option, new Date().toISOString(), scheme.id, store.id]
            );
            if (!r.affectedRows) return res.status(400).json({ error: "You've already chosen, and it can't be changed" });
            res.json({ success: true });
        } catch (error: any) {
            console.error('[Schemes] opt:', error);
            res.status(500).json({ error: 'Could not save your choice' });
        }
    }

    /** Option 2: an invoice the store sends, with the sets it checked. Counts once the admin approves it. */
    static async storeBuyInvoice(req: Request, res: Response) {
        try {
            const store = await myStore(req);
            if (!store) return res.status(404).json({ error: 'Store not found' });
            const scheme = await loadScheme(req.params.id);
            if (!scheme || !isSellMore(scheme.id) || scheme.status !== 'published' || !canSee(scheme, store)) {
                return res.status(404).json({ error: 'Scheme not found' });
            }
            const [[p]]: any = await db.execute('SELECT terms FROM scheme_participants WHERE scheme_id = ? AND store_id = ?', [scheme.id, store.id]);
            if (optionOf(json<any>(p?.terms, {})) !== 'buy_more') return res.status(400).json({ error: 'Choose Buy More Get More first' });
            await saveBuyInvoice(req, res, scheme, store.id, null, false);
        } catch (error: any) {
            console.error('[Schemes] buy invoice:', error);
            res.status(500).json({ error: 'Could not send the invoice' });
        }
    }

    /** The Thailand scheme: an invoice of the offer date the store sends, on either option. Counts once head office approves it. */
    static async storeThailandInvoice(req: Request, res: Response) {
        try {
            if (!THAILAND_ADD_BY_STORES) return res.status(403).json({ error: THAILAND_ADMIN_ONLY });
            const store = await myStore(req);
            if (!store) return res.status(404).json({ error: 'Store not found' });
            const scheme = await loadScheme(req.params.id);
            if (!scheme || !isSellMore(scheme.id) || scheme.status !== 'published' || !canSee(scheme, store)) {
                return res.status(404).json({ error: 'Scheme not found' });
            }
            const [[p]]: any = await db.execute('SELECT terms FROM scheme_participants WHERE scheme_id = ? AND store_id = ?', [scheme.id, store.id]);
            if (!optionOf(json<any>(p?.terms, {}))) return res.status(400).json({ error: 'Choose Sell More Earn More or Buy More Get More first' });
            await saveBuyInvoice(req, res, scheme, store.id, null, true);
        } catch (error: any) {
            console.error('[Schemes] thailand invoice:', error);
            res.status(500).json({ error: 'Could not send the invoice' });
        }
    }

    /** The Buy More schemes that have a store of this distributor in them. */
    static async distributorBuyMoreList(req: Request, res: Response) {
        try {
            const dist = await myDistributor(req);
            if (!dist) return res.json({ success: true, schemes: [] });
            const [rows]: any = await db.execute("SELECT * FROM schemes WHERE status IN ('published', 'ended') AND deleted_at IS NULL ORDER BY starts_on DESC");
            const out = []; const others = [];
            for (const r of rows) {
                const scheme = readScheme(r);
                if (!isSellMore(scheme.id)) {
                    /* Every other scheme head office published (16 Dec 2026), running, coming up or past, like the franchise side. */
                    others.push(otherSchemeCard(scheme));
                    continue;
                }
                const stores = [...await distributorStores(scheme, dist.id), ...await distributorStores(scheme, dist.id, 'sell_more')];
                if (!stores.length) continue;
                out.push({ id: scheme.id, title: scheme.title, starts_on: scheme.starts_on, ends_on: scheme.ends_on, status: scheme.status, stores: stores.length });
            }
            res.json({ success: true, distributor: dist.name, schemes: out, others });
        } catch (error: any) {
            console.error('[Schemes] distributor list:', error);
            res.status(500).json({ error: 'Could not load the schemes' });
        }
    }

    /** One Buy More scheme for a distributor: only its own stores that are in it, each with its sets and invoices. */
    static async distributorBuyMore(req: Request, res: Response) {
        try {
            const dist = await myDistributor(req);
            const scheme = await loadScheme(req.params.id);
            if (!dist || !scheme || !isSellMore(scheme.id) || scheme.status === 'draft') return res.status(404).json({ error: 'Scheme not found' });
            const mine = await distributorStores(scheme, dist.id);
            /* Its Sell More stores are here for the Thailand scheme only. */
            const sellMore = await distributorStores(scheme, dist.id, 'sell_more');
            const thailand = await thailandForStores(scheme, [...mine, ...sellMore].map((m: { store_id: string }) => m.store_id));
            const mayAdd = scheme.status === 'published' && await distributorMayAdd(scheme.id, dist.id);
            const stores = [];
            for (const st of mine) {
                const b = await buyMoreForStore(scheme, st.store_id);
                stores.push({
                    ...st, thailand: thailand.get(st.store_id) ?? null, approved: b.approved, used: b.used, available: b.available, eligibility: b.eligibility, rewards: b.rewards, waiting_sets: b.waiting_sets,
                    invoices: b.invoices,
                });
            }
            /* Its Sell More stores' points, target and reward, read only (15 Dec 2026). */
            const sellMoreView = sellMore.length
                ? await (await import('./asmInsights.controller.js')).sellMoreFor(new Set(sellMore.map((st: { store_id: string }) => st.store_id)))
                : null;
            res.json({
                success: true, distributor: dist.name,
                scheme: {
                    id: scheme.id, title: scheme.title, starts_on: scheme.starts_on, ends_on: scheme.ends_on, status: scheme.status, state: scheme.state,
                    terms: scheme.terms, banner_url: scheme.settings.option_banners?.option2 || scheme.banner_url || null,
                },
                /* Each part's creative: its own when head office set one, else the programme's poster; Thailand only its own. */
                banners: {
                    sell_more: scheme.settings.option_banners?.option1 || scheme.banner_url || null,
                    buy_more: scheme.settings.option_banners?.option2 || scheme.banner_url || null,
                    thailand: scheme.settings.option_banners?.thailand || null,
                },
                sell_more: sellMoreView,
                can_add: mayAdd, can_add_thailand: THAILAND_ADD_BY_STORES && mayAdd, stores,
                thailand_stores: sellMore.map((st: { store_id: string }) => ({ ...st, thailand: thailand.get(st.store_id) ?? null })), products: await seatCoverNames(scheme),
            });
        } catch (error: any) {
            console.error('[Schemes] distributor buy more:', error);
            res.status(500).json({ error: 'Could not load your stores' });
        }
    }

    /** Another live scheme (Plan Karo Save Karo, …) as a distributor reads it: the scheme itself, no store's data. */
    static async distributorSchemeInfo(req: Request, res: Response) {
        try {
            const dist = await myDistributor(req);
            const scheme = await loadScheme(String(req.params.id));
            if (!dist || !scheme || isSellMore(scheme.id) || (scheme.status !== 'published' && scheme.status !== 'ended')) return res.status(404).json({ error: 'Scheme not found' });
            const stores = await otherSchemeStores(scheme, dist.id);
            const ids = stores.map(s => s.store_id);
            const [counts]: any = ids.length ? await db.query(
                `SELECT store_id, SUM(status = 'pending') AS pending, SUM(status = 'approved') AS approved, SUM(status = 'rejected') AS rejected, MAX(created_at) AS last_at
                   FROM scheme_entries WHERE scheme_id = ? AND store_id IN (?) GROUP BY store_id`, [scheme.id, ids]) : [[]];
            const by = new Map<string, any>(counts.map((c: any) => [String(c.store_id), c]));
            const now = istNow();
            const open = canSubmit(scheme.status, scheme.windows, now);
            res.json({
                success: true,
                scheme: { ...otherSchemeCard(scheme), terms: scheme.terms ?? null, instructions: scheme.instructions ?? null, fields: scheme.fields, score_rule: { mode: scheme.score_rule.mode } },
                can_add: open && await distributorMayAdd(scheme.id, dist.id),
                next_window: open ? null : nextWindow(scheme.windows, now),
                stores: stores.map(s => {
                    const c = by.get(s.store_id);
                    return { ...s, pending: Number(c?.pending ?? 0), approved: Number(c?.approved ?? 0), rejected: Number(c?.rejected ?? 0), last_at: c?.last_at ?? null };
                }),
            });
        } catch (error: any) {
            console.error('[Schemes] distributor scheme info:', error);
            res.status(500).json({ error: 'Could not load the scheme' });
        }
    }

    /** A distributor sends an invoice for one of its stores in the scheme. The admin approves it like any other. */
    static async distributorBuyInvoice(req: Request, res: Response) { return SchemeController.distributorInvoice(req, res, false); }

    /** The same for the Thailand scheme: an invoice of the offer date. */
    static async distributorThailandInvoice(req: Request, res: Response) { return SchemeController.distributorInvoice(req, res, true); }

    private static async distributorInvoice(req: Request, res: Response, thailand: boolean) {
        try {
            const dist = await myDistributor(req);
            const scheme = await loadScheme(req.params.id);
            if (!dist || !scheme || !isSellMore(scheme.id) || scheme.status !== 'published') return res.status(404).json({ error: 'Scheme not found' });
            if (!(await distributorMayAdd(scheme.id, dist.id))) return res.status(403).json({ error: 'Head office has not let you add invoices for now' });
            if (thailand && !THAILAND_ADD_BY_STORES) return res.status(403).json({ error: THAILAND_ADMIN_ONLY });
            const storeId = String(req.body?.store_id ?? '');
            const mine = await distributorStores(scheme, dist.id);
            if (thailand) mine.push(...await distributorStores(scheme, dist.id, 'sell_more'));
            if (!mine.some((s: { store_id: string }) => s.store_id === storeId)) return res.status(400).json({ error: 'This store is not one of yours in the scheme' });
            await saveBuyInvoice(req, res, scheme, storeId, dist.id, thailand);
        } catch (error: any) {
            console.error('[Schemes] distributor invoice:', error);
            res.status(500).json({ error: 'Could not send the invoice' });
        }
    }

    /** Option 2: redeem an offer the store has enough sets for. The admin's approval uses the sets. */
    static async storeClaimFreeSet(req: Request, res: Response) {
        try {
            const store = await myStore(req);
            if (!store) return res.status(404).json({ error: 'Store not found' });
            const scheme = await loadScheme(req.params.id);
            if (!scheme || !isSellMore(scheme.id) || scheme.status === 'draft' || !canSee(scheme, store)) {
                return res.status(404).json({ error: 'Scheme not found' });
            }
            const [[p]]: any = await db.execute('SELECT terms FROM scheme_participants WHERE scheme_id = ? AND store_id = ?', [scheme.id, store.id]);
            if (optionOf(json<any>(p?.terms, {})) !== 'buy_more') return res.status(400).json({ error: 'Choose Buy More Get More first' });
            await withStoreLock(store.id, async () => {
            const mine = await buyMoreForStore(scheme, store.id);
            /*
             * How many free sets of each offer: the store chooses, and can take
             * both in one request. A screen from before this sends one offer,
             * which asks for every free set that offer makes.
             */
            const legacy = isOffer(req.body?.offer) && req.body?.offer1 === undefined && req.body?.offer2 === undefined;
            const pick: Pick = legacy
                ? { offer1: 0, offer2: 0, [req.body.offer]: offerCount(mine.eligibility, req.body.offer) } as Pick
                : readPick(req.body);
            if (mine.claims.some((c: any) => c.status === 'requested')) return res.status(400).json({ error: 'Your request is already with head office' });
            const problem = pickProblem(mine.available, pick);
            if (problem) return res.status(400).json({ error: legacy && !pickTotal(pick) ? "You don't have enough sets for this offer yet" : problem });
            await db.execute('INSERT INTO scheme_free_sets (id, scheme_id, store_id, offer, offer1_qty, offer2_qty) VALUES (?, ?, ?, ?, ?, ?)',
                [uuidv4(), scheme.id, store.id, pick.offer1 ? 'offer1' : 'offer2', pick.offer1, pick.offer2]);
            res.json({ success: true, pick });
            });
        } catch (error: any) {
            console.error('[Schemes] claim free set:', error);
            res.status(500).json({ error: 'Could not send your claim' });
        }
    }

    /** The Thailand scheme: the store's reward for every qualification it has not chosen yet, one trip at most and steering covers for the rest. */
    static async storeThailandClaim(req: Request, res: Response) {
        try {
            const store = await myStore(req);
            if (!store) return res.status(404).json({ error: 'Store not found' });
            const scheme = await loadScheme(req.params.id);
            if (!scheme || !isSellMore(scheme.id) || scheme.status === 'draft' || !canSee(scheme, store)) return res.status(404).json({ error: 'Scheme not found' });
            await withStoreLock(store.id, async () => {
                const mine = (await thailandForStores(scheme, [store.id])).get(store.id);
                if (!mine) return res.status(400).json({ error: 'You have no Thailand invoices' });
                const trips = req.body?.trips;
                const problem = thailandClaimProblem(mine, trips, req.body?.qualifications);
                if (problem) return res.status(400).json({ error: problem });
                await db.execute('INSERT INTO scheme_thailand_claims (id, scheme_id, store_id, qualifications, trips, amaze) VALUES (?, ?, ?, ?, ?, ?)',
                    [uuidv4(), scheme.id, store.id, mine.left, trips, mine.amaze_left]);
                res.json({ success: true });
            });
        } catch (error: any) {
            console.error('[Schemes] thailand claim:', error);
            res.status(500).json({ error: 'Could not send your choice' });
        }
    }

    /** Sell More Earn More: ask for one month's reward. The admin works it out and sends it by hand. */
    static async storeRedeem(req: Request, res: Response) {
        try {
            const store = await myStore(req);
            if (!store) return res.status(404).json({ error: 'Store not found' });
            const scheme = await loadScheme(req.params.id);
            if (!scheme || !isSellMore(scheme.id) || scheme.status === 'draft' || !canSee(scheme, store)) {
                return res.status(404).json({ error: 'Scheme not found' });
            }
            const mine = await sellMoreForStore(scheme, store.id);
            const month = (mine.months as { key: string; points: number; reward: any; reward_slab?: { slab: number; sets: number }; future: boolean; can_request: boolean }[]).find(m => m.key === req.body?.month && !m.future) ?? null;
            const problem = redeemProblem(mine.option, month, month?.reward?.status === 'requested');
            if (problem) return res.status(400).json({ error: problem });
            const slabNo = Math.max(1, Number(month?.reward_slab?.slab) || 1);
            /* The unique key stops a double tap making two requests for one slab. */
            await db.execute(
                'INSERT IGNORE INTO scheme_reward_requests (id, scheme_id, store_id, month, slab_no, points, sets) VALUES (?, ?, ?, ?, ?, ?, ?)',
                [uuidv4(), scheme.id, store.id, month!.key, slabNo, month!.points, Math.max(1, Number(month?.reward_slab?.sets) || 1)]
            );
            res.json({ success: true });
        } catch (error: any) {
            console.error('[Schemes] redeem:', error);
            res.status(500).json({ error: 'Could not send your request' });
        }
    }

    /** An entry: the scheme's fields as `answers` (JSON), and files named by field id. */
    static async storeSubmit(req: Request, res: Response) {
        try {
            const store = await myStore(req);
            if (!store) return res.status(404).json({ error: 'Store not found' });
            const scheme = await loadScheme(req.params.id);
            if (!scheme || !isEligible(scheme.eligibility, store)) return res.status(404).json({ error: 'Scheme not found' });
            return await SchemeController.addEntry(req, res, scheme, store.id, null);
        } catch (error: any) {
            console.error('[Schemes] submit:', error);
            res.status(500).json({ error: 'Could not submit the entry' });
        }
    }

    /** A distributor adds a store's invoice in a scheme like Plan Karo Save Karo: only a store it supplies that has joined. */
    static async distributorSubmit(req: Request, res: Response) {
        try {
            const dist = await myDistributor(req);
            const scheme = await loadScheme(String(req.params.id));
            if (!dist || !scheme || isSellMore(scheme.id) || scheme.status !== 'published') return res.status(404).json({ error: 'Scheme not found' });
            if (!await distributorMayAdd(scheme.id, dist.id)) return res.status(403).json({ error: 'Head office has not let you add invoices in this scheme' });
            const store = (await otherSchemeStores(scheme, dist.id)).find(s => s.store_id === String(req.body?.store_id ?? ''));
            if (!store) return res.status(404).json({ error: 'Store not found' });
            if (!store.joined) return res.status(400).json({ error: `${store.store_name} has not joined this scheme` });
            return await SchemeController.addEntry(req, res, scheme, store.store_id, dist.id);
        } catch (error: any) {
            console.error('[Schemes] distributor submit:', error);
            res.status(500).json({ error: 'Could not submit the entry' });
        }
    }

    /** The checks and the save shared by a store's own entry and one its distributor adds. */
    private static async addEntry(req: Request, res: Response, scheme: Scheme, storeId: string, byDistributor: string | null) {
        const store = { id: storeId };
        {
            const [[joined]]: any = await db.execute(
                'SELECT 1 AS ok FROM scheme_participants WHERE scheme_id = ? AND store_id = ?', [scheme.id, store.id]
            );
            if (!joined) return res.status(400).json({ error: 'Join the scheme first' });
            if (!canSubmit(scheme.status, scheme.windows, istNow())) {
                const next = nextWindow(scheme.windows, istNow());
                return res.status(400).json({ error: next ? `Entries open again on ${next.start.replace('T', ' at ')}` : 'This scheme is not taking entries now' });
            }
            if (scheme.entries_per_store === 'one') {
                const [[prior]]: any = await db.execute(
                    "SELECT 1 AS ok FROM scheme_entries WHERE scheme_id = ? AND store_id = ? AND status <> 'rejected' LIMIT 1",
                    [scheme.id, store.id]
                );
                if (prior) return res.status(400).json({ error: 'This scheme takes one entry per store, and yours is already in' });
            }

            const answers = json<Record<string, unknown>>(req.body?.answers, {});
            const files = uploadedFiles(req);
            /* Only the scheme's own fields are kept; a file sent under any other
               name is refused rather than stored. */
            const known = new Set(scheme.fields.map(f => f.id));
            if (Object.keys(files).some(k => !known.has(k))) return res.status(400).json({ error: 'A file was sent for a field this scheme does not have' });
            const dup = await alreadyCounted(scheme.id, store.id, { files }) ?? await inAnotherScheme(scheme.id, store.id, [], Object.values(files).flat());
            if (dup) return res.status(409).json({ error: dup, problems: [dup] });
            const clean: Record<string, string> = {};
            for (const f of scheme.fields) if (f.type !== 'file' && answers[f.id] !== undefined) clean[f.id] = String(answers[f.id]).trim();

            const problems = entryProblems(scheme.fields, clean, files);
            /* A products scheme: the store sends its invoice, and the admin
               reads it and adds the products when approving. Lines the store
               lists itself are kept as what it claimed, but are not needed. */
            let claimed: ReturnType<typeof linesScore> | null = null;
            if (scheme.score_rule.mode === 'products') {
                if (!Object.values(files).some(list => list.length)) problems.push('Add your invoice');
                const given = json<EntryLine[]>(req.body?.lines, []);
                if (given.length) {
                    claimed = linesScore(scheme.score_rule.products, given);
                    problems.push(...claimed.problems);
                }
            }
            if (problems.length) return res.status(400).json({ error: problems[0], problems });

            const id = uuidv4();
            await db.execute(
                'INSERT INTO scheme_entries (id, scheme_id, store_id, answers, files, score, claimed_lines, added_by_distributor_id) VALUES (?, ?, ?, ?, ?, ?, ?, ?)',
                [id, scheme.id, store.id, JSON.stringify(clean), JSON.stringify(files),
                 claimed ? claimed.score : scheme.score_rule.mode === 'products' ? 0 : entryScore(scheme.score_rule, clean),
                 claimed ? JSON.stringify(claimed.lines) : null, byDistributor]
            );
            return res.json({ success: true, id });
        }
    }
}
