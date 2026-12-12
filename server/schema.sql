CREATE EXTENSION IF NOT EXISTS postgis;
CREATE TABLE IF NOT EXISTS accounts (
 id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
 email text UNIQUE NOT NULL, password text NOT NULL,
 role text NOT NULL DEFAULT 'user' CHECK (role IN ('user','officer','admin')),
 verified boolean NOT NULL DEFAULT false
);
CREATE TABLE IF NOT EXISTS challenges (
 id uuid PRIMARY KEY, account_id uuid NOT NULL REFERENCES accounts ON DELETE CASCADE,
 purpose text NOT NULL, digest text NOT NULL, expires timestamptz NOT NULL,
 attempts integer NOT NULL DEFAULT 0, used boolean NOT NULL DEFAULT false
);
ALTER TABLE accounts ADD COLUMN IF NOT EXISTS session_version integer NOT NULL DEFAULT 0;
CREATE TABLE IF NOT EXISTS jurisdiction (
 id integer PRIMARY KEY CHECK (id=1), geom geometry(Polygon,4326) NOT NULL
);
CREATE TABLE IF NOT EXISTS reports (
 id uuid PRIMARY KEY, owner uuid NOT NULL REFERENCES accounts,
 description text NOT NULL, point geometry(Point,4326) NOT NULL,
 created timestamptz NOT NULL DEFAULT now(),
 status text NOT NULL DEFAULT 'received' CHECK(status IN ('received','review','approved','rejected','resolved')),
 scan text NOT NULL DEFAULT 'pending' CHECK(scan IN ('pending','clean','infected','error')),
 processed boolean NOT NULL DEFAULT false,
 reason text, detections jsonb NOT NULL DEFAULT '[]'
);
CREATE INDEX IF NOT EXISTS reports_owner_idx ON reports(owner,created DESC);
CREATE INDEX IF NOT EXISTS reports_pending_idx ON reports(created,owner) WHERE NOT processed;
CREATE TABLE IF NOT EXISTS quarantine (
 id uuid PRIMARY KEY REFERENCES reports ON DELETE CASCADE, data bytea NOT NULL
);
CREATE TABLE IF NOT EXISTS published (
 id uuid PRIMARY KEY REFERENCES reports ON DELETE CASCADE, data bytea NOT NULL
);
CREATE TABLE IF NOT EXISTS audit (
 id bigint GENERATED ALWAYS AS IDENTITY PRIMARY KEY, at timestamptz NOT NULL DEFAULT now(),
 actor uuid, action text NOT NULL, subject uuid, detail jsonb NOT NULL
);
CREATE TABLE IF NOT EXISTS outbox (
 id bigint GENERATED ALWAYS AS IDENTITY PRIMARY KEY, recipient text NOT NULL,
 subject text NOT NULL, body text NOT NULL, sent timestamptz,
 tries integer NOT NULL DEFAULT 0, next_try timestamptz NOT NULL DEFAULT now()
);
