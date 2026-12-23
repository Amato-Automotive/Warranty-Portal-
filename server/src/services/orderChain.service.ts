import { v4 as uuidv4 } from 'uuid';
import { carKey, ChainRuleError, legacyStage, nextStep, stockLabel, wholeQty,
    type Action, type Holder, type Level, type LineKind, type Stage, type StockLabel } from './chainRules.js';

/**
 * Order chain, database side (23 Dec 2026).
 *
 * - Every order line carries its own stage and who holds it (columns on store_order_items).
 * - order_line_events is the line's history: every button pressed, by whom, when.
 * - stock_balances is one stock table for distributors, depots and the plant:
 *   what is on hand, the stock alert level, when it was last counted.
 * - stock_moves records every change to on-hand stock, with who and why.
 * - stock_holds works like a cinema seat: placing an order holds the stock, so
 *   two stores can't both take the last piece. Free stock = on hand − active holds.
 *   Holds don't expire for now (user, 23 Dec); expires_at is kept for later.
 * - order_change_requests: changes asked on a customised line, decided by the plant.
 * - plant_users: the people who sign in for the plant (role 'plant').
 *
 * Every function that changes something takes the caller's connection, so the
 * caller runs it inside one transaction.
 */

type Run = { query: (sql: string, params?: any[]) => Promise<any> };
const q = async (c: Run, sql: string, params: unknown[] = []) => { const [rows]: any = await c.query(sql, params); return rows; };

const TABLE = 'ENGINE=InnoDB DEFAULT CHARSET=utf8mb4 COLLATE=utf8mb4_unicode_ci';

async function hasColumn(pool: Run, table: string, col: string) {
    const r = await q(pool, 'SELECT 1 FROM information_schema.COLUMNS WHERE TABLE_SCHEMA = DATABASE() AND TABLE_NAME = ? AND COLUMN_NAME = ?', [table, col]);
    return r.length > 0;
}

export async function ensureOrderChainTables(pool: Run) {
    /* Each line's own place in the chain. A line without a stage is from before the chain: read from its order's status. */
    if (!(await hasColumn(pool, 'store_order_items', 'stage'))) {
        await pool.query(`ALTER TABLE store_order_items
            ADD COLUMN stage VARCHAR(20) NULL,
            ADD COLUMN holder_type VARCHAR(12) NULL,
            ADD COLUMN holder_id VARCHAR(36) NULL,
            ADD COLUMN line_kind VARCHAR(12) NULL,
            ADD COLUMN parent_line_id VARCHAR(36) NULL,
            ADD COLUMN bill_to_type VARCHAR(12) NULL,
            ADD COLUMN bill_to_id VARCHAR(36) NULL,
            ADD COLUMN ship_to_type VARCHAR(12) NULL,
            ADD COLUMN ship_to_id VARCHAR(36) NULL,
            ADD COLUMN line_docket VARCHAR(100) NULL,
            ADD COLUMN urgent TINYINT(1) NOT NULL DEFAULT 0,
            ADD COLUMN stage_at DATETIME NULL,
            ADD KEY idx_soi_holder (holder_type, holder_id, stage),
            ADD KEY idx_soi_parent (parent_line_id)`);
    }

    await pool.query(`CREATE TABLE IF NOT EXISTS order_line_events (
        id CHAR(36) NOT NULL PRIMARY KEY,
        line_id VARCHAR(36) NOT NULL,
        order_id VARCHAR(36) NOT NULL,
        action VARCHAR(30) NOT NULL,
        from_stage VARCHAR(20) NULL,
        to_stage VARCHAR(20) NULL,
        qty INT NULL,
        note VARCHAR(500) NULL,
        actor_level VARCHAR(12) NOT NULL,
        actor_id VARCHAR(36) NULL,
        actor_name VARCHAR(120) NULL,
        created_at TIMESTAMP NOT NULL DEFAULT CURRENT_TIMESTAMP,
        KEY idx_ole_line (line_id, created_at),
        KEY idx_ole_order (order_id, created_at)
      ) ${TABLE}`);

    await pool.query(`CREATE TABLE IF NOT EXISTS stock_balances (
        id CHAR(36) NOT NULL PRIMARY KEY,
        place_type VARCHAR(12) NOT NULL,
        place_id VARCHAR(36) NOT NULL,
        product_id VARCHAR(36) NOT NULL,
        variation_id VARCHAR(36) NULL,
        var_key VARCHAR(36) AS (IFNULL(variation_id, '')) STORED,
        car_key VARCHAR(200) NOT NULL DEFAULT '',
        car_label VARCHAR(160) NULL,
        on_hand INT NOT NULL DEFAULT 0,
        alert_level INT NULL,
        counted_at DATETIME NULL,
        created_at TIMESTAMP NOT NULL DEFAULT CURRENT_TIMESTAMP,
        updated_at TIMESTAMP NOT NULL DEFAULT CURRENT_TIMESTAMP ON UPDATE CURRENT_TIMESTAMP,
        UNIQUE KEY uq_stock_place_item (place_type, place_id, product_id, var_key, car_key),
        KEY idx_stock_product (product_id)
      ) ${TABLE}`);

    await pool.query(`CREATE TABLE IF NOT EXISTS stock_moves (
        id BIGINT NOT NULL AUTO_INCREMENT PRIMARY KEY,
        balance_id CHAR(36) NOT NULL,
        kind VARCHAR(20) NOT NULL,
        delta INT NOT NULL,
        on_hand_after INT NOT NULL,
        line_id VARCHAR(36) NULL,
        reason VARCHAR(300) NULL,
        actor_level VARCHAR(12) NULL,
        actor_id VARCHAR(36) NULL,
        actor_name VARCHAR(120) NULL,
        created_at TIMESTAMP NOT NULL DEFAULT CURRENT_TIMESTAMP,
        KEY idx_sm_balance (balance_id, created_at),
        KEY idx_sm_line (line_id)
      ) ${TABLE}`);

    await pool.query(`CREATE TABLE IF NOT EXISTS stock_holds (
        id CHAR(36) NOT NULL PRIMARY KEY,
        balance_id CHAR(36) NOT NULL,
        line_id VARCHAR(36) NOT NULL,
        qty INT NOT NULL,
        status VARCHAR(10) NOT NULL DEFAULT 'active',
        expires_at DATETIME NULL,
        created_at TIMESTAMP NOT NULL DEFAULT CURRENT_TIMESTAMP,
        closed_at DATETIME NULL,
        closed_reason VARCHAR(30) NULL,
        KEY idx_sh_balance (balance_id, status),
        KEY idx_sh_line (line_id, status)
      ) ${TABLE}`);

    await pool.query(`CREATE TABLE IF NOT EXISTS order_change_requests (
        id CHAR(36) NOT NULL PRIMARY KEY,
        line_id VARCHAR(36) NOT NULL,
        order_id VARCHAR(36) NOT NULL,
        field_key VARCHAR(60) NOT NULL,
        field_label VARCHAR(120) NULL,
        old_value TEXT NULL,
        new_value TEXT NULL,
        reason VARCHAR(500) NOT NULL,
        asked_level VARCHAR(12) NOT NULL,
        asked_id VARCHAR(36) NULL,
        asked_name VARCHAR(120) NULL,
        status VARCHAR(10) NOT NULL DEFAULT 'pending',
        decided_id VARCHAR(36) NULL,
        decided_name VARCHAR(120) NULL,
        decided_at DATETIME NULL,
        decision_note VARCHAR(500) NULL,
        created_at TIMESTAMP NOT NULL DEFAULT CURRENT_TIMESTAMP,
        KEY idx_ocr_line (line_id),
        KEY idx_ocr_status (status, created_at)
      ) ${TABLE}`);

    await pool.query(`CREATE TABLE IF NOT EXISTS plant_users (
        id CHAR(36) NOT NULL PRIMARY KEY,
        plant_id VARCHAR(20) NOT NULL DEFAULT 'main',
        profile_id CHAR(36) NOT NULL,
        name VARCHAR(80) NOT NULL,
        phone VARCHAR(15) NOT NULL,
        email VARCHAR(190) NOT NULL,
        is_active TINYINT(1) NOT NULL DEFAULT 1,
        created_at TIMESTAMP NOT NULL DEFAULT CURRENT_TIMESTAMP,
        UNIQUE KEY uq_plant_user_profile (profile_id),
        KEY idx_plant_user_plant (plant_id)
      ) ${TABLE}`);
    /* The plant signs in with its own role (added at the end of the list, so existing rows stay as they are). */
    const [[role]]: any = await pool.query("SHOW COLUMNS FROM user_roles LIKE 'role'");
    if (/^enum\(/i.test(role?.Type ?? '') && !role.Type.includes("'plant'")) {
        await pool.query(`ALTER TABLE user_roles MODIFY role ${role.Type.replace(/\)$/, ",'plant')")} ${role.Null === 'YES' ? 'NULL' : 'NOT NULL'}`);
    }
}

export class ChainError extends Error {}
export { ChainRuleError };

export interface Actor { level: Level; id?: string | null; name?: string | null }

/** Which stock a line or an entry is about. */
export interface StockKey {
    place_type: Holder;
    place_id: string;
    product_id: string;
    variation_id?: string | null;
    car?: { make?: string | null; model?: string | null; year_from?: number | null; year_to?: number | null } | null;
    car_label?: string | null;
}

export interface Balance { id: string; on_hand: number; alert_level: number | null; counted_at: Date | null; held: number; free: number }

/** Held = active holds that haven't run out (none run out for now). */
const ACTIVE_HOLD = "status = 'active' AND (expires_at IS NULL OR expires_at > NOW())";

/**
 * The stock row for a key; `create` makes an empty one if there is none,
 * `lock` locks it (FOR UPDATE) so holds and stock changes on it queue up.
 */
export async function findBalance(c: Run, key: StockKey, opts: { create?: boolean; lock?: boolean } = {}): Promise<Balance | null> {
    const ck = carKey(key.car);
    const where = 'place_type = ? AND place_id = ? AND product_id = ? AND var_key = ? AND car_key = ?';
    const args = [key.place_type, key.place_id, key.product_id, key.variation_id ?? '', ck];
    let rows = await q(c, `SELECT id, on_hand, alert_level, counted_at FROM stock_balances WHERE ${where}${opts.lock ? ' FOR UPDATE' : ''}`, args);
    if (!rows.length && opts.create) {
        await q(c, `INSERT IGNORE INTO stock_balances (id, place_type, place_id, product_id, variation_id, car_key, car_label) VALUES (?, ?, ?, ?, ?, ?, ?)`,
            [uuidv4(), key.place_type, key.place_id, key.product_id, key.variation_id ?? null, ck, key.car_label ?? null]);
        rows = await q(c, `SELECT id, on_hand, alert_level, counted_at FROM stock_balances WHERE ${where}${opts.lock ? ' FOR UPDATE' : ''}`, args);
    }
    if (!rows.length) return null;
    const b = rows[0];
    const [{ held }] = await q(c, `SELECT COALESCE(SUM(qty), 0) AS held FROM stock_holds WHERE balance_id = ? AND ${ACTIVE_HOLD}`, [b.id]);
    const on = Number(b.on_hand), h = Number(held);
    return { id: b.id, on_hand: on, alert_level: b.alert_level == null ? null : Number(b.alert_level), counted_at: b.counted_at, held: h, free: on - h };
}

async function record(c: Run, balanceId: string, kind: string, delta: number, onHandAfter: number, by: Actor, extra: { lineId?: string | null; reason?: string | null } = {}) {
    await q(c, `INSERT INTO stock_moves (balance_id, kind, delta, on_hand_after, line_id, reason, actor_level, actor_id, actor_name) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?)`,
        [balanceId, kind, delta, onHandAfter, extra.lineId ?? null, extra.reason ?? null, by.level, by.id ?? null, by.name ?? null]);
}

/**
 * Hold stock for a line, all or nothing. The stock row is locked first, so of
 * two stores ordering the last piece at the same moment only one gets it.
 * Returns held: false when there isn't enough free stock (the line is then short).
 */
export async function placeHold(c: Run, key: StockKey, lineId: string, qty: number): Promise<{ held: boolean; free: number }> {
    if (!wholeQty(qty)) throw new ChainError('Quantity must be a whole number above 0.');
    const b = await findBalance(c, key, { lock: true });
    if (!b || b.free < qty) return { held: false, free: b?.free ?? 0 };
    await q(c, 'INSERT INTO stock_holds (id, balance_id, line_id, qty) VALUES (?, ?, ?, ?)', [uuidv4(), b.id, lineId, qty]);
    return { held: true, free: b.free - qty };
}

/** Release every active hold on a line (rejected, cancelled, or sent up). */
export async function releaseHolds(c: Run, lineId: string, reason: string) {
    const r = await q(c, `UPDATE stock_holds SET status = 'released', closed_at = NOW(), closed_reason = ? WHERE line_id = ? AND status = 'active'`, [reason.slice(0, 30), lineId]);
    return Number(r.affectedRows ?? 0);
}

/**
 * Take a line's quantity out of the holder's stock when it approves. The
 * line's own hold is used up; otherwise the free stock must cover it.
 */
export async function stockOut(c: Run, key: StockKey, lineId: string, qty: number, by: Actor) {
    const b = await findBalance(c, key, { lock: true });
    if (!b) throw new ChainError('This item is not in your stock.');
    const [{ own }] = await q(c, `SELECT COALESCE(SUM(qty), 0) AS own FROM stock_holds WHERE balance_id = ? AND line_id = ? AND ${ACTIVE_HOLD}`, [b.id, lineId]);
    const freeForLine = b.free + Number(own);
    if (freeForLine < qty) throw new ChainError(`Not enough stock: ${Math.max(freeForLine, 0)} free, ${qty} needed.`);
    await q(c, `UPDATE stock_holds SET status = 'used', closed_at = NOW(), closed_reason = 'approved' WHERE balance_id = ? AND line_id = ? AND status = 'active'`, [b.id, lineId]);
    const after = b.on_hand - qty;
    await q(c, 'UPDATE stock_balances SET on_hand = ? WHERE id = ?', [after, b.id]);
    await record(c, b.id, 'approved_out', -qty, after, by, { lineId });
    return { on_hand: after };
}

/** Stock that came in. */
export async function addReceived(c: Run, key: StockKey, qty: number, by: Actor, reason?: string | null) {
    if (!wholeQty(qty)) throw new ChainError('Quantity must be a whole number above 0.');
    const b = (await findBalance(c, key, { create: true, lock: true }))!;
    const after = b.on_hand + qty;
    await q(c, 'UPDATE stock_balances SET on_hand = ? WHERE id = ?', [after, b.id]);
    await record(c, b.id, 'received', qty, after, by, { reason: reason ?? null });
    return { on_hand: after };
}

/** A count: what is really on the shelf. Records the difference and the count date. */
export async function setCounted(c: Run, key: StockKey, counted: number, by: Actor, reason?: string | null) {
    if (!Number.isInteger(counted) || counted < 0) throw new ChainError('The count must be a whole number, 0 or more.');
    const b = (await findBalance(c, key, { create: true, lock: true }))!;
    await q(c, 'UPDATE stock_balances SET on_hand = ?, counted_at = NOW() WHERE id = ?', [counted, b.id]);
    await record(c, b.id, 'count', counted - b.on_hand, counted, by, { reason: reason ?? null });
    return { on_hand: counted, was: b.on_hand };
}

/** The level at or under which this stock shows as Low. Empty = never Low. */
export async function setAlertLevel(c: Run, key: StockKey, level: number | null) {
    if (level != null && (!Number.isInteger(level) || level < 0)) throw new ChainError('The alert level must be a whole number, 0 or more.');
    const b = (await findBalance(c, key, { create: true, lock: true }))!;
    await q(c, 'UPDATE stock_balances SET alert_level = ? WHERE id = ?', [level, b.id]);
}

/** What the level below sees for this stock: In stock / Low / Out and when it was last counted, never the number. */
export async function labelFor(c: Run, key: StockKey): Promise<{ label: StockLabel; counted_at: Date | null }> {
    const b = await findBalance(c, key);
    return { label: stockLabel(b?.free ?? 0, b?.alert_level), counted_at: b?.counted_at ?? null };
}

export async function logEvent(c: Run, e: { lineId: string; orderId: string; action: string; from?: Stage | null; to?: Stage | null; qty?: number | null; note?: string | null; by: Actor }) {
    await q(c, `INSERT INTO order_line_events (id, line_id, order_id, action, from_stage, to_stage, qty, note, actor_level, actor_id, actor_name) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)`,
        [uuidv4(), e.lineId, e.orderId, e.action, e.from ?? null, e.to ?? null, e.qty ?? null, e.note ? e.note.slice(0, 500) : null, e.by.level, e.by.id ?? null, e.by.name ?? null]);
}

export interface ChainLine {
    id: string; order_id: string; quantity: number; product_id: string | null; variation_id: string | null;
    car_label: string | null; stage: Stage; stored_stage: Stage | null; holder_type: Holder | null; holder_id: string | null; line_kind: LineKind;
    order_status: string; distributor_id: string;
    /** The car, for a product held per car. */
    car: StockKey['car'];
}

/** A line with its chain fields; one from before the chain gets its stage from the order's status. */
export async function loadLine(c: Run, lineId: string, lock = false): Promise<ChainLine | null> {
    const rows = await q(c, `SELECT i.id, i.order_id, i.quantity, i.product_id, i.variation_id, i.car_label, i.stage, i.holder_type, i.holder_id,
            i.line_kind, i.personalisation, o.status AS order_status, o.distributor_id,
            cs.make, cs.model, cs.year_from, cs.year_to
        FROM store_order_items i JOIN store_orders o ON o.id = i.order_id
        LEFT JOIN distributor_car_stock cs ON cs.id = i.car_stock_id
        WHERE i.id = ?${lock ? ' FOR UPDATE OF i' : ''}`, [lineId]);
    if (!rows.length) return null;
    const r = rows[0];
    const stage: Stage = r.stage ?? legacyStage(r.order_status);
    return {
        id: r.id, order_id: r.order_id, quantity: Number(r.quantity), product_id: r.product_id, variation_id: r.variation_id,
        car_label: r.car_label, stage, stored_stage: r.stage ?? null,
        holder_type: r.holder_type ?? (r.stage ? null : 'distributor'),
        holder_id: r.holder_id ?? (r.stage ? null : r.distributor_id),
        line_kind: r.line_kind ?? (r.personalisation ? 'customised' : 'normal'),
        order_status: r.order_status, distributor_id: r.distributor_id,
        car: r.make || r.model ? { make: r.make, model: r.model, year_from: r.year_from, year_to: r.year_to } : null,
    };
}

/**
 * Move a line only if it is still at the stage the button saw. A double tap,
 * or two people pressing at once, moves it once; the second gets false.
 */
export async function moveLine(c: Run, line: ChainLine, to: { stage: Stage; holder_type: Holder | null; holder_id: string | null }, extra: Record<string, unknown> = {}): Promise<boolean> {
    const allowed = ['bill_to_type', 'bill_to_id', 'ship_to_type', 'ship_to_id', 'line_docket', 'urgent', 'line_kind'];
    const sets = ['stage = ?', 'holder_type = ?', 'holder_id = ?', 'stage_at = NOW()'];
    const args: unknown[] = [to.stage, to.holder_type, to.holder_id];
    for (const [k, v] of Object.entries(extra)) if (allowed.includes(k)) { sets.push(`${k} = ?`); args.push(v); }
    // Matched on the stage as it was loaded; a line from before the chain has none stored.
    args.push(line.id, line.stored_stage);
    const r = await q(c, `UPDATE store_order_items SET ${sets.join(', ')} WHERE id = ? AND stage <=> ?`, args);
    return Number(r.affectedRows ?? 0) === 1;
}

/**
 * Split a line: `keep` stays on this line, the rest becomes a new line that
 * points back to it (for "approve 1, send 2 up"). Returns the new line's id.
 */
export async function splitLine(c: Run, line: ChainLine, keep: number): Promise<string> {
    if (!wholeQty(keep) || keep >= line.quantity) throw new ChainError(`Keep between 1 and ${line.quantity - 1}.`);
    const newId = uuidv4();
    const cols = (await q(c, 'SHOW COLUMNS FROM store_order_items')).map((x: any) => x.Field).filter((f: string) => !['id', 'quantity', 'parent_line_id', 'created_at'].includes(f));
    const list = cols.map((f: string) => `\`${f}\``).join(', ');
    await q(c, `INSERT INTO store_order_items (id, quantity, parent_line_id, ${list}) SELECT ?, ?, id, ${list} FROM store_order_items WHERE id = ?`, [newId, line.quantity - keep, line.id]);
    await q(c, 'UPDATE store_order_items SET quantity = ? WHERE id = ?', [keep, line.id]);
    return newId;
}

/** The stock a line draws on at a level. */
export function lineStockKey(line: ChainLine, place: Holder, placeId: string): StockKey {
    if (!line.product_id) throw new ChainError('This line has no product.');
    return { place_type: place, place_id: placeId, product_id: line.product_id, variation_id: line.variation_id, car: line.car, car_label: line.car_label };
}

/** Who is pressing: the level, the place it signs in for (distributor, depot or plant id) and the person. */
export interface Presser extends Actor { place_id?: string | null }

/** Where the level above a holder is, e.g. the distributor's depot. Phase 1+ supply this from the network. */
export type UpperOf = (holder: Holder, holderId: string) => Promise<string | null>;

export interface ActInput {
    docket?: string | null;
    reason?: string | null;
    /** Send up only part of the line; the rest stays with the holder. */
    sendQty?: number | null;
    bill_to?: { type: string; id: string } | null;
    ship_to?: { type: string; id: string } | null;
}

/**
 * One button on one line, in the caller's transaction: checks the rule, moves
 * the line (once, however often it is pressed), and does the stock side —
 * release, hold at the next level, or take out of stock — then writes the
 * line's history. Returns the line ids it moved (two when a send up is split).
 */
export async function actOnLine(c: Run, lineId: string, action: Action, by: Presser, input: ActInput, upperOf: UpperOf) {
    let line = await loadLine(c, lineId, true);
    if (!line) throw new ChainError('Line not found.');
    // The holder acts only on its own lines; the franchise only on lines of its own orders (checked by the caller).
    if (by.level !== 'franchise' && action !== 'receive' && line.holder_id && by.place_id !== line.holder_id) throw new ChainError('This line is not yours to act on.');
    const step = nextStep({ stage: line.stage, holder: line.holder_type, kind: line.line_kind }, action, by.level);
    const docket = String(input.docket ?? '').trim();
    const reason = String(input.reason ?? '').trim();
    if (step.needs?.includes('docket') && !docket) throw new ChainError('Enter the docket number.');
    if (step.needs?.includes('reason') && !reason) throw new ChainError('Give a reason.');

    const moved: string[] = [];
    // Send up part of a line: the rest stays here as its own line.
    if (action === 'send_up' && input.sendQty != null && input.sendQty !== line.quantity) {
        const send = wholeQty(input.sendQty);
        if (!send || send > line.quantity) throw new ChainError(`Send between 1 and ${line.quantity}.`);
        const upId = await splitLine(c, line, line.quantity - send);
        // The hold stays with the part kept, cut down to it; the part sent up gets no hold here.
        await q(c, "UPDATE stock_holds SET qty = LEAST(qty, ?) WHERE line_id = ? AND status = 'active'", [line.quantity - send, line.id]);
        line = (await loadLine(c, upId, true))!;
    }

    const toHolderId = step.holder === line.holder_type ? line.holder_id
        : step.holder ? await upperOf(line.holder_type!, line.holder_id!) : null;
    if (step.holder && step.holder !== line.holder_type && !toHolderId) throw new ChainError(`No ${step.holder} is set up above you yet.`);

    const extra: Record<string, unknown> = {};
    if (docket) extra.line_docket = docket;
    if (input.bill_to) { extra.bill_to_type = input.bill_to.type; extra.bill_to_id = input.bill_to.id; }
    if (input.ship_to) { extra.ship_to_type = input.ship_to.type; extra.ship_to_id = input.ship_to.id; }
    if (!line.stored_stage) extra.line_kind = line.line_kind;

    if (!(await moveLine(c, line, { stage: step.stage, holder_type: step.holder, holder_id: toHolderId }, extra))) {
        throw new ChainError('This line has just been changed by someone else. Refresh and try again.');
    }
    moved.push(line.id);

    if (step.releaseHold) await releaseHolds(c, line.id, action);
    if (step.stockOut) await stockOut(c, lineStockKey(line, step.stockOut, line.holder_id!), line.id, line.quantity, by);
    let held: boolean | null = null;
    if (step.holdAt && toHolderId && line.product_id) held = (await placeHold(c, lineStockKey(line, step.holdAt, toHolderId), line.id, line.quantity)).held;

    await logEvent(c, { lineId: line.id, orderId: line.order_id, action, from: line.stage, to: step.stage, qty: line.quantity, note: reason || docket || null, by });
    if (lineId !== line.id) await logEvent(c, { lineId, orderId: line.order_id, action: 'split', note: `${line.quantity} sent up as a new line`, by });
    return { moved, line_id: line.id, stage: step.stage, held };
}

/**
 * A new order's lines join the chain: each starts with the distributor, and a
 * line from stock holds the distributor's stock right away. A line it can't
 * hold is short (the distributor can still send it up). Customised lines hold nothing.
 */
export async function startOrderLines(c: Run, orderId: string, by: Actor) {
    const rows = await q(c, 'SELECT i.id FROM store_order_items i WHERE i.order_id = ?', [orderId]);
    const out: { line_id: string; held: boolean | null }[] = [];
    for (const { id } of rows) {
        const line = (await loadLine(c, id, true))!;
        if (line.stored_stage) continue;
        await q(c, `UPDATE store_order_items SET stage = 'with_distributor', holder_type = 'distributor', holder_id = ?, line_kind = ?, stage_at = NOW() WHERE id = ? AND stage IS NULL`,
            [line.distributor_id, line.line_kind, id]);
        let held: boolean | null = null;
        if (line.line_kind !== 'customised' && line.product_id) {
            held = (await placeHold(c, lineStockKey(line, 'distributor', line.distributor_id), id, line.quantity)).held;
        }
        await logEvent(c, { lineId: id, orderId, action: 'placed', to: 'with_distributor', qty: line.quantity, note: held === false ? 'short at distributor' : null, by });
        out.push({ line_id: id, held });
    }
    return out;
}

export { nextStep, type Action };

/**
 * Copy distributors' stock from the old tables (distributor_inventory,
 * distributor_car_stock) into stock_balances, as each one's on-hand now.
 * Run once when Phase 1 goes live (until then distributors still edit the
 * old tables). `apply: false` only reports what it would do.
 */
export async function importLegacyDistributorStock(c: Run, apply: boolean) {
    const plain = await q(c, 'SELECT distributor_id, product_id, variation_id, stock_quantity FROM distributor_inventory');
    const cars = await q(c, 'SELECT distributor_id, product_id, variation_id, make, model, year_from, year_to, stock_quantity FROM distributor_car_stock');
    const rows = [
        ...plain.map((r: any) => ({ key: { place_type: 'distributor' as const, place_id: r.distributor_id, product_id: r.product_id, variation_id: r.variation_id }, qty: Number(r.stock_quantity) })),
        ...cars.map((r: any) => ({ key: { place_type: 'distributor' as const, place_id: r.distributor_id, product_id: r.product_id, variation_id: r.variation_id,
            car: { make: r.make, model: r.model, year_from: r.year_from, year_to: r.year_to }, car_label: [r.make, r.model, r.year_from && r.year_to && r.year_from !== r.year_to ? `${r.year_from}–${r.year_to}` : r.year_from].filter(Boolean).join(' ') }, qty: Number(r.stock_quantity) })),
    ];
    const report = { rows: rows.length, distributors: new Set(rows.map(r => r.key.place_id)).size, units: rows.reduce((s, r) => s + Math.max(r.qty, 0), 0), negative: rows.filter(r => r.qty < 0).length, already: 0, written: 0 };
    for (const r of rows) {
        const have = await findBalance(c, r.key);
        if (have) { report.already++; continue; }
        if (!apply) continue;
        const b = (await findBalance(c, r.key, { create: true, lock: true }))!;
        const qty = Math.max(r.qty, 0);
        await q(c, 'UPDATE stock_balances SET on_hand = ? WHERE id = ?', [qty, b.id]);
        await record(c, b.id, 'import', qty, qty, { level: 'distributor', name: 'moved from old stock table' }, { reason: 'Phase 1 start' });
        report.written++;
    }
    return report;
}
