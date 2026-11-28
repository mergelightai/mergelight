-- Antigravity, Google's agent CLI, can review and check too. The checks are dropped by what they say,
-- not by name, so a database whose checks got other names than Postgres's own still takes the new ones.
do $$
declare c record;
begin
  for c in
    select conname from pg_constraint
    where conrelid = 'reviews'::regclass and contype = 'c' and pg_get_constraintdef(oid) ~ '(provider|verifier)\M.*codex'
  loop
    execute format('alter table reviews drop constraint %I', c.conname);
  end loop;
end $$;
alter table reviews add constraint reviews_provider_check check (provider in ('codex', 'claude', 'antigravity'));
alter table reviews add constraint reviews_verifier_check check (verifier in ('codex', 'claude', 'antigravity'));
