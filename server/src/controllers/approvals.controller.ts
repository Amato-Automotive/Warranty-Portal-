/**
 * Approval Requests (Admin › Approvals): the approver's queue and decisions,
 * and the requester's own requests (to answer a question or cancel).
 */
import { Response } from 'express';
import db from '../config/database.js';
import { AuthRequest } from '../middleware/auth.js';
import { ActivityLogService } from '../services/activity-log.service.js';
import {
    APPROVAL_TYPES, OPEN_STATUSES, STATUS_LABEL, mayCancel, readAnswer, readApprovalType, readDecision, type ApprovalType,
} from '../services/approvalFlow.js';
import {
    adminList, applierOf, approvalSettings, approversOf, decides, event, fromRow, loadApproval, mayApprove, saveApproval, scopesOf, tellApproval, type ApprovalRow,
} from '../services/approvalEngine.js';

/** Names as set in Approvals › Settings. */
const labels = async () => Object.fromEntries((await approvalSettings()).map(s => [s.type, s.label])) as Record<string, string>;

const TYPES = Object.keys(APPROVAL_TYPES) as ApprovalType[];
const todayIst = () => new Date(Date.now() + 5.5 * 3600_000).toISOString().slice(0, 10);
const nameOf = (req: AuthRequest) => ((req.user as any)?.name as string | undefined) ?? (req.user as any)?.email ?? null;

/** A request as the screen reads it, with what this admin may do on it. */
function view(r: ApprovalRow, req: AuthRequest, decides: boolean, names: Record<string, string> = {}) {
    const mine = r.requested_by === req.user?.id;
    const open = OPEN_STATUSES.includes(r.status);
    return {
        ...r, payload: undefined,
        type_label: names[r.type] ?? APPROVAL_TYPES[r.type]?.label ?? r.type,
        status_label: STATUS_LABEL[r.status] ?? r.status,
        mine,
        can_decide: decides && open && !mine,
        can_answer: mine && r.status === 'asked',
        can_cancel: mine && open,
    };
}

const log = (req: AuthRequest, action: string, r: ApprovalRow, details: Record<string, unknown>) =>
    ActivityLogService.log({
        adminId: req.user!.id, adminName: nameOf(req) ?? undefined, adminEmail: (req.user as any)?.email, actionType: action,
        targetType: 'APPROVAL', targetId: r.ref, targetName: r.title, details, ipAddress: req.ip || req.socket?.remoteAddress,
    } as any).catch(() => undefined);

export class ApprovalsController {
    /**
     * GET /api/approvals?tab=waiting|on_hold|asked|decided|mine — the queue of
     * the types this admin decides (a super admin, all), and their own
     * requests; counts for every tab.
     */
    static async list(req: AuthRequest, res: Response) {
        try {
            const tab = String(req.query.tab ?? 'waiting');
            const settings = await approvalSettings();
            const names = Object.fromEntries(settings.map(x => [x.type, x.label])) as Record<string, string>;
            /* Whether this admin decides a request: by its kind and items (Settings › By item). */
            const canDecide = (r: ApprovalRow) => { const st = settings.find(x => x.type === r.type); return !!st && decides(req.user as any, st, r.scope); };
            const [openRows]: any = await db.execute(`SELECT * FROM approval_requests WHERE status IN ('waiting','on_hold','asked')`);
            const open = openRows.map(fromRow).filter(canDecide) as ApprovalRow[];
            const [[mineN]]: any = await db.execute(
                `SELECT COUNT(*) AS n FROM approval_requests WHERE requested_by = ? AND status IN ('waiting','on_hold','asked')`, [req.user!.id]);
            const count: Record<string, number> = { waiting: 0, on_hold: 0, asked: 0, decided: 0, mine: Number(mineN?.n ?? 0) };
            for (const r of open) count[r.status] += 1;
            let list: ApprovalRow[];
            if (tab === 'mine') {
                const [rows]: any = await db.execute('SELECT * FROM approval_requests WHERE requested_by = ? ORDER BY updated_at DESC, id DESC LIMIT 300', [req.user!.id]);
                list = rows.map(fromRow);
            } else if (tab === 'decided') {
                const [rows]: any = await db.execute(`SELECT * FROM approval_requests WHERE status NOT IN ('waiting','on_hold','asked') ORDER BY updated_at DESC, id DESC LIMIT 1000`);
                list = rows.map(fromRow).filter(canDecide).slice(0, 300);
            } else {
                const status = OPEN_STATUSES.includes(tab as any) ? tab : 'waiting';
                list = open.filter(r => r.status === status).sort((x, y) => String(x.created_at).localeCompare(String(y.created_at)) || x.id - y.id);
            }
            return res.json({
                success: true, counts: count, super_admin: Boolean((req.user as any)?.isSuperAdmin),
                requests: list.map(r => view(r, req, canDecide(r), names)),
            });
        } catch (e) {
            console.error('approvals.list', e);
            return res.status(500).json({ success: false, error: 'Could not load the approval requests' });
        }
    }

    /** GET /api/approvals/:id — one request, for its approvers and whoever asked. */
    static async detail(req: AuthRequest, res: Response) {
        try {
            const r = await loadApproval(req.params.id);
            if (!r) return res.status(404).json({ success: false, error: 'Request not found' });
            const decider = await mayApprove(req.user as any, r.type, r.scope);
            if (!decider && r.requested_by !== req.user?.id) return res.status(404).json({ success: false, error: 'Request not found' });
            return res.json({ success: true, request: view(r, req, decider, await labels()) });
        } catch (e) {
            console.error('approvals.detail', e);
            return res.status(500).json({ success: false, error: 'Could not load the request' });
        }
    }

    /** GET /api/approvals/approvers?type= — who a new request of this type goes to ("Goes to: …"). */
    static async approvers(req: AuthRequest, res: Response) {
        try {
            const type = readApprovalType(req.query.type);
            if (!type) return res.status(400).json({ success: false, error: 'Unknown kind of approval' });
            const scope = String(req.query.scope ?? '').split(',').map(x => x.trim()).filter(Boolean);
            const list = (await approversOf(type, scope)).filter(a => a.id !== req.user?.id);
            return res.json({ success: true, approvers: list.map(a => a.name ?? 'Admin') });
        } catch (e) {
            console.error('approvals.approvers', e);
            return res.status(500).json({ success: false, error: 'Could not load the approvers' });
        }
    }

    /** POST /api/approvals/:id/decide { action, note, values, hold_until } */
    static async decide(req: AuthRequest, res: Response) {
        try {
            const r = await loadApproval(req.params.id);
            if (!r) return res.status(404).json({ success: false, error: 'Request not found' });
            if (!(await mayApprove(req.user as any, r.type, r.scope))) return res.status(403).json({ success: false, error: 'You do not approve this request' });
            const b = req.body ?? {};
            const d = readDecision(r, b.action, b, req.user!.id, todayIst());
            if ('error' in d) return res.status(400).json({ success: false, error: d.error });
            const who = nameOf(req);
            const next: ApprovalRow = { ...r, status: d.status, hold_until: d.hold_until, events: [...r.events, event(d.event, who, d.note)] };
            if (d.status === 'approved' || d.status === 'part' || d.status === 'rejected') {
                next.decision = { action: b.action, values: d.values, note: d.note, by: req.user!.id, by_name: who, at: new Date().toISOString() };
            }
            /* Only an open request is changed: a second approver deciding at the same moment gets "already decided". */
            const put = (x: ApprovalRow, onlyOpen: boolean) => db.execute(
                `UPDATE approval_requests SET status = ?, decision = ?, hold_until = ?, events = ? WHERE id = ?${onlyOpen ? " AND status IN ('waiting','on_hold','asked')" : ''}`,
                [x.status, x.decision ? JSON.stringify(x.decision) : null, x.hold_until, JSON.stringify(x.events), x.id]);
            const [u]: any = await put(next, true);
            if (!u.affectedRows) return res.status(409).json({ success: false, error: 'Someone decided this request just now. Reload it.' });
            /*
             * An approval then takes effect in its module. If that cannot be
             * done (the store or the item is gone), the request goes back to
             * as it was and the approver sees why.
             */
            if (d.status === 'approved' || d.status === 'part') {
                const apply = applierOf(r.type);
                try {
                    if (!apply) throw new Error('This kind of request cannot be applied yet');
                    const line = await apply(r, d.values ?? {}, { id: req.user!.id, name: who });
                    if (line) { next.events.push(event(line, null)); await put(next, false); }
                } catch (err: any) {
                    await put(r, false);
                    console.error('approvals.apply', err);
                    return res.status(400).json({ success: false, error: err?.message || 'Could not put the approval into effect' });
                }
            }
            await log(req, `APPROVAL_${String(b.action).toUpperCase()}`, next, { type: r.type, status: next.status, values: d.values, note: d.note });
            await tellApproval([r.requested_by], `${r.ref}: ${STATUS_LABEL[next.status]}`,
                `${(await labels())[r.type]}: ${r.title}. ${STATUS_LABEL[next.status]} by ${who ?? 'the approver'}${d.note ? `: ${d.note}` : '.'}`);
            return res.json({ success: true, request: view(next, req, true, await labels()) });
        } catch (e) {
            console.error('approvals.decide', e);
            return res.status(500).json({ success: false, error: 'Could not save the decision' });
        }
    }

    /** POST /api/approvals/:id/answer { note } — the requester answers what was asked. */
    static async answer(req: AuthRequest, res: Response) {
        try {
            const r = await loadApproval(req.params.id);
            if (!r) return res.status(404).json({ success: false, error: 'Request not found' });
            const a = readAnswer(r, req.body ?? {}, req.user?.id ?? null);
            if ('error' in a) return res.status(400).json({ success: false, error: a.error });
            const next: ApprovalRow = { ...r, status: 'waiting', events: [...r.events, event('Answered', nameOf(req), a.note)] };
            await saveApproval(next);
            const last = [...r.events].reverse().find(e => e.what === 'Asked for more');
            const [[asker]]: any = last?.who ? await db.execute('SELECT id FROM profiles WHERE name = ? LIMIT 1', [last.who]) : [[null]];
            const to = asker?.id ? [asker.id] : (await approversOf(r.type, r.scope)).map(x => x.id);
            await tellApproval(to, `${r.ref}: answered`, `${r.title}. ${nameOf(req) ?? 'The requester'}: ${a.note}`);
            return res.json({ success: true, request: view(next, req, await mayApprove(req.user as any, r.type, r.scope), await labels()) });
        } catch (e) {
            console.error('approvals.answer', e);
            return res.status(500).json({ success: false, error: 'Could not send the answer' });
        }
    }

    /** POST /api/approvals/:id/cancel — the requester takes it back while it is open. */
    static async cancel(req: AuthRequest, res: Response) {
        try {
            const r = await loadApproval(req.params.id);
            if (!r) return res.status(404).json({ success: false, error: 'Request not found' });
            const why = mayCancel(r, req.user?.id ?? null);
            if (why) return res.status(400).json({ success: false, error: why });
            const next: ApprovalRow = { ...r, status: 'cancelled', events: [...r.events, event('Cancelled', nameOf(req), String(req.body?.note ?? '').trim().slice(0, 500) || null)] };
            await saveApproval(next);
            await log(req, 'APPROVAL_CANCELLED', next, { type: r.type });
            return res.json({ success: true, request: view(next, req, false, await labels()) });
        } catch (e) {
            console.error('approvals.cancel', e);
            return res.status(500).json({ success: false, error: 'Could not cancel the request' });
        }
    }

    /** GET /api/approvals/settings — super admin: every kind with its switch, name, description and approvers, and the admins to tick. */
    static async settings(_req: AuthRequest, res: Response) {
        try {
            const [types, admins] = await Promise.all([approvalSettings(), adminList()]);
            const [counts]: any = await db.execute(`SELECT type, COUNT(*) AS n FROM approval_requests WHERE status IN ('waiting','on_hold','asked') GROUP BY type`);
            return res.json({
                success: true, admins,
                types: await Promise.all(types.map(async t => ({ ...t, scopes: await scopesOf(t.type), open: Number(counts.find((c: any) => c.type === t.type)?.n ?? 0) }))),
            });
        } catch (e) {
            console.error('approvals.settings', e);
            return res.status(500).json({ success: false, error: 'Could not load the approval settings' });
        }
    }

    /** PUT /api/approvals/settings/:type { label, description, enabled, approvers } — super admin. */
    static async saveSetting(req: AuthRequest, res: Response) {
        try {
            const type = readApprovalType(req.params.type);
            if (!type) return res.status(404).json({ success: false, error: 'Unknown kind of approval' });
            const b = req.body ?? {};
            const label = String(b.label ?? '').trim().slice(0, 120);
            if (label.length < 3) return res.status(400).json({ success: false, error: 'Give it a name' });
            const description = String(b.description ?? '').trim().slice(0, 500) || null;
            const enabled = b.enabled === false || b.enabled === 0 ? 0 : 1;
            const admins = await adminList();
            const okIds = (v: unknown) => [...new Set((Array.isArray(v) ? v : []).map(String))].filter(id => admins.some(a => a.id === id));
            const approvers = okIds(b.approvers);
            const scopes = new Set((await scopesOf(type)).map(x => x.key));
            const itemApprovers = Object.fromEntries(Object.entries((b.item_approvers ?? {}) as Record<string, unknown>)
                .filter(([k]) => scopes.has(k)).map(([k, v]) => [k, okIds(v)]).filter(([, v]) => (v as string[]).length));
            const before = (await approvalSettings()).find(s => s.type === type)!;
            const who = nameOf(req);
            await db.execute(
                `INSERT INTO approval_types (type, label, description, enabled, approvers, item_approvers, updated_by, updated_by_name) VALUES (?, ?, ?, ?, ?, ?, ?, ?)
                 ON DUPLICATE KEY UPDATE label = VALUES(label), description = VALUES(description), enabled = VALUES(enabled), approvers = VALUES(approvers), item_approvers = VALUES(item_approvers),
                    updated_by = VALUES(updated_by), updated_by_name = VALUES(updated_by_name)`,
                [type, label, description, enabled, JSON.stringify(approvers), JSON.stringify(itemApprovers), req.user!.id, who]);
            await ActivityLogService.log({
                adminId: req.user!.id, adminName: who ?? undefined, actionType: 'APPROVAL_SETTINGS_CHANGED', targetType: 'APPROVAL_TYPE', targetId: type, targetName: label,
                details: { before: { label: before.label, enabled: before.enabled, approvers: before.approvers, item_approvers: before.item_approvers }, after: { label, enabled: !!enabled, approvers, item_approvers: itemApprovers } },
                ipAddress: req.ip || req.socket?.remoteAddress,
            } as any).catch(() => undefined);
            return res.json({ success: true, message: enabled ? `${label}: needs approval` : `${label}: switched off, no approval needed` });
        } catch (e) {
            console.error('approvals.saveSetting', e);
            return res.status(500).json({ success: false, error: 'Could not save the setting' });
        }
    }
}
