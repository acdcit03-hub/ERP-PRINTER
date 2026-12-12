import crypto from 'crypto';

const WAIT_TIMEOUT_MS = 6 * 60 * 60 * 1000;

function mapRow(row) {
  if (!row) return null;
  return {
    id: row.id,
    queueOrder: Number(row.queue_order),
    peerId: row.peer_id,
    printer: row.printer,
    filename: row.filename,
    fileData: row.file_data,
    query: row.query_json && typeof row.query_json === 'object' ? row.query_json : {},
    status: row.status,
    createdAt: row.created_at,
  };
}

/**
 * Durable FIFO queue for print requests received by the Hub.
 */
export default class PrintJobStore {
  constructor(pool) {
    this.pool = pool;
    this.waiters = new Map();
    this.completed = new Map();
  }

  async initialize() {
    await this.pool.query(`
      CREATE TABLE IF NOT EXISTS print_jobs (
        id TEXT PRIMARY KEY,
        queue_order BIGSERIAL,
        peer_id TEXT NOT NULL,
        printer TEXT NOT NULL,
        filename TEXT NOT NULL,
        file_data BYTEA NOT NULL,
        query_json JSONB NOT NULL DEFAULT '{}'::jsonb,
        status TEXT NOT NULL DEFAULT 'pending',
        created_at TIMESTAMPTZ NOT NULL DEFAULT NOW(),
        started_at TIMESTAMPTZ
      )
    `);
    await this.pool.query(`
      CREATE INDEX IF NOT EXISTS print_jobs_pending_idx
      ON print_jobs (status, queue_order)
    `);
    await this.pool.query(`
      UPDATE print_jobs
      SET status = 'pending', started_at = NULL
      WHERE status = 'processing'
    `);
  }

  async enqueue({ peerId, printer, filename, body, query }) {
    const id = crypto.randomBytes(12).toString('hex');
    const fileData = Buffer.isBuffer(body) ? body : Buffer.from(body || []);
    await this.pool.query(
      `INSERT INTO print_jobs (id, peer_id, printer, filename, file_data, query_json, status)
       VALUES ($1, $2, $3, $4, $5, $6::jsonb, 'pending')`,
      [
        id,
        String(peerId),
        String(printer || ''),
        String(filename || 'document.bin'),
        fileData,
        JSON.stringify(query || {}),
      ]
    );
    return { id };
  }

  async claimNextPending() {
    const { rows } = await this.pool.query(`
      UPDATE print_jobs
      SET status = 'processing', started_at = NOW()
      WHERE id = (
        SELECT id
        FROM print_jobs
        WHERE status = 'pending'
        ORDER BY queue_order ASC
        FOR UPDATE SKIP LOCKED
        LIMIT 1
      )
      RETURNING id, queue_order, peer_id, printer, filename, file_data, query_json, status, created_at
    `);
    return mapRow(rows[0]);
  }

  async remove(id) {
    await this.pool.query('DELETE FROM print_jobs WHERE id = $1', [String(id)]);
  }

  async count() {
    const { rows } = await this.pool.query('SELECT COUNT(*)::int AS count FROM print_jobs');
    return rows[0]?.count || 0;
  }

  waitFor(jobId, timeoutMs = WAIT_TIMEOUT_MS) {
    const id = String(jobId);
    if (this.completed.has(id)) {
      const outcome = this.completed.get(id);
      this.completed.delete(id);
      return Promise.resolve(outcome);
    }

    return new Promise((resolve) => {
      const timer = setTimeout(() => {
        const current = this.waiters.get(id);
        if (current?.resolve === resolve) this.waiters.delete(id);
        resolve({
          statusCode: 504,
          body: { success: false, error: 'Timed out while waiting for the queued print job' },
        });
      }, timeoutMs);

      this.waiters.set(id, {
        resolve: (outcome) => {
          clearTimeout(timer);
          resolve(outcome);
        },
      });
    });
  }

  resolve(jobId, outcome) {
    const id = String(jobId);
    const waiter = this.waiters.get(id);
    if (waiter) {
      this.waiters.delete(id);
      waiter.resolve(outcome);
      return;
    }
    this.completed.set(id, outcome);
    setTimeout(() => this.completed.delete(id), 60_000).unref?.();
  }
}
