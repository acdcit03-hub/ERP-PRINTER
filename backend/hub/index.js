import path from 'path';
import { fileURLToPath } from 'url';
import dotenv from 'dotenv';
import { Pool } from 'pg';
import PeerStore from './models/Peer.js';
import AgentRelay from './models/AgentRelay.js';
import JobQueue from './models/JobQueue.js';
import PrintJobStore from './models/PrintJobStore.js';
import PrintJobProcessor from './services/printJobProcessor.js';
import { uploadDir } from '../shared/utils/files.js';
import { envString, envNumber } from '../shared/utils/envConfig.js';

const __dirname = path.dirname(fileURLToPath(import.meta.url));
const backendRoot = path.join(__dirname, '..');

dotenv.config({ path: path.join(backendRoot, '.env') });

import createPeerController from './controllers/peerController.js';
import createAggregateController from './controllers/aggregateController.js';
import createScanController from './controllers/scanController.js';
import createProxyController from './controllers/proxyController.js';
import createRelayController from './controllers/relayController.js';
import createHubApp from './app.js';

const config = {
  port: envNumber('PRINT_PORT', 8000),
  agentPort: envNumber('PRINT_AGENT_PORT', 8001),
  pin: envString('PRINT_PIN', ''),
};

const databaseUrl = envString('DATABASE_URL', '');
const databaseConfig = databaseUrl
  ? { connectionString: databaseUrl }
  : {
      host: envString('DB_HOST', ''),
      port: envNumber('DB_PORT', 5432),
      database: envString('DB_NAME', ''),
      user: envString('DB_USER', ''),
      password: process.env.DB_PASSWORD || '',
    };

if (
  !databaseUrl &&
  (!databaseConfig.host || !databaseConfig.database || !databaseConfig.user)
) {
  throw new Error(
    'Set DATABASE_URL or configure DB_HOST, DB_NAME, and DB_USER for PostgreSQL'
  );
}

const pool = new Pool(databaseConfig);
const peerStore = new PeerStore(pool, { agentPort: config.agentPort });
const relay = new AgentRelay();
const jobQueue = new JobQueue(uploadDir('printer_hub_relay_jobs'));
const printJobStore = new PrintJobStore(pool);
const printJobProcessor = new PrintJobProcessor({
  store: printJobStore,
  peerStore,
  relay,
  jobQueue,
});

const controllers = {
  peers: createPeerController(peerStore),
  aggregate: createAggregateController(peerStore, relay, jobQueue),
  scan: createScanController(peerStore, config.agentPort),
  proxy: createProxyController(peerStore, relay, jobQueue, printJobStore),
  relay: createRelayController({ peerStore, relay, jobQueue }),
};

const app = createHubApp({ config, controllers });

async function start() {
  await peerStore.initialize(path.join(backendRoot, 'peers.json'));
  await printJobStore.initialize();
  printJobProcessor.start();
  app.listen(config.port, '0.0.0.0', () => {
    console.log(`Print Hub API listening on http://0.0.0.0:${config.port}`);
    console.log('Register printer Agents and shared printer PCs from the dashboard');
    console.log('Queued print jobs are stored in PostgreSQL and processed one at a time');
    if (config.pin) console.log('PIN authentication enabled');
  });
}

start().catch(async (err) => {
  console.error('Failed to start Print Hub:', err.message);
  await pool.end().catch((poolError) => {
    console.error('Failed to close PostgreSQL pool:', poolError.message);
  });
  process.exitCode = 1;
});
