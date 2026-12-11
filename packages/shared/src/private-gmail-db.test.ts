import { readFile } from 'node:fs/promises';
import { PGlite } from '@electric-sql/pglite';
import { afterEach, beforeEach, expect, it } from 'vitest';

const owner = '11111111-1111-4111-8111-111111111111';
const other = '22222222-2222-4222-8222-222222222222';
const account = '33333333-3333-4333-8333-333333333333';
const account2 = '44444444-4444-4444-8444-444444444444';
const account3 = '55555555-5555-4555-8555-555555555555';
let db: PGlite;

beforeEach(async () => {
  db = new PGlite();
  await db.exec(`
    create role anon; create role authenticated; create role service_role;
    create table agency_members(user_id uuid primary key, active boolean);
    create table agency_audit(actor_id uuid,target_id uuid,action text);
    create table gmail_connections(id uuid primary key default gen_random_uuid(),user_id uuid unique,email text,status text default 'connected',
      last_error text,sync_enabled boolean default true,sync_requested_at timestamptz,history_id text,bootstrap_complete boolean default false);
    create table agent_email_attempts(id uuid primary key,connection_id uuid,created_at timestamptz default now());
    create table gmail_tokens(connection_id uuid primary key,refresh_secret text,access_secret text,access_expires_at timestamptz,token_lock uuid,token_lease_until timestamptz);
    create table gmail_sync_pages(connection_id uuid,kind text,query text,completed boolean);
    create table gmail_oauth_states(scope_mode text default 'shared_sync' constraint gmail_oauth_states_scope_mode_check check(scope_mode in ('shared_sync','send_only')));
    create table clients(id uuid primary key,full_name text,email text);
    create table leads(id uuid primary key,full_name text,email text,account_id uuid,archived_at timestamptz);
    create table communication_log(id uuid primary key default gen_random_uuid(),client_id uuid,channel text,direction text,subject text,body text,
      automation_type text,sent_at timestamptz,read_at timestamptz,metadata jsonb);
    create table gmail_thread_links(connection_id uuid,gmail_thread_id text,client_id uuid,lead_id uuid,status text,reason text,primary key(connection_id,gmail_thread_id));
    create table gmail_message_links(connection_id uuid,gmail_message_id text,gmail_thread_id text,communication_id uuid,primary key(connection_id,gmail_message_id));
    create function team_conversation_allowed(actor uuid,kind text,record uuid) returns boolean language sql
      as $$ select actor='${owner}'::uuid and kind='client' and record in ('${account}'::uuid,'${account2}'::uuid,'${account3}'::uuid) $$;
    create function team_record_dispatch_allowed(actor uuid,lead uuid,client uuid) returns boolean language sql
      as $$ select actor='${owner}'::uuid and client in ('${account}'::uuid,'${account2}'::uuid) $$;
  `);
  await db.exec(await readFile(new URL('../../../supabase/migrations/20261201010000_private_gmail_inbox.sql', import.meta.url), 'utf8'));
  await db.exec(await readFile(new URL('../../../supabase/migrations/20261211050000_private_gmail_sending.sql', import.meta.url), 'utf8'));
  await db.exec(`create trigger gmail_mailbox_send_limit before insert on public.agent_email_attempts
    for each row execute function public.enforce_gmail_mailbox_send_limit()`);
  await db.exec(`insert into agency_members values ('${owner}',true),('${other}',true);
    insert into clients values ('${account}','Client','client@example.invalid'),('${account2}','Other','other@example.invalid'),('${account3}','View only','view@example.invalid');`);
});
afterEach(async () => { await db.close(); });

it('keeps private read separate from shared sync and clears read permission on send-only reconnect', async () => {
  const result = await db.query<{ id: string }>(`select connect_private_gmail('${owner}','agent@example.invalid','r','a',now()) as id`);
  const id = result.rows[0]!.id;
  expect((await db.query(`select sync_enabled,private_read_enabled from gmail_connections where id=$1`, [id])).rows[0])
    .toEqual({ sync_enabled: false, private_read_enabled: true });
  await db.query(`select connect_personal_gmail($1,'agent@example.invalid','r','a',now())`, [owner]);
  expect((await db.query(`select sync_enabled,private_read_enabled from gmail_connections where id=$1`, [id])).rows[0])
    .toEqual({ sync_enabled: false, private_read_enabled: false });
  await db.query(`select connect_agent_gmail($1,'agent@example.invalid','r','a',now())`, [owner]);
  expect((await db.query(`select sync_enabled,private_read_enabled from gmail_connections where id=$1`, [id])).rows[0])
    .toEqual({ sync_enabled: true, private_read_enabled: false });
  await expect(db.query(`select connect_private_gmail($1,'agent@example.invalid','r','a',now())`, [owner])).rejects.toThrow();
  await db.query(`update gmail_connections set status='disconnected' where id=$1`, [id]);
  await db.query(`select connect_private_gmail($1,'agent@example.invalid','r','a',now())`, [owner]);
  expect((await db.query(`select status,sync_enabled,private_read_enabled from gmail_connections where id=$1`, [id])).rows[0])
    .toEqual({ status: 'connected', sync_enabled: false, private_read_enabled: true });
  await db.query(`insert into gmail_sync_pages values ($1,'contact','old',true)`, [id]);
  await db.query(`select connect_agent_gmail($1,'agent@example.invalid','r','a',now())`, [owner]);
  expect((await db.query(`select count(*)::int as n from gmail_sync_pages where connection_id=$1`, [id])).rows[0]).toEqual({ n: 0 });
});

it('shares only explicit authorized messages and refuses another owner or record', async () => {
  const result = await db.query<{ id: string }>(`select connect_private_gmail('${owner}','agent@example.invalid','r','a',now()) as id`);
  const connection = result.rows[0]!.id;
  const messages = JSON.stringify([{ id: 'm1', direction: 'inbound', from: 'client@example.invalid', to: 'agent@example.invalid',
    subject: 'Hello', body: 'Private message', sent_at: '2026-01-01T00:00:00Z', attachments: [] }]);
  expect((await db.query('select count(*)::int as n from communication_log')).rows[0]).toEqual({ n: 0 });
  const sql = 'select link_private_gmail_thread($1,$2,$3,$4,$5,$6::jsonb) as count';
  await expect(db.query(sql, [other, connection, 't1', 'client', account, messages])).rejects.toThrow();
  await expect(db.query(sql, [owner, connection, 't2', 'client', account3, messages])).rejects.toThrow();
  expect((await db.query(sql, [owner, connection, 't1', 'client', account, messages])).rows[0]).toEqual({ count: 1 });
  expect((await db.query(sql, [owner, connection, 't1', 'client', account, messages])).rows[0]).toEqual({ count: 0 });
  await expect(db.query(sql, [owner, connection, 't1', 'client', account2, messages])).rejects.toThrow();
  expect((await db.query('select count(*)::int as n from communication_log')).rows[0]).toEqual({ n: 1 });
  expect((await db.query(`select body,read_at is not null as read,metadata->>'historical_import' as historical from communication_log`)).rows[0])
    .toEqual({ body: 'Private message', read: true, historical: 'true' });
});

it('persists service-only idempotency without storing private message content or touching communication history', async () => {
  const result = await db.query<{ id: string }>(`select connect_private_gmail('${owner}','agent@example.invalid','r','a',now()) as id`);
  const connection = result.rows[0]!.id;
  const request = 'aaaaaaaa-aaaa-4aaa-8aaa-aaaaaaaaaaaa';
  const hash = 'a'.repeat(64);
  const rfc = `<crm-private-${request}@example.invalid>`;
  const claim = `select claim_private_gmail_send($1,$2,$3,$4,$5) as result`;
  const lookup = `select lookup_private_gmail_send($1,$2,$3,$4,$5) as result`;
  expect((await db.query(claim, [owner, connection, request, hash, rfc])).rows[0]?.result).toEqual({ status: 'claimed' });
  expect((await db.query(lookup, [owner, connection, request, hash, rfc])).rows[0]?.result).toEqual({ status: 'uncertain' });
  expect((await db.query(claim, [owner, connection, request, hash, rfc])).rows[0]?.result).toEqual({ status: 'uncertain' });
  const duplicateRequest = 'dddddddd-dddd-4ddd-8ddd-dddddddddddd';
  expect((await db.query(claim, [owner, connection, duplicateRequest, hash, `<crm-private-${duplicateRequest}@example.invalid>`])).rows[0]?.result)
    .toEqual({ status: 'uncertain' });
  expect((await db.query(`select count(*)::int as n from private_gmail_send_attempts`)).rows[0]).toEqual({ n: 1 });
  expect((await db.query(claim, [owner, connection, request, 'b'.repeat(64), rfc])).rows[0]?.result).toEqual({ status: 'conflict' });
  expect((await db.query('select finish_private_gmail_send($1,$2,$3,$4,$5) as saved',
    [owner, connection, request, 'gmail-message-1', 'gmail-thread-1'])).rows[0]?.saved).toBe(true);
  expect((await db.query(claim, [owner, connection, request, hash, rfc])).rows[0]?.result)
    .toEqual({ status: 'sent', messageId: 'gmail-message-1', threadId: 'gmail-thread-1' });
  expect((await db.query(lookup, [owner, connection, request, hash, rfc])).rows[0]?.result)
    .toEqual({ status: 'sent', messageId: 'gmail-message-1', threadId: 'gmail-thread-1' });
  const unknownRequest = 'eeeeeeee-eeee-4eee-8eee-eeeeeeeeeeee';
  const unknownHash = 'f'.repeat(64);
  expect((await db.query(claim, [owner, connection, unknownRequest, unknownHash,
    `<crm-private-${unknownRequest}@example.invalid>`])).rows[0]?.result).toEqual({ status: 'claimed' });
  await db.query('select mark_private_gmail_send_uncertain($1,$2,$3)', [owner, connection, unknownRequest]);
  const retryRequest = 'ffffffff-ffff-4fff-8fff-ffffffffffff';
  expect((await db.query(claim, [owner, connection, retryRequest, unknownHash, `<crm-private-${retryRequest}@example.invalid>`])).rows[0]?.result)
    .toEqual({ status: 'uncertain' });
  const columns = await db.query<{ column_name: string }>(`select column_name from information_schema.columns
    where table_schema='public' and table_name='private_gmail_send_attempts'`);
  expect(columns.rows.map((row) => row.column_name)).not.toContain('body');
  expect(columns.rows.map((row) => row.column_name)).not.toContain('subject');
  expect(columns.rows.map((row) => row.column_name)).not.toContain('to_email');
  expect((await db.query('select count(*)::int as n from communication_log')).rows[0]).toEqual({ n: 0 });
  expect((await db.query(`select has_table_privilege('authenticated','public.private_gmail_send_attempts','SELECT') as allowed`)).rows[0])
    .toEqual({ allowed: false });
});

it('shares the mailbox 50-per-24-hour quota with existing agent email attempts', async () => {
  const result = await db.query<{ id: string }>(`select connect_private_gmail('${owner}','agent@example.invalid','r','a',now()) as id`);
  const connection = result.rows[0]!.id;
  await db.query(`insert into agent_email_attempts(id,connection_id,created_at)
    select gen_random_uuid(),$1,clock_timestamp() from generate_series(1,49)`, [connection]);
  const claim = `select claim_private_gmail_send($1,$2,$3,$4,$5) as result`;
  const first = 'bbbbbbbb-bbbb-4bbb-8bbb-bbbbbbbbbbbb';
  const firstRfc = `<crm-private-${first}@example.invalid>`;
  expect((await db.query(claim, [owner, connection, first, 'c'.repeat(64), firstRfc])).rows[0]?.result)
    .toEqual({ status: 'claimed' });
  const second = 'cccccccc-cccc-4ccc-8ccc-cccccccccccc';
  expect((await db.query(claim, [owner, connection, second, 'd'.repeat(64), `<crm-private-${second}@example.invalid>`])).rows[0]?.result)
    .toEqual({ status: 'rate_limit' });
  await expect(db.query(`insert into agent_email_attempts(id,connection_id)
    values(gen_random_uuid(),$1)`, [connection])).rejects.toMatchObject({ code: 'PT429' });
});
