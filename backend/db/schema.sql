-- Omega Portfolio Tracker — Neon schema (idempotent, safe to run several times)

CREATE SEQUENCE IF NOT EXISTS tx_seq;

CREATE TABLE IF NOT EXISTS transactions (
  owner_hash   TEXT        NOT NULL,            -- SHA-256 of the device secret; no personal data
  id           UUID        NOT NULL,            -- generated on the device
  asset_id     TEXT        NOT NULL,
  symbol       TEXT        NOT NULL,
  name         TEXT        NOT NULL,
  category     TEXT        NOT NULL CHECK (category IN ('crypto', 'stock')),
  type         TEXT        NOT NULL CONSTRAINT transactions_type_check CHECK (type IN ('buy', 'sell', 'stake', 'unstake', 'reward', 'airdrop', 'transfer_in', 'transfer_out')),
  quantity     DOUBLE PRECISION NOT NULL CHECK (quantity >= 0),
  price_usd    DOUBLE PRECISION NOT NULL CHECK (price_usd >= 0),
  fee_usd      DOUBLE PRECISION NOT NULL DEFAULT 0 CHECK (fee_usd >= 0),
  exchange     TEXT        NOT NULL DEFAULT '',
  notes        TEXT        NOT NULL DEFAULT '',
  executed_at  TIMESTAMPTZ NOT NULL,
  updated_at   TIMESTAMPTZ NOT NULL,             -- client clock, used for last-write-wins
  deleted      BOOLEAN     NOT NULL DEFAULT FALSE,
  server_seq   BIGINT      NOT NULL DEFAULT nextval('tx_seq'),  -- sync cursor
  received_at  TIMESTAMPTZ NOT NULL DEFAULT now(),
  PRIMARY KEY (owner_hash, id)
);

CREATE INDEX IF NOT EXISTS transactions_owner_seq_idx ON transactions (owner_hash, server_seq);

-- v2: trading venue, pair and quote currency (idempotent)
ALTER TABLE transactions ADD COLUMN IF NOT EXISTS exchange_id TEXT NOT NULL DEFAULT '';
ALTER TABLE transactions ADD COLUMN IF NOT EXISTS pair TEXT NOT NULL DEFAULT '';
ALTER TABLE transactions ADD COLUMN IF NOT EXISTS quote_currency TEXT NOT NULL DEFAULT 'USD';
ALTER TABLE transactions ADD COLUMN IF NOT EXISTS price_quote DOUBLE PRECISION;
ALTER TABLE transactions ADD COLUMN IF NOT EXISTS fee_quote DOUBLE PRECISION;

-- v4: optional accounts (Sign in with Apple, Google, email code). Backups of an account use owner_hash = 'acct:<id>'.
CREATE TABLE IF NOT EXISTS accounts (
  id         UUID        PRIMARY KEY,
  email      TEXT        NOT NULL DEFAULT '',
  created_at TIMESTAMPTZ NOT NULL DEFAULT now()
);

CREATE TABLE IF NOT EXISTS identities (
  provider   TEXT NOT NULL CHECK (provider IN ('apple', 'google', 'email')),
  subject    TEXT NOT NULL,
  account_id UUID NOT NULL REFERENCES accounts(id) ON DELETE CASCADE,
  email      TEXT NOT NULL DEFAULT '',
  created_at TIMESTAMPTZ NOT NULL DEFAULT now(),
  PRIMARY KEY (provider, subject)
);

CREATE INDEX IF NOT EXISTS identities_email_idx ON identities (lower(email));

CREATE TABLE IF NOT EXISTS sessions (
  token_hash TEXT PRIMARY KEY,                  -- SHA-256 of the session token; the token stays on the device
  account_id UUID NOT NULL REFERENCES accounts(id) ON DELETE CASCADE,
  created_at TIMESTAMPTZ NOT NULL DEFAULT now()
);

CREATE TABLE IF NOT EXISTS email_codes (
  email      TEXT PRIMARY KEY,
  code_hash  TEXT NOT NULL,
  expires_at TIMESTAMPTZ NOT NULL,
  sent_at    TIMESTAMPTZ NOT NULL DEFAULT now(),
  attempts   INT NOT NULL DEFAULT 0
);
