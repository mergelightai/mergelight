-- Which AI reviews pull requests and which AI checks the findings, set on the dashboard.
-- repo_id null is the org default; a non-null repo_id overrides it for that repository.
create table ai_settings (
  id bigint generated always as identity primary key,
  org_id bigint not null references orgs (id) on delete cascade,
  repo_id bigint,
  provider text check (provider in ('codex', 'claude', 'antigravity')),
  model text,
  verify_with text check (verify_with in ('codex', 'claude', 'antigravity')),
  verify_model text,
  effort text check (effort in ('low', 'medium', 'high')),
  updated_by text not null,
  updated_by_id bigint not null,
  updated_at timestamptz not null default now(),
  foreign key (org_id, repo_id) references repos (org_id, id) on delete cascade,
  check (model is null or provider is not null),
  check (verify_model is null or verify_with is not null),
  check (provider is not null or verify_with is not null or effort is not null)
);
create unique index ai_settings_org_default on ai_settings (org_id) where repo_id is null;
create unique index ai_settings_repo on ai_settings (org_id, repo_id) where repo_id is not null;

alter table ai_settings enable row level security;
alter table ai_settings force row level security;
create policy own_org on ai_settings using (org_id = current_org()) with check (org_id = current_org());
