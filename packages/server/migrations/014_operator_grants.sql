-- Plans granted directly by the server operator (from the Admin view), without a Paddle subscription.
-- Checked alongside CONNECT_ORGS and JOBS_ORGS env vars in plan.ts.
-- An org's own transaction can read its own row; only an operator transaction (mergelight.admin = 'on')
-- can list or modify grants across orgs, and read high-level org/billing/review summaries.

-- Distinguishes an org row created solely by an operator grant (never opted into public-only or paid billing)
-- so revoking the grant stops collecting reviews cleanly without deleting stored data.
alter table orgs add column grant_only boolean not null default false;

create table operator_grants (
  org_id bigint primary key,
  org_login text not null,
  plan text not null check (plan in ('light', 'pro')),
  note text,
  granted_by text not null,
  updated_at timestamptz not null default now()
);

alter table operator_grants enable row level security;
alter table operator_grants force row level security;

create policy own_org_read on operator_grants
  for select
  using (org_id = current_org() or current_setting('mergelight.admin', true) = 'on');

create policy admin_write on operator_grants
  for all
  using (current_setting('mergelight.admin', true) = 'on')
  with check (current_setting('mergelight.admin', true) = 'on');

-- Read-only cross-org visibility for operator overview queries (never rules, memories, skills, or checks).
create policy admin_read on orgs for select using (current_setting('mergelight.admin', true) = 'on');
create policy admin_read on billing for select using (current_setting('mergelight.admin', true) = 'on');
create policy admin_read on repos for select using (current_setting('mergelight.admin', true) = 'on');
create policy admin_read on reviews for select using (current_setting('mergelight.admin', true) = 'on');
create policy admin_read on ai_settings for select using (current_setting('mergelight.admin', true) = 'on');
