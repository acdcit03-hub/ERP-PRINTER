import path from 'path';
import { listJobs, readPrinterSnapshot } from './queueService.js';
import { submitPrint } from './printService.js';

const PRINT_COMPLETION_TIMEOUT_MS = 30 * 60 * 1000;
const JOB_DISCOVERY_TIMEOUT_MS = 30 * 1000;
const JOB_POLL_INTERVAL_MS = 750;

function normalizeJobId(id) {
  return String(id || '').split('-').pop();
}

function normalizeDocument(value) {
  return String(value || '')
    .toLowerCase()
    .replace(/\\/g, '/')
    .split('/')
    .pop()
    .trim();
}

function documentsMatch(jobDocument, expectedName) {
  const name = normalizeDocument(jobDocument);
  const expected = normalizeDocument(expectedName);
  if (!name || !expected) return false;
  if (name.includes(expected) || expected.includes(name)) return true;

  const original = expected.replace(/^\d+_[a-z0-9]+_/i, '');
  if (original && original !== expected && (name.includes(original) || original.includes(name))) {
    return true;
  }

  const expectedStem = expected.replace(/\.[^.]+$/, '');
  const nameStem = name.replace(/\.[^.]+$/, '');
  return Boolean(
    expectedStem &&
      nameStem &&
      expectedStem.length >= 6 &&
      (nameStem.includes(expectedStem) || expectedStem.includes(nameStem))
  );
}

function findSubmittedJob(jobs, baselineIds, documentName, jobId) {
  if (jobId) {
    const normalizedId = normalizeJobId(jobId);
    const byId = jobs.find((job) => normalizeJobId(job.id) === normalizedId);
    if (byId) return byId;
  }

  const expected = normalizeDocument(documentName);
  const exactDocument = jobs.find((job) => {
    const name = normalizeDocument(job.document);
    return name && expected && (name.includes(expected) || expected === name);
  });
  if (exactDocument) return exactDocument;

  const newJobs = jobs.filter((job) => !baselineIds.has(String(job.id)));
  const matchingJob = newJobs.find((job) => documentsMatch(job.document, documentName));
  if (matchingJob) return matchingJob;

  const unnamedJobs = newJobs.filter((job) => !String(job.document || '').trim());
  if (unnamedJobs.length === 1) return unnamedJobs[0];
  if (newJobs.length === 1) return newJobs[0];
  if (newJobs.length > 1) {
    return [...newJobs].sort((a, b) => String(a.submitted || '').localeCompare(String(b.submitted || ''))).at(-1);
  }
  return null;
}

function statusText(job) {
  return String(job?.status || '');
}

function statusMask(job) {
  const mask = Number(job?.statusMask);
  return Number.isFinite(mask) ? mask : 0;
}

function isCancelledJob(job) {
  const status = statusText(job);
  const mask = statusMask(job);
  return /\b(cancelled|canceled|deleted|failed|aborted)\b/i.test(status) || Boolean(mask & 0x100);
}

function isErrorJob(job) {
  const status = statusText(job);
  const mask = statusMask(job);
  return (
    /\b(error|offline|paper.?out|paused|blocked|user.?intervention)\b/i.test(status) ||
    Boolean(mask & (0x2 | 0x20 | 0x40 | 0x200 | 0x400))
  );
}

function isPrintedJob(job) {
  const status = statusText(job);
  const mask = statusMask(job);
  return /\b(printed|completed|complete)\b/i.test(status) || Boolean(mask & (0x80 | 0x1000));
}

function pagesFinished(job) {
  const total = Number(job?.pages);
  const printed = Number(job?.pagesPrinted);
  return Number.isFinite(total) && total > 0 && Number.isFinite(printed) && printed >= total;
}

function printerIsBusy(state) {
  if (!state) return false;
  const status = Number(state.status);
  if (status === 4 || status === 5 || status === 6) return true;
  const bits = Number(state.printerState) || 0;
  const busyBits = 0x100 | 0x200 | 0x400 | 0x2000 | 0x4000 | 0x8000 | 0x10000;
  return Boolean(bits & busyBits);
}

function printerHasProblem(state) {
  if (!state) return false;
  if (state.offline || Number(state.status) === 7) return true;
  const bits = Number(state.printerState) || 0;
  const problemBits = 0x2 | 0x8 | 0x10 | 0x40 | 0x80 | 0x800 | 0x40000 | 0x100000 | 0x400000;
  return Boolean(bits & problemBits);
}

export async function waitForQueueCompletion({
  printerName,
  filePath,
  baselineJobs,
  baselineState = null,
  state,
  getJobs = listJobs,
  getSnapshot = null,
  platform = process.platform,
  timeoutMs = PRINT_COMPLETION_TIMEOUT_MS,
  pollIntervalMs = JOB_POLL_INTERVAL_MS,
}) {
  const baselineIds = new Set(baselineJobs.map((job) => String(job.id)));
  const documentName = path.basename(filePath);
  const deadline = Date.now() + timeoutMs;
  let observedJob = null;
  let missingPolls = 0;
  let idlePolls = 0;
  let hadErrorStatus = false;
  let sawPrinterActivity = false;
  let sawJobCounterIncrease = false;

  while (!state.cancelled) {
    if (Date.now() >= deadline) {
      throw new Error('Timed out while waiting for the printer to finish the job.');
    }

    const snapshot = getSnapshot
      ? await getSnapshot(printerName, platform)
      : { jobs: await getJobs(printerName, platform), state: null };
    const jobs = snapshot.jobs || [];
    const printerState = snapshot.state || null;
    const job = findSubmittedJob(jobs, baselineIds, documentName, state.jobId);
    const newJobs = jobs.filter((item) => !baselineIds.has(String(item.id)));

    if (
      printerState &&
      baselineState?.jobsSinceReset != null &&
      printerState.jobsSinceReset != null &&
      Number(printerState.jobsSinceReset) > Number(baselineState.jobsSinceReset)
    ) {
      sawJobCounterIncrease = true;
      sawPrinterActivity = true;
    }
    if (printerIsBusy(printerState) || newJobs.length > 0) {
      sawPrinterActivity = true;
    }

    if (job) {
      observedJob = job;
      state.jobId = state.jobId || String(job.id);
      missingPolls = 0;
      sawPrinterActivity = true;

      if (isCancelledJob(job)) {
        throw new Error(`Printer job ${job.id} did not complete: ${statusText(job) || 'Cancelled'}`);
      }
      if (isErrorJob(job)) {
        hadErrorStatus = true;
        idlePolls = 0;
      } else if (/\b(normal|queued|spooling|printing|printed|completed|complete)\b/i.test(statusText(job))) {
        hadErrorStatus = false;
      }

      const pagesStillPrinting =
        Number(job.pages) > 0 &&
        job.pagesPrinted != null &&
        Number(job.pagesPrinted) < Number(job.pages) &&
        !isPrintedJob(job);
      const stillOutputting =
        printerIsBusy(printerState) ||
        (!isPrintedJob(job) && !pagesFinished(job)) ||
        pagesStillPrinting;

      if (!stillOutputting && !hadErrorStatus && (isPrintedJob(job) || pagesFinished(job) || !printerState)) {
        if (!printerState && isPrintedJob(job)) return job;
        idlePolls += 1;
        if (idlePolls >= 2 && !printerIsBusy(printerState)) return job;
      } else if (!stillOutputting && !hadErrorStatus && printerState && !printerIsBusy(printerState)) {
        idlePolls += 1;
        if (idlePolls >= 2) return job;
      } else {
        idlePolls = 0;
      }
    } else if (observedJob) {
      if (printerIsBusy(printerState)) {
        missingPolls = 0;
        idlePolls = 0;
      } else {
        missingPolls += 1;
        if (missingPolls >= 2) {
          if (hadErrorStatus || printerHasProblem(printerState)) {
            throw new Error(`Printer job ${observedJob.id} left the queue with an error status.`);
          }
          return { ...observedJob, status: 'Completed' };
        }
      }
    } else if (sawPrinterActivity || sawJobCounterIncrease) {
      if (printerIsBusy(printerState) || newJobs.length > 0 || !state.submittedAt) {
        idlePolls = 0;
      } else {
        idlePolls += 1;
        if (idlePolls >= 3 && !printerHasProblem(printerState)) {
          return { id: state.jobId || 'printer', status: 'Completed' };
        }
        if (idlePolls >= 3 && printerHasProblem(printerState)) {
          throw new Error('Printer job left the queue with an error status.');
        }
      }
    } else if (
      state.submittedAt &&
      Date.now() - state.submittedAt >= JOB_DISCOVERY_TIMEOUT_MS
    ) {
      throw new Error(
        'The print request was sent, but no matching printer job appeared in the queue. Completion could not be confirmed.'
      );
    }

    await new Promise((resolve) => setTimeout(resolve, pollIntervalMs));
  }

  return null;
}

export async function submitPrintAndWait(filePath, printerName, settings, options = {}) {
  const {
    platform: requestedPlatform,
    getJobs: configuredGetJobs,
    getSnapshot: configuredGetSnapshot,
    getPrinterState: configuredGetPrinterState,
    submit: configuredSubmit,
    timeoutMs,
    pollIntervalMs,
    ...printOptions
  } = options;
  const platform = requestedPlatform || process.platform;
  const getJobs = configuredGetJobs || listJobs;
  const submit = configuredSubmit || submitPrint;
  const getSnapshot =
    configuredGetSnapshot ||
    (configuredGetJobs
      ? async () => ({
          jobs: await getJobs(printerName, platform),
          state: configuredGetPrinterState ? await configuredGetPrinterState(printerName, platform) : null,
        })
      : () => readPrinterSnapshot(printerName, platform));

  const baseline = await getSnapshot(printerName, platform);
  const baselineJobs = baseline.jobs || [];
  const state = { jobId: null, submittedAt: null, cancelled: false };
  let monitorError = null;

  const completionPromise = waitForQueueCompletion({
    printerName,
    filePath,
    baselineJobs,
    baselineState: baseline.state || null,
    state,
    getJobs,
    getSnapshot,
    platform,
    timeoutMs: timeoutMs || PRINT_COMPLETION_TIMEOUT_MS,
    pollIntervalMs: pollIntervalMs || JOB_POLL_INTERVAL_MS,
  }).catch((error) => {
    monitorError = error;
    return null;
  });

  try {
    const result = await submit(filePath, printerName, settings, { ...printOptions, platform });
    state.jobId = result.jobId || state.jobId;
    state.submittedAt = Date.now();
    if (monitorError) {
      throw new Error(`Print was submitted, but completion could not be verified: ${monitorError.message}`);
    }

    const completedJob = await completionPromise;
    if (monitorError || !completedJob) {
      throw new Error(
        `Print was submitted, but completion could not be verified: ${
          monitorError?.message || 'printer queue status is unavailable'
        }`
      );
    }
    return {
      ...result,
      jobId: result.jobId || String(completedJob.id),
      message: `${result.message}; printer queue reported completion`,
    };
  } catch (error) {
    state.cancelled = true;
    await completionPromise;
    throw error;
  }
}
