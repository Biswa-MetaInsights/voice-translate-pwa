import { randomUUID } from 'node:crypto';
import { DatabaseSync } from 'node:sqlite';

export function openStore(path, { maxPendingPerTenant = 100 } = {}) {
  const db = new DatabaseSync(path);
  db.exec(`
    PRAGMA busy_timeout = 5000;
    PRAGMA journal_mode = WAL;
    PRAGMA synchronous = FULL;
    PRAGMA secure_delete = ON;
    CREATE TABLE IF NOT EXISTS jobs (
      id TEXT PRIMARY KEY, tenant TEXT NOT NULL, request_key TEXT NOT NULL,
      connector TEXT NOT NULL, operation TEXT NOT NULL, fingerprint TEXT NOT NULL,
      payload TEXT, state TEXT NOT NULL, attempts INTEGER NOT NULL DEFAULT 0,
      due INTEGER NOT NULL, lease_until INTEGER, lease TEXT,
      UNIQUE (tenant, request_key)
    );
    CREATE INDEX IF NOT EXISTS jobs_tenant_state ON jobs (tenant, state);
    CREATE INDEX IF NOT EXISTS jobs_due ON jobs (state, due);
    CREATE INDEX IF NOT EXISTS jobs_leases ON jobs (state, lease_until);
  `);

  const insert = db.prepare(`
    INSERT INTO jobs (id, tenant, request_key, connector, operation, fingerprint, payload, state, due)
    SELECT ?, ?, ?, ?, ?, ?, ?, 'queued', ?
    WHERE (SELECT COUNT(*) FROM jobs WHERE tenant = ? AND state IN ('queued', 'running')) < ?
    ON CONFLICT (tenant, request_key) DO NOTHING
  `);
  const findRequest = db.prepare('SELECT * FROM jobs WHERE tenant = ? AND request_key = ?');
  const get = db.prepare('SELECT * FROM jobs WHERE tenant = ? AND id = ?');
  const claim = db.prepare(`
    UPDATE jobs SET state = 'running', attempts = attempts + 1, lease_until = ?, lease = ?
    WHERE id = (SELECT id FROM jobs WHERE state = 'queued' AND due <= ? ORDER BY due, rowid LIMIT 1)
    RETURNING *
  `);
  const expire = db.prepare(`
    UPDATE jobs SET state = 'needs_review', payload = NULL, lease = NULL, lease_until = NULL
    WHERE state = 'running' AND lease_until <= ?
  `);
  const finish = db.prepare(`
    UPDATE jobs SET state = ?, due = ?, lease = NULL, lease_until = NULL,
      payload = CASE WHEN ? = 'queued' THEN payload ELSE NULL END
    WHERE id = ? AND state = 'running' AND lease = ?
  `);

  return {
    add({ tenant, key, connector, operation, fingerprint, payload, now }) {
      insert.run(randomUUID(), tenant, key, connector, operation, fingerprint, payload, now, tenant, maxPendingPerTenant);
      return findRequest.get(tenant, key);
    },
    get: (tenant, id) => get.get(tenant, id),
    claim(now, leaseMs) {
      // Delivery may have happened before a crashed worker could acknowledge it.
      expire.run(now);
      return claim.get(now + leaseMs, randomUUID(), now);
    },
    finish(job, state, due) {
      return finish.run(state, due, state, job.id, job.lease).changes === 1;
    },
    close: () => db.close()
  };
}
