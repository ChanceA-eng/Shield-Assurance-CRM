const fs = require('node:fs');
const path = require('node:path');
const assert = require('node:assert/strict');
const { randomUUID, createHash } = require('node:crypto');
const { PrismaClient } = require('@prisma/client');

if (!process.env.TEST_DATABASE_URL) throw new Error('Set TEST_DATABASE_URL; all changes roll back.');
const db = new PrismaClient({ datasources: { db: { url: process.env.TEST_DATABASE_URL } } });
const rollback = new Error('ROLLBACK_VERIFIED');
const hash = (value) => createHash('sha256').update(value).digest('hex');
async function main() {
  try {
    await db.$transaction(async (tx) => {
      await tx.$executeRawUnsafe("SET LOCAL lock_timeout='5s'");
      const actor = randomUUID(), templateId = randomUUID(), questionId = randomUUID();
      const email = `intake-deadline-${actor}@example.invalid`;
      await tx.$executeRawUnsafe('insert into auth.users(id,email) values($1::uuid,$2)', actor, email);
      await tx.$executeRawUnsafe("insert into agency_members(user_id,email,role,active) values($1::uuid,$2,'owner',true)", actor, email);
      const staff = async (action, data) => (await tx.$queryRawUnsafe(
        'select prospect_questionnaire_staff($1::uuid,$2,$3::jsonb) as value', actor, action, JSON.stringify(data)))[0].value;
      const publicAction = async (token, action, data) => (await tx.$queryRawUnsafe(
        'select prospect_questionnaire_public($1,$2,$3::jsonb) as value', hash(token), action, JSON.stringify(data)))[0].value;
      const design = { name: 'Deadline test', questions: [{ id: questionId, label: 'Name', type: 'text', required: true, options: [], field: '' }] };
      await staff('save_template', { id: templateId, expected: 0, design });
      const oldId = randomUUID(), requestId = randomUUID();
      const create = (id, token) => staff('create_request', { id, template_id: templateId, design,
        recipient: `intake-${id}@example.invalid`, recipient_name: 'Synthetic Prospect', token_hash: hash(token) });
      const old = await create(oldId, 'old');
      const migration = fs.readFileSync(path.join(__dirname, '..', '..', '..', 'supabase', 'migrations',
        '20261219030000_intake_twenty_four_hours.sql'), 'utf8').replace(/^begin;\s*/i, '').replace(/commit;\s*$/i, '');
      await tx.$executeRawUnsafe(`DO $verify$ BEGIN EXECUTE $migration$${migration}$migration$; END $verify$;`);
      const unchanged = (await tx.$queryRawUnsafe('select expires_at from prospect_questionnaire_requests where id=$1::uuid', oldId))[0];
      assert.equal(new Date(unchanged.expires_at).toISOString(), new Date(old.expires_at).toISOString(), 'Existing links retain their deadlines');
      const created = await create(requestId, 'new');
      assert.ok(Math.abs((Date.parse(created.expires_at) - Date.parse(created.created_at)) / 1000 - 86400) < 1);
      const rotated = await staff('rotate', { id: requestId, token_hash: hash('rotated') });
      assert.ok(Date.parse(rotated.expires_at) - Date.now() > 86395000);
      assert.equal((await publicAction('new', 'form', { session_hash: hash('session') })).status, 410);
      await publicAction('rotated', 'challenge', { code_hash: hash('code'), network: hash('network'),
        contact: { first_name: 'Synthetic', last_name: 'Prospect' } });
      assert.equal((await publicAction('rotated', 'verify', { code_hash: hash('code'), new_session: hash('session') })).verified, true);
      assert.equal((await publicAction('rotated', 'submit', { session_hash: hash('session'), consent: true, answers: { [questionId]: 'Synthetic' } })).submitted, true);
      const reopened = await staff('reopen', { id: requestId, token_hash: hash('reopened') });
      assert.ok(Date.parse(reopened.expires_at) - Date.now() > 86395000);
      assert.equal((await publicAction('rotated', 'form', { session_hash: hash('session') })).status, 410);
      assert.equal((await publicAction('reopened', 'form', { session_hash: hash('session') })).status, 401);
      throw rollback;
    }, { timeout: 120000 });
  } catch (failure) {
    if (failure !== rollback) throw failure;
    console.log('Intake creation, rotation, reopening and previous deadlines verified; transaction rolled back.');
  } finally { await db.$disconnect(); }
}
main().catch((failure) => { console.error(failure); process.exitCode = 1; });
