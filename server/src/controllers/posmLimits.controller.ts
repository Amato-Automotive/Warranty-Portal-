/**
 * Limit raiser (POSM → Limit raiser tab): head office raises one item's limit
 * for one franchise store, with a reason. The rules are in
 * services/posmLimitRaise.ts; posm.controller's storeRules() applies the
 * raises wherever a store's limits are checked or shown.
 */
import { Response } from 'express';
import db from '../config/database.js';
import { AuthRequest } from '../middleware/auth.js';
import { ActivityLogService } from '../services/activity-log.service.js';
import { NotificationService } from '../services/notification.service.js';
import { storeBrands, storeCatalog, type PosmItem, type PosmLimits } from '../services/posmCatalog.js';
import { RAISABLE, approvedRaise, raisable, raiseActive, raiseParts, raisedLimits, readRaise, readRemoveReason, todayIst } from '../services/posmLimitRaise.js';
import { loadCatalog, storeRaises, storeUsage } from './posm.controller.js';
import { approvalOn, openRequestsFor, registerApplier, registerScopes, requestApproval, approversOf, type ApprovalRow } from '../services/approvalEngine.js';
import type { ApprovalPart } from '../services/approvalFlow.js';

const LIMIT_WORD: Record<string, string> = { max_request: 'a request', max_month: 'a month', max_year: 'a year' };
const LIMIT_LABEL: Record<string, string> = { max_request: 'Per request', max_month: 'Per month', max_year: 'Per year' };

/**
 * Puts a raise into effect: saves it, logs it and tells the store. Since
 * 7 Dec 2026 this runs only once the raise is approved (Approvals).
 */
async function applyRaise(store: any, item: PosmItem, raise: any, reason: string, requester: { id: string | null; name: string | null }, approver: { id: string | null; name: string | null }) {
    const before = (await storeRaises(store.id)).find(r => r.item_id === item.id) ?? null;
    await db.execute(
        `INSERT INTO posm_limit_raises (store_id, item_id, max_request, max_month, max_year, ends_on, reason, created_by, created_by_name, updated_by, updated_by_name)
         VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)
         ON DUPLICATE KEY UPDATE max_request = VALUES(max_request), max_month = VALUES(max_month), max_year = VALUES(max_year),
            ends_on = VALUES(ends_on), reason = VALUES(reason), updated_by = VALUES(updated_by), updated_by_name = VALUES(updated_by_name)`,
        [store.id, item.id, raise.max_request, raise.max_month, raise.max_year, raise.ends_on, reason,
            requester.id, requester.name, approver.id, approver.name]);
    const now = raisedLimits(item.limits, raise);
    await ActivityLogService.log({
        adminId: approver.id as any, adminName: approver.name as any, actionType: before ? 'POSM_LIMIT_RAISE_CHANGED' : 'POSM_LIMIT_RAISED',
        targetType: 'POSM_LIMIT', targetId: String(store.id), targetName: store.store_name,
        details: { item_id: item.id, item: item.name, normal: pickLimits(item.limits), before: before ? pickLimits(raisedLimits(item.limits, before)) : null, after: pickLimits(now), ends_on: raise.ends_on, reason, asked_by: requester.name, approved_by: approver.name },
    } as any).catch(() => undefined);
    if (store.user_id) {
        /* A change to a raise the store already has is "changed", not "raised": it may be lower than before. */
        await NotificationService.notify(store.user_id, {
            title: before ? `${item.name}: your POSM limit is changed` : `${item.name}: your POSM limit is raised`,
            message: `You can now order ${item.name} up to ${limitText(now)}${raise.ends_on ? `, until ${raise.ends_on}` : ''}.`,
            type: 'posm',
        }).catch(e => console.error('POSM limit raise notification failed:', e));
    }
    return now;
}

/* Each Item builder item with a limit can have its own raise approvers (Approvals › Settings › By item). */
registerScopes('limit_raise', async () => (await loadCatalog()).items.filter(raisable)
    .map(i => ({ key: i.id, label: `${i.name}${i.brands?.length === 1 ? ` (${i.brands[0]} only)` : ''}` })));

/* An approved raise (all of it, or the approver's lower numbers) goes into effect. */
registerApplier('limit_raise', async (r: ApprovalRow, values, decider) => {
    const p = r.payload ?? {};
    const store = await franchiseStore(String(p.store_id ?? ''));
    if (!store) throw new Error('The store is no longer a franchise store on the portal');
    const item = storeCatalog(await loadCatalog(), storeBrands(store.brand)).items.find(i => i.id === p.item_id);
    if (!item) throw new Error('The item is no longer in the Item builder for this store');
    const raise = approvedRaise(p.raise ?? {}, values, item.limits);
    const now = await applyRaise(store, item, raise, String(p.reason ?? r.reason ?? ''), { id: r.requested_by, name: r.requested_by_name }, decider);
    return `Raise in force: ${item.name} ${limitText(now)}${raise.ends_on ? ` until ${raise.ends_on}` : ''}`;
});

/** A franchise store (not a distributor) that is approved on the portal. */
async function franchiseStore(id: string) {
    const [[s]]: any = await db.execute(
        `SELECT vd.id, vd.user_id, vd.store_name, vd.store_code, vd.city, COALESCE(vd.allowed_brands, 'AF') AS brand
           FROM vendor_details vd
          WHERE (vd.id = ? OR vd.user_id = ?) AND COALESCE(vd.is_franchise, 1) = 1 AND COALESCE(vd.is_distributor, 0) = 0
          ORDER BY vd.id = ? DESC LIMIT 1`, [id, id, id]);
    return s ?? null;
}

const pickLimits = (l: PosmLimits) => Object.fromEntries(RAISABLE.map(k => [k, l[k] ?? null]));

const logIt = (req: AuthRequest, actionType: string, store: any, details: Record<string, unknown>) => {
    const admin: any = req.user;
    return ActivityLogService.log({
        adminId: admin.id, adminName: admin.name, adminEmail: admin.email, actionType,
        targetType: 'POSM_LIMIT', targetId: String(store.id), targetName: store.store_name,
        details, ipAddress: req.ip || req.socket?.remoteAddress,
    });
};

/** "10/request · 40/month" for messages. */
const limitText = (l: PosmLimits) =>
    [['max_request', 'request'], ['max_month', 'month'], ['max_year', 'year']]
        .filter(([k]) => (l as any)[k] != null).map(([k, w]) => `${(l as any)[k]}/${w}`).join(' · ');

export class POSMLimitsController {
    /** GET /api/posm/admin/limits/stores: the franchise stores, with how many raises each has in force. */
    static async stores(_req: AuthRequest, res: Response) {
        try {
            const [rows]: any = await db.execute(
                `SELECT vd.id, vd.store_name, vd.store_code, vd.city, COALESCE(vd.allowed_brands, 'AF') AS brand,
                        (SELECT COUNT(*) FROM posm_limit_raises r WHERE r.store_id = vd.id AND (r.ends_on IS NULL OR r.ends_on >= ?)) AS raises
                   FROM vendor_details vd
                   JOIN vendor_verification vv ON vv.user_id = vd.user_id
                  WHERE COALESCE(vd.is_franchise, 1) = 1 AND COALESCE(vd.is_distributor, 0) = 0
                    AND vv.is_verified = 1 AND COALESCE(vv.is_active, 1) = 1 AND vd.store_name IS NOT NULL
                  ORDER BY vd.store_name`, [todayIst()]);
            return res.json({ success: true, data: rows.map((r: any) => ({ ...r, raises: Number(r.raises) || 0 })) });
        } catch (error) {
            console.error('POSM limit raiser stores error:', error);
            return res.status(500).json({ success: false, error: 'Could not load the stores' });
        }
    }

    /** GET /api/posm/admin/limits: every raise in force, newest first. */
    static async list(_req: AuthRequest, res: Response) {
        try {
            const [rows]: any = await db.execute(
                `SELECT r.store_id, r.item_id, r.max_request, r.max_month, r.max_year, DATE_FORMAT(r.ends_on, '%Y-%m-%d') AS ends_on,
                        r.reason, r.updated_by_name, r.updated_at, vd.store_name, vd.store_code
                   FROM posm_limit_raises r JOIN vendor_details vd ON vd.id = r.store_id
                  WHERE r.ends_on IS NULL OR r.ends_on >= ?
                  ORDER BY r.updated_at DESC`, [todayIst()]);
            const catalog = await loadCatalog();
            const data = rows.map((r: any) => {
                const it = catalog.items.find(i => i.id === r.item_id);
                const normal = pickLimits(it?.limits ?? {});
                return {
                    store_id: r.store_id, store_name: r.store_name, store_code: r.store_code,
                    item_id: r.item_id, item_name: it?.name ?? r.item_id, item_missing: !it,
                    normal, raised: pickLimits(raisedLimits(it?.limits ?? {}, r)),
                    ends_on: r.ends_on, reason: r.reason, by: r.updated_by_name, at: r.updated_at,
                };
            });
            return res.json({ success: true, data });
        } catch (error) {
            console.error('POSM limit raises list error:', error);
            return res.status(500).json({ success: false, error: 'Could not load the raised limits' });
        }
    }

    /** What the tab shows for one store: the items it can order, each with its limits, raise and usage. */
    private static async storeView(store: any) {
        const today = todayIst();
        const [catalog, raises, usage, [meta]]: any = await Promise.all([
            loadCatalog(), storeRaises(store.id), storeUsage(store.id),
            db.execute(`SELECT item_id, reason, updated_by_name, updated_at FROM posm_limit_raises WHERE store_id = ?`, [store.id]),
        ]);
        const items = storeCatalog(catalog, storeBrands(store.brand)).items.map((it: PosmItem) => {
            const r = raises.find((x: any) => x.item_id === it.id && raiseActive(x, today));
            const m = r ? meta.find((x: any) => x.item_id === it.id) : null;
            return {
                id: it.id, name: it.name, brands: it.brands ?? [], raisable: raisable(it),
                normal: pickLimits(it.limits), limits: pickLimits(raisedLimits(it.limits, r)),
                raise: r ? { ...pickLimits(r as any), ends_on: r.ends_on, reason: m?.reason ?? '', by: m?.updated_by_name ?? null, at: m?.updated_at ?? null } : null,
                used: { month: usage[it.id]?.month ?? 0, year: usage[it.id]?.year ?? 0 },
            };
        });
        /* Raises asked for and waiting for approval: the store keeps its normal limit meanwhile. */
        const waiting = (await openRequestsFor('limit_raise', String(store.id))).map(o => ({
            ref: o.ref, status: o.status, item_id: o.payload?.item_id, item_name: o.summary?.item ?? o.payload?.item_id, title: o.title,
            asked_by: o.requested_by_name, at: o.created_at,
        }));
        return { store: { id: store.id, store_name: store.store_name, store_code: store.store_code, city: store.city, brand: store.brand }, items, waiting, needs_approval: await approvalOn('limit_raise') };
    }

    /** GET /api/posm/admin/limits/stores/:storeId */
    static async store(req: AuthRequest, res: Response) {
        try {
            const store = await franchiseStore(String(req.params.storeId));
            if (!store) return res.status(404).json({ success: false, error: 'Franchise store not found' });
            return res.json({ success: true, data: await POSMLimitsController.storeView(store) });
        } catch (error) {
            console.error('POSM limit raiser store error:', error);
            return res.status(500).json({ success: false, error: 'Could not load the store' });
        }
    }

    /** PUT /api/posm/admin/limits/stores/:storeId/items/:itemId  { max_request?, max_month?, max_year?, ends_on?, reason } */
    static async save(req: AuthRequest, res: Response) {
        try {
            const store = await franchiseStore(String(req.params.storeId));
            if (!store) return res.status(404).json({ success: false, error: 'Franchise store not found' });
            const catalog = await loadCatalog();
            const item = storeCatalog(catalog, storeBrands(store.brand)).items.find(i => i.id === String(req.params.itemId));
            if (!item) return res.status(400).json({ success: false, error: 'This store cannot order that item. Check the Item builder and the store\'s brand' });

            const today = todayIst();
            const checked = readRaise(item, req.body, today);
            if ('error' in checked) return res.status(400).json({ success: false, error: checked.error });
            const { raise, reason } = checked;

            const admin: any = req.user;
            const me = { id: admin.id ?? null, name: admin.name ?? admin.email ?? null };
            /* A super admin can switch approval off for raises (Approvals › Settings): then it takes effect at once, as before 7 Dec. */
            if (!(await approvalOn('limit_raise'))) {
                await applyRaise(store, item, raise, reason, me, me);
                return res.json({ success: true, message: `${item.name} limit raised for ${store.store_name}. The store has been told`, data: await POSMLimitsController.storeView(store) });
            }
            /* Since 7 Dec 2026 a raise needs approval: it becomes a request, and only an approval puts it into effect. */
            if ((await openRequestsFor('limit_raise', String(store.id))).some(o => o.payload?.item_id === item.id)) {
                return res.status(409).json({ success: false, error: `A raise on ${item.name} for this store is already waiting for approval` });
            }
            if (!(await approversOf('limit_raise', [item.id])).some(a => a.id !== me.id)) {
                return res.status(400).json({ success: false, error: 'Nobody else can approve limit raises yet. A super admin ticks an approver in Admin Access' });
            }
            const parts: ApprovalPart[] = raiseParts(item.limits, raise as any);
            const asked = raisedLimits(item.limits, raise);
            const rows = RAISABLE.filter(k => (item.limits as any)[k] != null).map(k => ({
                label: LIMIT_LABEL[k], normal: (item.limits as any)[k], asked: (asked as any)[k], word: LIMIT_WORD[k],
            }));
            const request = await requestApproval({
                type: 'limit_raise', storeId: String(store.id),
                title: `${store.store_name} · ${item.name}: ${limitText(item.limits)} → ${limitText(asked)}`,
                summary: { kind: 'raise', store: { id: store.id, name: store.store_name, code: store.store_code, city: store.city, brand: store.brand }, item: item.name, rows, ends_on: raise.ends_on },
                payload: { store_id: store.id, item_id: item.id, raise, reason },
                parts, reason, by: me, scope: [item.id],
            });
            return res.json({
                success: true, approval: { ref: request.ref, status: request.status },
                message: `Sent for approval as ${request.ref}. ${store.store_name} keeps its current ${item.name} limit until it is approved`,
                data: await POSMLimitsController.storeView(store),
            });
        } catch (error) {
            console.error('POSM limit raise save error:', error);
            return res.status(500).json({ success: false, error: 'Could not save the raised limit' });
        }
    }

    /** DELETE /api/posm/admin/limits/stores/:storeId/items/:itemId  { reason } */
    static async remove(req: AuthRequest, res: Response) {
        try {
            const store = await franchiseStore(String(req.params.storeId));
            if (!store) return res.status(404).json({ success: false, error: 'Franchise store not found' });
            const checked = readRemoveReason(req.body);
            if ('error' in checked) return res.status(400).json({ success: false, error: checked.error });
            const itemId = String(req.params.itemId);
            const before = (await storeRaises(store.id)).find(r => r.item_id === itemId);
            if (!before) return res.status(404).json({ success: false, error: 'This store has no raised limit on that item' });
            await db.execute('DELETE FROM posm_limit_raises WHERE store_id = ? AND item_id = ?', [store.id, itemId]);

            const item = (await loadCatalog()).items.find(i => i.id === itemId);
            await logIt(req, 'POSM_LIMIT_RAISE_REMOVED', store, {
                item_id: itemId, item: item?.name ?? itemId, removed: pickLimits(before as any), ends_on: before.ends_on, reason: checked.reason,
            });
            /* The store is told it is back on the normal limit, as it was told of the raise. */
            if (store.user_id && item) {
                const normal = limitText(item.limits);
                await NotificationService.notify(store.user_id, {
                    title: `${item.name}: your POSM limit is back to normal`,
                    message: normal ? `You can order ${item.name} up to ${normal}.` : `${item.name} is back on the normal limit.`,
                    type: 'posm',
                }).catch(e => console.error('POSM limit removal notification failed:', e));
            }
            return res.json({ success: true, message: `Raise removed. ${store.store_name} is back on the normal ${item?.name ?? 'item'} limit`, data: await POSMLimitsController.storeView(store) });
        } catch (error) {
            console.error('POSM limit raise remove error:', error);
            return res.status(500).json({ success: false, error: 'Could not remove the raised limit' });
        }
    }
}
