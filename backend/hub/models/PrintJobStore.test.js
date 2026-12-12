import assert from 'node:assert/strict';
import test from 'node:test';
import PrintJobStore from './PrintJobStore.js';

function createMemoryPool() {
  const jobs = [];
  let order = 0;

  async function query(sql, values = []) {
    const statement = sql.replace(/\s+/g, ' ').trim().toLowerCase();
    if (statement.startsWith('create table') || statement.startsWith('create index')) {
      return { rows: [], rowCount: 0 };
    }
    if (statement.startsWith('update print_jobs set status = \'pending\'')) {
      for (const job of jobs) {
        if (job.status === 'processing') {
          job.status = 'pending';
          job.started_at = null;
        }
      }
      return { rows: [], rowCount: 0 };
    }
    if (statement.startsWith('insert into print_jobs')) {
      const [id, peerId, printer, filename, fileData, queryJson] = values;
      jobs.push({
        id,
        queue_order: ++order,
        peer_id: peerId,
        printer,
        filename,
        file_data: fileData,
        query_json: JSON.parse(queryJson),
        status: 'pending',
        created_at: new Date(),
        started_at: null,
      });
      return { rows: [], rowCount: 1 };
    }
    if (statement.includes('set status = \'processing\'')) {
      const next = jobs
        .filter((job) => job.status === 'pending')
        .sort((a, b) => a.queue_order - b.queue_order)[0];
      if (!next) return { rows: [], rowCount: 0 };
      next.status = 'processing';
      next.started_at = new Date();
      return { rows: [{ ...next }], rowCount: 1 };
    }
    if (statement.startsWith('delete from print_jobs')) {
      const index = jobs.findIndex((job) => job.id === values[0]);
      if (index < 0) return { rows: [], rowCount: 0 };
      jobs.splice(index, 1);
      return { rows: [], rowCount: 1 };
    }
    if (statement.includes('count(*)::int as count from print_jobs')) {
      return { rows: [{ count: jobs.length }], rowCount: 1 };
    }
    throw new Error(`Unexpected SQL in test: ${statement}`);
  }

  return { query, jobs };
}

test('persists concurrent print jobs in arrival order and deletes them after completion', async () => {
  const pool = createMemoryPool();
  const store = new PrintJobStore(pool);
  await store.initialize();

  const first = await store.enqueue({
    peerId: 'office-pc',
    printer: 'HP',
    filename: 'one.pdf',
    body: Buffer.from('one'),
    query: { copies: 1 },
  });
  const second = await store.enqueue({
    peerId: 'office-pc',
    printer: 'HP',
    filename: 'two.pdf',
    body: Buffer.from('two'),
    query: { copies: 2 },
  });

  assert.equal(await store.count(), 2);

  const claimedFirst = await store.claimNextPending();
  const claimedSecond = await store.claimNextPending();
  assert.equal(claimedFirst.id, first.id);
  assert.equal(claimedSecond.id, second.id);
  assert.equal(claimedFirst.filename, 'one.pdf');
  assert.deepEqual(claimedFirst.query, { copies: 1 });

  store.resolve(first.id, { statusCode: 200, body: { success: true } });
  await store.remove(first.id);
  assert.equal(await store.count(), 1);
  assert.deepEqual(await store.waitFor(first.id), { statusCode: 200, body: { success: true } });

  await store.remove(second.id);
  assert.equal(await store.count(), 0);
});
