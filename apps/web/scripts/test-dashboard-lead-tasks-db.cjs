const fs = require('node:fs');
const path = require('node:path');
const assert = require('node:assert/strict');
const { randomUUID } = require('node:crypto');
const { PrismaClient } = require('@prisma/client');

const root = path.resolve(__dirname, '..', '..', '..');
const useLocal = process.argv.includes('--use-local');
if (useLocal) require(require.resolve('dotenv', { paths: [path.join(root, 'apps', 'api')] })).config({ path: path.join(root, 'apps', 'web', '.env.local') });
const url = useLocal ? process.env.DIRECT_URL || process.env.DATABASE_URL : process.env.TEST_DATABASE_URL;
if (!url) throw new Error('Set TEST_DATABASE_URL or explicitly use --use-local; all changes roll back.');
const db = new PrismaClient({ datasources: { db: { url } } });
const rollback = new Error('DASHBOARD_LEAD_TASKS_ROLLBACK_VERIFIED');

async function main() {
  try {
    await db.$transaction(async (tx) => {
      const sql = fs.readFileSync(path.join(root, 'supabase', 'migrations', '20261217231000_dashboard_lead_owner_tasks.sql'), 'utf8');
      const functionSql = sql.replace(/^begin;\s*/i, '').replace(/\s*notify pgrst,[\s\S]*$/i, '');
      await tx.$executeRawUnsafe(functionSql);
      const owners = await tx.$queryRawUnsafe("select user_id from agency_members where active and role='owner' limit 1");
      assert.equal(owners.length, 1, 'An active owner is required.');
      const owner = owners[0].user_id, agent = randomUUID(), ownLead = randomUUID(), otherLead = randomUUID(), archivedLead = randomUUID();
      const email = `dashboard-${agent}@example.test`;
      await tx.$executeRawUnsafe('insert into auth.users(id,email,email_confirmed_at) values($1::uuid,$2,now())', agent, email);
      await tx.$executeRawUnsafe(`insert into agency_members(user_id,email,role,active,direct_grants,setup_state)
        values($1::uuid,$2,'agent',true,'{"tasks.view":"assigned"}'::jsonb,'accepted')`, agent, email);
      await tx.$executeRawUnsafe(`insert into leads(id,full_name,source,status,agent_user_id,archived_at) values
        ($1::uuid,'Dashboard test agent lead','prospect_import','new',$4::uuid,null),
        ($2::uuid,'Dashboard test owner lead','prospect_import','new',$5::uuid,null),
        ($3::uuid,'Dashboard test archived lead','prospect_import','new',$4::uuid,now())`,
      ownLead, otherLead, archivedLead, agent, owner);
      const ids = Array.from({ length: 7 }, randomUUID);
      await tx.$executeRawUnsafe(`insert into tasks(id,subject,related_type,related_id,assignee,status) values
        ($1::uuid,'Unassigned lead work','lead',$8::uuid,null,'open'),
        ($2::uuid,'Blank assignee lead work','lead',$8::uuid,'  ','open'),
        ($3::uuid,'Assigned elsewhere','lead',$8::uuid,'other@example.test','open'),
        ($4::uuid,'Completed without assignee','lead',$8::uuid,null,'completed'),
        ($5::uuid,'Other lead unassigned','lead',$9::uuid,null,'open'),
        ($6::uuid,'Other lead explicitly assigned','lead',$9::uuid,$11,'open'),
        ($7::uuid,'Archived lead work','lead',$10::uuid,null,'open')`,
      ...ids, ownLead, otherLead, archivedLead, email);
      async function visible(actor, target, id) {
        const rows = await tx.$queryRawUnsafe(
          'select exists(select 1 from public.dashboard_personal_tasks($1::uuid,$2::uuid) where id=$3::uuid) as visible',
          actor, target, id);
        return rows[0].visible;
      }
      assert.equal(await visible(agent, agent, ids[0]), true, 'An agent sees open unassigned work on their lead.');
      assert.equal(await visible(agent, agent, ids[1]), true, 'Blank assignees are unassigned.');
      assert.equal(await visible(agent, agent, ids[2]), false, 'Another explicit assignee takes precedence.');
      assert.equal(await visible(agent, agent, ids[3]), false, 'Unassigned completions are not attributed to the lead owner.');
      assert.equal(await visible(agent, agent, ids[4]), false, 'Another producer’s lead remains out of scope.');
      assert.equal(await visible(agent, agent, ids[5]), false, 'Explicit assignment does not bypass record scope.');
      assert.equal(await visible(agent, agent, ids[6]), false, 'Archived lead tasks remain hidden.');
      assert.equal(await visible(owner, agent, ids[0]), true, 'An authorized owner can inspect an agent’s queue.');
      assert.equal(await visible(owner, agent, ids[5]), true, 'Agency-wide viewers retain explicitly assigned work.');
      await tx.$executeRawUnsafe('savepoint unauthorized');
      let failure;
      try { await visible(agent, owner, ids[4]); } catch (error) { failure = error; }
      await tx.$executeRawUnsafe('rollback to savepoint unauthorized');
      assert.equal(failure?.meta?.code, '42501', 'Agents cannot inspect another agent’s queue.');
      throw rollback;
    }, { timeout: 60000 });
  } catch (error) { if (error !== rollback) throw error; }
  finally { await db.$disconnect(); }
  console.log('Dashboard lead-task scope checks passed; all changes rolled back.');
}
main().catch((error) => { console.error(error.message); process.exitCode = 1; });
