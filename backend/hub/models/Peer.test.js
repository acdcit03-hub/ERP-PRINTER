import assert from 'node:assert/strict';
import fs from 'fs';
import os from 'os';
import path from 'path';
import test from 'node:test';
import PeerStore from './Peer.js';

function createMemoryPool() {
  const agents = new Map();
  const sharedHosts = new Map();
  const migrations = new Set();

  async function query(sql, values = []) {
    const statement = sql.replace(/\s+/g, ' ').trim().toLowerCase();
    if (
      statement.startsWith('create table') ||
      ['begin', 'commit', 'rollback'].includes(statement)
    ) {
      return { rows: [], rowCount: 0 };
    }
    if (statement.includes('count(*)::int as count from printer_agents')) {
      return { rows: [{ count: agents.size }], rowCount: 1 };
    }
    if (statement.includes('count(*)::int as count from shared_printer_hosts')) {
      return { rows: [{ count: sharedHosts.size }], rowCount: 1 };
    }
    if (statement.startsWith('select name from app_migrations')) {
      return {
        rows: migrations.has(values[0]) ? [{ name: values[0] }] : [],
        rowCount: Number(migrations.has(values[0])),
      };
    }
    if (statement.startsWith('insert into app_migrations')) {
      migrations.add(values[0]);
      return { rows: [], rowCount: 1 };
    }
    if (statement.startsWith('insert into printer_agents')) {
      const [id, name, address, url, pin, enabled, mode] = values;
      if ([...agents.values()].some((peer) => peer.url.toLowerCase() === url.toLowerCase())) {
        throw Object.assign(new Error('duplicate agent URL'), { code: '23505' });
      }
      agents.set(id, { id, name, address, url, pin, enabled, mode });
      return { rows: [], rowCount: 1 };
    }
    if (statement.startsWith('insert into shared_printer_hosts')) {
      const [id, name, host, enabled] = values;
      if ([...sharedHosts.values()].some((entry) => entry.host.toLowerCase() === host.toLowerCase())) {
        throw Object.assign(new Error('duplicate shared host'), { code: '23505' });
      }
      sharedHosts.set(id, { id, name, host, enabled });
      return { rows: [], rowCount: 1 };
    }
    if (statement.startsWith('select') && statement.includes('from printer_agents')) {
      let rows = [...agents.values()];
      if (statement.includes('where id = $1')) {
        rows = rows.filter((peer) => peer.id === values[0]);
      } else if (statement.includes('where enabled = true')) {
        rows = rows.filter((peer) => peer.enabled);
      } else if (statement.includes('where lower(rtrim(url')) {
        rows = rows.filter(
          (peer) => peer.url.replace(/\/$/, '').toLowerCase() === values[0]
        );
      }
      if (statement.startsWith('select enabled')) {
        rows = rows.map(({ enabled }) => ({ enabled }));
      }
      return { rows, rowCount: rows.length };
    }
    if (statement.startsWith('select') && statement.includes('from shared_printer_hosts')) {
      let rows = [...sharedHosts.values()];
      if (statement.includes('where enabled = true')) {
        rows = rows.filter((entry) => entry.enabled);
      }
      return { rows, rowCount: rows.length };
    }
    if (statement.startsWith('update printer_agents')) {
      const peer = agents.get(values[0]);
      if (!peer) return { rows: [], rowCount: 0 };
      peer.enabled = values[1];
      return { rows: [peer], rowCount: 1 };
    }
    if (statement.startsWith('update shared_printer_hosts')) {
      const entry = sharedHosts.get(values[0]);
      if (!entry) return { rows: [], rowCount: 0 };
      entry.enabled = values[1];
      return { rows: [entry], rowCount: 1 };
    }
    if (statement.startsWith('delete from printer_agents')) {
      return { rows: [], rowCount: Number(agents.delete(values[0])) };
    }
    if (statement.startsWith('delete from shared_printer_hosts')) {
      return { rows: [], rowCount: Number(sharedHosts.delete(values[0])) };
    }
    throw new Error(`Unexpected SQL in test: ${statement}`);
  }

  return {
    query,
    connect: async () => ({ query, release() {} }),
  };
}

test('migrates legacy peers and persists enabled host records in PostgreSQL', async (t) => {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'peer-store-test-'));
  const filePath = path.join(dir, 'peers.json');
  t.after(() => fs.rmSync(dir, { recursive: true, force: true }));
  fs.writeFileSync(
    filePath,
    JSON.stringify({
      peers: [
        {
          id: 'legacy',
          name: 'Legacy PC',
          address: '192.168.29.177:4001',
          url: 'http://192.168.29.177:4001',
        },
      ],
      sharedPrinterHosts: [{ id: 'legacy-host', host: '192.168.29.123' }],
    })
  );

  const store = new PeerStore(createMemoryPool());
  await store.initialize(filePath);
  await store.initialize(filePath);
  const peer = await store.findById('legacy');
  assert.equal(peer.enabled, true);

  const first = await store.addSharedPrinterHost({ host: '192.168.29.124' });
  const second = await store.addSharedPrinterHost({ host: '192.168.29.125' });
  await store.addSharedPrinterHost({ host: '192.168.29.126' });
  await store.updateSharedPrinterHost(second.id, { enabled: false });

  assert.equal((await store.listSharedPrinterHosts()).length, 4);
  assert.deepEqual(
    (await store.listSharedPrinterHosts(true)).map((entry) => entry.host).sort(),
    ['192.168.29.123', '192.168.29.124', '192.168.29.126']
  );
  assert.equal(first.enabled, true);

  await store.updatePeer(peer.id, { enabled: false });
  assert.equal((await store.list()).length, 0);
  assert.equal((await store.listAll())[0].enabled, false);
});

test('rejects invalid and duplicate shared printer hosts', async () => {
  const store = new PeerStore(createMemoryPool());
  await store.addSharedPrinterHost({ host: 'office-pc' });
  await assert.rejects(
    store.addSharedPrinterHost({ host: '\\\\office-pc\\printer' }),
    /valid printer PC/
  );
  await assert.rejects(store.addSharedPrinterHost({ host: 'OFFICE-PC' }), /already registered/);
  await assert.rejects(
    store.addSharedPrinterHost({ host: 'OFFICE-2', enabled: 'false' }),
    /enabled must be a boolean/
  );
});
