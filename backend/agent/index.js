import path from 'path';
import { fileURLToPath } from 'url';
import dotenv from 'dotenv';
import { hostnameDefault } from '../shared/utils/auth.js';
import { uploadDir } from '../shared/utils/files.js';
import { envString, envNumber } from '../shared/utils/envConfig.js';
import PrinterCache from './models/Printer.js';
import OrderStore from './models/Order.js';
import { discoverPrinters, parseSharedPrinterHosts } from './services/printerDiscovery.js';
import { startHubClient } from './services/hubClient.js';
import { getLanIpv4 } from '../shared/utils/network.js';
import createInfoController from './controllers/infoController.js';
import createPrinterController from './controllers/printerController.js';
import createJobController from './controllers/jobController.js';
import createPrintController from './controllers/printController.js';
import createOrderController from './controllers/orderController.js';
import createAgentApp from './app.js';

const __dirname = path.dirname(fileURLToPath(import.meta.url));
dotenv.config({ path: path.join(__dirname, '..', '.env') });

const config = {
  port: envNumber('PRINT_AGENT_PORT', 8001),
  name: envString('PRINT_NAME', hostnameDefault()),
  pin: envString('PRINT_PIN', ''),
  sumatraPath: envString('SUMATRA_PATH', 'SumatraPDF.exe'),
  hubUrl: envString('PRINT_HUB_URL', ''),
  hubPin: envString('PRINT_HUB_PIN', envString('PRINT_PIN', '')),
  peerId: envString('PRINT_PEER_ID', 'office-pc'),
  agentHost: getLanIpv4() || '127.0.0.1',
};

const printerCache = new PrinterCache();
const orderStore = new OrderStore();
const uploads = uploadDir('printer_app_uploads');
let sharedPrinterHosts = [];

async function refreshPrinters() {
  try {
    const result = await discoverPrinters(process.platform, sharedPrinterHosts);
    printerCache.set(result.printers, result.error);
  } catch (err) {
    printerCache.set(printerCache.list().printers, err.message || 'Discovery failed');
    console.error('Printer discovery error:', err.message);
  }
}

const controllers = {
  info: createInfoController(config),
  printers: createPrinterController(printerCache),
  jobs: createJobController(printerCache),
  print: createPrintController({
    printerCache,
    orderStore,
    uploadDir: uploads,
    sumatraPath: config.sumatraPath,
  }),
  orders: createOrderController(orderStore),
};

const app = createAgentApp({ config, controllers });

async function start() {
  console.log(`Agent starting on ${process.platform} as "${config.name}"`);
  await refreshPrinters();
  setInterval(refreshPrinters, 3000);

  app.listen(config.port, '0.0.0.0', () => {
    console.log(`Printer Agent listening on http://0.0.0.0:${config.port}`);
    console.log(`LAN address: http://${config.agentHost}:${config.port}`);
    if (config.pin) console.log('PIN authentication enabled');

    if (config.hubUrl) {
      startHubClient({
        hubUrl: config.hubUrl,
        peerId: config.peerId,
        address: `${config.agentHost}:${config.port}`,
        name: config.name,
        pin: config.pin,
        hubPin: config.hubPin,
        printerCache,
        orderStore,
        uploadDir: uploads,
        sumatraPath: config.sumatraPath,
        onSharedPrinterHosts: async (hosts) => {
          const nextHosts = parseSharedPrinterHosts(hosts.join(','));
          if (nextHosts.join(',') === sharedPrinterHosts.join(',')) return;
          sharedPrinterHosts = nextHosts;
          await refreshPrinters();
          console.log(`Shared printer hosts updated (${sharedPrinterHosts.length} enabled)`);
        },
      });
    } else {
      console.log('PRINT_HUB_URL not set — LAN-only mode (no Render relay)');
    }
  });
}

start().catch((err) => {
  console.error('Failed to start Agent:', err);
  process.exit(1);
});
