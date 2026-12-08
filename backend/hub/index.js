import path from 'path';
import { fileURLToPath } from 'url';
import dotenv from 'dotenv';
import PeerStore from './models/Peer.js';
import AgentRelay from './models/AgentRelay.js';
import JobQueue from './models/JobQueue.js';
import { uploadDir } from '../shared/utils/files.js';
import { envString, envNumber, officePeerFromEnv } from '../shared/utils/envConfig.js';

const __dirname = path.dirname(fileURLToPath(import.meta.url));
const backendRoot = path.join(__dirname, '..');

dotenv.config({ path: path.join(backendRoot, '.env') });

import createPeerController from './controllers/peerController.js';
import createAggregateController from './controllers/aggregateController.js';
import createScanController from './controllers/scanController.js';
import createProxyController from './controllers/proxyController.js';
import createRelayController from './controllers/relayController.js';
import createHubApp from './app.js';

const office = officePeerFromEnv({
  host: '',
  port: 8001,
  id: 'office-pc',
  name: 'Office PC',
});

const config = {
  port: envNumber('PRINT_PORT', 8000),
  agentPort: office?.port || envNumber('PRINT_AGENT_PORT', 8001),
  agentHost: office?.host || envString('PRINT_AGENT_HOST', ''),
  peerId: office?.id || envString('PRINT_PEER_ID', 'office-pc'),
  peerName: office?.name || envString('PRINT_PEER_NAME', 'Office PC'),
  peerPin: office?.pin || '',
  peerMode: office?.mode || envString('PRINT_PEER_MODE', 'relay'),
  pin: envString('PRINT_PIN', ''),
};

const peersPath = path.join(backendRoot, 'peers.json');
const peerStore = new PeerStore(peersPath, {
  agentPort: config.agentPort,
  agentHost: config.agentHost,
  peerId: config.peerId,
  peerName: config.peerName,
  peerPin: config.peerPin,
  peerMode: config.peerMode,
});
const relay = new AgentRelay();
const jobQueue = new JobQueue(uploadDir('printer_hub_relay_jobs'));

const controllers = {
  peers: createPeerController(peerStore),
  aggregate: createAggregateController(peerStore, relay, jobQueue),
  scan: createScanController(peerStore, config.agentPort),
  proxy: createProxyController(peerStore, relay, jobQueue),
  relay: createRelayController({ peerStore, relay, jobQueue }),
};

const app = createHubApp({ config, controllers });

app.listen(config.port, '0.0.0.0', () => {
  console.log(`Print Hub API listening on http://0.0.0.0:${config.port}`);
  if (config.agentHost) {
    console.log(`Default office Agent (from .env): ${config.agentHost}:${config.agentPort} id=${config.peerId}`);
  } else {
    console.log('PRINT_AGENT_HOST not set — add peers via API or set backend/.env');
  }
  if (config.pin) console.log('PIN authentication enabled');
});
