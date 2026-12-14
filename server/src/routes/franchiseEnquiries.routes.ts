import { Router, Request, Response, NextFunction } from 'express';
import { authenticateToken, requirePermission, requireRole } from '../middleware/auth.js';
import { franchiseFormUpload, attachPublicUrls } from '../config/localUpload.js';
import { FranchiseEnquiriesController as C } from '../controllers/franchiseEnquiries.controller.js';

/** The application form's files: GST certificate, the blocked-view photo and up to 4 store photos. */
export const handleFranchiseFormUpload = (req: Request, res: Response, next: NextFunction) => {
    franchiseFormUpload.fields([{ name: 'gst_certificate', maxCount: 1 }, { name: 'view_photo', maxCount: 1 }, { name: 'store_images', maxCount: 4 }])(req, res, (err: any) => {
        if (err) {
            const msg = err.code === 'LIMIT_FILE_SIZE' ? 'A file is too large: up to 15 MB each'
                : err.code === 'LIMIT_UNEXPECTED_FILE' || err.code === 'LIMIT_FILE_COUNT' ? 'Up to 4 store photos, one GST certificate and one view photo'
                : err.message || 'File upload failed';
            return res.status(400).json({ success: false, error: msg });
        }
        attachPublicUrls(req, res, next);
    });
};

/* Head office: /api/franchise-enquiries/admin… */
const router = Router();
const read = [authenticateToken, requireRole('admin'), requirePermission('franchise_enquiries', 'read')];
const write = [authenticateToken, requireRole('admin'), requirePermission('franchise_enquiries', 'write')];

router.get('/admin', ...read, C.adminList);
router.get('/admin/sync', ...read, C.syncInfo);
router.post('/admin/sync/preview', ...write, C.syncPreview);
router.post('/admin/sync/run', ...write, C.syncNow);
router.post('/admin/sync', ...write, C.syncSwitch);
router.post('/admin', ...write, C.adminCreate);
router.put('/admin/contact', ...write, C.setContact);
router.get('/admin/:id', ...read, C.adminGet);
router.put('/admin/:id', ...write, C.adminUpdate);
router.post('/admin/:id/link', ...write, C.adminLink);
router.post('/admin/:id/send-form', ...write, C.adminSendForm);

export default router;
