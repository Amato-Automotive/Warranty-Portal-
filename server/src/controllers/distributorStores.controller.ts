import { Request, Response } from 'express';
import { distributorOfUser, storeClaims, storeWarranties } from '../services/distributorStores.service.js';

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
}
