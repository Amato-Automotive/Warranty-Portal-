/**
 * The approval engine's database side (the rules are in approvalFlow.ts).
 *
 * A module that needs sign-off calls requestApproval() with what it would
 * have done (payload), what the approver reads (summary), and what can be
 * approved in part (parts). It registers an applier for its type; once a
 * request is approved (all or part) the engine calls it with the approved
 * values, and only then does the action take effect.
 */
import db from '../config/database.js';
import { NotificationService } from './notification.service.js';
import {
    APPROVAL_TYPES, approverIdsFor, type ApprovalEvent, type ApprovalPart, type ApprovalStatus, type ApprovalType,
} from './approvalFlow.js';

export interface ApprovalRow {
    id: number;
    ref: string;
    type: ApprovalType;
    status: ApprovalStatus;
    store_id: string | null;
    title: string;
    summary: any;
    payload: any;
    parts: ApprovalPart[];
    /** The items the request is about (e.g. POSM item ids): their own approvers decide it. */
    scope: string[];
    reason: string | null;
    requested_by: string | null;
    requested_by_name: string | null;
    decision: any;
    hold_until: string | null;
    events: ApprovalEvent[];
    created_at: string;
    updated_at: string;
}

const parse = (v: any) => (typeof v === 'string' ? (() => { try { return JSON.parse(v); } catch { return null; } })() : v ?? null);
const json = (v: any) => (v === null || v === undefined ? null : JSON.stringify(v));

export const fromRow = (r: any): ApprovalRow => ({
    ...r,
    summary: parse(r.summary) ?? {}, payload: parse(r.payload) ?? {}, parts: parse(r.parts) ?? [], scope: (parse(r.scope) ?? []).map(String), decision: parse(r.decision), events: parse(r.events) ?? [],
    hold_until: r.hold_until instanceof Date ? new Date(r.hold_until.getTime() + 5.5 * 3600_000).toISOString().slice(0, 10) : r.hold_until ?? null,
});

/** The tables, made at startup. */
export async function ensureApprovalTables(pool: { query: (sql: string) => Promise<any> }) {
    await pool.query(`CREATE TABLE IF NOT EXISTS approval_requests (
        id INT NOT NULL AUTO_INCREMENT PRIMARY KEY,
        ref VARCHAR(20) NULL,
        type VARCHAR(30) NOT NULL,
        status VARCHAR(12) NOT NULL DEFAULT 'waiting',
        store_id CHAR(36) NULL,
        title VARCHAR(255) NOT NULL,
        summary JSON NULL,
        payload JSON NULL,
        parts JSON NULL,
        reason TEXT NULL,
        requested_by CHAR(36) NULL,
        requested_by_name VARCHAR(255) NULL,
        decision JSON NULL,
        hold_until DATE NULL,
        events JSON NULL,
        created_at TIMESTAMP NOT NULL DEFAULT CURRENT_TIMESTAMP,
        updated_at TIMESTAMP NOT NULL DEFAULT CURRENT_TIMESTAMP ON UPDATE CURRENT_TIMESTAMP,
        UNIQUE KEY uq_approval_ref (ref),
        KEY idx_approval_status (status, type),
        KEY idx_approval_store (store_id, type, status),
        KEY idx_approval_requester (requested_by)
      ) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4 COLLATE=utf8mb4_unicode_ci`);
    /* Each kind's settings, edited by super admins; a kind with no row is on, with nobody ticked. */
    await pool.query(`CREATE TABLE IF NOT EXISTS approval_types (
        type VARCHAR(30) NOT NULL PRIMARY KEY,
        label VARCHAR(120) NULL,
        description VARCHAR(500) NULL,
        enabled TINYINT(1) NOT NULL DEFAULT 1,
        approvers JSON NULL,
        updated_by CHAR(36) NULL,
        updated_by_name VARCHAR(255) NULL,
        updated_at TIMESTAMP NOT NULL DEFAULT CURRENT_TIMESTAMP ON UPDATE CURRENT_TIMESTAMP
      ) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4 COLLATE=utf8mb4_unicode_ci`);
    /* Per-item approvers (7 Dec 2026), added after the tables were first made. */
    for (const sql of [
        'ALTER TABLE approval_requests ADD COLUMN scope JSON NULL AFTER parts',
        'ALTER TABLE approval_types ADD COLUMN item_approvers JSON NULL AFTER approvers',
    ]) {
        try { await pool.query(sql); } catch (e: any) { if (e?.code !== 'ER_DUP_FIELDNAME') throw e; }
    }
}

/* ─── Items a kind can be split by ──────────────────────────────────────── */

export interface ApprovalScope { key: string; label: string }
const scopeLists = new Map<ApprovalType, () => Promise<ApprovalScope[]>>();
/** A module lists the items its kind can have their own approvers for (Settings › By item). */
export const registerScopes = (type: ApprovalType, fn: () => Promise<ApprovalScope[]>) => { scopeLists.set(type, fn); };
export const scopesOf = async (type: ApprovalType): Promise<ApprovalScope[]> => (await scopeLists.get(type)?.().catch(() => [])) ?? [];

/* ─── Settings and who approves ─────────────────────────────────────────── */

export interface ApprovalSetting { type: ApprovalType; label: string; description: string; off: string; enabled: boolean; approvers: string[]; item_approvers: Record<string, string[]>; updated_by_name: string | null; updated_at: string | null }

/** Each kind's settings (Approvals › Settings): on/off, name, description and approvers. */
export async function approvalSettings(): Promise<ApprovalSetting[]> {
    const [rows]: any = await db.execute('SELECT * FROM approval_types');
    return (Object.keys(APPROVAL_TYPES) as ApprovalType[]).map(type => {
        const r = rows.find((x: any) => x.type === type);
        const base = APPROVAL_TYPES[type];
        return {
            type, label: r?.label || base.label, description: r?.description || base.description, off: base.off,
            enabled: r ? Number(r.enabled) === 1 : true, approvers: (parse(r?.approvers) ?? []).map(String),
            item_approvers: Object.fromEntries(Object.entries(parse(r?.item_approvers) ?? {}).map(([k, v]) => [k, ((v as any[]) ?? []).map(String)]).filter(([, v]) => (v as string[]).length)),
            updated_by_name: r?.updated_by_name ?? null, updated_at: r?.updated_at ?? null,
        };
    });
}
export async function approvalSetting(type: ApprovalType): Promise<ApprovalSetting> {
    return (await approvalSettings()).find(s => s.type === type)!;
}
/** Whether this kind needs approval now; a super admin can switch a kind off. */
export const approvalOn = async (type: ApprovalType) => (await approvalSetting(type)).enabled;

export interface Approver { id: string; name: string | null }

/** Admins who are still admins, with their names; super admins marked. */
export async function adminList(): Promise<{ id: string; name: string | null; email: string | null; super: boolean }[]> {
    const [rows]: any = await db.execute(
        `SELECT p.id, p.name, p.email, COALESCE(ap.is_super_admin, 0) AS is_super
           FROM user_roles ur JOIN profiles p ON p.id = ur.user_id LEFT JOIN admin_permissions ap ON ap.admin_id = ur.user_id
          WHERE ur.role = 'admin' ORDER BY p.name`);
    return rows.map((r: any) => ({ id: String(r.id), name: r.name ?? null, email: r.email ?? null, super: Number(r.is_super) === 1 || r.is_super === true }));
}

/** The admins who approve a request of this kind about these items; nobody ticked → the super admins. */
export async function approversOf(type: ApprovalType, scope: string[] = []): Promise<Approver[]> {
    const [setting, admins] = await Promise.all([approvalSetting(type), adminList()]);
    const ids = approverIdsFor(setting, scope);
    const ticked = admins.filter(a => ids.includes(a.id));
    return (ticked.length ? ticked : admins.filter(a => a.super)).map(a => ({ id: a.id, name: a.name }));
}

/** Whether this admin decides a request of this kind about these items: its approver, or a super admin. */
export function decides(user: { id?: string; isSuperAdmin?: boolean } | undefined, setting: ApprovalSetting, scope: string[]): boolean {
    if (!user?.id) return false;
    if (user.isSuperAdmin) return true;
    return approverIdsFor(setting, scope).includes(String(user.id));
}
export async function mayApprove(user: { id?: string; isSuperAdmin?: boolean } | undefined, type: ApprovalType, scope: string[] = []): Promise<boolean> {
    return decides(user, await approvalSetting(type), scope);
}

/* ─── Appliers ───────────────────────────────────────────────────────────── */

export type Applier = (r: ApprovalRow, values: Record<string, number>, decider: { id: string | null; name: string | null }) => Promise<string | null>;
const appliers = new Map<ApprovalType, Applier>();
/** A module registers what an approval of its type does; the result is a line for the history, or null. */
export const registerApplier = (type: ApprovalType, fn: Applier) => { appliers.set(type, fn); };
export const applierOf = (type: ApprovalType) => appliers.get(type) ?? null;

/* ─── Requests ───────────────────────────────────────────────────────────── */

export const event = (what: string, who: string | null, note: string | null = null): ApprovalEvent => ({ what, who, note, at: new Date().toISOString() });

export async function loadApproval(id: unknown): Promise<ApprovalRow | null> {
    const [r]: any = await db.execute('SELECT * FROM approval_requests WHERE id = ? OR ref = ? LIMIT 1', [Number(id) || 0, String(id ?? '')]);
    return r[0] ? fromRow(r[0]) : null;
}

export async function saveApproval(r: ApprovalRow) {
    await db.execute(
        'UPDATE approval_requests SET status = ?, decision = ?, hold_until = ?, events = ? WHERE id = ?',
        [r.status, json(r.decision), r.hold_until, json(r.events), r.id]);
}

/** Tells people in the portal (bell and phone push); a failure is logged, never thrown. */
export async function tellApproval(userIds: (string | null | undefined)[], title: string, message: string) {
    if (process.env.DISABLE_SCHEDULERS === '1') {
        console.log(`[Approvals] not sent locally (${userIds.filter(Boolean).length}): ${title} — ${message}`);
        return;
    }
    for (const id of new Set(userIds.filter(Boolean) as string[])) {
        await NotificationService.notify(id, { title, message, type: 'system', link: '/dashboard/admin?module=approvals' })
            .catch(e => console.error('Approval notification failed:', e));
    }
}

/**
 * Makes an approval request and tells its approvers. The caller has checked
 * what was sent; nothing takes effect until it is approved.
 */
export async function requestApproval(input: {
    type: ApprovalType; storeId: string | null; title: string; summary: any; payload: any; parts: ApprovalPart[]; reason: string; scope?: string[];
    by: { id: string | null; name: string | null };
}): Promise<ApprovalRow> {
    const [r]: any = await db.execute(
        `INSERT INTO approval_requests (type, status, store_id, title, summary, payload, parts, scope, reason, requested_by, requested_by_name, events)
         VALUES (?, 'waiting', ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)`,
        [input.type, input.storeId, input.title.slice(0, 255), json(input.summary), json(input.payload), json(input.parts), json(input.scope ?? []), input.reason,
            input.by.id, input.by.name, json([event('Asked for approval', input.by.name, input.reason)])]);
    const ref = `APR-${r.insertId}`;
    await db.execute('UPDATE approval_requests SET ref = ? WHERE id = ?', [ref, r.insertId]);
    const approvers = (await approversOf(input.type, input.scope ?? [])).filter(a => a.id !== input.by.id);
    await tellApproval(approvers.map(a => a.id), `Approval needed · ${ref}`, `${(await approvalSetting(input.type)).label}: ${input.title}. Asked by ${input.by.name ?? 'an admin'}.`);
    return (await loadApproval(r.insertId))!;
}

/** Requests of one type for a store still open (to stop the same thing being asked twice). */
export async function openRequestsFor(type: ApprovalType, storeId: string): Promise<ApprovalRow[]> {
    const [rows]: any = await db.execute(
        `SELECT * FROM approval_requests WHERE type = ? AND store_id = ? AND status IN ('waiting','on_hold','asked') ORDER BY id DESC`, [type, storeId]);
    return rows.map(fromRow);
}
