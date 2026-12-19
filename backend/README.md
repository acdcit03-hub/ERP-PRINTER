# Backend — Print Hub + Agent (Node.js)

```
backend/
  index.js          # Hub entry (npm start)
  package.json
  .env / .env.example
  peers.json        # legacy config imported once into PostgreSQL, if present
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

Register Agent PCs and shared printer PCs in the dashboard. Their host addresses
and enabled flags are persisted in Render PostgreSQL; only enabled Agent PCs are
queried, and the Hub sends only enabled shared printer PC addresses to Agents.
The Agent address is auto-detected for relay heartbeat; register its address and
port in the dashboard rather than setting `PRINT_AGENT_HOST`.
The Windows Agent discovers shared queues and adds them as printer connections.
Save any required Windows share credentials in Credential Manager for the Agent's
Windows account. Remote printer management and printer-sharing firewall rules
must also be enabled on each printer PC.
For local PostgreSQL, configure `DB_HOST`, `DB_PORT`, `DB_NAME`, `DB_USER`, and
`DB_PASSWORD` in `.env`. On Render, set `DATABASE_URL` to the PostgreSQL
connection string in the Hub service environment. Hosted Render connections use
SSL automatically. If `peers.json` exists at first startup, its Agents and
shared printer PCs are migrated to empty database tables.

PDF jobs can be printed by the Windows Agent using the bundled PDF.js renderer
and native Windows printer APIs; SumatraPDF remains an optional higher-fidelity
PDF printing path.

Print requests that arrive together from one or more clients are stored in the
PostgreSQL `print_jobs` table and processed in arrival order. The Hub prints one
job at a time, waits 30 seconds after a job finishes, then starts the next job.
Each finished job is deleted from `print_jobs` after its result is returned.

