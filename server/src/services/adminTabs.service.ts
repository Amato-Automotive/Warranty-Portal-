import db from '../config/database.js';

/**
 * Each admin's own most used tabs (30 Dec 2026), for the sidebar's "Frequently
 * used". Every opening of a tab is counted for that admin only, kept in
 * system_settings as `admin_tabs:<user id>` = { tab: { n, last } }.
 * The score favours recent use: each count halves over 14 days, so tabs an
 * admin stopped using drop off by themselves.
 */
interface Use { n: number; last: number }
const KEY = (userId: string) => `admin_tabs:${userId}`.slice(0, 50);
const HALF_LIFE = 14 * 86400e3;
/** Tabs never listed: Overview is always at the top, and the profile is the account. */
const SKIP = new Set(['overview', 'profile']);
export const TOP = 5;
/** One opening, or one recent day of work, is enough to be listed. */
const MIN_SCORE = 0.9;
/**
 * What the admin did, from the activity log: each action's tab. A day of work
 * on a tab counts as one opening, so 500 approvals in a day do not swamp the rest.
 */
const ACTION_TAB: [RegExp, string][] = [
    [/^WARRANTY_CLAIM/, 'claims'], [/^WARRANTY_/, 'warranties'], [/^LEAD_/, 'leads'], [/^SCHEME_/, 'schemes'],
    [/^(CREATE_|UPDATE_)?POSM_/, 'posm'], [/^FRANCHISE_(UN)?MAPPED/, 'franchise-distributor-map'], [/^FRANCHISE_ENQUIRY/, 'franchise-enquiries'],
    [/^FRANCHISE_FORM/, 'franchise-forms'], [/^(VENDOR_|STORE_CODE)/, 'vendors'], [/^MANPOWER_/, 'manpower'], [/^FEEDBACK_/, 'feedback'],
    [/^(PRODUCT_|STORE_PRODUCT|STORE_CATEGORY)/, 'products'], [/^ADMIN_(CREATED|DELETED|PERMISSIONS)/, 'admins'], [/^APPROVAL_/, 'approvals'],
    [/^ASM_(EXPENSE|BUDGET)/, 'asm-expenses'], [/^(SEED_|UPLOAD_)?AUDIT_/, 'audits'], [/^BROADCAST/, 'announcements'], [/^CUSTOMER_/, 'customers'],
    [/^(DEPOT_|DISTRIBUTOR_DEPOT_SET|STORE_NETWORK)/, 'network'], [/^DISTRIBUTOR_/, 'distributors'], [/^GRIEVANCE/, 'grievances'], [/^PPF_/, 'ppf-rolls'],
];
const tabOfAction = (a: string) => ACTION_TAB.find(([re]) => re.test(a))?.[1] ?? null;

/** The admin's last 60 days of work, as decayed days per tab. */
async function fromLog(userId: string, now: number): Promise<Map<string, number>> {
    const out = new Map<string, number>();
    const [rows]: any = await db.query(
        `SELECT DATE_FORMAT(created_at, '%Y-%m-%d') d, action_type a FROM admin_activity_log
          WHERE admin_id = ? AND created_at >= NOW() - INTERVAL 60 DAY GROUP BY 1, 2`, [userId]);
    const days = new Map<string, Set<string>>();
    for (const r of rows) { const t = tabOfAction(String(r.a)); if (t) { if (!days.has(t)) days.set(t, new Set()); days.get(t)!.add(String(r.d)); } }
    for (const [t, ds] of days) out.set(t, [...ds].reduce((n, d) => n + Math.pow(0.5, Math.max(0, now - Date.parse(`${d}T12:00:00+05:30`)) / HALF_LIFE), 0));
    return out;
}

async function read(userId: string): Promise<Record<string, Use>> {
    const [rows]: any = await db.query('SELECT setting_value FROM system_settings WHERE setting_key = ?', [KEY(userId)]);
    try { const v = JSON.parse(rows[0]?.setting_value ?? '{}'); return v && typeof v === 'object' && !Array.isArray(v) ? v : {}; } catch { return {}; }
}

const score = (u: Use, now: number) => u.n * Math.pow(0.5, Math.max(0, now - u.last) / HALF_LIFE);

/** This admin's tabs, most used first. */
export async function myTabs(userId: string): Promise<string[]> {
    const now = Date.now();
    const [uses, worked] = await Promise.all([read(userId), fromLog(userId, now)]);
    // Tabs opened, and tabs worked in (the activity log), together.
    const all = new Map(worked);
    for (const [k, u] of Object.entries(uses)) all.set(k, (all.get(k) ?? 0) + score(u, now));
    return [...all].filter(([k, s]) => !SKIP.has(k) && s >= MIN_SCORE)
        .sort((a, b) => b[1] - a[1]).slice(0, TOP).map(([k]) => k);
}

/** One opening of a tab. The decayed count is kept, so old habits fade. */
export async function countTab(userId: string, tab: string) {
    const t = String(tab ?? '').trim();
    if (!/^[a-z0-9-]{2,40}$/.test(t) || SKIP.has(t)) return;
    const uses = await read(userId);
    const now = Date.now();
    const was = uses[t];
    uses[t] = { n: (was ? score(was, now) : 0) + 1, last: now };
    // Only the 30 most used are kept.
    const kept = Object.fromEntries(Object.entries(uses).sort((a, b) => score(b[1], now) - score(a[1], now)).slice(0, 30));
    await db.query(
        `INSERT INTO system_settings (setting_key, setting_value, updated_by) VALUES (?, ?, ?)
         ON DUPLICATE KEY UPDATE setting_value = VALUES(setting_value), updated_by = VALUES(updated_by)`,
        [KEY(userId), JSON.stringify(kept), userId]);
}
