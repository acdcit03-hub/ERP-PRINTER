/** Shared environment parsing helpers. */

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
