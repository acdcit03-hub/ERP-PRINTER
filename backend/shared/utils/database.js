import { envBool, envNumber, envString } from './envConfig.js';

const LOCAL_HOSTS = new Set(['localhost', '127.0.0.1', '::1']);

function isLocalHost(host) {
  return LOCAL_HOSTS.has(String(host || '').trim().toLowerCase());
}

function hostnameFromDatabaseUrl(databaseUrl) {
  try {
    return new URL(databaseUrl.replace(/^postgres(ql)?:/i, 'http:')).hostname;
  } catch {
    return '';
  }
}

export function shouldUseDatabaseSsl({ databaseUrl = '', host = '' } = {}) {
  if (process.env.DB_SSL !== undefined && String(process.env.DB_SSL).trim() !== '') {
    return envBool('DB_SSL', false);
  }

  const url = String(databaseUrl || '').toLowerCase();
  if (url.includes('sslmode=disable') || url.includes('ssl=false')) return false;
  if (url.includes('sslmode=require') || url.includes('sslmode=verify-full') || url.includes('ssl=true')) {
    return true;
  }

  if (databaseUrl) return !isLocalHost(hostnameFromDatabaseUrl(databaseUrl));
  return Boolean(host) && !isLocalHost(host);
}

export function getDatabaseConfig() {
  const databaseUrl = envString('DATABASE_URL', '');
  const config = databaseUrl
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
    (!config.host || !config.database || !config.user)
  ) {
    throw new Error(
      'Set DATABASE_URL or configure DB_HOST, DB_NAME, and DB_USER for PostgreSQL'
    );
  }

  if (shouldUseDatabaseSsl({ databaseUrl, host: config.host })) {
    config.ssl = { rejectUnauthorized: false };
  }

  return config;
}
