import { readFile } from 'node:fs/promises';
import { PGlite } from '@electric-sql/pglite';
import { expect, it } from 'vitest';

it.each([
  ['source', 'prior_policy_id'],
  ['prior_policy_id', 'source'],
])('preserves the existing renewal view order: %s, %s', async (first, second) => {
  const db = new PGlite();
  try {
    await db.exec(`
      create role anon; create role authenticated; create role service_role;
      create table public.clients (id uuid primary key, full_name text, email text, phone text, address text);
      create table public.agency_members (user_id uuid, email text, active boolean);
      create table public.policies (id uuid primary key, client_id uuid, insured_name text, phone text, email text,
        address text, carrier text, line_of_business text, premium numeric, policy_number text, effective_date date,
        renewal_date date, status text, created_at timestamptz, account_id uuid, sub_type text, expiration_date date,
        billing_type text, source text, prior_policy_id uuid);
      create table public.tasks (id uuid primary key default gen_random_uuid(), subject text, description text, due_date date,
        status text, priority text, kind text, related_type text, related_id uuid, account_id uuid, assignee text,
        renewal_policy_id uuid, renewal_term date, renewal_canonical boolean, completed_at timestamptz, automation_provenance jsonb);
      create view public.renewals with (security_invoker = true) as
        select id,client_id,insured_name,phone,email,address,carrier,line_of_business,premium,policy_number,effective_date,
          renewal_date,status,created_at,account_id,sub_type,expiration_date,billing_type,${first},${second},
          null::text as renewal_bucket from public.policies;
    `);
    await db.exec(await readFile(new URL('../../../supabase/migrations/20261105260000_renewal_review_lifecycle.sql', import.meta.url), 'utf8'));
    const result = await db.query<{ column_name: string }>(`select column_name from information_schema.columns
      where table_schema='public' and table_name='renewals' and ordinal_position between 19 and 22 order by ordinal_position`);
    expect(result.rows.map((row) => row.column_name)).toEqual([first, second, 'renewal_bucket', 'renewal_on']);
    await db.exec(`insert into public.policies(id,insured_name,status,renewal_date,source)
      values('22222222-2222-4222-8222-222222222222','Synthetic','active',current_date,'manual')`);
    const rows = await db.query<{ source: string; prior_policy_id: string | null; renewal_on: string }>(
      'select source,prior_policy_id,renewal_on from public.renewals');
    expect(rows.rows).toHaveLength(1);
    expect(rows.rows[0]).toMatchObject({ source: 'manual', prior_policy_id: null });
    expect(rows.rows[0].renewal_on).toBeTruthy();
  } finally {
    await db.close();
  }
});
