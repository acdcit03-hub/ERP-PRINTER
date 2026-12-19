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

test('matches a new printer job even when the document name differs', async () => {
  let poll = 0;
  const result = await waitForQueueCompletion({
    printerName: 'Printer',
    filePath: '1797070322844_gaw1gl4yka4_run_printer.txt',
    baselineJobs: [],
    state: { jobId: null, submittedAt: Date.now(), cancelled: false },
    pollIntervalMs: 1,
    getJobs: async () => {
      poll += 1;
      return poll < 3
        ? [{ id: '11', document: 'Print Document', status: 'Printing', pages: 1, pagesPrinted: 0 }]
        : [];
    },
  });

  assert.equal(result.id, '11');
  assert.equal(result.status, 'Completed');
});

test('keeps waiting while the printer is still printing after the queue job disappears', async () => {
  let poll = 0;
  let finishedWhileBusy = false;
  const result = await waitForQueueCompletion({
    printerName: 'Canon LBP2900',
    filePath: 'document.pdf',
    baselineJobs: [],
    state: { jobId: null, submittedAt: Date.now(), cancelled: false },
    pollIntervalMs: 1,
    getSnapshot: async () => {
      poll += 1;
      if (poll === 1) {
        return {
          jobs: [{ id: '7', document: 'document.pdf', status: 'Printing', pages: 1, pagesPrinted: 0 }],
          state: { status: 4, printerState: 0x400, queued: 1 },
        };
      }
      if (poll < 5) {
        finishedWhileBusy = true;
        return {
          jobs: [],
          state: { status: 4, printerState: 0x400, queued: 0 },
        };
      }
      return {
        jobs: [],
        state: { status: 3, printerState: 0, queued: 0 },
      };
    },
  });

  assert.equal(finishedWhileBusy, true);
  assert.equal(poll >= 5, true);
  assert.equal(result.status, 'Completed');
});

test('waits for printer activity to finish when the queue never lists the job', async () => {
  let poll = 0;
  const result = await waitForQueueCompletion({
    printerName: 'Canon LBP2900',
    filePath: 'document.pdf',
    baselineJobs: [],
    baselineState: { jobsSinceReset: 4 },
    state: { jobId: null, submittedAt: Date.now(), cancelled: false },
    pollIntervalMs: 1,
    getSnapshot: async () => {
      poll += 1;
      if (poll < 4) {
        return {
          jobs: [],
          state: { status: 4, printerState: 0x400, jobsSinceReset: 5, queued: 0 },
        };
      }
      return {
        jobs: [],
        state: { status: 3, printerState: 0, jobsSinceReset: 5, queued: 0 },
      };
    },
  });

  assert.equal(result.status, 'Completed');
  assert.equal(poll >= 6, true);
});

test('does not finish a visible job while pages are still printing', async () => {
  let poll = 0;
  const result = await waitForQueueCompletion({
    printerName: 'Canon LBP2900',
    filePath: 'document.pdf',
    baselineJobs: [],
    state: { jobId: null, submittedAt: Date.now(), cancelled: false },
    pollIntervalMs: 1,
    getSnapshot: async () => {
      poll += 1;
      if (poll < 4) {
        return {
          jobs: [{ id: '8', document: 'document.pdf', status: 'Printing', pages: 1, pagesPrinted: 0 }],
          state: { status: 4, printerState: 0x400, queued: 1 },
        };
      }
      return { jobs: [], state: { status: 3, printerState: 0, queued: 0 } };
    },
  });

  assert.equal(poll >= 4, true);
  assert.equal(result.id, '8');
});
