/**
 * Unified Postgres access.
 * - Prod: real Postgres via `pg` when DATABASE_URL is set.
 * - Dev:  embedded Postgres (PGlite) persisted to `.pglite/` — zero setup,
 *   same SQL ($1 placeholders), so switching to prod is only a driver swap.
 *
 * Server-only: never import from Client Components.
 */

type QueryResult<T> = { rows: T[] };
interface Client {
  transaction?<T>(work:(client:Client)=>Promise<T>):Promise<T>;
  query<T = Record<string, unknown>>(text: string, params?: unknown[]): Promise<QueryResult<T>>;
}

const SCHEMA = `
CREATE TABLE IF NOT EXISTS users (
  id TEXT PRIMARY KEY,
  phone TEXT UNIQUE NOT NULL,
  name TEXT,
  email TEXT,
  role TEXT NOT NULL DEFAULT 'client',
  created_at TIMESTAMPTZ NOT NULL DEFAULT now()
);
CREATE TABLE IF NOT EXISTS sessions (
  token TEXT PRIMARY KEY,
  user_id TEXT NOT NULL REFERENCES users(id) ON DELETE CASCADE,
  expires_at TIMESTAMPTZ NOT NULL,
  created_at TIMESTAMPTZ NOT NULL DEFAULT now()
);
CREATE TABLE IF NOT EXISTS otp_codes (
  id TEXT PRIMARY KEY,
  phone TEXT NOT NULL,
  code_hash TEXT NOT NULL,
  expires_at TIMESTAMPTZ NOT NULL,
  attempts INT NOT NULL DEFAULT 0,
  created_at TIMESTAMPTZ NOT NULL DEFAULT now()
);
CREATE TABLE IF NOT EXISTS bookings (
  id TEXT PRIMARY KEY,
  user_id TEXT NOT NULL REFERENCES users(id) ON DELETE CASCADE,
  data JSONB NOT NULL,
  status TEXT NOT NULL DEFAULT 'searching',
  total INT NOT NULL DEFAULT 0,
  paid BOOLEAN NOT NULL DEFAULT false,
  payment_id TEXT,
  assignee_id TEXT REFERENCES users(id) ON DELETE SET NULL,
  created_at TIMESTAMPTZ NOT NULL DEFAULT now()
);
CREATE TABLE IF NOT EXISTS bonus_ledger (
  id TEXT PRIMARY KEY,
  user_id TEXT NOT NULL REFERENCES users(id) ON DELETE CASCADE,
  amount INT NOT NULL,
  reason TEXT NOT NULL,
  booking_id TEXT,
  created_at TIMESTAMPTZ NOT NULL DEFAULT now()
);
CREATE TABLE IF NOT EXISTS reviews (
  id TEXT PRIMARY KEY,
  booking_id TEXT UNIQUE NOT NULL REFERENCES bookings(id) ON DELETE CASCADE,
  user_id TEXT NOT NULL REFERENCES users(id) ON DELETE CASCADE,
  executor_id TEXT REFERENCES users(id) ON DELETE SET NULL,
  rating INT NOT NULL,
  text TEXT,
  service TEXT,
  created_at TIMESTAMPTZ NOT NULL DEFAULT now()
);
CREATE TABLE IF NOT EXISTS gift_certificates (
  id TEXT PRIMARY KEY,
  code TEXT UNIQUE NOT NULL,
  amount INT NOT NULL,
  status TEXT NOT NULL DEFAULT 'pending',
  buyer_id TEXT REFERENCES users(id) ON DELETE SET NULL,
  buyer_name TEXT,
  message TEXT,
  payment_id TEXT,
  redeemed_by TEXT REFERENCES users(id) ON DELETE SET NULL,
  created_at TIMESTAMPTZ NOT NULL DEFAULT now(),
  redeemed_at TIMESTAMPTZ
);
CREATE TABLE IF NOT EXISTS promo_codes (
  id TEXT PRIMARY KEY,
  code TEXT UNIQUE NOT NULL,
  discount_type TEXT NOT NULL,
  value INT NOT NULL,
  active BOOLEAN NOT NULL DEFAULT true,
  max_uses INT NOT NULL DEFAULT 0,
  used_count INT NOT NULL DEFAULT 0,
  min_order INT NOT NULL DEFAULT 0,
  expires_at TIMESTAMPTZ,
  created_at TIMESTAMPTZ NOT NULL DEFAULT now()
);
CREATE TABLE IF NOT EXISTS user_oauth_providers (
  id TEXT PRIMARY KEY,
  user_id TEXT NOT NULL REFERENCES users(id) ON DELETE CASCADE,
  provider TEXT NOT NULL,
  provider_id TEXT NOT NULL,
  created_at TIMESTAMPTZ NOT NULL DEFAULT now(),
  UNIQUE (provider, provider_id)
);
CREATE TABLE IF NOT EXISTS gallery (
  id TEXT PRIMARY KEY,
  booking_id TEXT REFERENCES bookings(id) ON DELETE SET NULL,
  before_url TEXT NOT NULL,
  after_url TEXT NOT NULL,
  title TEXT,
  cleaning_type TEXT,
  published BOOLEAN NOT NULL DEFAULT false,
  created_by TEXT REFERENCES users(id) ON DELETE SET NULL,
  created_at TIMESTAMPTZ NOT NULL DEFAULT now()
);
CREATE TABLE IF NOT EXISTS payouts (
  id TEXT PRIMARY KEY,
  executor_id TEXT NOT NULL REFERENCES users(id) ON DELETE CASCADE,
  amount INT NOT NULL,
  note TEXT,
  created_by TEXT REFERENCES users(id) ON DELETE SET NULL,
  created_at TIMESTAMPTZ NOT NULL DEFAULT now()
);
ALTER TABLE payouts ADD COLUMN IF NOT EXISTS booking_id TEXT REFERENCES bookings(id) ON DELETE SET NULL;
ALTER TABLE payouts ADD COLUMN IF NOT EXISTS transfer_ref TEXT;
CREATE UNIQUE INDEX IF NOT EXISTS payouts_pro_booking_idx ON payouts(booking_id) WHERE booking_id IS NOT NULL;
CREATE UNIQUE INDEX IF NOT EXISTS payouts_pro_transfer_idx ON payouts(transfer_ref) WHERE transfer_ref IS NOT NULL;
CREATE TABLE IF NOT EXISTS pro_executor_access (
  executor_id TEXT NOT NULL REFERENCES users(id) ON DELETE CASCADE,
  district TEXT NOT NULL,
  service TEXT NOT NULL,
  PRIMARY KEY(executor_id,district,service)
);
CREATE TABLE IF NOT EXISTS pro_jobs (
  booking_id TEXT PRIMARY KEY REFERENCES bookings(id) ON DELETE CASCADE,
  district TEXT NOT NULL,
  public_lat DOUBLE PRECISION NOT NULL,
  public_lng DOUBLE PRECISION NOT NULL,
  lat DOUBLE PRECISION NOT NULL,
  lng DOUBLE PRECISION NOT NULL,
  fee INT NOT NULL CHECK(fee > 0),
  start_at TIMESTAMPTZ NOT NULL,
  end_at TIMESTAMPTZ NOT NULL,
  started_at TIMESTAMPTZ,
  finished_at TIMESTAMPTZ,
  report JSONB,
  CHECK(end_at > start_at)
);
CREATE TABLE IF NOT EXISTS pro_gps_points (
  booking_id TEXT NOT NULL REFERENCES pro_jobs(booking_id) ON DELETE CASCADE,
  point_id UUID NOT NULL,
  recorded_at TIMESTAMPTZ NOT NULL,
  lat DOUBLE PRECISION NOT NULL,
  lng DOUBLE PRECISION NOT NULL,
  PRIMARY KEY(booking_id,point_id)
);
CREATE TABLE IF NOT EXISTS pro_referral_codes (
  executor_id TEXT PRIMARY KEY REFERENCES users(id) ON DELETE CASCADE,
  code TEXT NOT NULL UNIQUE
);
CREATE TABLE IF NOT EXISTS pro_referrals (
  invitee_id TEXT PRIMARY KEY REFERENCES users(id) ON DELETE CASCADE,
  sponsor_id TEXT NOT NULL REFERENCES users(id) ON DELETE CASCADE,
  created_at TIMESTAMPTZ NOT NULL DEFAULT now(),
  deadline TIMESTAMPTZ NOT NULL,
  target INT NOT NULL,
  amount INT NOT NULL,
  approved_at TIMESTAMPTZ,
  credited_at TIMESTAMPTZ,
  CHECK(invitee_id<>sponsor_id)
);
CREATE TABLE IF NOT EXISTS pro_incidents (
  id TEXT PRIMARY KEY,
  booking_id TEXT NOT NULL REFERENCES pro_jobs(booking_id) ON DELETE CASCADE,
  executor_id TEXT NOT NULL REFERENCES users(id) ON DELETE CASCADE,
  message TEXT NOT NULL,
  created_at TIMESTAMPTZ NOT NULL DEFAULT now(),
  resolved_at TIMESTAMPTZ,
  resolution TEXT,
  resolved_by TEXT REFERENCES users(id) ON DELETE SET NULL
);
CREATE TABLE IF NOT EXISTS pro_receipts (
  booking_id TEXT PRIMARY KEY REFERENCES pro_jobs(booking_id) ON DELETE CASCADE,
  executor_id TEXT NOT NULL REFERENCES users(id) ON DELETE CASCADE,
  url TEXT NOT NULL UNIQUE,
  amount INT NOT NULL CHECK(amount > 0),
  created_at TIMESTAMPTZ NOT NULL DEFAULT now(),
  reviewed_at TIMESTAMPTZ,
  reviewed_by TEXT REFERENCES users(id) ON DELETE SET NULL
);
CREATE TABLE IF NOT EXISTS pro_events (
  id BIGSERIAL PRIMARY KEY,
  booking_id TEXT NOT NULL REFERENCES bookings(id) ON DELETE CASCADE,
  recipient_id TEXT NOT NULL REFERENCES users(id) ON DELETE CASCADE,
  kind TEXT NOT NULL,
  created_at TIMESTAMPTZ NOT NULL DEFAULT now(),
  read_at TIMESTAMPTZ,
  dismissed_at TIMESTAMPTZ
);
CREATE INDEX IF NOT EXISTS pro_events_recipient_idx ON pro_events(recipient_id,id DESC);
CREATE INDEX IF NOT EXISTS pro_points_recorded_idx ON pro_gps_points(booking_id,recorded_at);
-- pet-care subdomain: saved dog profiles reused across walk orders
CREATE TABLE IF NOT EXISTS pets (
  id TEXT PRIMARY KEY,
  user_id TEXT NOT NULL REFERENCES users(id) ON DELETE CASCADE,
  name TEXT NOT NULL,
  breed TEXT,
  gender TEXT,
  birthday TEXT,
  weight INT,
  has JSONB NOT NULL DEFAULT '[]',
  clinic TEXT,
  has_illness BOOLEAN NOT NULL DEFAULT false,
  illness_text TEXT,
  behavior JSONB NOT NULL DEFAULT '{}',
  created_at TIMESTAMPTZ NOT NULL DEFAULT now(),
  updated_at TIMESTAMPTZ NOT NULL DEFAULT now()
);
CREATE INDEX IF NOT EXISTS pets_user_idx ON pets(user_id);
-- idempotent migrations for existing databases
ALTER TABLE users ADD COLUMN IF NOT EXISTS role TEXT NOT NULL DEFAULT 'client';
ALTER TABLE users ADD COLUMN IF NOT EXISTS bonus_balance INT NOT NULL DEFAULT 0;
ALTER TABLE users ADD COLUMN IF NOT EXISTS ref_code TEXT;
ALTER TABLE users ADD COLUMN IF NOT EXISTS referred_by TEXT REFERENCES users(id) ON DELETE SET NULL;
ALTER TABLE users ADD COLUMN IF NOT EXISTS referrer_credited BOOLEAN NOT NULL DEFAULT false;
CREATE UNIQUE INDEX IF NOT EXISTS users_ref_code_idx ON users(ref_code);
ALTER TABLE bookings ADD COLUMN IF NOT EXISTS assignee_id TEXT REFERENCES users(id) ON DELETE SET NULL;
ALTER TABLE bookings ADD COLUMN IF NOT EXISTS bonus_used INT NOT NULL DEFAULT 0;
ALTER TABLE bookings ADD COLUMN IF NOT EXISTS promo_code TEXT;
ALTER TABLE bookings ADD COLUMN IF NOT EXISTS promo_discount INT NOT NULL DEFAULT 0;
ALTER TABLE bookings ADD COLUMN IF NOT EXISTS recurring_spawned BOOLEAN NOT NULL DEFAULT false;
ALTER TABLE users ADD COLUMN IF NOT EXISTS preferred_executor_id TEXT REFERENCES users(id) ON DELETE SET NULL;
-- OAuth (VK / Яндекс): пользователи входят без телефона, с аватаром провайдера
ALTER TABLE users ADD COLUMN IF NOT EXISTS avatar_url TEXT;
ALTER TABLE users ALTER COLUMN phone DROP NOT NULL;
-- executor payout requisites (manual payouts)
ALTER TABLE users ADD COLUMN IF NOT EXISTS payout_details TEXT;
ALTER TABLE users ADD COLUMN IF NOT EXISTS inn TEXT;
-- email + password auth (scrypt hash "salt:hash")
ALTER TABLE users ADD COLUMN IF NOT EXISTS password_hash TEXT;
-- password reset tokens (sha256 of the emailed token)
CREATE TABLE IF NOT EXISTS password_reset_tokens (
  id TEXT PRIMARY KEY,
  user_id TEXT NOT NULL REFERENCES users(id) ON DELETE CASCADE,
  token_hash TEXT NOT NULL,
  expires_at TIMESTAMPTZ NOT NULL,
  created_at TIMESTAMPTZ NOT NULL DEFAULT now()
);
CREATE INDEX IF NOT EXISTS password_reset_token_idx ON password_reset_tokens(token_hash);
-- sitter/walker job applications (анкеты сотрудников)
CREATE TABLE IF NOT EXISTS sitter_applications (
  id TEXT PRIMARY KEY,
  user_id TEXT REFERENCES users(id) ON DELETE SET NULL,
  full_name TEXT,
  phone TEXT,
  email TEXT,
  data JSONB NOT NULL,
  status TEXT NOT NULL DEFAULT 'new',
  created_at TIMESTAMPTZ NOT NULL DEFAULT now()
);
CREATE INDEX IF NOT EXISTS sitter_applications_created_idx ON sitter_applications(created_at DESC);
-- recurring walk subscriptions (абонементы)
CREATE TABLE IF NOT EXISTS subscriptions (
  id TEXT PRIMARY KEY,
  user_id TEXT NOT NULL REFERENCES users(id) ON DELETE CASCADE,
  service TEXT NOT NULL DEFAULT 'vygul',
  data JSONB NOT NULL,
  schedule JSONB NOT NULL,
  amount INT NOT NULL DEFAULT 0,
  payment_method_id TEXT,
  status TEXT NOT NULL DEFAULT 'active',
  assignee_id TEXT REFERENCES users(id) ON DELETE SET NULL,
  last_run_date DATE,
  created_at TIMESTAMPTZ NOT NULL DEFAULT now()
);
CREATE INDEX IF NOT EXISTS subscriptions_user_idx ON subscriptions(user_id);
CREATE INDEX IF NOT EXISTS subscriptions_status_idx ON subscriptions(status);
-- welcome promo for new clients (idempotent)
INSERT INTO promo_codes (id, code, discount_type, value, active, min_order) VALUES ('seed-clean15', 'CLEAN15', 'percent', 15, true, 0) ON CONFLICT (code) DO NOTHING;
`;

// Prepared statements can't run multiple commands at once — split & run each.
async function ensureSchema(client: Client) {
  for (const stmt of SCHEMA.split(";")) {
    const sql = stmt.trim();
    if (sql) await client.query(sql);
  }
}

// Cache across Next.js hot reloads
const g = globalThis as unknown as { __flobyDb?: Promise<Client> };

async function createClient(): Promise<Client> {
  const url = process.env.DATABASE_URL;

  if (url) {
    const { Pool } = await import("pg");
    // keepAlive + short idle timeout so we don't hold connections Neon has
    // already dropped (serverless Postgres closes idle links).
    const pool = new Pool({ connectionString: url, keepAlive: true, idleTimeoutMillis: 10_000, max: 5 });
    pool.on("error", () => { /* swallow idle-client errors; pool evicts them */ });
    const client: Client = {
      query: (text, params) => pool.query(text, params as unknown[]) as never,
      async transaction(work) {
        const connection=await pool.connect();
        try {
          await connection.query("BEGIN");
          const result=await work({query:(text,params)=>connection.query(text,params) as never});
          await connection.query("COMMIT");
          return result;
        } catch(error){
          await connection.query("ROLLBACK");
          throw error;
        } finally {
          connection.release();
        }
      },
    };
    await ensureSchema(client);
    return client;
  }

  // No DATABASE_URL: only allowed outside production (embedded Postgres has no
  // persistent storage on serverless hosts like Vercel).
  if (process.env.NODE_ENV === "production") {
    throw new Error(
      "DATABASE_URL is required in production. Set it to a real Postgres (e.g. Neon)."
    );
  }

  // Dev: embedded Postgres
  const { PGlite } = await import("@electric-sql/pglite");
  const pg = new PGlite(process.env.WALKY_PGLITE_DIR || ".pglite");
  const client: Client = {
    query: (text, params) => pg.query(text, params) as never,
    transaction: work=>pg.transaction(tx=>work({query:(text,params)=>tx.query(text,params) as never})),
  };
  await ensureSchema(client);
  return client;
}

export function db(): Promise<Client> {
  if (!g.__flobyDb) {
    g.__flobyDb = createClient().catch((err) => {
      g.__flobyDb = undefined; // don't cache a failed init — allow retry
      throw err;
    });
  }
  return g.__flobyDb;
}

// Transient connection drops (Neon closes idle links): retry once with a fresh
// pooled connection rather than surfacing ECONNRESET to the request.
function isConnectionError(err: unknown): boolean {
  const code = (err as { code?: string })?.code;
  const msg = String((err as { message?: string })?.message ?? "");
  return (
    code === "ECONNRESET" ||
    code === "EPIPE" ||
    code === "ETIMEDOUT" ||
    code === "57P01" || // admin_shutdown
    /ECONNRESET|Connection terminated|connection closed|server closed the connection/i.test(msg)
  );
}

/** Convenience: run a query and get rows (retries once on a dropped connection). */
export async function query<T = Record<string, unknown>>(
  text: string,
  params: unknown[] = []
): Promise<T[]> {
  try {
    const client = await db();
    const res = await client.query<T>(text, params);
    return res.rows;
  } catch (err) {
    if (!isConnectionError(err)) throw err;
    const client = await db();
    const res = await client.query<T>(text, params);
    return res.rows;
  }
}

export async function queryOne<T = Record<string, unknown>>(
  text: string,
  params: unknown[] = []
): Promise<T | null> {
  const rows = await query<T>(text, params);
  return rows[0] ?? null;
}


export async function withExecutorLock<T>(id:string,work:(run:Client["query"])=>Promise<T>){
  const client=await db();
  if(!client.transaction)throw new Error("Transactions are required for executor updates");
  return client.transaction(async connection=>{
    await connection.query("SELECT id FROM users WHERE id=$1 FOR UPDATE",[id]);
    return work(connection.query.bind(connection));
  });
}
