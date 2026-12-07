import { Router } from 'express';
import { authenticateToken, requirePermission, requireRole } from '../middleware/auth.js';
import { ApprovalsController } from '../controllers/approvals.controller.js';

/*
 * Approvals (phase 1, 7 Dec 2026). Admins only: who may decide each kind is
 * checked per request (the "Approve: …" ticks in Admin Access, else super
 * admins); anyone else sees only their own requests.
 */
const router = Router();
const admin = [authenticateToken, requireRole('admin')];
router.get('/', ...admin, ApprovalsController.list);
router.get('/approvers', ...admin, ApprovalsController.approvers);
/* Which kinds need approval, their names and approvers: super admins only ('admins' is the super-admin module). */
router.get('/settings', ...admin, requirePermission('admins', 'write'), ApprovalsController.settings);
router.put('/settings/:type', ...admin, requirePermission('admins', 'write'), ApprovalsController.saveSetting);
router.get('/:id', ...admin, ApprovalsController.detail);
router.post('/:id/decide', ...admin, ApprovalsController.decide);
router.post('/:id/answer', ...admin, ApprovalsController.answer);
router.post('/:id/cancel', ...admin, ApprovalsController.cancel);
export default router;
