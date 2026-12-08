import { spawn } from 'node:child_process';
import { fileURLToPath } from 'node:url';
import dotenv from 'dotenv';

dotenv.config({ path: fileURLToPath(new URL('./.env', import.meta.url)) });

const portFromEnv = Number(process.env.PRINT_PORT);
const hubPort = Number.isFinite(portFromEnv) && portFromEnv > 0 ? portFromEnv : 8000;
const agentEnv = {
  ...process.env,
  PRINT_HUB_URL:
    String(process.env.PRINT_HUB_URL || '').trim() || `http://127.0.0.1:${hubPort}`,
};

const services = [
  { name: 'Hub', script: 'hub/index.js', env: process.env },
  { name: 'Agent', script: 'agent/index.js', env: agentEnv },
];
const children = [];
let stopping = false;

function stopAll(signal) {
  if (stopping) return;
  stopping = true;
  for (const child of children) {
    if (!child.killed) child.kill(signal);
  }
}

for (const service of services) {
  const child = spawn(process.execPath, ['--watch', service.script], {
    cwd: fileURLToPath(new URL('.', import.meta.url)),
    env: service.env,
    stdio: 'inherit',
    windowsHide: true,
  });
  children.push(child);

  child.on('error', (error) => {
    console.error(`${service.name} failed to start: ${error.message}`);
    process.exitCode = 1;
    stopAll('SIGTERM');
  });

  child.on('exit', (code, signal) => {
    if (!stopping) {
      console.error(`${service.name} stopped unexpectedly (${signal || code})`);
      process.exitCode = code || 1;
      stopAll('SIGTERM');
    }
  });
}

process.on('SIGINT', () => stopAll('SIGINT'));
process.on('SIGTERM', () => stopAll('SIGTERM'));
