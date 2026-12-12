import path from 'path';
import { listJobs } from './queueService.js';
import { submitPrint } from './printService.js';

const PRINT_COMPLETION_TIMEOUT_MS = 30 * 60 * 1000;
const JOB_DISCOVERY_TIMEOUT_MS = 30 * 1000;
const JOB_POLL_INTERVAL_MS = 1000;

function normalizeJobId(id) {
  return String(id || '').split('-').pop();
}

function findSubmittedJob(jobs, baselineIds, documentName, jobId) {
  if (jobId) {
    const normalizedId = normalizeJobId(jobId);
    return jobs.find((job) => normalizeJobId(job.id) === normalizedId) || null;
  }

  const newJobs = jobs.filter((job) => !baselineIds.has(String(job.id)));
  const expectedName = documentName.toLowerCase();
  const matchingJob = newJobs.find((job) => {
    const name = String(job.document || '').toLowerCase();
    return name && (name.includes(expectedName) || expectedName.endsWith(name));
  });
  if (matchingJob) return matchingJob;

  const unnamedJobs = newJobs.filter((job) => !String(job.document || '').trim());
  return unnamedJobs.length === 1 ? unnamedJobs[0] : null;
}

export async function waitForQueueCompletion({
  printerName,
  filePath,
  baselineJobs,
  state,
  getJobs = listJobs,
  platform = process.platform,
  timeoutMs = PRINT_COMPLETION_TIMEOUT_MS,
  pollIntervalMs = JOB_POLL_INTERVAL_MS,
}) {
  const baselineIds = new Set(baselineJobs.map((job) => String(job.id)));
  const documentName = path.basename(filePath);
  const deadline = Date.now() + timeoutMs;
  let observedJob = null;
  let missingPolls = 0;
  let hadErrorStatus = false;

  while (!state.cancelled) {
    if (Date.now() >= deadline) {
      throw new Error('Timed out while waiting for the printer to finish the job.');
    }

    const jobs = await getJobs(printerName, platform);
    const job = findSubmittedJob(jobs, baselineIds, documentName, state.jobId);
    if (job) {
      observedJob = job;
      state.jobId = state.jobId || String(job.id);
      missingPolls = 0;

      const status = String(job.status || '');
      if (/\b(cancelled|canceled|deleted|failed|aborted)\b/i.test(status)) {
        throw new Error(`Printer job ${job.id} did not complete: ${status}`);
      }
      if (/\b(error|offline|paper.?out|paused|blocked|user.?intervention)\b/i.test(status)) {
        hadErrorStatus = true;
      } else if (/\b(normal|queued|spooling|printing|printed|completed|complete)\b/i.test(status)) {
        hadErrorStatus = false;
      }
      if (/\b(printed|completed|complete)\b/i.test(status)) return job;
    } else if (observedJob) {
      missingPolls += 1;
      if (missingPolls >= 2) {
        if (hadErrorStatus) {
          throw new Error(`Printer job ${observedJob.id} left the queue with an error status.`);
        }
        return { ...observedJob, status: 'Completed' };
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
    submit: configuredSubmit,
    timeoutMs,
    pollIntervalMs,
    ...printOptions
  } = options;
  const platform = requestedPlatform || process.platform;
  const getJobs = configuredGetJobs || listJobs;
  const submit = configuredSubmit || submitPrint;
  const baselineJobs = await getJobs(printerName, platform);
  const state = { jobId: null, submittedAt: null, cancelled: false };
  let monitorError = null;

  const completionPromise = waitForQueueCompletion({
    printerName,
    filePath,
    baselineJobs,
    state,
    getJobs,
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
