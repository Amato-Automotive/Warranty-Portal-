import { Request, Response } from 'express';
import { distributorOfUser, storeClaims, storeWarranties } from '../services/distributorStores.service.js';
import { myStoreActivity, myStoresOverview, storeSuppliers } from '../services/distributorMyStores.service.js';

/** Read-only warranties and claims of a distributor's mapped stores: the distributor itself, or the admin. */
export class DistributorStoresController {
    private static async run(req: Request, res: Response, distributorId: string | null, what: 'warranties' | 'claims') {
        try {
            if (!distributorId) return res.status(403).json({ error: 'You are not registered as a distributor.' });
            const q = req.query as Record<string, string>;
            const data = what === 'warranties'
                ? await storeWarranties(distributorId, { store_id: q.store_id, status: q.status, search: q.search, page: q.page })
                : await storeClaims(distributorId, { store_id: q.store_id, state: q.state, search: q.search, page: q.page });
            res.json({ success: true, ...data });
        } catch (error: any) {
            console.error(`[DistributorStores] ${what}:`, error);
            res.status(500).json({ error: `Could not load the stores' ${what}` });
        }
    }
    static async myWarranties(req: Request, res: Response) { return DistributorStoresController.run(req, res, await distributorOfUser((req as any).user?.id), 'warranties'); }
    static async myClaims(req: Request, res: Response) { return DistributorStoresController.run(req, res, await distributorOfUser((req as any).user?.id), 'claims'); }
    static async adminWarranties(req: Request, res: Response) { return DistributorStoresController.run(req, res, String(req.params.id), 'warranties'); }
    static async adminClaims(req: Request, res: Response) { return DistributorStoresController.run(req, res, String(req.params.id), 'claims'); }

    /** My Stores: every mapped store with its activity counts (16 Dec 2026). */
    static async myStores(req: Request, res: Response) {
        try {
            const d = await distributorOfUser((req as any).user?.id);
            if (!d) return res.status(403).json({ error: 'You are not registered as a distributor.' });
            res.json({ success: true, ...(await myStoresOverview(d)) });
        } catch (error: any) {
            console.error('[DistributorStores] my stores:', error);
            res.status(500).json({ error: 'Could not load your stores' });
        }
    }
    /** One store's latest activity, newest first. */
    static async myStoreActivity(req: Request, res: Response) {
        try {
            const d = await distributorOfUser((req as any).user?.id);
            if (!d) return res.status(403).json({ error: 'You are not registered as a distributor.' });
            const data = await myStoreActivity(d, String(req.params.id));
            if (!data) return res.status(404).json({ error: 'Store not found' });
            res.json({ success: true, ...data });
        } catch (error: any) {
            console.error('[DistributorStores] store activity:', error);
            res.status(500).json({ error: "Could not load the store's activity" });
        }
    }

    /** A store's side: its distributors, what each supplies it, and its orders with each. */
    static async mySuppliers(req: Request, res: Response) {
        try {
            const data = await storeSuppliers(String((req as any).user?.id ?? ''));
            if (!data) return res.status(404).json({ error: 'Store not found' });
            res.json({ success: true, ...data });
        } catch (error: any) {
            console.error('[DistributorStores] my suppliers:', error);
            res.status(500).json({ error: 'Could not load your suppliers' });
        }
    }
}
