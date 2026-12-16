import { Router } from 'express';
import { authenticateAnySession, authenticateToken, requireAnyPermission, requirePermission, requireRole } from '../middleware/auth.js';
import { DepotController } from '../controllers/depot.controller.js';

/**
 * Depot level (16 Dec 2026). /api/depot/admin/* is head office's Network
 * screen; the rest is the depot login's own portal. Depot sessions are fenced
 * off from every other route, like ASM sessions.
 */
const router = Router();
const admin = [authenticateToken, requireRole('admin')];
const read = [...admin, requireAnyPermission(['distributors', 'vendors'], 'read')];
const write = [...admin, requirePermission('distributors', 'write')];
const depot = [authenticateAnySession, requireRole('depot')];

router.get('/admin/network', ...read, DepotController.network);
router.get('/admin/tasks', ...read, DepotController.adminTasks);
router.put('/admin/distributors/:id/depot', ...write, DepotController.setDepot);
router.put('/admin/stores/:id', ...write, DepotController.saveStore);
router.put('/admin/distributors/:id/stores/:storeId/line', ...write, DepotController.setLine);
router.post('/admin/depots/:id/logins', ...write, DepotController.addLogin);
router.put('/admin/logins/:loginId', ...write, DepotController.setLogin);

router.get('/home', ...depot, DepotController.home);
router.put('/tasks/:kind/:refId', ...depot, DepotController.markTask);

export default router;
