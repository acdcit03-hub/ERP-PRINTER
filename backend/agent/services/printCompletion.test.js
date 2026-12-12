import assert from 'node:assert/strict';
import test from 'node:test';
import {
  submitPrintAndWait,
  waitForQueueCompletion,
} from './printCompletion.js';

test('does not resolve the print request until the queue confirms completion', async () => {
  let polls = 0;
  const result = await submitPrintAndWait('document.pdf', 'Printer', {}, {
    timeoutMs: 1000,
    pollIntervalMs: 1,
    getJobs: async () => {
      polls += 1;
      if (polls === 1) return [];
      if (polls < 4) {
        return [{ id: '42', document: 'document.pdf', status: 'Printing' }];
      }
      return [];
    },
    submit: async () => ({ success: true, message: 'submitted', jobId: null }),
  });

  assert.equal(result.jobId, '42');
  assert.match(result.message, /printer queue reported completion/);
});

test('waits until an observed printer job leaves the queue', async () => {
  let poll = 0;
  const state = { jobId: null, submittedAt: Date.now(), cancelled: false };
  const result = await waitForQueueCompletion({
    printerName: 'Printer',
    filePath: 'document.pdf',
    baselineJobs: [],
    state,
    pollIntervalMs: 1,
    getJobs: async () => {
      poll += 1;
      return poll === 1
        ? [{ id: '42', document: 'document.pdf', status: 'Printing' }]
        : [];
    },
  });

  assert.equal(result.id, '42');
  assert.equal(result.status, 'Completed');
});

test('does not report success for a cancelled printer job', async () => {
  await assert.rejects(
    waitForQueueCompletion({
      printerName: 'Printer',
      filePath: 'document.pdf',
      baselineJobs: [],
      state: { jobId: null, submittedAt: Date.now(), cancelled: false },
      getJobs: async () => [{ id: '42', document: 'document.pdf', status: 'Cancelled' }],
      pollIntervalMs: 1,
    }),
    /did not complete: Cancelled/
  );
});

test('does not report success when the queue never exposes the submitted job', async () => {
  await assert.rejects(
    waitForQueueCompletion({
      printerName: 'Printer',
      filePath: 'document.pdf',
      baselineJobs: [],
      state: { jobId: null, submittedAt: Date.now() - 31_000, cancelled: false },
      getJobs: async () => [],
      pollIntervalMs: 1,
    }),
    /no matching printer job appeared/
  );
});
