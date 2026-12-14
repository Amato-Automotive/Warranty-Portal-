/**
 * Adds the portal question to the Review & Feedback form and opens the form
 * to distributors (14 Dec 2026). The form is live, so both show at once.
 *   npx tsx src/scripts/feedbackPortalAndDistributors.ts           shows what would change
 *   npx tsx src/scripts/feedbackPortalAndDistributors.ts --apply   saves it
 * Running it again changes nothing.
 */
import db from '../config/database.js';
import { readFeedback, withPortalAndDistributors } from '../services/feedbackForm.js';

const apply = process.argv.includes('--apply');
const [rows]: any = await db.execute('SELECT settings FROM feedback_settings WHERE id = 1');
const raw = rows[0]?.settings;
if (!raw) { console.log('No form is saved yet: nothing to do.'); process.exit(0); }
const now = readFeedback(typeof raw === 'string' ? JSON.parse(raw) : raw);
const next = withPortalAndDistributors(now);
console.log('Live:', now.enabled);
console.log('Questions now: ', now.questions.map(q => q.label).join(' | '));
console.log('Questions next:', next.questions.map(q => q.label).join(' | '));
console.log('Distributors:  ', now.audience.distributors, '->', next.audience.distributors);
console.log('Introduction:  ', next.intro);
if (JSON.stringify(now) === JSON.stringify(next)) console.log('Already done: nothing to change.');
else if (!apply) console.log('Nothing saved. Run with --apply to save.');
else { await db.execute('UPDATE feedback_settings SET settings = ? WHERE id = 1', [JSON.stringify(next)]); console.log('Saved.'); }
process.exit(0);
