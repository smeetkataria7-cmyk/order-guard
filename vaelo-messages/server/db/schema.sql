-- Vaelo Messages schema. Safe to run on every boot (idempotent).

create table if not exists orgs (
  id                 serial primary key,
  name               text not null,
  plan               text not null default 'free',       -- free | pro | premium
  wa_phone_number_id text,                               -- WhatsApp Cloud API sender id
  ig_account_id      text,                               -- Instagram messaging account id
  created_at         timestamptz not null default now()
);

create table if not exists users (
  id            serial primary key,
  org_id        integer not null references orgs(id) on delete cascade,
  email         text not null unique,
  name          text not null,
  role          text not null default 'agent',          -- owner | admin | agent
  password_hash text not null,
  created_at    timestamptz not null default now()
);

create table if not exists contacts (
  id          serial primary key,
  org_id      integer not null references orgs(id) on delete cascade,
  channel     text not null,                            -- whatsapp | instagram
  external_id text not null,                            -- phone number or IG scoped user id
  name        text not null,
  stage       text not null default 'Lead',
  created_at  timestamptz not null default now(),
  unique (org_id, channel, external_id)
);

create table if not exists conversations (
  id          serial primary key,
  org_id      integer not null references orgs(id) on delete cascade,
  contact_id  integer not null references contacts(id) on delete cascade,
  channel     text not null,
  status      text not null default 'open',             -- open | pending | closed
  assignee_id integer references users(id) on delete set null,
  unread      boolean not null default true,
  updated_at  timestamptz not null default now(),
  unique (org_id, contact_id, channel)
);

create table if not exists messages (
  id              serial primary key,
  org_id          integer not null references orgs(id) on delete cascade,
  conversation_id integer not null references conversations(id) on delete cascade,
  contact_id      integer not null references contacts(id) on delete cascade,
  direction       text not null,                        -- in | out
  body            text not null,
  auto            boolean not null default false,       -- sent by a keyword rule
  external_id     text,                                 -- Meta message id
  created_at      timestamptz not null default now()
);
create index if not exists messages_conv_idx on messages (conversation_id, created_at);
create index if not exists messages_contact_month_idx on messages (contact_id, created_at);

create table if not exists rules (
  id         serial primary key,
  org_id     integer not null references orgs(id) on delete cascade,
  channel    text not null,
  keyword    text not null,
  reply      text not null,
  enabled    boolean not null default true,
  created_at timestamptz not null default now()
);

-- Password reset and email verification tokens (store only a hash of the token).
create table if not exists auth_tokens (
  token_hash text primary key,
  user_id    integer not null references users(id) on delete cascade,
  kind       text not null,                             -- reset | verify
  expires_at timestamptz not null,
  used_at    timestamptz
);

-- Billing and verification state.
alter table orgs add column if not exists stripe_customer_id text;
alter table orgs add column if not exists stripe_subscription_id text;
alter table orgs add column if not exists plan_status text not null default 'active';
alter table users add column if not exists email_verified_at timestamptz;
