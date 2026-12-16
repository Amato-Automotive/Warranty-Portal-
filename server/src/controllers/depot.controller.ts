import { Response } from 'express';
import { AuthRequest, invalidateSessionState } from '../middleware/auth.js';
import { ActivityLogService } from '../services/activity-log.service.js';
import {
    DepotError, addDepotLogin, adminNetwork, depotHome, depotOfUser, depotTasks, markDepotTask,
    saveStoreDetails, setDepotLoginActive, setDistributorDepot, setLinkLine,
} from '../services/depot.service.js';

const fail = (res: Response, error: unknown, what: string) => {
    if (error instanceof DepotError) return res.status(400).json({ error: error.message });
    console.error(`[Depot] ${what}:`, error);
    return res.status(500).json({ error: `Could not ${what}` });
};

const log = (req: AuthRequest, actionType: string, targetType: string, targetId: string, details: Record<string, unknown>) =>
    ActivityLogService.log({ adminId: req.user!.id, adminName: req.user!.name, adminEmail: req.user!.email, actionType, targetType, targetId, details, ipAddress: req.ip });

/** Admin › Network, and the depot login's own screens (16 Dec 2026). */
export class DepotController {
    static async network(_req: AuthRequest, res: Response) {
        try { res.json(await adminNetwork()); } catch (e) { fail(res, e, 'load the network'); }
    }

    static async setDepot(req: AuthRequest, res: Response) {
        try {
            const depot = String(req.body?.depot_id ?? '').trim() || null;
            await setDistributorDepot(String(req.params.id), depot);
            await log(req, 'DISTRIBUTOR_DEPOT_SET', 'distributor', String(req.params.id), { depot_id: depot });
            res.json({ success: true });
        } catch (e) { fail(res, e, 'set the depot'); }
    }

    static async saveStore(req: AuthRequest, res: Response) {
        try {
            const changed = await saveStoreDetails(String(req.params.id), req.body ?? {});
            if (Object.keys(changed).length) await log(req, 'STORE_NETWORK_DETAILS', 'vendor', String(req.params.id), changed);
            res.json({ success: true, changed });
        } catch (e) { fail(res, e, 'save the store'); }
    }

    /** Head office ticks a line on a store-distributor link: who supplies that store what. */
    static async setLine(req: AuthRequest, res: Response) {
        try {
            const on = req.body?.on === true;
            const r = await setLinkLine(String(req.params.id), String(req.params.storeId), req.body?.line, on, req.user?.id ?? null);
            await log(req, 'DISTRIBUTOR_STORE_LINE', 'distributor', String(req.params.id), { store_id: String(req.params.storeId), ...r });
            res.json({ success: true, ...r });
        } catch (e) { fail(res, e, 'save the line'); }
    }

    static async addLogin(req: AuthRequest, res: Response) {
        try {
            const r = await addDepotLogin(String(req.params.id), req.body ?? {});
            await log(req, 'DEPOT_LOGIN_ADDED', 'depot', String(req.params.id), { login_id: r.id, name: req.body?.name ?? null });
            res.json({ success: true, id: r.id });
        } catch (e) { fail(res, e, 'add the login'); }
    }

    static async setLogin(req: AuthRequest, res: Response) {
        try {
            const active = Boolean(req.body?.active);
            const profileId = await setDepotLoginActive(String(req.params.loginId), active);
            invalidateSessionState(profileId);
            await log(req, active ? 'DEPOT_LOGIN_ON' : 'DEPOT_LOGIN_OFF', 'depot_user', String(req.params.loginId), {});
            res.json({ success: true });
        } catch (e) { fail(res, e, 'change the login'); }
    }

    /** Head office's view of every depot task: approved and still to send, or sent. */
    static async adminTasks(_req: AuthRequest, res: Response) {
        try { res.json({ tasks: await depotTasks() }); } catch (e) { fail(res, e, 'load the depot tasks'); }
    }

    /* ---------- the depot login ---------- */

    static async home(req: AuthRequest, res: Response) {
        try {
            const depot = await depotOfUser(req.user!.id);
            if (!depot) return res.status(403).json({ error: 'No depot for this login' });
            res.json({ depot, ...(await depotHome(depot.id)) });
        } catch (e) { fail(res, e, 'load your depot'); }
    }

    static async markTask(req: AuthRequest, res: Response) {
        try {
            const depot = await depotOfUser(req.user!.id);
            if (!depot) return res.status(403).json({ error: 'No depot for this login' });
            await markDepotTask(depot.id, String(req.params.kind), String(req.params.refId), Boolean(req.body?.done), { id: req.user!.id, name: depot.user_name }, req.body?.note);
            res.json({ success: true });
        } catch (e) { fail(res, e, 'update the task'); }
    }
}
