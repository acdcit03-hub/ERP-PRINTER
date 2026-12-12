import assert from 'node:assert/strict';
import test from 'node:test';
import PrintJobProcessor, { PRINT_JOB_GAP_MS } from './printJobProcessor.js';

function createMemoryStore() {
  const jobs = [];
  let order = 0;
  const waiters = new Map();
  const completed = new Map();

  return {
    jobs,
    async enqueue(input) {
      const id = `job-${++order}`;
      jobs.push({
        id,
        queueOrder: order,
        status: 'pending',
        ...input,
        fileData: input.body,
      });
      return { id };
    },
    async claimNextPending() {
      const job = jobs.find((entry) => entry.status === 'pending');
      if (!job) return null;
      job.status = 'processing';
      return { ...job };
    },
    async remove(id) {
      const index = jobs.findIndex((entry) => entry.id === id);
      if (index >= 0) jobs.splice(index, 1);
    },
    waitFor(id) {
      if (completed.has(id)) {
        const outcome = completed.get(id);
        completed.delete(id);
        return Promise.resolve(outcome);
      }
      return new Promise((resolve) => waiters.set(id, resolve));
    },
    resolve(id, outcome) {
      const waiter = waiters.get(id);
      if (waiter) {
        waiters.delete(id);
        waiter(outcome);
        return;
      }
      completed.set(id, outcome);
    },
  };
}

test('stores concurrent print jobs and prints them one after another with a 30s gap', async () => {
  const store = createMemoryStore();
  const started = [];
  const finished = [];
  let now = 1_000;
  const waits = [];

  const processor = new PrintJobProcessor({
    store,
    gapMs: PRINT_JOB_GAP_MS,
    now: () => now,
    wait: async (ms) => {
      waits.push(ms);
      now += ms;
    },
    executeJob: async (job) => {
      started.push({ id: job.id, at: now, remaining: store.jobs.map((entry) => entry.id) });
      now += 5_000;
      finished.push(job.id);
      return { statusCode: 200, body: { success: true, id: job.id } };
    },
  });

  const first = await store.enqueue({ printer: 'A', body: Buffer.from('one') });
  const second = await store.enqueue({ printer: 'B', body: Buffer.from('two') });
  const third = await store.enqueue({ printer: 'A', body: Buffer.from('three') });

  const firstDone = store.waitFor(first.id);
  const secondDone = store.waitFor(second.id);
  const thirdDone = store.waitFor(third.id);

  await processor.runClaimedJob(await store.claimNextPending());
  assert.deepEqual(store.jobs.map((job) => job.id), [second.id, third.id]);

  await processor.runClaimedJob(await store.claimNextPending());
  await processor.runClaimedJob(await store.claimNextPending());

  assert.deepEqual(started.map((entry) => entry.id), [first.id, second.id, third.id]);
  assert.equal(started[1].at - (started[0].at + 5_000), PRINT_JOB_GAP_MS);
  assert.equal(started[2].at - (started[1].at + 5_000), PRINT_JOB_GAP_MS);
  assert.deepEqual(finished, [first.id, second.id, third.id]);
  assert.equal(store.jobs.length, 0);
  assert.deepEqual(await firstDone, { statusCode: 200, body: { success: true, id: first.id } });
  assert.deepEqual(await secondDone, { statusCode: 200, body: { success: true, id: second.id } });
  assert.deepEqual(await thirdDone, { statusCode: 200, body: { success: true, id: third.id } });
  assert.deepEqual(waits, [PRINT_JOB_GAP_MS, PRINT_JOB_GAP_MS]);
});

test('deletes a failed print job and still waits 30s before the next job', async () => {
  const store = createMemoryStore();
  let now = 0;
  const started = [];

  const processor = new PrintJobProcessor({
    store,
    gapMs: PRINT_JOB_GAP_MS,
    now: () => now,
    wait: async (ms) => {
      now += ms;
    },
    executeJob: async (job) => {
      started.push({ id: job.id, at: now });
      now += 1_000;
      if (job.id === 'job-1') throw new Error('printer offline');
      return { statusCode: 200, body: { success: true } };
    },
  });

  const first = await store.enqueue({ printer: 'A', body: Buffer.from('one') });
  const second = await store.enqueue({ printer: 'A', body: Buffer.from('two') });
  const firstDone = store.waitFor(first.id);
  const secondDone = store.waitFor(second.id);

  await processor.runClaimedJob(await store.claimNextPending());
  await processor.runClaimedJob(await store.claimNextPending());

  assert.equal(started[1].at - (started[0].at + 1_000), PRINT_JOB_GAP_MS);
  assert.equal(store.jobs.length, 0);
  assert.equal((await firstDone).statusCode, 500);
  assert.equal((await secondDone).statusCode, 200);
});
