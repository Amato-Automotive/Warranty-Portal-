import express from 'express';
import { runPosmSheetSync } from './services/posmSheetEngine.js';
import { withScreenPermissions } from './services/adminScreenPermissions.js';
import { createServer } from 'http';
import cors from 'cors';
import cookieParser from 'cookie-parser';
import compression from 'compression';
import dotenv from 'dotenv';
import { fileURLToPath } from 'url';
import { dirname, join } from 'path';

// Security middleware imports
import { securityHeaders, requestIdMiddleware, enhancedLogger } from './middleware/security.js';
import { authRateLimiter, generalApiLimiter } from './middleware/rateLimit.js';
import { globalErrorHandler, notFoundHandler } from './middleware/errorHandler.js';

// Route imports
import authRoutes from './routes/auth.routes.js';
import vendorRoutes from './routes/vendor.routes.js';
import warrantyRoutes from './routes/warranty.routes.js';
import adminRoutes from './routes/admin.routes.js';
import publicRoutes from './routes/public.routes.js';
import catalogRoutes from './routes/catalog.routes.js';
import grievanceRoutes from './routes/grievance.routes.js';
import assignmentRoutes from './routes/assignment.routes.js';
import notificationRoutes from './routes/notification.routes.js';
import pushRoutes from './routes/push.routes.js';
import analyticsRoutes from './routes/analytics.routes.js';
import uploadRoutes from './routes/upload.routes.js';
import oldWarrantiesRoutes from './routes/old-warranties.routes.js';
import settingsRoutes from './routes/settings.routes.js';
import posmRoutes from './routes/posm.routes.js';
import claimRoutes from './routes/claims.routes.js';
import approvalRoutes from './routes/approvals.routes.js';
import { ensureApprovalTables } from './services/approvalEngine.js';
import feedbackRoutes from './routes/feedback.routes.js';
import franchiseFormsRoutes from './routes/franchiseForms.routes.js';
import schemeRoutes from './routes/scheme.routes.js';
import uidRoutes from './routes/uid.routes.js';
import orderRoutes from './routes/order.routes.js';
import webhookRoutes from './routes/webhook.routes.js';
import asmRoutes from './routes/asm.routes.js';
import asmPortalRoutes from './routes/asmPortal.routes.js';
import depotRoutes from './routes/depot.routes.js';
import { ensureDepotTables } from './services/depot.service.js';
import franchiseEnquiryRoutes from './routes/franchiseEnquiries.routes.js';
import { startFranchiseSyncSchedule } from './services/franchiseEnquiries.service.js';
import { AssignmentSchedulerService } from './services/assignment-scheduler.service.js';
import { WarrantyReminderScheduler } from './services/warrantyReminder.service.js';
import { startAnalyticsRepairSchedule } from './services/analyticsEvents.service.js';
import { startLeadSheetSchedule } from './services/leadSheetImport.service.js';
import { startClaimSheetSchedule } from './services/claimSheetSync.service.js';
import { runSchemeReminders } from './controllers/scheme.controller.js';
import { initSocket } from './socket.js';
import { getISTTimestamp } from './utils/dateUtils.js';
import pool, { getDbRetryStats, pingDatabase } from './config/database.js';
import { ensureCustomerMobileLimitTable } from './utils/customerMobileLimits.js';
import { ensureAsmExpenseTables } from './controllers/asmExpense.controller.js';
import { backfillWarrantyStores } from './services/warrantyStore.js';
import { PORTAL_ACTIVITY_TABLE } from './services/portalActivity.service.js';
import { APP_ORIGINS } from './config/appOrigins.js';
import { runStoreRatingRequests } from './services/storeRatingRequest.service.js';

// Keep the process alive on stray async errors. A single unhandled promise
// rejection (e.g. a transient DB error in a background task) would otherwise
// terminate the whole server. Log it and keep serving — pm2 no longer sees a
// dead-but-"online" process.
process.on('unhandledRejection', (reason: any) => {
  console.error('⚠️ Unhandled promise rejection (kept alive):', reason?.message || reason);
});
process.on('uncaughtException', (err: any) => {
  console.error('⚠️ Uncaught exception (kept alive):', err?.message || err);
});

// Run inline database migrations
async function runMigrations() {
  try {
    const [columns]: any = await pool.query("SHOW COLUMNS FROM pre_generated_uids LIKE 'product_name'");
    if (columns.length === 0) {
      await pool.query("ALTER TABLE pre_generated_uids ADD COLUMN product_name VARCHAR(255) DEFAULT NULL");
      console.log('✅ Migration: Added product_name to pre_generated_uids.');
    } else {
      console.log('ℹ️ Migration: product_name already exists in pre_generated_uids.');
    }

    // Per-user failed-OTP counter. Redis holds it when available; this column
    // is the fallback so the guess limit still applies if Redis is unreachable.
    const [otpAttemptCol]: any = await pool.query("SHOW COLUMNS FROM otp_codes LIKE 'attempts'");
    if (otpAttemptCol.length === 0) {
      await pool.query("ALTER TABLE otp_codes ADD COLUMN attempts INT NOT NULL DEFAULT 0");
      console.log('✅ Migration: Added attempts to otp_codes.');
    } else {
      console.log('ℹ️ Migration: attempts already exists in otp_codes.');
    }

    // Who rejected a warranty. The reminder job chases HO rejections only — a
    // customer must never be asked to "correct" something their own dealer
    // turned down. Backfilled below for rows that predate the column.
    const [rejectedByCol]: any = await pool.query("SHOW COLUMNS FROM warranty_registrations LIKE 'rejected_by'");
    if (rejectedByCol.length === 0) {
      await pool.query(
        "ALTER TABLE warranty_registrations ADD COLUMN rejected_by ENUM('admin','vendor') DEFAULT NULL"
      );

      // The two dealer paths that reject from WhatsApp / email write a fixed
      // sentence, so those are identified exactly.
      const [byReason]: any = await pool.query(
        `UPDATE warranty_registrations
         SET rejected_by = 'vendor'
         WHERE status = 'rejected' AND rejected_by IS NULL AND rejection_reason IN (
           'Franchise store could not confirm this installation.',
           'Installation rejected by Vendor/Franchise via email verification.'
         )`
      );

      // A dealer can only reject before approving, so a recorded dealer
      // approval means someone else did the rejecting.
      const [byApproval]: any = await pool.query(
        `UPDATE warranty_registrations
         SET rejected_by = 'admin'
         WHERE status = 'rejected' AND rejected_by IS NULL AND vendor_approved_at IS NOT NULL`
      );

      // Anything still NULL is genuinely ambiguous: free-text reason, no
      // recorded dealer approval. Left NULL on purpose — the reminder job
      // treats unknown as "do not send" rather than guessing.
      const [ambiguous]: any = await pool.query(
        "SELECT COUNT(*) AS n FROM warranty_registrations WHERE status = 'rejected' AND rejected_by IS NULL"
      );
      console.log(
        `✅ Migration: Added rejected_by. Classified ${byReason.affectedRows} as vendor, ` +
        `${byApproval.affectedRows} as admin; ${ambiguous[0].n} left unclassified.`
      );
    } else {
      console.log('ℹ️ Migration: rejected_by already exists in warranty_registrations.');
    }

    // Second pass over rejections the first backfill could not attribute.
    // Runs whenever any are left, because the first pass only ran when the
    // column was created and two better signals were found afterwards.
    const [stillNull]: any = await pool.query(
      "SELECT COUNT(*) AS n FROM warranty_registrations WHERE status = 'rejected' AND rejected_by IS NULL"
    );
    if (stillNull[0].n > 0) {
      // A store name on the rejection event is positive evidence a dealer did
      // it. The reverse is not true: the original backfill wrote 'system_admin'
      // onto every row it touched, so that value proves nothing.
      const [byActor]: any = await pool.query(
        `UPDATE warranty_registrations w
         JOIN analytics_events ae ON ae.warranty_id = w.id AND ae.action_type = 'rejected'
         SET w.rejected_by = 'vendor'
         WHERE w.status = 'rejected' AND w.rejected_by IS NULL
           AND ae.performed_by IS NOT NULL AND ae.performed_by <> '' AND ae.performed_by <> 'system_admin'`
      );

      // A warranty raised on the franchise dashboard starts at 'pending', and
      // the dealer's reject endpoint only accepts 'pending_vendor'. So the
      // dealer never had the chance — the rejection can only have been HO's.
      const [bySource]: any = await pool.query(
        `UPDATE warranty_registrations
         SET rejected_by = 'admin'
         WHERE status = 'rejected' AND rejected_by IS NULL
           AND JSON_UNQUOTE(JSON_EXTRACT(product_details, '$.submissionSource')) = 'Franchise Dashboard'`
      );

      const [remaining]: any = await pool.query(
        "SELECT COUNT(*) AS n FROM warranty_registrations WHERE status = 'rejected' AND rejected_by IS NULL"
      );
      console.log(
        `✅ Migration: re-checked ${stillNull[0].n} unattributed rejections — ` +
        `${byActor.affectedRows} resolved to vendor, ${bySource.affectedRows} to admin, ${remaining[0].n} still unknown.`
      );
    }

    // Reminder bookkeeping. Kept on the warranty rather than derived from
    // message_logs so the daily query stays a single indexed scan and the admin
    // list can show "reminded 2x, last 5 days ago" without a join.
    const [reminderCols]: any = await pool.query("SHOW COLUMNS FROM warranty_registrations LIKE 'reminder_count'");
    if (reminderCols.length === 0) {
      await pool.query(
        `ALTER TABLE warranty_registrations
           ADD COLUMN reminder_count INT NOT NULL DEFAULT 0,
           ADD COLUMN last_reminder_at DATETIME DEFAULT NULL`
      );
      console.log('✅ Migration: Added reminder_count/last_reminder_at to warranty_registrations.');
    } else {
      console.log('ℹ️ Migration: reminder columns already exist in warranty_registrations.');
    }

    // The store a warranty belongs to, by id. Warranties used to name their store
    // only as text, so stores sharing a name shared warranties and a rename
    // detached a store's history — see services/warrantyStore.ts. Every read
    // matches on this column, so the backfill runs on every boot: a row left
    // empty by any path heals at the next restart instead of staying invisible.
    for (const table of ['warranty_registrations', 'warranty_resubmissions'] as const) {
      const [storeCol]: any = await pool.query(`SHOW COLUMNS FROM ${table} LIKE 'vendor_details_id'`);
      if (storeCol.length === 0) {
        await pool.query(
          `ALTER TABLE ${table}
             ADD COLUMN vendor_details_id VARCHAR(36) COLLATE utf8mb4_unicode_ci DEFAULT NULL,
             ADD INDEX idx_${table === 'warranty_registrations' ? 'wr' : 'wrs'}_vendor_details_id (vendor_details_id)`
        );
        console.log(`✅ Migration: Added vendor_details_id to ${table}.`);
      }
      const filled = await backfillWarrantyStores(table);
      const [empty]: any = await pool.query(`SELECT COUNT(*) AS n FROM ${table} WHERE vendor_details_id IS NULL`);
      console.log(`ℹ️ Migration: ${table}.vendor_details_id — filled ${filled}, ${empty[0].n} with no store.`);
    }

    // A warranty whose installer picked nothing falls back to the store email to
    // find its store, so one email must mean one store.
    const [emailIdx]: any = await pool.query("SHOW INDEX FROM vendor_details WHERE Key_name = 'uniq_vendor_store_email'");
    if (emailIdx.length === 0) {
      const [dupes]: any = await pool.query(
        `SELECT store_email, COUNT(*) AS n FROM vendor_details
         WHERE store_email IS NOT NULL GROUP BY store_email HAVING n > 1`
      );
      if (dupes.length === 0) {
        await pool.query('ALTER TABLE vendor_details ADD UNIQUE INDEX uniq_vendor_store_email (store_email)');
        console.log('✅ Migration: store_email is now unique in vendor_details.');
      } else {
        console.warn(`⚠️ Migration: ${dupes.length} store emails are shared between stores; unique index not added:`,
          dupes.map((d: any) => d.store_email).join(', '));
      }
    }

    // The auditor's notes on a lead, shown only in the Edit lead dialog.
    const [notesCol]: any = await pool.query("SHOW COLUMNS FROM leads LIKE 'internal_notes'");
    if (notesCol.length === 0) {
      await pool.query('ALTER TABLE leads ADD COLUMN internal_notes TEXT NULL AFTER review_reason');
      console.log('✅ Migration: Added internal_notes to leads.');
    }

    // ASMs log in as their own user type. user_roles.role is an ENUM in
    // production, so the value is appended to whatever the live column holds
    // rather than restated from a list that may have drifted from it. Appending
    // at the end is an INSTANT change in MySQL 8.
    const [roleCol]: any = await pool.query(
      `SELECT COLUMN_TYPE AS type, IS_NULLABLE AS nullable FROM information_schema.COLUMNS
        WHERE TABLE_SCHEMA = DATABASE() AND TABLE_NAME = 'user_roles' AND COLUMN_NAME = 'role'`
    );
    const roleType: string = roleCol[0]?.type || '';
    if (roleType.startsWith('enum(') && !roleType.includes("'asm'")) {
      const widened = `${roleType.slice(0, -1)},'asm')`;
      await pool.query(
        `ALTER TABLE user_roles MODIFY role ${widened} ${roleCol[0].nullable === 'YES' ? 'NULL' : 'NOT NULL'}`
      );
      console.log("✅ Migration: user_roles.role now accepts 'asm'.");
    }

    // The login account behind an ASM. NULL until the ASM has one; unique, so
    // one account can never stand for two ASMs. Collated like profiles.id so
    // the two join without a COLLATE (asms is on the newer default).
    const [asmProfileCol]: any = await pool.query("SHOW COLUMNS FROM asms LIKE 'profile_id'");
    if (asmProfileCol.length === 0) {
      await pool.query(
        `ALTER TABLE asms
           ADD COLUMN profile_id VARCHAR(36) CHARACTER SET utf8mb4 COLLATE utf8mb4_unicode_ci NULL,
           ADD UNIQUE INDEX uniq_asms_profile (profile_id)`
      );
      console.log('✅ Migration: Added profile_id to asms.');
    }

    // An ASM raises POSM requests and franchise grievances for their stores and
    // replies on them, recorded as 'asm'. These four columns are ENUMs in
    // production; the value is appended to the live definition, as above.
    for (const [table, column] of [
      ['posm_requests', 'created_by_role'],
      ['posm_messages', 'sender_role'],
      ['grievances', 'created_by_role'],
      ['grievance_remarks', 'added_by'],
    ]) {
      const [col]: any = await pool.query(
        `SELECT COLUMN_TYPE AS type, IS_NULLABLE AS nullable, COLUMN_DEFAULT AS def FROM information_schema.COLUMNS
          WHERE TABLE_SCHEMA = DATABASE() AND TABLE_NAME = ? AND COLUMN_NAME = ?`,
        [table, column]
      );
      const type: string = col[0]?.type || '';
      if (type.startsWith('enum(') && !type.includes("'asm'")) {
        const def = col[0].def != null ? ` DEFAULT ${pool.escape(col[0].def)}` : '';
        await pool.query(
          `ALTER TABLE ${table} MODIFY ${column} ${type.slice(0, -1)},'asm') ${col[0].nullable === 'YES' ? 'NULL' : 'NOT NULL'}${def}`
        );
        console.log(`✅ Migration: ${table}.${column} now accepts 'asm'.`);
      }
    }

    // A complaint raised from the distributor side is tagged 'distributor' (30 Dec 2026;
    // applied to the live table by hand that day, so this only matters for another DB).
    {
      const [col]: any = await pool.query(
        `SELECT COLUMN_TYPE AS type, IS_NULLABLE AS nullable, COLUMN_DEFAULT AS def FROM information_schema.COLUMNS
          WHERE TABLE_SCHEMA = DATABASE() AND TABLE_NAME = 'grievances' AND COLUMN_NAME = 'created_by_role'`
      );
      const type: string = col[0]?.type || '';
      if (type.startsWith('enum(') && !type.includes("'distributor'")) {
        const def = col[0].def != null ? ` DEFAULT ${pool.escape(col[0].def)}` : '';
        await pool.query(`ALTER TABLE grievances MODIFY created_by_role ${type.slice(0, -1)},'distributor') ${col[0].nullable === 'YES' ? 'NULL' : 'NOT NULL'}${def}`);
        console.log("✅ Migration: grievances.created_by_role now accepts 'distributor'.");
      }
    }

    // The photo an ASM puts on their own profile. NULL shows initials.
    const [asmPhotoCol]: any = await pool.query("SHOW COLUMNS FROM asms LIKE 'photo_url'");
    if (asmPhotoCol.length === 0) {
      await pool.query('ALTER TABLE asms ADD COLUMN photo_url VARCHAR(500) NULL');
      console.log('✅ Migration: Added photo_url to asms.');
    }

    // The ASM a franchise or distributor reports to. Set by an admin from the
    // franchise's screen; NULL until then. Typed and collated exactly like
    // asms.id, read from the live column, since vendor_details is on the older
    // collation and a join across the two would otherwise need a COLLATE.
    const [vdAsmCol]: any = await pool.query("SHOW COLUMNS FROM vendor_details LIKE 'asm_id'");
    if (vdAsmCol.length === 0) {
      const [asmIdCol]: any = await pool.query(
        `SELECT COLUMN_TYPE AS type, CHARACTER_SET_NAME AS cs, COLLATION_NAME AS coll
           FROM information_schema.COLUMNS
          WHERE TABLE_SCHEMA = DATABASE() AND TABLE_NAME = 'asms' AND COLUMN_NAME = 'id'`
      );
      const c = asmIdCol[0];
      if (c) {
        const charset = c.cs ? ` CHARACTER SET ${c.cs} COLLATE ${c.coll}` : '';
        await pool.query(
          `ALTER TABLE vendor_details
             ADD COLUMN asm_id ${c.type}${charset} NULL,
             ADD INDEX idx_vendor_details_asm (asm_id)`
        );
        console.log('✅ Migration: Added asm_id to vendor_details.');
      }
    }

    await ensureAsmExpenseTables();

    // Phones running the Android app that accepted push notifications
    // (push.service.ts). user_id matches profiles.id, collation included.
    await pool.query(
      `CREATE TABLE IF NOT EXISTS push_devices (
         token VARCHAR(512) CHARACTER SET ascii NOT NULL PRIMARY KEY,
         user_id VARCHAR(36) COLLATE utf8mb4_unicode_ci NOT NULL,
         platform VARCHAR(16) NOT NULL DEFAULT 'android',
         created_at TIMESTAMP NOT NULL DEFAULT CURRENT_TIMESTAMP,
         updated_at TIMESTAMP NOT NULL DEFAULT CURRENT_TIMESTAMP ON UPDATE CURRENT_TIMESTAMP,
         KEY idx_push_devices_user (user_id)
       ) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4 COLLATE=utf8mb4_unicode_ci`
    );

    // Offers & Schemes. Only created when missing; nothing is changed if they exist.
    const schemeTables = [
      `CREATE TABLE IF NOT EXISTS schemes (
         id CHAR(36) NOT NULL PRIMARY KEY,
         title VARCHAR(160) NOT NULL,
         category VARCHAR(20) NOT NULL,
         summary VARCHAR(500) NULL,
         banner_url VARCHAR(500) NULL,
         instructions TEXT NULL,
         terms TEXT NULL,
         starts_on DATE NOT NULL,
         ends_on DATE NOT NULL,
         submit_until DATE NULL,
         eligibility JSON NOT NULL,
         fields JSON NOT NULL,
         entries_per_store VARCHAR(8) NOT NULL DEFAULT 'many',
         score_rule JSON NOT NULL,
         rewards JSON NOT NULL,
         leaderboard JSON NOT NULL,
         status VARCHAR(12) NOT NULL DEFAULT 'draft',
         created_by CHAR(36) NULL,
         created_at TIMESTAMP NOT NULL DEFAULT CURRENT_TIMESTAMP,
         updated_at TIMESTAMP NOT NULL DEFAULT CURRENT_TIMESTAMP ON UPDATE CURRENT_TIMESTAMP,
         published_at TIMESTAMP NULL,
         deleted_at TIMESTAMP NULL,
         KEY idx_schemes_status (status, ends_on)
       ) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4 COLLATE=utf8mb4_unicode_ci`,
      `CREATE TABLE IF NOT EXISTS scheme_participants (
         scheme_id CHAR(36) NOT NULL,
         store_id VARCHAR(36) NOT NULL,
         joined_at TIMESTAMP NOT NULL DEFAULT CURRENT_TIMESTAMP,
         PRIMARY KEY (scheme_id, store_id),
         KEY idx_sp_store (store_id)
       ) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4 COLLATE=utf8mb4_unicode_ci`,
      `CREATE TABLE IF NOT EXISTS scheme_entries (
         id CHAR(36) NOT NULL PRIMARY KEY,
         scheme_id CHAR(36) NOT NULL,
         store_id VARCHAR(36) NOT NULL,
         answers JSON NOT NULL,
         files JSON NOT NULL,
         score DECIMAL(12,2) NOT NULL DEFAULT 0,
         status VARCHAR(12) NOT NULL DEFAULT 'pending',
         review_note VARCHAR(500) NULL,
         reviewed_by CHAR(36) NULL,
         reviewed_at TIMESTAMP NULL,
         created_at TIMESTAMP NOT NULL DEFAULT CURRENT_TIMESTAMP,
         KEY idx_se_scheme_store (scheme_id, store_id),
         KEY idx_se_scheme_status (scheme_id, status)
       ) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4 COLLATE=utf8mb4_unicode_ci`,
      `CREATE TABLE IF NOT EXISTS scheme_adjustments (
         id CHAR(36) NOT NULL PRIMARY KEY,
         scheme_id CHAR(36) NOT NULL,
         store_id VARCHAR(36) NOT NULL,
         points DECIMAL(12,2) NOT NULL,
         note VARCHAR(300) NULL,
         created_by CHAR(36) NULL,
         created_at TIMESTAMP NOT NULL DEFAULT CURRENT_TIMESTAMP,
         KEY idx_sa_scheme (scheme_id, store_id)
       ) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4 COLLATE=utf8mb4_unicode_ci`,
      `CREATE TABLE IF NOT EXISTS scheme_payouts (
         scheme_id CHAR(36) NOT NULL,
         store_id VARCHAR(36) NOT NULL,
         reward VARCHAR(160) NULL,
         note VARCHAR(300) NULL,
         paid_at TIMESTAMP NULL,
         paid_by CHAR(36) NULL,
         PRIMARY KEY (scheme_id, store_id)
       ) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4 COLLATE=utf8mb4_unicode_ci`,
    ];
    for (const sql of schemeTables) await pool.query(sql);
    // Franchise & distributor portal activity (time spent, pages opened).
    await pool.query(PORTAL_ACTIVITY_TABLE);
    // Time windows on a scheme, and the product lines an admin reads off an entry.
    const [winCol]: any = await pool.query("SHOW COLUMNS FROM schemes LIKE 'windows'");
    if (winCol.length === 0) await pool.query('ALTER TABLE schemes ADD COLUMN windows JSON NULL AFTER submit_until');
    const [clubsCol]: any = await pool.query("SHOW COLUMNS FROM schemes LIKE 'clubs'");
    if (clubsCol.length === 0) await pool.query('ALTER TABLE schemes ADD COLUMN clubs JSON NULL AFTER leaderboard');
    // Contact card; what a store claims on its invoice; where an entry came from;
    // reward delivery; and the reminders already sent for each window.
    const addColumn = async (table: string, col: string, ddl: string) => {
      const [c]: any = await pool.query(`SHOW COLUMNS FROM ${table} LIKE '${col}'`);
      if (c.length === 0) await pool.query(`ALTER TABLE ${table} ADD COLUMN ${ddl}`);
    };
    await addColumn('schemes', 'contact', 'contact JSON NULL');
    // Which side a store that is both was signed in as (Partner Portal, 9 Dec 2026).
    await addColumn('portal_activity', 'side', 'side VARCHAR(12) NULL');
    // The brand a new franchise picks (AF, AC or AFAC), kept until its OTP is verified (28 Oct).
    await addColumn('pending_registrations', 'brand', 'brand VARCHAR(4) NULL');
    // Each warranty product's brand: Autoform, Autocruze or both; the ones there before are Autoform (28 Oct).
    await addColumn('products', 'brand', "brand ENUM('AF','AC','AFAC') NOT NULL DEFAULT 'AF'");
    await addColumn('scheme_entries', 'claimed_lines', 'claimed_lines JSON NULL');
    await addColumn('scheme_entries', 'source', "source VARCHAR(10) NOT NULL DEFAULT 'store'");
    await addColumn('scheme_entries', 'invoice_no', 'invoice_no VARCHAR(80) NULL');
    await addColumn('scheme_entries', 'invoices', 'invoices JSON NULL');
    await addColumn('scheme_entries', 'edits', 'edits JSON NULL');
    await addColumn('scheme_entries', 'import_key', 'import_key VARCHAR(200) NULL, ADD INDEX idx_se_import (scheme_id, import_key)');
    await addColumn('scheme_payouts', 'delivery', 'delivery VARCHAR(12) NULL');
    await addColumn('scheme_payouts', 'dispatched_at', 'dispatched_at TIMESTAMP NULL');
    await addColumn('scheme_payouts', 'delivered_at', 'delivered_at TIMESTAMP NULL');
    // How a scheme runs (services/schemeTargets.ts); a franchise's own terms on
    // it; and, on a scheme run by targets, each franchise's target and
    // achievement per period, with every change kept.
    await addColumn('schemes', 'settings', 'settings JSON NULL');
    await addColumn('scheme_participants', 'terms', 'terms JSON NULL');
    /* What a distributor adds to a product it sells: the cars it fits, and its own photos. */
    await pool.query(`CREATE TABLE IF NOT EXISTS distributor_product_info (
         distributor_id VARCHAR(36) NOT NULL,
         product_id VARCHAR(36) NOT NULL,
         fitment JSON NULL,
         images JSON NULL,
         own_images TINYINT(1) NOT NULL DEFAULT 0,
         updated_by VARCHAR(36) NULL,
         updated_at TIMESTAMP NOT NULL DEFAULT CURRENT_TIMESTAMP ON UPDATE CURRENT_TIMESTAMP,
         PRIMARY KEY (distributor_id, product_id)
       ) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4 COLLATE=utf8mb4_unicode_ci`);
    /* 'car': the distributor holds this product's stock per car (distributor_car_stock), not per option alone. */
    const [dpiMode]: any = await pool.query("SHOW COLUMNS FROM distributor_product_info LIKE 'stock_mode'");
    if (!dpiMode.length) await pool.query("ALTER TABLE distributor_product_info ADD COLUMN stock_mode ENUM('product','car') NOT NULL DEFAULT 'product'");
    /* A distributor's stock of one product option for one car (a blank model = every model), with its own photos. */
    await pool.query(`CREATE TABLE IF NOT EXISTS distributor_car_stock (
         id CHAR(36) NOT NULL PRIMARY KEY,
         distributor_id VARCHAR(36) NOT NULL,
         product_id VARCHAR(36) NOT NULL,
         variation_id VARCHAR(36) NULL,
         make VARCHAR(60) NOT NULL,
         model VARCHAR(60) NOT NULL DEFAULT '',
         year_from SMALLINT NULL,
         year_to SMALLINT NULL,
         stock_quantity INT NOT NULL DEFAULT 0,
         images JSON NULL,
         created_at TIMESTAMP NOT NULL DEFAULT CURRENT_TIMESTAMP,
         updated_at TIMESTAMP NOT NULL DEFAULT CURRENT_TIMESTAMP ON UPDATE CURRENT_TIMESTAMP,
         KEY idx_dcs_product (distributor_id, product_id)
       ) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4 COLLATE=utf8mb4_unicode_ci`);
    /* An order line for a car: which car row its stock came from, and the car in words. */
    const [oiCar]: any = await pool.query("SHOW COLUMNS FROM store_order_items LIKE 'car_stock_id'");
    if (!oiCar.length) await pool.query('ALTER TABLE store_order_items ADD COLUMN car_stock_id CHAR(36) NULL, ADD COLUMN car_label VARCHAR(160) NULL');
    await pool.query(`CREATE TABLE IF NOT EXISTS scheme_targets (
         scheme_id CHAR(36) NOT NULL,
         store_id VARCHAR(36) NOT NULL,
         period VARCHAR(12) NOT NULL,
         target DECIMAL(12,2) NULL,
         achieved DECIMAL(12,2) NULL,
         paid_at TIMESTAMP NULL,
         paid_by CHAR(36) NULL,
         history JSON NULL,
         updated_by CHAR(36) NULL,
         updated_at TIMESTAMP NOT NULL DEFAULT CURRENT_TIMESTAMP ON UPDATE CURRENT_TIMESTAMP,
         PRIMARY KEY (scheme_id, store_id, period),
         KEY idx_st_store (store_id)
       ) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4 COLLATE=utf8mb4_unicode_ci`);
    /* Sell More Earn More: a store asking for its reward; the admin sends it by hand. */
    await pool.query(`CREATE TABLE IF NOT EXISTS scheme_reward_requests (
         id CHAR(36) NOT NULL PRIMARY KEY,
         scheme_id CHAR(36) NOT NULL,
         store_id VARCHAR(36) NOT NULL,
         points DECIMAL(12,2) NOT NULL DEFAULT 0,
         status VARCHAR(20) NOT NULL DEFAULT 'requested',
         note TEXT NULL,
         requested_at TIMESTAMP NOT NULL DEFAULT CURRENT_TIMESTAMP,
         sent_at TIMESTAMP NULL,
         sent_by CHAR(36) NULL,
         KEY idx_srr_scheme (scheme_id, status),
         KEY idx_srr_store (store_id)
       ) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4 COLLATE=utf8mb4_unicode_ci`);
    /* Sell More Earn More, Option 2: the invoices a store sends, and the free sets it claims. */
    await pool.query(`CREATE TABLE IF NOT EXISTS scheme_buy_invoices (
         id CHAR(36) NOT NULL PRIMARY KEY,
         scheme_id CHAR(36) NOT NULL,
         store_id VARCHAR(36) NOT NULL,
         invoice_no VARCHAR(60) NOT NULL,
         invoice_date DATE NOT NULL,
         files JSON NOT NULL,
         sets JSON NOT NULL,
         read_sets JSON NULL,
         status VARCHAR(20) NOT NULL DEFAULT 'pending',
         review_note TEXT NULL,
         reviewed_by CHAR(36) NULL,
         reviewed_at TIMESTAMP NULL,
         created_at TIMESTAMP NOT NULL DEFAULT CURRENT_TIMESTAMP,
         KEY idx_sbi_scheme (scheme_id, status),
         KEY idx_sbi_store (store_id)
       ) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4 COLLATE=utf8mb4_unicode_ci`);
    await pool.query(`CREATE TABLE IF NOT EXISTS scheme_free_sets (
         id CHAR(36) NOT NULL PRIMARY KEY,
         scheme_id CHAR(36) NOT NULL,
         store_id VARCHAR(36) NOT NULL,
         status VARCHAR(20) NOT NULL DEFAULT 'requested',
         note TEXT NULL,
         requested_at TIMESTAMP NOT NULL DEFAULT CURRENT_TIMESTAMP,
         sent_at TIMESTAMP NULL,
         sent_by CHAR(36) NULL,
         KEY idx_sfs_scheme (scheme_id, status),
         KEY idx_sfs_store (store_id)
       ) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4 COLLATE=utf8mb4_unicode_ci`);
    /* The Thailand scheme: a store's reward choice for its qualifications, approved by head office (services/thailandScheme.ts). */
    await pool.query(`CREATE TABLE IF NOT EXISTS scheme_thailand_claims (
         id CHAR(36) NOT NULL PRIMARY KEY,
         scheme_id CHAR(36) NOT NULL,
         store_id VARCHAR(36) NOT NULL,
         qualifications INT NOT NULL,
         trips INT NOT NULL DEFAULT 0,
         amaze INT NOT NULL DEFAULT 0,
         status VARCHAR(20) NOT NULL DEFAULT 'requested',
         note TEXT NULL,
         requested_at TIMESTAMP NOT NULL DEFAULT CURRENT_TIMESTAMP,
         reviewed_at TIMESTAMP NULL,
         reviewed_by_name VARCHAR(120) NULL,
         KEY idx_stc_scheme (scheme_id, status),
         KEY idx_stc_store (store_id)
       ) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4 COLLATE=utf8mb4_unicode_ci`);
    /* Sell More Earn More, Option 1: each store's category and target, month by month. */
    await pool.query(`CREATE TABLE IF NOT EXISTS scheme_store_months (
         scheme_id CHAR(36) NOT NULL,
         store_id VARCHAR(36) NOT NULL,
         month VARCHAR(7) NOT NULL,
         tier VARCHAR(40) NULL,
         target DECIMAL(12,2) NULL,
         updated_by CHAR(36) NULL,
         updated_at TIMESTAMP NOT NULL DEFAULT CURRENT_TIMESTAMP ON UPDATE CURRENT_TIMESTAMP,
         PRIMARY KEY (scheme_id, store_id, month)
       ) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4 COLLATE=utf8mb4_unicode_ci`);
    const [sfsOffer]: any = await pool.query("SHOW COLUMNS FROM scheme_free_sets LIKE 'offer'");
    if (!sfsOffer.length) await pool.query("ALTER TABLE scheme_free_sets ADD COLUMN offer VARCHAR(10) NOT NULL DEFAULT 'offer1', ADD COLUMN used JSON NULL");
    /* Buy More Get More (8 Dec): one request can give several free sets of either offer, or both. A request before this gave one of its offer. */
    const [sfsQty]: any = await pool.query("SHOW COLUMNS FROM scheme_free_sets LIKE 'offer1_qty'");
    if (!sfsQty.length) {
      await pool.query("ALTER TABLE scheme_free_sets ADD COLUMN offer1_qty INT NOT NULL DEFAULT 0 AFTER offer, ADD COLUMN offer2_qty INT NOT NULL DEFAULT 0 AFTER offer1_qty");
      await pool.query("UPDATE scheme_free_sets SET offer1_qty = IF(offer = 'offer2', 0, 1), offer2_qty = IF(offer = 'offer2', 1, 0)");
    }
    /* Seven admin screens now have their own Admin Access switch; each admin keeps the access they had through the screen it shared. */
    {
      const [permRows]: any = await pool.query('SELECT admin_id, permissions FROM admin_permissions WHERE is_super_admin = 0');
      for (const row of permRows) {
        let current: any = row.permissions;
        try { if (typeof current === 'string') current = JSON.parse(current); } catch { continue; }
        if (!current || typeof current !== 'object') continue;
        const { perms, changed } = withScreenPermissions(current);
        if (changed) await pool.query('UPDATE admin_permissions SET permissions = ? WHERE admin_id = ?', [JSON.stringify(perms), row.admin_id]);
      }
    }
    /* Who sent an invoice when a distributor added it for one of its stores. */
    const [sbiBy]: any = await pool.query("SHOW COLUMNS FROM scheme_buy_invoices LIKE 'added_by_distributor_id'");
    if (!sbiBy.length) await pool.query('ALTER TABLE scheme_buy_invoices ADD COLUMN added_by_distributor_id CHAR(36) NULL');
    /* Who at head office added an invoice for a store, when the admin did. */
    const [sbiAdmin]: any = await pool.query("SHOW COLUMNS FROM scheme_buy_invoices LIKE 'added_by_admin_id'");
    if (!sbiAdmin.length) await pool.query('ALTER TABLE scheme_buy_invoices ADD COLUMN added_by_admin_id CHAR(36) NULL, ADD COLUMN added_by_admin_name VARCHAR(120) NULL');
    /* Which scheme an invoice counts in: Buy More Get More (NULL / 'buy_more'), or the Thailand
       scheme of 24 Nov 2026 once the admin moves it there (services/thailandScheme.ts). */
    const [sbiTrack]: any = await pool.query("SHOW COLUMNS FROM scheme_buy_invoices LIKE 'track'");
    if (!sbiTrack.length) await pool.query('ALTER TABLE scheme_buy_invoices ADD COLUMN track VARCHAR(20) NULL, ADD COLUMN track_note TEXT NULL, ADD COLUMN track_by_name VARCHAR(120) NULL, ADD COLUMN track_at TIMESTAMP NULL');
    /* What head office counts on a Thailand invoice: Sportz series and any other series sets (9 Dec 2026). */
    const [sbiThai]: any = await pool.query("SHOW COLUMNS FROM scheme_buy_invoices LIKE 'thailand_sets'");
    if (!sbiThai.length) await pool.query('ALTER TABLE scheme_buy_invoices ADD COLUMN thailand_sets JSON NULL, ADD COLUMN thailand_sets_by VARCHAR(120) NULL, ADD COLUMN thailand_sets_at TIMESTAMP NULL');
    /* Which of a distributor's stores the admin shows it in Buy More Get More, and whether it may add invoices. */
    await pool.query(`CREATE TABLE IF NOT EXISTS scheme_distributor_stores (scheme_id CHAR(36) NOT NULL, distributor_id CHAR(36) NOT NULL, store_id VARCHAR(36) NOT NULL, PRIMARY KEY (scheme_id, distributor_id, store_id)) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4 COLLATE=utf8mb4_unicode_ci`);
    await pool.query(`CREATE TABLE IF NOT EXISTS scheme_distributor_access (scheme_id CHAR(36) NOT NULL, distributor_id CHAR(36) NOT NULL, can_add TINYINT(1) NOT NULL DEFAULT 1, PRIMARY KEY (scheme_id, distributor_id)) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4 COLLATE=utf8mb4_unicode_ci`);
    /* A request to rate the store, one per warranty; the customer's tap on the template turns it into a rating. */
    await pool.query(`CREATE TABLE IF NOT EXISTS store_rating_requests (id CHAR(36) NOT NULL PRIMARY KEY, warranty_uid VARCHAR(64) NOT NULL, store_id VARCHAR(36) NOT NULL, customer_name VARCHAR(120) NULL, customer_phone VARCHAR(20) NULL, product VARCHAR(60) NULL, status VARCHAR(12) NOT NULL DEFAULT 'sending', error VARCHAR(250) NULL, created_at TIMESTAMP NOT NULL DEFAULT CURRENT_TIMESTAMP, sent_at TIMESTAMP NULL, rated_at TIMESTAMP NULL, UNIQUE KEY uq_srr_warranty (warranty_uid), KEY idx_srr_status (status, created_at)) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4 COLLATE=utf8mb4_unicode_ci`);
    /* The average is kept to four decimals; it was two, which rounded twice on its way to the screen. */
    const [srsCol]: any = await pool.query("SHOW COLUMNS FROM store_rating_summary LIKE 'avg_rating'");
    if (srsCol.length && /decimal\(3,2\)/i.test(String(srsCol[0].Type))) await pool.query('ALTER TABLE store_rating_summary MODIFY avg_rating DECIMAL(6,4) NOT NULL DEFAULT 0');
    /* One row per rating a customer gave their store; a warranty is rated once. */
    await pool.query(`CREATE TABLE IF NOT EXISTS store_ratings (id CHAR(36) NOT NULL PRIMARY KEY, store_id VARCHAR(36) NOT NULL, warranty_uid VARCHAR(64) NULL, customer_name VARCHAR(120) NULL, customer_phone VARCHAR(20) NULL, stars TINYINT NOT NULL, product VARCHAR(60) NULL, created_at TIMESTAMP NOT NULL DEFAULT CURRENT_TIMESTAMP, UNIQUE KEY uq_sr_warranty (warranty_uid), KEY idx_sr_store (store_id, created_at), KEY idx_sr_day (created_at)) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4 COLLATE=utf8mb4_unicode_ci`);
    /* Each store's average rating and how many ratings stand behind it (shown from a minimum count). */
    await pool.query(`CREATE TABLE IF NOT EXISTS store_rating_summary (store_id VARCHAR(36) NOT NULL PRIMARY KEY, avg_rating DECIMAL(3,2) NOT NULL DEFAULT 0, rating_count INT NOT NULL DEFAULT 0, updated_at TIMESTAMP NOT NULL DEFAULT CURRENT_TIMESTAMP ON UPDATE CURRENT_TIMESTAMP) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4 COLLATE=utf8mb4_unicode_ci`);
    /* Whether this distributor supplies the store's seat covers, accessories and mats (SAM). Buy More invoices come only from those; EV and care distributors stay mapped. */
    const [fdSam]: any = await pool.query("SHOW COLUMNS FROM franchise_distributors LIKE 'supplies_sam'");
    if (!fdSam.length) await pool.query('ALTER TABLE franchise_distributors ADD COLUMN supplies_sam TINYINT(1) NOT NULL DEFAULT 1');
    /* 16 Dec 2026: the other warranty lines a distributor supplies a store (EV / PPF, …), ticked by head office in Network. Not ticked = that distributor sees none of it. */
    await pool.query(`CREATE TABLE IF NOT EXISTS franchise_distributor_lines (franchise_user_id VARCHAR(36) NOT NULL, distributor_id VARCHAR(36) NOT NULL, line VARCHAR(64) NOT NULL, created_by VARCHAR(36) NULL, created_at TIMESTAMP NOT NULL DEFAULT CURRENT_TIMESTAMP, PRIMARY KEY (franchise_user_id, distributor_id, line), KEY idx_fdl_distributor (distributor_id)) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4 COLLATE=utf8mb4_unicode_ci`);
    /* Depot level (16 Dec 2026): depots, each distributor's depot, depot logins and their task marks. */
    await ensureDepotTables(pool);
    const [srrMonth]: any = await pool.query("SHOW COLUMNS FROM scheme_reward_requests LIKE 'month'");
    if (!srrMonth.length) {
      await pool.query("ALTER TABLE scheme_reward_requests ADD COLUMN month VARCHAR(7) NULL, ADD COLUMN source VARCHAR(10) NOT NULL DEFAULT 'store'");
      await pool.query("UPDATE scheme_reward_requests SET month = DATE_FORMAT(requested_at, '%Y-%m') WHERE month IS NULL");
      await pool.query('ALTER TABLE scheme_reward_requests ADD UNIQUE KEY uq_srr_month (scheme_id, store_id, month)');
    }
    // Option 1 can earn one FOC set at each private reward slab (+6 points).
    const [srrSlab]: any = await pool.query("SHOW COLUMNS FROM scheme_reward_requests LIKE 'slab_no'");
    if (!srrSlab.length) await pool.query("ALTER TABLE scheme_reward_requests ADD COLUMN slab_no INT NOT NULL DEFAULT 1 AFTER month");
    const [srrSlabIndex]: any = await pool.query("SHOW INDEX FROM scheme_reward_requests WHERE Key_name = 'uq_srr_slab'");
    if (!srrSlabIndex.length) {
      try { await pool.query('ALTER TABLE scheme_reward_requests DROP INDEX uq_srr_month'); } catch { /* older databases may not have the legacy key */ }
      await pool.query('ALTER TABLE scheme_reward_requests ADD UNIQUE KEY uq_srr_slab (scheme_id, store_id, month, slab_no)');
    }
    /* How many free sets each Option 1 reward is for (the table by points); older rows are 1. */
    const [srrSets]: any = await pool.query("SHOW COLUMNS FROM scheme_reward_requests LIKE 'sets'");
    if (!srrSets.length) await pool.query('ALTER TABLE scheme_reward_requests ADD COLUMN sets INT NULL');
    await pool.query(`CREATE TABLE IF NOT EXISTS scheme_reminders (
         scheme_id CHAR(36) NOT NULL,
         window_start VARCHAR(16) NOT NULL,
         sent_at TIMESTAMP NOT NULL DEFAULT CURRENT_TIMESTAMP,
         stores INT NOT NULL DEFAULT 0,
         PRIMARY KEY (scheme_id, window_start)
       ) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4 COLLATE=utf8mb4_unicode_ci`);
    const [linesCol]: any = await pool.query("SHOW COLUMNS FROM scheme_entries LIKE 'lines'");
    if (linesCol.length === 0) await pool.query('ALTER TABLE scheme_entries ADD COLUMN `lines` JSON NULL AFTER score');
    // 16 Dec 2026: a distributor can add a store's invoice (Plan Karo Save Karo); who added it.
    await addColumn('scheme_entries', 'added_by_distributor_id', 'added_by_distributor_id VARCHAR(36) NULL');

    // POSM requests as item lines (posmCatalog), with dispatch and delivery
    // details; the item lists the stores pick from, edited by the admin.
    await addColumn('posm_requests', 'items', 'items JSON NULL');
    await addColumn('posm_requests', 'dispatch', 'dispatch JSON NULL');
    await addColumn('posm_requests', 'delivery', 'delivery JSON NULL');
    await addColumn('posm_requests', 'history', 'history JSON NULL');
    /* Old (pre-portal) warranties: the store each belongs to, set from the placement decisions; store_name stays as written. */
    await addColumn('old_warranties_seatcovers', 'store_id', 'store_id VARCHAR(36) NULL');
    await addColumn('old_warranties_seatcovers', 'store_linked_at', 'store_linked_at TIMESTAMP NULL');
    {
        const [ix]: any = await pool.query("SHOW INDEX FROM old_warranties_seatcovers WHERE Key_name = 'idx_ow_store'");
        if (!ix.length) await pool.query('ALTER TABLE old_warranties_seatcovers ADD INDEX idx_ow_store (store_id, purchase_date)');
    }
    /* Each old store name (name + email as written in the old portal) and where its warranties went. */
    await pool.query(`CREATE TABLE IF NOT EXISTS old_warranty_groups (
        id VARCHAR(16) PRIMARY KEY,
        store_name VARCHAR(255) NULL,
        store_email VARCHAR(255) NULL,
        rows_count INT NOT NULL DEFAULT 0,
        period_first CHAR(7) NULL,
        period_last CHAR(7) NULL,
        state ENUM('placed','no_store','open') NOT NULL DEFAULT 'open',
        store_id VARCHAR(36) NULL,
        grade VARCHAR(16) NULL,
        candidates JSON NULL,
        note TEXT NULL,
        decided_by VARCHAR(120) NULL,
        decided_at TIMESTAMP NULL,
        KEY idx_owg_state (state),
        KEY idx_owg_store (store_id)
    ) DEFAULT CHARSET=utf8mb4 COLLATE=utf8mb4_unicode_ci`);
    /* Same collation as vendor_details, so store ids compare (an early copy was made with the server default). */
    {
        const [[c]]: any = await pool.query("SELECT COLLATION_NAME AS c FROM information_schema.COLUMNS WHERE TABLE_SCHEMA = DATABASE() AND TABLE_NAME = 'old_warranty_groups' AND COLUMN_NAME = 'store_id'");
        if (c && c.c !== 'utf8mb4_unicode_ci') await pool.query('ALTER TABLE old_warranty_groups CONVERT TO CHARACTER SET utf8mb4 COLLATE utf8mb4_unicode_ci');
    }
    /*
     * Autocruze's old portal too (30 Nov): each old warranty carries its brand
     * (the first import, Autoform's, is AF) and, for Autocruze, the old store
     * name it was grouped under (its export has no store email, so spellings
     * of one name are grouped by a tidied name instead).
     */
    await addColumn('old_warranties_seatcovers', 'brand', "brand VARCHAR(4) NOT NULL DEFAULT 'AF'");
    await addColumn('old_warranties_seatcovers', 'group_id', 'group_id VARCHAR(16) NULL');
    await addColumn('old_warranty_groups', 'brand', "brand VARCHAR(4) NOT NULL DEFAULT 'AF'");
    for (const [name, cols] of [['idx_ow_group', 'group_id'], ['idx_ow_brand', 'brand, store_id']] as const) {
        const [ix]: any = await pool.query(`SHOW INDEX FROM old_warranties_seatcovers WHERE Key_name = '${name}'`);
        if (!ix.length) await pool.query(`ALTER TABLE old_warranties_seatcovers ADD INDEX ${name} (${cols})`);
    }
    {
        const [ix]: any = await pool.query("SHOW INDEX FROM old_warranty_groups WHERE Key_name = 'idx_owg_brand'");
        if (!ix.length) await pool.query('ALTER TABLE old_warranty_groups ADD INDEX idx_owg_brand (brand, state)');
    }
    /* Urgent: the ASM or head office marks a request so the plant makes it first. */
    /* A distributor can raise POSM for its stores (27 Nov): the raiser and message roles take 'distributor'. */
    for (const [table, col] of [['posm_requests', 'created_by_role'], ['posm_messages', 'sender_role']] as const) {
        const [[c]]: any = await pool.query(`SHOW COLUMNS FROM ${table} LIKE '${col}'`);
        if (c && !String(c.Type).includes("'distributor'")) {
            const values = String(c.Type).replace(/^enum\(|\)$/g, '');
            await pool.query(`ALTER TABLE ${table} MODIFY ${col} ENUM(${values},'distributor') ${c.Null === 'NO' ? 'NOT NULL' : 'NULL'}${c.Default != null ? ` DEFAULT '${c.Default}'` : ''}`);
        }
    }
    await addColumn('posm_requests', 'urgent', 'urgent TINYINT(1) NOT NULL DEFAULT 0');
    await addColumn('posm_requests', 'urgent_by', 'urgent_by VARCHAR(120) NULL');
    await addColumn('posm_requests', 'urgent_at', 'urgent_at TIMESTAMP NULL');
    /* Urgent on a dispatch line itself (30 Nov): head office or the store's ASM, on any plant or Noida line. */
    await addColumn('posm_dispatch_history', 'urgent', 'urgent TINYINT(1) NOT NULL DEFAULT 0');
    await addColumn('posm_dispatch_history', 'urgent_by', 'urgent_by VARCHAR(120) NULL');
    await addColumn('posm_dispatch_history', 'urgent_at', 'urgent_at TIMESTAMP NULL');
    await pool.query(`CREATE TABLE IF NOT EXISTS posm_settings (
         id TINYINT NOT NULL PRIMARY KEY,
         catalog JSON NOT NULL,
         updated_by CHAR(36) NULL,
         updated_at TIMESTAMP NOT NULL DEFAULT CURRENT_TIMESTAMP ON UPDATE CURRENT_TIMESTAMP
       ) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4 COLLATE=utf8mb4_unicode_ci`);

    /* POSM already sent to each store (Noida office and plant depots), one row per item line. */
    await pool.query(`CREATE TABLE IF NOT EXISTS posm_dispatch_history (
         id CHAR(36) NOT NULL PRIMARY KEY,
         source VARCHAR(40) NOT NULL,
         store_id VARCHAR(36) NULL,
         store_code VARCHAR(30) NULL,
         sheet_store_name VARCHAR(200) NULL,
         city VARCHAR(100) NULL, state VARCHAR(100) NULL, distributor VARCHAR(150) NULL, asm VARCHAR(120) NULL,
         item VARCHAR(60) NOT NULL,
         design VARCHAR(100) NULL, major_colour VARCHAR(50) NULL, minor_colour VARCHAR(50) NULL, brand VARCHAR(30) NULL, store_kind VARCHAR(20) NULL,
         qty INT NOT NULL,
         status VARCHAR(30) NOT NULL,
         request_date DATE NULL, dispatch_date DATE NULL, delivery_date DATE NULL, expected_dispatch DATE NULL, status_changed_on DATE NULL,
         courier VARCHAR(80) NULL, docket_no VARCHAR(80) NULL, dispatched_by VARCHAR(80) NULL,
         reason TEXT NULL, remarks TEXT NULL, address TEXT NULL, match_note VARCHAR(250) NULL,
         flags JSON NULL,
         import_batch VARCHAR(40) NULL, sheet_row INT NULL,
         updated_by CHAR(36) NULL,
         created_at TIMESTAMP NOT NULL DEFAULT CURRENT_TIMESTAMP,
         updated_at TIMESTAMP NOT NULL DEFAULT CURRENT_TIMESTAMP ON UPDATE CURRENT_TIMESTAMP,
         deleted_at TIMESTAMP NULL,
         KEY idx_pdh_store (store_id, deleted_at),
         KEY idx_pdh_code (store_code),
         KEY idx_pdh_batch (import_batch)
       ) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4 COLLATE=utf8mb4_unicode_ci`);
    /* Each store's POSM type (old/new) and its FRP and Sample Jacket limits; no row = old (assumed), 2 and 20. */
    await pool.query(`CREATE TABLE IF NOT EXISTS posm_store_settings (
         store_id VARCHAR(36) NOT NULL PRIMARY KEY,
         store_type VARCHAR(10) NOT NULL DEFAULT 'old',
         type_assumed TINYINT(1) NOT NULL DEFAULT 1,
         frp_limit INT NOT NULL DEFAULT 2,
         jacket_limit INT NOT NULL DEFAULT 20,
         updated_by CHAR(36) NULL,
         updated_at TIMESTAMP NOT NULL DEFAULT CURRENT_TIMESTAMP ON UPDATE CURRENT_TIMESTAMP
       ) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4 COLLATE=utf8mb4_unicode_ci`);
    /* Limit raiser (Dec 2026): one store's higher limit on one POSM item, with a reason (services/posmLimitRaise.ts). */
    await pool.query(`CREATE TABLE IF NOT EXISTS posm_limit_raises (
         store_id VARCHAR(36) NOT NULL,
         item_id VARCHAR(64) NOT NULL,
         max_request INT NULL,
         max_month INT NULL,
         max_year INT NULL,
         ends_on DATE NULL,
         reason TEXT NOT NULL,
         created_by CHAR(36) NULL,
         created_by_name VARCHAR(255) NULL,
         updated_by CHAR(36) NULL,
         updated_by_name VARCHAR(255) NULL,
         created_at TIMESTAMP NOT NULL DEFAULT CURRENT_TIMESTAMP,
         updated_at TIMESTAMP NOT NULL DEFAULT CURRENT_TIMESTAMP ON UPDATE CURRENT_TIMESTAMP,
         PRIMARY KEY (store_id, item_id),
         KEY idx_plr_item (item_id)
       ) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4 COLLATE=utf8mb4_unicode_ci`);

    /* A dispatch line made from a POSM request item, and where the store asked it sent (FRP / Sample jacket). */
    await addColumn('posm_dispatch_history', 'request_id', 'request_id INT NULL');
    await addColumn('posm_dispatch_history', 'request_line', 'request_line INT NULL');
    await addColumn('posm_dispatch_history', 'dispatch_to', 'dispatch_to VARCHAR(60) NULL');
    try { await pool.query('ALTER TABLE posm_dispatch_history ADD UNIQUE KEY uq_pdh_request_line (request_id, request_line)'); } catch { /* already there */ }
    /* Two-way sync with the plant / Noida sheets: the values last agreed with the sheet, and the Noida row (one dispatch) a line belongs to. */
    await addColumn('posm_dispatch_history', 'sheet_snapshot', 'sheet_snapshot JSON NULL');
    await addColumn('posm_dispatch_history', 'sheet_synced_at', 'sheet_synced_at TIMESTAMP NULL');
    await addColumn('posm_dispatch_history', 'dispatch_group', 'dispatch_group VARCHAR(64) NULL');
    await pool.query(`CREATE TABLE IF NOT EXISTS posm_sheet_sync_runs (id INT AUTO_INCREMENT PRIMARY KEY, started_at TIMESTAMP NOT NULL DEFAULT CURRENT_TIMESTAMP, finished_at TIMESTAMP NULL, ok TINYINT(1) NULL, report JSON NULL, error TEXT NULL) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4 COLLATE=utf8mb4_unicode_ci`);
    /* "In production" is called WIP now. */
    await pool.query("UPDATE posm_dispatch_history SET status = 'WIP' WHERE status = 'In production'");

    // Lead Management's lists the admin keeps (review outcomes, channels), and
    // the two outcome columns as text, so an outcome the admin adds can be stored.
    await pool.query(`CREATE TABLE IF NOT EXISTS lead_options (
         id TINYINT NOT NULL PRIMARY KEY,
         options JSON NOT NULL,
         updated_by CHAR(36) NULL,
         updated_at TIMESTAMP NOT NULL DEFAULT CURRENT_TIMESTAMP ON UPDATE CURRENT_TIMESTAMP
       ) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4 COLLATE=utf8mb4_unicode_ci`);
    for (const col of ['review_status', 'lead_status']) {
      const [c]: any = await pool.query(`SHOW COLUMNS FROM leads LIKE '${col}'`);
      if (c[0] && String(c[0].Type).startsWith('enum(')) {
        await pool.query(`ALTER TABLE leads MODIFY ${col} VARCHAR(40) NULL DEFAULT NULL`);
        console.log(`✅ Migration: leads.${col} is now text (outcomes are admin-managed).`);
      }
    }

    // Review & Feedback: the admin's form, and each store's answers (one a month).
    // A distributor's answers are here too, with its distributor id in store_id.
    await pool.query(`CREATE TABLE IF NOT EXISTS feedback_settings (
         id TINYINT NOT NULL PRIMARY KEY,
         settings JSON NOT NULL,
         updated_by CHAR(36) NULL,
         updated_at TIMESTAMP NOT NULL DEFAULT CURRENT_TIMESTAMP ON UPDATE CURRENT_TIMESTAMP
       ) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4 COLLATE=utf8mb4_unicode_ci`);
    await pool.query(`CREATE TABLE IF NOT EXISTS feedback_responses (
         id CHAR(36) NOT NULL PRIMARY KEY,
         store_id CHAR(36) NOT NULL,
         month CHAR(7) NOT NULL,
         answers JSON NOT NULL,
         submitted_by CHAR(36) NULL,
         submitted_at TIMESTAMP NOT NULL DEFAULT CURRENT_TIMESTAMP,
         UNIQUE KEY uq_feedback_store_month (store_id, month),
         KEY idx_feedback_month (month)
       ) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4 COLLATE=utf8mb4_unicode_ci`);

    // Reusable franchise forms: each form has its own questions, banner,
    // audience and one response per franchise.
    await pool.query(`CREATE TABLE IF NOT EXISTS franchise_forms (
         id CHAR(36) NOT NULL PRIMARY KEY,
         settings JSON NOT NULL,
         updated_by CHAR(36) NULL,
         created_at TIMESTAMP NOT NULL DEFAULT CURRENT_TIMESTAMP,
         updated_at TIMESTAMP NOT NULL DEFAULT CURRENT_TIMESTAMP ON UPDATE CURRENT_TIMESTAMP,
         deleted_at TIMESTAMP NULL,
         KEY idx_franchise_forms_deleted (deleted_at)
       ) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4 COLLATE=utf8mb4_unicode_ci`);
    await pool.query(`CREATE TABLE IF NOT EXISTS franchise_form_responses (
         id CHAR(36) NOT NULL PRIMARY KEY,
         form_id CHAR(36) NOT NULL,
         store_id CHAR(36) NOT NULL,
         answers JSON NOT NULL,
         submitted_by CHAR(36) NULL,
         submitted_at TIMESTAMP NOT NULL DEFAULT CURRENT_TIMESTAMP,
         UNIQUE KEY uq_franchise_form_store (form_id, store_id),
         KEY idx_franchise_form_responses_form (form_id)
       ) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4 COLLATE=utf8mb4_unicode_ci`);

    // Warranty and alteration claims (claimFlow): raised by the customer or the
    // store, inspected by the store, decided and sent by head office.
    /* The production sheets claims are read from (Claims › Sheet sync). */
    await pool.query(`CREATE TABLE IF NOT EXISTS claim_sheet_sources (
         id CHAR(36) NOT NULL PRIMARY KEY,
         name VARCHAR(120) NOT NULL,
         url VARCHAR(500) NOT NULL,
         tab VARCHAR(120) NOT NULL DEFAULT 'ALTERATION',
         active TINYINT(1) NOT NULL DEFAULT 1,
         last_sync_at DATETIME NULL,
         last_result JSON NULL,
         created_at TIMESTAMP NOT NULL DEFAULT CURRENT_TIMESTAMP
       ) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4 COLLATE=utf8mb4_unicode_ci`);
    /* Franchise enquiries from the website (1 Dec 2026): kept by website id; the portal's own work beside. */
    await pool.query(`CREATE TABLE IF NOT EXISTS franchise_enquiries (
         id INT NOT NULL AUTO_INCREMENT PRIMARY KEY,
         enquiry_no VARCHAR(20) NULL,
         source VARCHAR(20) NOT NULL DEFAULT 'website',
         ext_id INT NULL,
         name VARCHAR(160) NULL, mobile VARCHAR(20) NULL, email VARCHAR(190) NULL,
         pincode VARCHAR(6) NULL, location VARCHAR(255) NULL,
         store_name VARCHAR(190) NULL, store_area VARCHAR(60) NULL, category VARCHAR(20) NULL,
         site_status VARCHAR(30) NULL, received_at DATETIME NULL, site_updated_at DATETIME NULL,
         asm_id CHAR(36) NULL, asm_by VARCHAR(12) NULL, admin_only TINYINT(1) NOT NULL DEFAULT 0,
         status VARCHAR(20) NOT NULL DEFAULT 'new',
         application JSON NULL, assessment JSON NULL,
         filled_by VARCHAR(12) NULL, filled_by_name VARCHAR(160) NULL, filled_at DATETIME NULL,
         form_token CHAR(36) NULL, form_sent_at DATETIME NULL, form_sent_by VARCHAR(160) NULL,
         history JSON NULL,
         created_at TIMESTAMP NOT NULL DEFAULT CURRENT_TIMESTAMP,
         updated_at TIMESTAMP NOT NULL DEFAULT CURRENT_TIMESTAMP ON UPDATE CURRENT_TIMESTAMP,
         UNIQUE KEY uq_fe_source (source, ext_id),
         UNIQUE KEY uq_fe_no (enquiry_no),
         UNIQUE KEY uq_fe_token (form_token),
         KEY idx_fe_asm (asm_id, admin_only),
         KEY idx_fe_received (received_at)
       ) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4 COLLATE=utf8mb4_unicode_ci`);
    /* asms.id has its own collation: asm_id must match it, or the join fails ("Illegal mix of collations"). */
    {
        const [cols]: any = await pool.query(
            `SELECT TABLE_NAME AS t, COLLATION_NAME AS c FROM information_schema.COLUMNS
              WHERE TABLE_SCHEMA = DATABASE() AND ((TABLE_NAME = 'asms' AND COLUMN_NAME = 'id') OR (TABLE_NAME = 'franchise_enquiries' AND COLUMN_NAME = 'asm_id'))`);
        const asmsC = cols.find((x: any) => x.t === 'asms')?.c, mine = cols.find((x: any) => x.t === 'franchise_enquiries')?.c;
        if (asmsC && mine && asmsC !== mine && /^[a-z0-9_]+$/.test(asmsC)) {
            await pool.query(`ALTER TABLE franchise_enquiries MODIFY asm_id CHAR(36) CHARACTER SET utf8mb4 COLLATE ${asmsC} NULL`);
        }
    }
    await pool.query(`CREATE TABLE IF NOT EXISTS franchise_enquiry_sync (
         feed VARCHAR(20) NOT NULL PRIMARY KEY,
         enabled TINYINT(1) NOT NULL DEFAULT 0,
         since VARCHAR(40) NULL,
         last_run_at DATETIME NULL,
         last_result JSON NULL
       ) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4 COLLATE=utf8mb4_unicode_ci`);
    /* The website asks the state and city now; and who the form message names where a state has no ASM (14 Dec 2026). */
    for (const [table, col, type] of [
        ['franchise_enquiries', 'state', 'VARCHAR(60) NULL AFTER email'], ['franchise_enquiries', 'city', 'VARCHAR(120) NULL AFTER state'],
        ['franchise_enquiry_sync', 'contact_name', 'VARCHAR(80) NULL'], ['franchise_enquiry_sync', 'contact_phone', 'VARCHAR(15) NULL'],
    ]) {
        const [c]: any = await pool.query(`SHOW COLUMNS FROM ${table} LIKE '${col}'`);
        if (!c.length) await pool.query(`ALTER TABLE ${table} ADD COLUMN ${col} ${type}`);
    }
    await pool.query(`CREATE TABLE IF NOT EXISTS warranty_claims (
         id INT NOT NULL AUTO_INCREMENT PRIMARY KEY,
         claim_no VARCHAR(20) NULL,
         kind VARCHAR(12) NOT NULL DEFAULT 'warranty',
         warranty_uid VARCHAR(255) NOT NULL,
         warranty_id INT NULL,
         customer_user_id CHAR(36) NULL,
         store_id CHAR(36) NULL,
         raised_by_role VARCHAR(12) NOT NULL,
         raised_by CHAR(36) NULL,
         raised_via VARCHAR(12) NOT NULL DEFAULT 'web',
         problem VARCHAR(40) NOT NULL,
         description TEXT NULL,
         media JSON NULL,
         snapshot JSON NULL,
         status VARCHAR(16) NOT NULL DEFAULT 'verify',
         vehicle JSON NULL,
         verification JSON NULL,
         hold_info JSON NULL,
         decision JSON NULL,
         consent JSON NULL,
         plan_info JSON NULL,
         dispatch JSON NULL,
         fitted JSON NULL,
         old_part JSON NULL,
         trail JSON NULL,
         history JSON NULL,
         created_at TIMESTAMP NOT NULL DEFAULT CURRENT_TIMESTAMP,
         updated_at TIMESTAMP NOT NULL DEFAULT CURRENT_TIMESTAMP ON UPDATE CURRENT_TIMESTAMP,
         UNIQUE KEY uq_claim_no (claim_no),
         KEY idx_claim_warranty (warranty_uid),
         KEY idx_claim_customer (customer_user_id),
         KEY idx_claim_store (store_id, status),
         KEY idx_claim_status (status)
       ) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4 COLLATE=utf8mb4_unicode_ci`);
    // The plant's flow (24 Oct): store verifies, plant holds/decides, the
    // customer agrees to a charge, the plant plans (EDD) and dispatches.
    // A change asked for after approval, waiting for the plant (27 Oct).
    for (const col of ['vehicle', 'verification', 'hold_info', 'consent', 'plan_info', 'fitted', 'change_request']) {
      await addColumn('warranty_claims', col, `${col} JSON NULL`);
    }
    // What the store asked for (warranty / chargeable / not registered), the bill
    // photo every request carries, and the customer's agreement to pay (7 Dec 2026).
    await addColumn('warranty_claims', 'request_type', "request_type VARCHAR(16) NOT NULL DEFAULT 'warranty'");
    for (const col of ['bill', 'charge_agreed']) await addColumn('warranty_claims', col, `${col} JSON NULL`);

    // Approvals (7 Dec 2026): admin actions that need sign-off wait here until approved.
    await ensureApprovalTables(pool);
    await ensureCustomerMobileLimitTable();
    console.log('Migration: customer_mobile_limits is ready.');
  } catch (error: any) {
    console.error('❌ Migration Error:', error.message);
    throw error;
  }
}

// Wait for the database to become reachable before running startup migrations.
// On a VPS reboot / MySQL restart / transient network blip, the DB can be briefly
// unavailable exactly when the process boots. Without this, runMigrations() threw
// at the top level and the whole process exited — pm2 reported "online" while
// nothing listened on the port, producing a 502 until a manual restart.
async function waitForDatabase(maxAttempts = 30, delayMs = 2000): Promise<boolean> {
  for (let attempt = 1; attempt <= maxAttempts; attempt++) {
    if (await pingDatabase()) {
      if (attempt > 1) console.log(`✅ Database reachable after ${attempt} attempt(s).`);
      return true;
    }
    console.warn(`⏳ Database not reachable yet (attempt ${attempt}/${maxAttempts}); retrying in ${delayMs}ms...`);
    await new Promise(res => setTimeout(res, delayMs));
  }
  return false;
}

// Start background services. Boot is resilient: if the DB can't be reached or a
// migration fails, we log it and still start the HTTP server so the API serves
// traffic (and recovers) instead of the process crashing and 502-ing.
const dbReady = await waitForDatabase();
if (dbReady) {
  try {
    await runMigrations();
  } catch (err: any) {
    console.error('⚠️ Startup migrations failed — continuing to start the server anyway:', err?.message);
  }
} else {
  console.error('⚠️ Database not reachable after retries — starting server anyway; it will recover once the DB is back.');
}
// A local run against the live database must not email staff or repeat
// production's background work — DISABLE_SCHEDULERS=1 keeps it to serving requests.
if (process.env.DISABLE_SCHEDULERS === '1') {
  console.log('🕒 Schedulers disabled (DISABLE_SCHEDULERS=1)');
} else {
  AssignmentSchedulerService.start();
  WarrantyReminderScheduler.start();

  // Backstop for the analytics ledger. Events are written when a warranty is
  // registered; this closes any gap left by a failed write or a crash mid-request,
  // so the trend chart cannot silently drift again.
  startAnalyticsRepairSchedule();

  // The Instagram lead-ad sheet into Lead Management (off without LEAD_SHEET_URL).
  startLeadSheetSchedule();

  // Franchise enquiries from the website's feed, every 5 minutes (only with AUTOFORM_PORTAL_KEY and once the admin switches it on).
  startFranchiseSyncSchedule();

  // The plant's production sheets into Claims, every 10 minutes (the sheets the admin added).
  startClaimSheetSchedule();

  // POSM dispatch <-> the plant's and the Noida office's sheets, both ways, every 5 minutes (POSM_SHEET_SYNC=off stops it).
  if (process.env.POSM_SHEET_SYNC !== 'off') {
    const posmSheets = () => runPosmSheetSync().then(r => console.log('[POSM sheets]', r.tabs.map(t => `${t.tab.trim()}: ${t.toPortal} to portal, ${t.toSheet} to sheet, ${t.addedToSheet} rows added, ${t.newFromSheet} new from sheet${t.moved ? `, ${t.moved} moved from the other depot` : ''}${t.movedOut ? `, ${t.movedOut} removed (depot changed)` : ''}${t.conflicts ? `, ${t.conflicts} clashes` : ''}`).join(' | ')))
      .catch(err => console.error('[POSM sheets] sync failed:', err?.message));
    setTimeout(posmSheets, 60 * 1000).unref?.();
    setInterval(posmSheets, 5 * 60 * 1000).unref?.();
  }

  // The day before each scheme window opens, the stores it is for are reminded (in-app).
  const remind = () => runSchemeReminders().catch(err => console.error('[Schemes] reminders failed:', err?.message));
  setTimeout(remind, 90_000);
  setInterval(remind, 60 * 60 * 1000).unref?.();

  // A day after a warranty is approved, the customer is asked to rate their store (when switched on).
  const askRatings = () => runStoreRatingRequests().catch(err => console.error('[Ratings] requests failed:', err?.message));
  setTimeout(askRatings, 120_000);
  setInterval(askRatings, 10 * 60 * 1000).unref?.();
}

// Get current directory for ES modules
const __filename = fileURLToPath(import.meta.url);
const __dirname = dirname(__filename);

// Load .env from server directory
dotenv.config({ path: join(__dirname, '../.env') });

// SBP-004: Validate required secrets at startup — crash fast if missing
if (!process.env.JWT_SECRET) {
  console.error('FATAL: JWT_SECRET environment variable is not set. Server cannot start securely.');
  process.exit(1);
}

const app = express();
const httpServer = createServer(app);
const PORT = process.env.PORT || 3000;

// Initialize Socket.io
initSocket(httpServer);

// Enable trust proxy for rate limiting behind load balancers/proxies
app.set('trust proxy', 1);

// ===========================================
// SECURITY MIDDLEWARE (Applied First)
// ===========================================

// Security headers (Helmet.js)
app.use(securityHeaders);

// Cookie parser (SBP-006: for HttpOnly cookie auth)
app.use(cookieParser());

// Request ID tracking for debugging/tracing
app.use(requestIdMiddleware);

// Enhanced request logger (production-safe)
app.use(enhancedLogger);

// ===========================================
// CORS CONFIGURATION
// ===========================================

// Parse allowed origins from environment
const allowedOrigins = process.env.ALLOWED_ORIGINS
  ? process.env.ALLOWED_ORIGINS.split(',').map(origin => origin.trim())
  : [
    'http://localhost:5173',
    'http://localhost:3000',
    'http://localhost:8080',
    'http://localhost:8081',
    'http://127.0.0.1:8080',
    'https://warranty2.autoformindia.co.in'
  ];
allowedOrigins.push(...APP_ORIGINS.filter(o => !allowedOrigins.includes(o)));

app.use(cors({
  origin: (origin, callback) => {
    // Allow requests with no origin (mobile apps, Postman, etc.)
    if (!origin) return callback(null, true);

    if (allowedOrigins.includes(origin) || allowedOrigins.includes('*')) {
      callback(null, true);
    } else {
      // Log the blocked origin for debugging
      console.warn(`[CORS] Blocked request from origin: ${origin}`);
      callback(null, false);
    }
  },
  credentials: true,
  methods: ['GET', 'HEAD', 'OPTIONS', 'POST', 'PUT', 'PATCH', 'DELETE'],
  allowedHeaders: ['Origin', 'X-Requested-With', 'Content-Type', 'Accept', 'Authorization', 'X-Request-Id', 'X-Api-Key']
}));

// ===========================================
// COMPRESSION (Gzip/Brotli for smaller responses)
// ===========================================

app.use(compression());

// ===========================================
// BODY PARSERS
// ===========================================

app.use(express.json({
  limit: '10mb',
  // Webhook signatures are an HMAC over the exact bytes the provider sent.
  // Re-serializing req.body never reproduces them (key order, spacing, unicode
  // escapes), so the raw buffer is kept for the webhook routes only.
  verify: (req, _res, buf) => {
    if ((req as any).originalUrl?.startsWith('/api/webhooks')) {
      (req as any).rawBody = buf;
    }
  }
}));
app.use(express.urlencoded({ extended: true, limit: '10mb' }));

// ===========================================
// HEALTH CHECK (No rate limiting)
// ===========================================

app.get('/health', async (req, res) => {
  const includeDb = req.query.db === '1';
  const dbReachable = includeDb ? await pingDatabase() : undefined;

  res.json({
    status: 'ok',
    message: 'Warranty Portal API is running',
    timestamp: getISTTimestamp(),
    db: includeDb ? { reachable: dbReachable } : undefined,
    dbRetryStats: getDbRetryStats()
  });
});

// ===========================================
// API ROUTES WITH RATE LIMITING
// ===========================================

// Auth routes with strict rate limiting
app.use('/api/auth', authRateLimiter, authRoutes);

// Other API routes with general rate limiting
app.use('/api/vendor', generalApiLimiter, vendorRoutes);
app.use('/api/warranty', generalApiLimiter, warrantyRoutes);
app.use('/api/admin', generalApiLimiter, adminRoutes);
app.use('/api/admin/analytics', generalApiLimiter, analyticsRoutes);
app.use('/api/public', generalApiLimiter, publicRoutes);
app.use('/api/catalog', generalApiLimiter, catalogRoutes);
app.use('/api/grievance', generalApiLimiter, grievanceRoutes);
app.use('/api/assignment', generalApiLimiter, assignmentRoutes);
app.use('/api/notifications', generalApiLimiter, notificationRoutes);
app.use('/api/push', generalApiLimiter, pushRoutes);
app.use('/api/upload', generalApiLimiter, uploadRoutes);
app.use('/api/admin/old-warranties', generalApiLimiter, oldWarrantiesRoutes);
app.use('/api/settings', generalApiLimiter, settingsRoutes);
app.use('/api/posm', generalApiLimiter, posmRoutes);
app.use('/api/claims', generalApiLimiter, claimRoutes);
app.use('/api/approvals', generalApiLimiter, approvalRoutes);
app.use('/api/feedback', generalApiLimiter, feedbackRoutes);
app.use('/api/franchise-forms', generalApiLimiter, franchiseFormsRoutes);
app.use('/api/schemes', generalApiLimiter, schemeRoutes);
app.use('/api/uid', generalApiLimiter, uidRoutes);
app.use('/api/orders', generalApiLimiter, orderRoutes);

// Webhook routes (no rate limiting — Interakt needs reliable delivery)
app.use('/api/webhooks', webhookRoutes);
app.use('/api/asm', generalApiLimiter, asmRoutes);
app.use('/api/asm-portal', generalApiLimiter, asmPortalRoutes);
app.use('/api/depot', generalApiLimiter, depotRoutes);
app.use('/api/franchise-enquiries', generalApiLimiter, franchiseEnquiryRoutes);

// ===========================================
// ERROR HANDLING
// ===========================================

// 404 handler for undefined routes
app.use(notFoundHandler);

// Global error handler (must be last)
app.use(globalErrorHandler);

// ===========================================
// START SERVER
// ===========================================

if (process.env.VERCEL !== '1') {
  httpServer.listen(PORT, () => {
    console.log(`🚀 Server running on port ${PORT}`);
    console.log(`📡 Socket.io: Initialized`);
    console.log(`📧 Email service: ${process.env.EMAIL_SERVICE}`);
    console.log(`🗄️  Database: ${process.env.DB_NAME}`);
    console.log(`🌐 CORS origins: ${allowedOrigins.join(', ')}`);
    console.log(`🔒 Security: Helmet.js enabled`);
    console.log(`⏱️  Rate limiting: Enabled`);
  });
}

export default app;
