import assert from 'node:assert/strict';
import test from 'node:test';
import { getDatabaseConfig, shouldUseDatabaseSsl } from './database.js';

const KEYS = ['DATABASE_URL', 'DB_HOST', 'DB_PORT', 'DB_NAME', 'DB_USER', 'DB_PASSWORD', 'DB_SSL'];

function snapshotEnv() {
  return Object.fromEntries(KEYS.map((key) => [key, process.env[key]]));
}

function restoreEnv(snapshot) {
  for (const key of KEYS) {
    if (snapshot[key] === undefined) delete process.env[key];
    else process.env[key] = snapshot[key];
  }
}

test('enables SSL for a hosted Render DATABASE_URL', () => {
  assert.equal(
    shouldUseDatabaseSsl({
      databaseUrl: 'postgres://user:pass@dpg-example.render.com/printer',
    }),
    true
  );
});

test('keeps local PostgreSQL connections without SSL', () => {
  assert.equal(
    shouldUseDatabaseSsl({
      databaseUrl: 'postgres://postgres:secret@localhost:5432/printer',
    }),
    false
  );
  assert.equal(shouldUseDatabaseSsl({ host: 'localhost' }), false);
});

test('adds ssl.rejectUnauthorized for hosted DATABASE_URL config', () => {
  const snapshot = snapshotEnv();
  try {
    process.env.DATABASE_URL = 'postgres://user:pass@dpg-example.render.com/printer';
    delete process.env.DB_SSL;
    assert.deepEqual(getDatabaseConfig(), {
      connectionString: 'postgres://user:pass@dpg-example.render.com/printer',
      ssl: { rejectUnauthorized: false },
    });
  } finally {
    restoreEnv(snapshot);
  }
});
