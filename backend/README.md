# Backend — Print Hub + Agent (Node.js)

```
backend/
  index.js          # Hub entry (npm start)
  package.json
  .env / .env.example
  peers.json        # registered peers; default peer is synced from .env on boot
  hub/              # Hub API (controllers, models, routes, services)
  agent/            # Office PC Agent
  shared/           # auth, network, env, files
  docs/
```

```bash
npm install
npm run dev     # Hub + Agent, both read backend/.env; Ctrl+C stops both
npm start       # Hub only (production)
npm run agent   # Agent only
```

For local development, `npm run dev` defaults the Agent's `PRINT_HUB_URL` to
`http://127.0.0.1:<PRINT_PORT>` (or port `8000` when `PRINT_PORT` is unset).
Set `PRINT_HUB_URL` in `.env` to override that default.

On a Windows Agent, set `PRINT_SHARED_HOSTS` to a comma-separated list of PCs
that share printers (for example, `192.168.29.123`). The Agent discovers shared
queues on those PCs and adds them as Windows printer connections so jobs can be
sent through the existing print flow. Save any required Windows share credentials
in Credential Manager for the Agent's Windows account. Remote printer management
and printer-sharing firewall rules must also be enabled on each printer PC.

PDF jobs can be printed by the Windows Agent using the bundled PDF.js renderer
and native Windows printer APIs; SumatraPDF remains an optional higher-fidelity
PDF printing path.

