/**
 * Resubmitted UIDs that never reached the uid column (16 Dec 2026).
 *
 * A store corrected a rejected UID; the resubmit saved the new number only in
 * product_details, so the card kept showing the rejected UID. The user asked
 * to fix these two pending warranties:
 *   17659 Himanshu          26082302468220 -> 26102202484297
 *   16360 Sumanpreet Singh  26081302465617 -> 26081902467370
 * and then (still rejected, at the user's request):
 *   17283 Harshdeep ji      26082002467618 -> 26102002483253
 * A row already on its new UID is skipped, so the script can be re-run.
 *
 * The warranty's history and message log move to the new UID with it.
 *
 *   npx tsx src/scripts/fixResubmittedUids.ts            what it would do; writes nothing
 *   npx tsx src/scripts/fixResubmittedUids.ts --apply    writes it, in one transaction
 */
import db from '../config/database.js';

const FIXES = [
    { id: 17659, from: '26082302468220', to: '26102202484297' },
    { id: 16360, from: '26081302465617', to: '26081902467370' },
    { id: 17283, from: '26082002467618', to: '26102002483253' },
];
const apply = process.argv.includes('--apply');

async function main() {
    const todo: typeof FIXES = [];
    for (const f of FIXES) {
        const [w]: any = await db.query(
            "SELECT uid, status, customer_name, JSON_UNQUOTE(JSON_EXTRACT(product_details,'$.uid')) pd FROM warranty_registrations WHERE id = ?",
            [f.id]
        );
        if (w.length && w[0].uid === f.to) { console.log(`#${f.id} already on ${f.to}; skipped`); continue; }
        if (!w.length || w[0].uid !== f.from || w[0].pd !== f.to) throw new Error(`#${f.id} is not as expected: ${JSON.stringify(w[0])}`);
        const [stock]: any = await db.query('SELECT is_used FROM pre_generated_uids WHERE uid = ?', [f.to]);
        if (!stock.length || stock[0].is_used) throw new Error(`${f.to} is missing from stock or already used`);
        const [taken]: any = await db.query('SELECT id FROM warranty_registrations WHERE uid = ?', [f.to]);
        if (taken.length) throw new Error(`${f.to} is already on warranty #${taken[0].id}`);
        const [logs]: any = await db.query("SELECT COUNT(*) n FROM admin_activity_log WHERE target_id = ? AND target_type = 'WARRANTY'", [f.from]);
        const [msgs]: any = await db.query('SELECT COUNT(*) n FROM message_logs WHERE reference_id = ?', [f.from]);
        console.log(`#${f.id} ${w[0].customer_name} (${w[0].status}): ${f.from} -> ${f.to}; history ${logs[0].n}, messages ${msgs[0].n}`);
        todo.push(f);
    }

    if (!apply) { console.log('\nDry run. Pass --apply to write.'); return; }

    const conn = await db.getConnection();
    try {
        await conn.beginTransaction();
        for (const f of todo) {
            await conn.execute('UPDATE warranty_registrations SET uid = ? WHERE id = ? AND uid = ?', [f.to, f.id, f.from]);
            await conn.execute("UPDATE admin_activity_log SET target_id = ? WHERE target_id = ? AND target_type = 'WARRANTY'", [f.to, f.from]);
            await conn.execute('UPDATE message_logs SET reference_id = ? WHERE reference_id = ?', [f.to, f.from]);
        }
        await conn.commit();
        console.log('\nApplied.');
    } catch (e) {
        await conn.rollback();
        throw e;
    } finally {
        conn.release();
    }
}

main().then(() => process.exit(0), (e) => { console.error(e); process.exit(1); });
