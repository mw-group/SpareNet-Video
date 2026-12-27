-- Every table of this service starts with video_. The shared account system is never written to.

-- A local copy of who has signed in here: id and e-mail come from the shared account system.
create table if not exists video_users (
  id text primary key,
  email text not null unique,
  name text not null,
  created_at text not null
);

-- What a user chose to be shown as here. The name in video_users comes from the shared account at every
-- sign-in and is never written by us; this row, when there is one, is shown in its place.
create table if not exists video_profiles (
  user_id text primary key references video_users(id),
  name text not null default '',
  avatar text,
  bio text not null default '',
  country text not null default '',
  city text not null default '',
  role text not null default '',
  use text not null default '',
  level text not null default '',
  -- The last sign-in: when, and by which way (email, google, line, ...).
  seen_at text,
  seen_by text not null default '',
  updated_at text not null
);

-- The people who run the service besides the ones named in the configuration (those are the highest level
-- and are never kept here). level: ops | finance.
create table if not exists video_admins (
  email text primary key,
  level text not null,
  added_by text not null,
  added_at text not null
);

-- Everything a person who runs the service changed, in the order it happened. Never edited.
create table if not exists video_admin_log (
  id integer primary key autoincrement,
  at text not null,
  email text not null,
  level text not null,
  action text not null,
  detail text not null default ''
);

create table if not exists video_sessions (
  token text primary key,
  user_id text not null references video_users(id),
  expires_at text not null
);

create table if not exists video_projects (
  id text primary key,
  user_id text not null references video_users(id),
  title text not null,
  idea text not null,
  style text not null,
  aspect text not null,
  seconds integer not null,
  created_at text not null
);
create index if not exists video_projects_user on video_projects(user_id, created_at);

-- One thing that gets made: the script, a character's design, a shot's video, the final film.
-- key names it inside its project (for example "char:c1:design") and survives a new script.
create table if not exists video_nodes (
  id text primary key,
  project_id text not null references video_projects(id),
  step text not null,
  kind text not null,
  key text not null,
  title text not null,
  status text not null,
  version_id text,
  sort integer not null default 0,
  error text,
  unique (project_id, key)
);

-- node_id needs on_id to be confirmed before it can be made.
create table if not exists video_deps (
  node_id text not null references video_nodes(id),
  on_id text not null references video_nodes(id),
  primary key (node_id, on_id)
);

-- Making a node again adds a version; older ones stay. uses = which version of each needed node went in.
create table if not exists video_versions (
  id text primary key,
  node_id text not null references video_nodes(id),
  n integer not null,
  data text not null,
  file text,
  mime text,
  uses text not null,
  model text not null,
  cost integer not null,
  note text not null default '',
  created_at text not null
);
create index if not exists video_versions_node on video_versions(node_id, n);

-- One call to a model. held = money set aside for it until it ends.
create table if not exists video_jobs (
  id text primary key,
  node_id text not null references video_nodes(id),
  user_id text not null references video_users(id),
  adapter text not null,
  request text not null,
  uses text not null,
  external_id text,
  status text not null,
  tries integer not null default 0,
  held integer not null,
  note text not null default '',
  error text,
  created_at text not null,
  done_at text
);
create index if not exists video_jobs_open on video_jobs(status, created_at);

-- What the project's side column shows: what happened, in order.
create table if not exists video_messages (
  id integer primary key autoincrement,
  project_id text not null references video_projects(id),
  role text not null,
  code text not null,
  detail text not null default '{}',
  created_at text not null
);

-- Money, in millionths of a US dollar. The balance of a user is the sum of amount; what is set aside for running jobs is the sum of held.
create table if not exists video_ledger (
  id integer primary key autoincrement,
  user_id text not null references video_users(id),
  kind text not null,
  amount integer not null,
  held integer not null,
  job_id text,
  note text not null default '',
  created_at text not null
);
create index if not exists video_ledger_user on video_ledger(user_id);

-- Pictures, clips and sound made locally. In production these go to object storage instead.
create table if not exists video_files (
  id text primary key,
  mime text not null,
  encoding text not null,
  body text not null,
  created_at text not null
);

-- What the service itself paid the model companies, one row per call, in millionths of a US dollar.
create table if not exists video_spend (
  id integer primary key autoincrement,
  at text not null,
  what text not null,
  model text not null,
  micro integer not null
);

-- Where the user put a node on the canvas. A node without a row sits where the automatic layout puts it.
create table if not exists video_layout (
  node_id text primary key references video_nodes(id),
  x real not null,
  y real not null
);

-- Nodes the user asked to bring up to date in one go: each is made again as soon as what it needs is
-- confirmed, and is confirmed by itself when it comes back.
create table if not exists video_auto (
  node_id text primary key references video_nodes(id)
);

-- Projects the user handed over to be finished without asking: every step is started as soon as it can
-- start and confirmed as soon as it comes back, until the film is there or something stops the run.
-- Projects whose clips and film are made in the larger picture size. A project without a row is standard.
create table if not exists video_quality (
  project_id text primary key references video_projects(id),
  quality text not null
);

-- Projects whose film is made without subtitles. A project without a row gets its lines and captions burnt in.
create table if not exists video_no_subtitles (
  project_id text primary key references video_projects(id)
);

create table if not exists video_pilot (
  project_id text primary key references video_projects(id)
);

-- Finished films the people who run the service chose to show on the public pages (state 'shown').
-- Makers cannot put a film there themselves.
create table if not exists video_works (
  project_id text primary key references video_projects(id),
  state text not null,
  at text not null
);

-- What a node was (to confirm, or confirmed) before it went out of date, so that it can go back to that
-- when it turns out that nothing it was made from has changed after all.
create table if not exists video_was (
  node_id text primary key references video_nodes(id),
  status text not null
);

-- What the people who run the service set: prices and which model each kind of work goes to.
create table if not exists video_settings (
  key text primary key,
  value text not null
);

-- A picture of the user's own that a node is made from, with what the user asked for in words. Every
-- later version of the node starts from it too, until the user takes it away.
create table if not exists video_own (
  node_id text primary key references video_nodes(id),
  file text not null,
  prompt text not null default '',
  exact integer not null default 0
);

-- A node the user put on the canvas by hand: what it is made from in words, and for a clip how long it is.
-- For a note the words are the note itself.
create table if not exists video_free (
  node_id text primary key references video_nodes(id),
  prompt text not null,
  seconds integer not null default 0
);

-- A clip of the user's own that goes into the final film, after the shot named (empty = before the first).
create table if not exists video_extra (
  node_id text primary key references video_nodes(id),
  after text not null
);

-- One payment at Stripe that went into a balance. id = Stripe's payment intent, so a payment reported twice
-- is counted once. amount and refunded are millionths of a US dollar.
create table if not exists video_payments (
  id text primary key,
  session text not null,
  user_id text not null references video_users(id),
  amount integer not null,
  refunded integer not null default 0,
  created_at text not null
);

-- What the content check stopped: who tried, at which gate (text | upload | made), which rule, and the
-- first words of the text when it was text. counts = 0 once the account was restored by hand.
create table if not exists video_blocks (
  id integer primary key autoincrement,
  user_id text not null,
  project_id text,
  gate text not null,
  kind text not null,
  note text not null default '',
  excerpt text not null default '',
  counts integer not null default 1,
  at text not null
);
create index if not exists video_blocks_user on video_blocks (user_id, counts);

-- Accounts that may look but no longer make anything. reason: strikes | minor | a note by staff.
create table if not exists video_suspended (
  user_id text primary key,
  reason text not null,
  by text not null,
  at text not null
);

-- Who agreed to which version of the terms, and when. Agreeing includes stating to be 18 or older.
create table if not exists video_agreed (
  user_id text not null,
  version text not null,
  at text not null,
  primary key (user_id, version)
);

-- Which steps of migrate.ts this database has had. Changes to existing tables are made there, not here.
create table if not exists video_migrations (
  id text primary key,
  at text not null
);

-- How often something was done in the current stretch of time (see limits.ts). key = "<what>:<who>".
create table if not exists video_rate (
  key text primary key,
  window integer not null,
  n integer not null
);

-- Accounts whose owner deleted them here: what they made is gone, the account's books stay without a name.
create table if not exists video_left (
  user_id text primary key,
  at text not null
);
