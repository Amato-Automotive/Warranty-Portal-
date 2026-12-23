import assert from 'node:assert/strict';
import { v4 as uuid } from 'uuid';
import db from '../config/database.js';
import * as ch from '../services/orderChain.service.js';

const by = { level: 'distributor' as const, id: null, name: 'phase0 test' };
let ok = 0; const pass = (m: string) => { ok++; console.log('ok -', m); };

async function flow() {
  const c: any = await (db as any).getConnection();
  await c.beginTransaction();
  try {
    const [[o]]: any = await c.query("SELECT vendor_id, distributor_id FROM store_orders LIMIT 1");
    const [[p]]: any = await c.query("SELECT id FROM store_products LIMIT 1");
    const dist = o.distributor_id, pid = p.id;
    const mk = async (qty: number, personalisation: string | null = null) => {
      const oid = 'P0TEST' + uuid().slice(0, 8), lid = uuid();
      await c.query(`INSERT INTO store_orders (id, vendor_id, distributor_id, total_amount, status, shipping_address, shipping_city, shipping_state, shipping_pincode) VALUES (?, ?, ?, 0, 'pending', 'x', 'x', 'x', '000000')`, [oid, o.vendor_id, dist]);
      await c.query(`INSERT INTO store_order_items (id, order_id, product_id, product_name, quantity, price, personalisation) VALUES (?, ?, ?, 'test', ?, 0, ?)`, [lid, oid, pid, qty, personalisation]);
      return { oid, lid };
    };
    const key = { place_type: 'distributor' as const, place_id: dist, product_id: pid };
    await ch.addReceived(c, key, 1, by, 'test');
    await ch.setAlertLevel(c, key, 2);

    const A = await mk(1), B = await mk(3);
    assert.deepEqual((await ch.startOrderLines(c, A.oid, by))[0].held, true); pass('first order holds the last piece');
    assert.deepEqual((await ch.startOrderLines(c, B.oid, by))[0].held, false); pass('second order is short, no hold');
    assert.equal((await ch.labelFor(c, key)).label, 'out'); pass('franchise sees Out once the last piece is held');
    assert.equal((await ch.startOrderLines(c, A.oid, by)).length, 0); pass('starting an order twice changes nothing');

    const upper = async () => 'test';
    const presser = { ...by, place_id: dist };
    const stale = await ch.loadLine(c, A.lid);
    await ch.actOnLine(c, A.lid, 'approve', presser, {}, upper);
    const bal = await ch.findBalance(c, key);
    assert.equal(bal!.on_hand, 0); assert.equal(bal!.held, 0); pass('approve takes stock out and uses up the hold');
    await assert.rejects(ch.actOnLine(c, A.lid, 'approve', presser, {}, upper)); pass('a second Approve is refused');
    assert.equal(await ch.moveLine(c, stale!, { stage: 'approved', holder_type: 'distributor', holder_id: dist }), false); pass('a stale double tap does not move the line');
    await assert.rejects(ch.actOnLine(c, A.lid, 'dispatch', presser, {}, upper), /docket/); pass('dispatch needs a docket');
    await ch.actOnLine(c, A.lid, 'dispatch', presser, { docket: 'DKT1' }, upper);
    await ch.actOnLine(c, A.lid, 'receive', { level: 'franchise', name: 't' }, {}, upper);
    assert.equal((await ch.loadLine(c, A.lid))!.stage, 'received'); pass('dispatched with docket, then received');

    await assert.rejects(ch.actOnLine(c, B.lid, 'approve', { ...presser, place_id: 'someone-else' }, {}, upper), /not yours/); pass('another distributor cannot act on the line');
    const r = await ch.actOnLine(c, B.lid, 'send_up', presser, { sendQty: 2, ship_to: { type: 'distributor', id: dist } }, upper);
    const kept = await ch.loadLine(c, B.lid), up = await ch.loadLine(c, r.line_id);
    assert.equal(kept!.quantity, 1); assert.equal(kept!.stage, 'with_distributor');
    assert.equal(up!.quantity, 2); assert.equal(up!.stage, 'at_depot'); assert.equal(up!.holder_id, 'test'); assert.equal(r.held, false);
    pass('send 2 of 3 up: line splits, 1 stays, 2 go to the depot (short there)');
    await assert.rejects(ch.actOnLine(c, B.lid, 'reject', presser, {}, upper), /reason/);
    await ch.actOnLine(c, B.lid, 'reject', presser, { reason: 'test' }, upper); pass('reject needs a reason');

    const C = await mk(1, JSON.stringify({ test: true }));
    await ch.startOrderLines(c, C.oid, by);
    await ch.actOnLine(c, C.lid, 'approve', presser, {}, upper);
    await assert.rejects(ch.actOnLine(c, C.lid, 'approve', presser, {}, upper)); 
    await ch.actOnLine(c, C.lid, 'approve', { level: 'depot', name: 't', place_id: 'test' }, {}, async () => 'main');
    await ch.actOnLine(c, C.lid, 'approve', { level: 'plant', name: 't', place_id: 'main' }, {}, upper);
    assert.equal((await ch.loadLine(c, C.lid))!.stage, 'being_made'); pass('customised: distributor → depot → plant approvals, then Being made');
    const [[m]]: any = await c.query('SELECT COUNT(*) n FROM stock_moves WHERE line_id = ?', [C.lid]);
    assert.equal(Number(m.n), 0); pass('customised line uses no stock');
    const [[ev]]: any = await c.query('SELECT COUNT(*) n FROM order_line_events WHERE line_id = ?', [C.lid]);
    assert.equal(Number(ev.n), 4); pass('every step is in the line history');
  } finally { await c.rollback(); c.release(); }
}

async function lastPieceRace() {
  const place = 'phase0-race-' + uuid().slice(0, 8);
  const [[p]]: any = await (db as any).query("SELECT id FROM store_products LIMIT 1");
  const key = { place_type: 'distributor' as const, place_id: place, product_id: p.id };
  const setup: any = await (db as any).getConnection();
  await ch.addReceived(setup, key, 1, by, 'race test'); setup.release();
  const a: any = await (db as any).getConnection(), b: any = await (db as any).getConnection();
  try {
    await a.beginTransaction(); await b.beginTransaction();
    const [ra, rb] = await Promise.all([
      ch.placeHold(a, key, 'race-line-a', 1).then(async x => { await new Promise(r => setTimeout(r, 300)); await a.commit(); return x; }),
      ch.placeHold(b, key, 'race-line-b', 1).then(async x => { await b.commit(); return x; }),
    ]);
    assert.equal([ra.held, rb.held].filter(Boolean).length, 1); pass('two orders for the last piece at the same moment: only one gets it');
  } finally {
    a.release(); b.release();
    const [[bal]]: any = await (db as any).query('SELECT id FROM stock_balances WHERE place_id = ?', [place]);
    await (db as any).query('DELETE FROM stock_holds WHERE balance_id = ?', [bal.id]);
    await (db as any).query('DELETE FROM stock_moves WHERE balance_id = ?', [bal.id]);
    await (db as any).query('DELETE FROM stock_balances WHERE id = ?', [bal.id]);
  }
}

(async () => {
  await flow(); await lastPieceRace();
  for (const t of ['stock_balances','stock_moves','stock_holds','order_line_events']) { const [[r]]: any = await (db as any).query(`SELECT COUNT(*) n FROM ${t}`); console.log(t, 'rows left:', r.n); }
  const [[o]]: any = await (db as any).query("SELECT COUNT(*) n FROM store_orders WHERE id LIKE 'P0TEST%'"); console.log('test orders left:', o.n);
  console.log(`\n${ok} checks passed`); process.exit(0);
})().catch(e => { console.error('FAIL', e); process.exit(1); });
