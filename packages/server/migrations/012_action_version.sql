-- Track which Mergelight release each repository last reviewed on and whether its workflow is
-- pinned to a commit SHA, so the dashboard can warn when pinned repositories fall behind @v0.
alter table repos
  add column action_version text,
  add column action_pinned boolean;

alter table reviews
  add column action_version text,
  add column action_pinned boolean;
