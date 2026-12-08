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

