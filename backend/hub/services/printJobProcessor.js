import * as proxyService from './proxyService.js';

export const PRINT_JOB_GAP_MS = 30_000;
const IDLE_POLL_MS = 400;
const RELAY_WAIT_MS = 35 * 60 * 1000;

function sleep(ms) {
  return new Promise((resolve) => setTimeout(resolve, ms));
}

function buildAgentQuery(query, omitKeys = ['host']) {
  const params = new URLSearchParams();
  for (const [key, value] of Object.entries(query || {})) {
    if (omitKeys.includes(key)) continue;
    if (value === undefined || value === null) continue;
    params.set(key, String(value));
  }
  return params.toString();
}

export default class PrintJobProcessor {
  constructor({
    store,
    peerStore,
    relay,
    jobQueue,
    gapMs = PRINT_JOB_GAP_MS,
    idlePollMs = IDLE_POLL_MS,
    now = () => Date.now(),
    wait = sleep,
    executeJob = null,
  }) {
    this.store = store;
    this.peerStore = peerStore;
    this.relay = relay;
    this.jobQueue = jobQueue;
    this.gapMs = gapMs;
    this.idlePollMs = idlePollMs;
    this.now = now;
    this.wait = wait;
    this.executeJob = executeJob;
    this.running = false;
    this.loopPromise = null;
    this.lastFinishedAt = 0;
    this.processedCount = 0;
  }

  start() {
    if (this.running) return this.loopPromise;
    this.running = true;
    this.loopPromise = this.loop().catch((err) => {
      console.error('Print job processor stopped:', err.message);
    });
    return this.loopPromise;
  }

  stop() {
    this.running = false;
  }

  async loop() {
    while (this.running) {
      try {
        const job = await this.store.claimNextPending();
        if (!job) {
          await this.wait(this.idlePollMs);
          continue;
        }
        await this.runClaimedJob(job);
      } catch (err) {
        console.error('Print job processor error:', err.message);
        await this.wait(this.idlePollMs);
      }
    }
  }

  async runClaimedJob(job) {
    if (this.processedCount > 0 && this.lastFinishedAt) {
      const remaining = this.lastFinishedAt + this.gapMs - this.now();
      if (remaining > 0) await this.wait(remaining);
    }

    let outcome;
    try {
      outcome = this.executeJob
        ? await this.executeJob(job)
        : await this.execute(job);
    } catch (err) {
      outcome = {
        statusCode: 500,
        body: { success: false, error: err.message || 'Print failed' },
      };
    }

    this.store.resolve(job.id, outcome);
    await this.store.remove(job.id);
    this.lastFinishedAt = this.now();
    this.processedCount += 1;
    return outcome;
  }

  async execute(job) {
    const peer = await this.peerStore.findById(job.peerId);
    if (!peer) {
      return { statusCode: 404, body: { success: false, error: 'Unknown host / peer id' } };
    }
    if (!peer.enabled) {
      return { statusCode: 403, body: { success: false, error: 'Printer Agent is disabled' } };
    }

    if (this.relay?.isOnline(peer.id) && this.jobQueue) {
      return this.executeRelay(job, peer);
    }
    return this.executeDirect(job, peer);
  }

  async executeRelay(job) {
    const queued = this.jobQueue.enqueue({
      id: job.id,
      peerId: job.peerId,
      printer: job.printer,
      filename: job.filename,
      body: job.fileData,
      query: job.query,
    });
    const finished = await this.jobQueue.waitFor(queued.id, RELAY_WAIT_MS);
    const result = finished.result || { success: false, error: 'No result' };
    return {
      statusCode: result.success ? 200 : 500,
      body: result,
    };
  }

  async executeDirect(job, peer) {
    const result = await proxyService.forwardPrint(
      peer,
      buildAgentQuery(job.query),
      job.fileData,
      job.filename
    );
    return {
      statusCode: result.status || 502,
      body: result.data,
    };
  }
}
