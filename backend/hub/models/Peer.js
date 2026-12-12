import fs from 'fs';
import crypto from 'crypto';
import { normalizeAgentAddress } from '../../shared/utils/network.js';

const HOSTNAME_PATTERN =
  /^(?=.{1,253}$)[A-Za-z0-9](?:[A-Za-z0-9-]{0,61}[A-Za-z0-9])?(?:\.(?:[A-Za-z0-9](?:[A-Za-z0-9-]{0,61}[A-Za-z0-9])?))*$/;

export default class PeerStore {
  constructor(pool, defaults = {}) {
    this.pool = pool;
    this.defaultAgentPort = Number(defaults.agentPort || 8001);
  }

  async initialize(legacyFilePath) {
    await this.pool.query(`
      CREATE TABLE IF NOT EXISTS printer_agents (
        id TEXT PRIMARY KEY,
        name TEXT NOT NULL,
        address TEXT NOT NULL,
        url TEXT NOT NULL UNIQUE,
        pin TEXT NOT NULL DEFAULT '',
        enabled BOOLEAN NOT NULL DEFAULT TRUE,
        mode TEXT NOT NULL DEFAULT 'relay'
      )
    `);
    await this.pool.query(`
      CREATE TABLE IF NOT EXISTS shared_printer_hosts (
        id TEXT PRIMARY KEY,
        name TEXT NOT NULL,
        host TEXT NOT NULL UNIQUE,
        enabled BOOLEAN NOT NULL DEFAULT TRUE
      )
    `);
    await this.pool.query(`
      CREATE TABLE IF NOT EXISTS app_migrations (
        name TEXT PRIMARY KEY,
        completed_at TIMESTAMPTZ NOT NULL DEFAULT NOW()
      )
    `);
    await this.migrateLegacyFile(legacyFilePath);
  }

  async migrateLegacyFile(filePath) {
    if (!fs.existsSync(filePath)) return;
    const data = JSON.parse(fs.readFileSync(filePath, 'utf8'));
    const peers = Array.isArray(data) ? data : Array.isArray(data?.peers) ? data.peers : [];
    const sharedHosts = Array.isArray(data?.sharedPrinterHosts) ? data.sharedPrinterHosts : [];
    if (!peers.length && !sharedHosts.length) return;

    const client = await this.pool.connect();
    try {
      await client.query('BEGIN');
      const migration = await client.query(
        'SELECT name FROM app_migrations WHERE name = $1',
        ['legacy-peers-json']
      );
      if (migration.rows.length) {
        await client.query('COMMIT');
        return;
      }

      const peerCount = await client.query('SELECT COUNT(*)::int AS count FROM printer_agents');
      const hostCount = await client.query('SELECT COUNT(*)::int AS count FROM shared_printer_hosts');

      if (peerCount.rows[0].count === 0) {
        for (const peer of peers) {
          if (!peer.id || !peer.address || !peer.url) continue;
          await client.query(
            `INSERT INTO printer_agents (id, name, address, url, pin, enabled, mode)
             VALUES ($1, $2, $3, $4, $5, $6, $7)
             ON CONFLICT DO NOTHING`,
            [
              String(peer.id),
              String(peer.name || peer.id),
              String(peer.address),
              String(peer.url),
              String(peer.pin || ''),
              peer.enabled !== false,
              String(peer.mode || 'relay'),
            ]
          );
        }
      }

      if (hostCount.rows[0].count === 0) {
        for (const entry of sharedHosts) {
          const host = String(entry.host || '').trim();
          if (!HOSTNAME_PATTERN.test(host)) continue;
          await client.query(
            `INSERT INTO shared_printer_hosts (id, name, host, enabled)
             VALUES ($1, $2, $3, $4)
             ON CONFLICT DO NOTHING`,
            [
              String(entry.id || crypto.randomBytes(8).toString('hex')),
              String(entry.name || host),
              host,
              entry.enabled !== false,
            ]
          );
        }
      }

      await client.query(
        'INSERT INTO app_migrations (name) VALUES ($1) ON CONFLICT DO NOTHING',
        ['legacy-peers-json']
      );
      await client.query('COMMIT');
    } catch (err) {
      await client.query('ROLLBACK');
      throw err;
    } finally {
      client.release();
    }
  }

  async list() {
    const { rows } = await this.pool.query(
      'SELECT id, name, address, url, pin, enabled, mode FROM printer_agents WHERE enabled = TRUE ORDER BY name'
    );
    return rows;
  }

  async listAll() {
    const { rows } = await this.pool.query(
      'SELECT id, name, address, url, pin, enabled, mode FROM printer_agents ORDER BY name'
    );
    return rows;
  }

  async findById(id) {
    const { rows } = await this.pool.query(
      'SELECT id, name, address, url, pin, enabled, mode FROM printer_agents WHERE id = $1',
      [id]
    );
    return rows[0] || null;
  }

  async findByUrl(url) {
    const target = String(url || '').replace(/\/$/, '').toLowerCase();
    const { rows } = await this.pool.query(
      'SELECT id, name, address, url, pin, enabled, mode FROM printer_agents WHERE LOWER(RTRIM(url, \'/\')) = $1',
      [target]
    );
    return rows[0] || null;
  }

  async add({ address, name, pin = '' }) {
    const normalized = normalizeAgentAddress(address, this.defaultAgentPort);
    const peer = {
      id: crypto.randomBytes(8).toString('hex'),
      name: String(name || normalized.host).trim() || normalized.host,
      address: `${normalized.host}:${normalized.port}`,
      url: normalized.baseUrl,
      pin: String(pin || ''),
      enabled: true,
      mode: 'relay',
    };

    try {
      await this.pool.query(
        `INSERT INTO printer_agents (id, name, address, url, pin, enabled, mode)
         VALUES ($1, $2, $3, $4, $5, $6, $7)`,
        [peer.id, peer.name, peer.address, peer.url, peer.pin, peer.enabled, peer.mode]
      );
    } catch (err) {
      if (err.code === '23505') {
        const duplicate = new Error('Agent URL already registered');
        duplicate.code = 'DUPLICATE';
        throw duplicate;
      }
      throw err;
    }
    return peer;
  }

  async updatePeer(id, { enabled }) {
    const { rows } = await this.pool.query(
      `UPDATE printer_agents SET enabled = $2
       WHERE id = $1
       RETURNING id, name, address, url, pin, enabled, mode`,
      [id, enabled]
    );
    return rows[0] || null;
  }

  async isPeerEnabled(id) {
    const { rows } = await this.pool.query(
      'SELECT enabled FROM printer_agents WHERE id = $1',
      [id]
    );
    return rows[0]?.enabled === true;
  }

  async listSharedPrinterHosts(enabledOnly = false) {
    const { rows } = enabledOnly
      ? await this.pool.query(
          'SELECT id, name, host, enabled FROM shared_printer_hosts WHERE enabled = TRUE ORDER BY name'
        )
      : await this.pool.query(
          'SELECT id, name, host, enabled FROM shared_printer_hosts ORDER BY name'
        );
    return rows;
  }

  async addSharedPrinterHost({ host, name, enabled = true }) {
    const normalizedHost = String(host || '').trim();
    if (typeof enabled !== 'boolean') {
      throw new Error('enabled must be a boolean');
    }
    if (!HOSTNAME_PATTERN.test(normalizedHost)) {
      throw new Error('A valid printer PC hostname or IPv4 address is required');
    }

    const entry = {
      id: crypto.randomBytes(8).toString('hex'),
      name: String(name || normalizedHost).trim() || normalizedHost,
      host: normalizedHost,
      enabled,
    };
    try {
      await this.pool.query(
        `INSERT INTO shared_printer_hosts (id, name, host, enabled)
         VALUES ($1, $2, $3, $4)`,
        [entry.id, entry.name, entry.host, entry.enabled]
      );
    } catch (err) {
      if (err.code === '23505') {
        const duplicate = new Error('Shared printer host already registered');
        duplicate.code = 'DUPLICATE';
        throw duplicate;
      }
      throw err;
    }
    return entry;
  }

  async updateSharedPrinterHost(id, { enabled }) {
    if (typeof enabled !== 'boolean') {
      throw new Error('enabled must be a boolean');
    }
    const { rows } = await this.pool.query(
      `UPDATE shared_printer_hosts SET enabled = $2
       WHERE id = $1
       RETURNING id, name, host, enabled`,
      [id, enabled]
    );
    return rows[0] || null;
  }

  async removeSharedPrinterHost(id) {
    const result = await this.pool.query(
      'DELETE FROM shared_printer_hosts WHERE id = $1',
      [id]
    );
    return result.rowCount > 0;
  }

  async remove(id) {
    const result = await this.pool.query(
      'DELETE FROM printer_agents WHERE id = $1',
      [id]
    );
    return result.rowCount > 0;
  }
}
