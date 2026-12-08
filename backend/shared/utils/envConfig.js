/**
 * Shared env helpers — all office IP / peer settings come from .env (or Render env).
 */

export function envString(key, fallback = '') {
  const v = process.env[key];
  if (v === undefined || v === null || String(v).trim() === '') return fallback;
  return String(v).trim();
}

export function envNumber(key, fallback) {
  const n = Number(process.env[key]);
  return Number.isFinite(n) && n > 0 ? n : fallback;
}

export function envBool(key, fallback = false) {
  const v = String(process.env[key] || '').toLowerCase();
  if (v === '1' || v === 'true' || v === 'yes') return true;
  if (v === '0' || v === 'false' || v === 'no') return false;
  return fallback;
}

/** Default office Agent peer driven by .env */
export function officePeerFromEnv(overrides = {}) {
  const host = envString('PRINT_AGENT_HOST', overrides.host || '');
  const port = envNumber('PRINT_AGENT_PORT', overrides.port || 8001);
  const id = envString('PRINT_PEER_ID', overrides.id || 'office-pc');
  const name = envString('PRINT_PEER_NAME', overrides.name || 'Office PC');
  const pin = envString('PRINT_PEER_PIN', envString('PRINT_PIN', ''));
  const mode = envString('PRINT_PEER_MODE', 'relay');

  if (!host) return null;

  return {
    id,
    name,
    address: `${host}:${port}`,
    url: `http://${host}:${port}`,
    pin,
    mode,
    host,
    port,
  };
}
