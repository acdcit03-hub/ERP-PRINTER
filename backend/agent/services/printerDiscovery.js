import { execFile } from 'child_process';
import { promisify } from 'util';

const execFileAsync = promisify(execFile);
const SHARED_PRINTER_CACHE_MS = 30_000;

let sharedPrinterCache = {
  hostsKey: '',
  expiresAt: 0,
  printers: [],
  errors: [],
};
let sharedPrinterRequest = null;

export function parseSharedPrinterHosts(value = '') {
  const hosts = String(value || '')
    .split(',')
    .map((host) => host.trim())
    .filter(Boolean);
  const hostnamePattern =
    /^(?=.{1,253}$)[A-Za-z0-9](?:[A-Za-z0-9-]{0,61}[A-Za-z0-9])?(?:\.(?:[A-Za-z0-9](?:[A-Za-z0-9-]{0,61}[A-Za-z0-9])?))*$/;
  const invalid = hosts.filter((host) => !hostnamePattern.test(host));
  if (invalid.length) {
    throw new Error(`Invalid PRINT_SHARED_HOSTS value: ${invalid.join(', ')}`);
  }

  const uniqueHosts = new Map();
  for (const host of hosts) {
    const key = host.toLowerCase();
    if (!uniqueHosts.has(key)) uniqueHosts.set(key, host);
  }
  return [...uniqueHosts.values()];
}

async function discoverSharedWindowsPrinters(hosts) {
  if (!hosts.length) return { printers: [], errors: [] };

  const hostsKey = hosts.map((host) => host.toLowerCase()).join(',');
  if (sharedPrinterCache.hostsKey === hostsKey && Date.now() < sharedPrinterCache.expiresAt) {
    return sharedPrinterCache;
  }
  if (sharedPrinterRequest?.hostsKey === hostsKey) {
    return sharedPrinterRequest.promise;
  }

  const hostsJson = Buffer.from(JSON.stringify(hosts), 'utf8').toString('base64');
  const script = `
$ErrorActionPreference = 'Stop'
$hostsJson = [Text.Encoding]::UTF8.GetString([Convert]::FromBase64String('${hostsJson}'))
$servers = @(ConvertFrom-Json -InputObject $hostsJson)
$printers = @()
$errors = @()

foreach ($serverName in $servers) {
  try {
    $shared = @(Get-Printer -ComputerName $serverName -ErrorAction Stop | Where-Object { $_.Shared -and $_.ShareName })
    foreach ($printer in $shared) {
      $connectionName = "\\\\$serverName\\$($printer.ShareName)"
      try {
        if (-not (Get-Printer -Name $connectionName -ErrorAction SilentlyContinue)) {
          Add-Printer -ConnectionName $connectionName -ErrorAction Stop | Out-Null
        }
        $printers += [PSCustomObject]@{
          name = $connectionName
          driver = $printer.DriverName
          port = $connectionName
          isDefault = $false
          status = [string]$printer.PrinterStatus
        }
      } catch {
        $errors += "$connectionName : $($_.Exception.Message)"
      }
    }
  } catch {
    $errors += "$serverName : $($_.Exception.Message)"
  }
}

@{ printers = $printers; errors = $errors } | ConvertTo-Json -Compress -Depth 4
`;

  const promise = (async () => {
    const { stdout } = await execFileAsync(
      'powershell.exe',
      ['-NoProfile', '-NonInteractive', '-Command', script],
      { windowsHide: true, maxBuffer: 10 * 1024 * 1024, timeout: 30000 }
    );
    const result = JSON.parse(stdout.trim());
    sharedPrinterCache = {
      hostsKey,
      expiresAt: Date.now() + SHARED_PRINTER_CACHE_MS,
      printers: Array.isArray(result.printers)
        ? result.printers
        : result.printers
          ? [result.printers]
          : [],
      errors: Array.isArray(result.errors)
        ? result.errors
        : result.errors
          ? [result.errors]
          : [],
    };
    return sharedPrinterCache;
  })();
  sharedPrinterRequest = { hostsKey, promise };

  try {
    return await promise;
  } finally {
    if (sharedPrinterRequest?.promise === promise) sharedPrinterRequest = null;
  }
}

export async function discoverWindowsPrinters(sharedHosts = []) {
  const script = `
$ErrorActionPreference = 'Stop'
Get-CimInstance Win32_Printer | ForEach-Object {
  [PSCustomObject]@{
    name = $_.Name
    driver = $_.DriverName
    port = $_.PortName
    isDefault = [bool]$_.Default
    status = $_.PrinterStatus
  }
} | ConvertTo-Json -Compress
`;
  const { stdout } = await execFileAsync(
    'powershell.exe',
    ['-NoProfile', '-NonInteractive', '-Command', script],
    { windowsHide: true, maxBuffer: 10 * 1024 * 1024 }
  );

  const trimmed = stdout.trim();
  const parsed = trimmed ? JSON.parse(trimmed) : [];
  const localList = Array.isArray(parsed) ? parsed : [parsed];
  const localPrinters = localList.map((p) => ({
    name: p.name || '',
    driver: p.driver || '',
    port: p.port || '',
    isDefault: Boolean(p.isDefault),
    status: p.status != null ? String(p.status) : '',
  }));

  const sharedResult = await discoverSharedWindowsPrinters(sharedHosts);
  const byName = new Map();
  for (const printer of [...localPrinters, ...sharedResult.printers]) {
    const key = String(printer.name || '').toLowerCase();
    if (key && !byName.has(key)) byName.set(key, printer);
  }

  return {
    printers: [...byName.values()],
    error: sharedResult.errors.length
      ? `Shared printer discovery failed: ${sharedResult.errors.join('; ')}`
      : null,
  };
}

export async function discoverCupsPrinters() {
  const printers = [];
  let defaultName = '';

  try {
    const { stdout: dOut } = await execFileAsync('lpstat', ['-d'], { maxBuffer: 1024 * 1024 });
    const match = dOut.match(/:\s*(.+)$/m);
    if (match) defaultName = match[1].trim();
  } catch {
    // no default destination
  }

  let names = [];
  try {
    const { stdout } = await execFileAsync('lpstat', ['-p'], { maxBuffer: 2 * 1024 * 1024 });
    names = stdout
      .split('\n')
      .map((line) => {
        const m = line.match(/^printer\s+(\S+)/i);
        return m ? m[1] : null;
      })
      .filter(Boolean);
  } catch {
    names = [];
  }

  let ports = {};
  try {
    const { stdout } = await execFileAsync('lpstat', ['-v'], { maxBuffer: 2 * 1024 * 1024 });
    for (const line of stdout.split('\n')) {
      const m = line.match(/^device for\s+(\S+):\s*(.+)$/i);
      if (m) ports[m[1]] = m[2].trim();
    }
  } catch {
    ports = {};
  }

  for (const name of names) {
    printers.push({
      name,
      driver: '',
      port: ports[name] || '',
      isDefault: name === defaultName,
      status: 'idle',
    });
  }

  return { printers, error: null };
}

export async function discoverPrinters(platform = process.platform, sharedHosts = []) {
  if (platform === 'win32') {
    return discoverWindowsPrinters(sharedHosts);
  }
  return discoverCupsPrinters();
}
