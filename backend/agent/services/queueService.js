import { execFile } from 'child_process';
import { promisify } from 'util';

const execFileAsync = promisify(execFile);

function asJobList(value) {
  if (!value) return [];
  return Array.isArray(value) ? value : [value];
}

function mapWindowsJob(job) {
  return {
    id: String(job.id),
    document: job.document || '',
    status: job.status || '',
    statusMask: job.statusMask != null ? Number(job.statusMask) : null,
    pages: job.pages != null ? Number(job.pages) : null,
    pagesPrinted: job.pagesPrinted != null ? Number(job.pagesPrinted) : null,
    size: job.size != null ? job.size : null,
    submitted: job.submitted || null,
  };
}

function mergeWindowsJobs(primary, secondary) {
  const byId = new Map();
  for (const job of [...asJobList(primary), ...asJobList(secondary)]) {
    if (!job || job.id == null) continue;
    const mapped = mapWindowsJob(job);
    const existing = byId.get(mapped.id);
    if (!existing) {
      byId.set(mapped.id, mapped);
      continue;
    }
    byId.set(mapped.id, {
      ...existing,
      document: existing.document || mapped.document,
      status: existing.status || mapped.status,
      statusMask: existing.statusMask ?? mapped.statusMask,
      pages: existing.pages ?? mapped.pages,
      pagesPrinted: existing.pagesPrinted ?? mapped.pagesPrinted,
      size: existing.size ?? mapped.size,
      submitted: existing.submitted || mapped.submitted,
    });
  }
  return [...byId.values()];
}

async function readWindowsPrinterSnapshot(printerName) {
  const safe = String(printerName).replace(/'/g, "''");
  const script = `
$ErrorActionPreference = 'Stop'
$name = '${safe}'
$queueJobs = @()
try {
  $queueJobs = @(Get-PrintJob -PrinterName $name -ErrorAction Stop | ForEach-Object {
    [PSCustomObject]@{
      id = [string]$_.Id
      document = [string]$_.DocumentName
      status = [string]$_.JobStatus
      statusMask = $null
      pages = $_.TotalPages
      pagesPrinted = $_.PagesPrinted
      size = $_.Size
      submitted = [string]$_.SubmittedTime
    }
  })
} catch {
  $queueJobs = @()
}

$cimJobs = @(Get-CimInstance Win32_PrintJob | Where-Object {
  $jobPrinter = ([string]$_.Name -split ',')[0].Trim()
  $jobPrinter -eq $name -or [string]$_.Name -like "$name,*"
} | ForEach-Object {
  $jobId = if ($_.JobId) { [string]$_.JobId } else { (([string]$_.Name -split ',')[-1]).Trim() }
  [PSCustomObject]@{
    id = $jobId
    document = [string]$_.Document
    status = [string]$_.Status
    statusMask = $_.StatusMask
    pages = $_.TotalPages
    pagesPrinted = $_.PagesPrinted
    size = $_.Size
    submitted = [string]$_.TimeSubmitted
  }
})

$printer = Get-CimInstance Win32_Printer | Where-Object { $_.Name -eq $name } | Select-Object -First 1
$state = $null
if ($printer) {
  $state = [PSCustomObject]@{
    status = $printer.PrinterStatus
    printerState = $printer.PrinterState
    jobCount = $printer.JobCountSinceLastReset
    queued = @($queueJobs).Count + @($cimJobs).Count
    errorState = $printer.DetectedErrorState
    offline = [bool]$printer.WorkOffline
  }
}

[PSCustomObject]@{
  queueJobs = @($queueJobs)
  cimJobs = @($cimJobs)
  state = $state
} | ConvertTo-Json -Compress -Depth 5
`;

  try {
    const { stdout } = await execFileAsync(
      'powershell.exe',
      ['-NoProfile', '-NonInteractive', '-Command', script],
      { windowsHide: true, maxBuffer: 5 * 1024 * 1024 }
    );
    const trimmed = stdout.trim();
    if (!trimmed) return { jobs: [], state: null };
    const parsed = JSON.parse(trimmed);
    const jobs = mergeWindowsJobs(parsed.queueJobs, parsed.cimJobs);
    return {
      jobs,
      state: parsed.state
        ? {
            status: parsed.state.status != null ? Number(parsed.state.status) : null,
            printerState: parsed.state.printerState != null ? Number(parsed.state.printerState) : 0,
            jobsSinceReset: parsed.state.jobCount != null ? Number(parsed.state.jobCount) : null,
            queued: jobs.length,
            errorState: parsed.state.errorState != null ? Number(parsed.state.errorState) : null,
            offline: Boolean(parsed.state.offline),
          }
        : null,
    };
  } catch (err) {
    if (/No matching/i.test(err.message || '') || /ObjectNotFound/i.test(err.message || '')) {
      return { jobs: [], state: null };
    }
    throw err;
  }
}

async function listWindowsJobs(printerName) {
  const snapshot = await readWindowsPrinterSnapshot(printerName);
  return snapshot.jobs;
}

async function listCupsJobs(printerName) {
  const [active, completed] = await Promise.all([
    execFileAsync('lpstat', ['-o', printerName], {
      maxBuffer: 2 * 1024 * 1024,
    }).catch(() => ({ stdout: '' })),
    execFileAsync('lpstat', ['-W', 'completed', '-o', printerName], {
      maxBuffer: 2 * 1024 * 1024,
    }).catch(() => ({ stdout: '' })),
  ]);
  const jobs = new Map();

  for (const [stdout, status] of [
    [active.stdout, 'queued'],
    [completed.stdout, 'Completed'],
  ]) {
    for (const line of stdout.split('\n')) {
      const trimmed = line.trim();
      if (!trimmed) continue;
      const parts = trimmed.split(/\s+/);
      const idPart = parts[0] || '';
      const idMatch = idPart.match(/-(\d+)$/);
      const id = idMatch ? idMatch[1] : idPart;
      jobs.set(id, {
        id,
        document: idPart,
        status,
        pages: null,
        size: parts[2] ? Number(parts[2]) || null : null,
        submitted: parts.slice(3).join(' ') || null,
      });
    }
  }
  return [...jobs.values()];
}

export async function readPrinterSnapshot(printerName, platform = process.platform) {
  if (platform === 'win32') {
    return readWindowsPrinterSnapshot(printerName);
  }
  return { jobs: await listCupsJobs(printerName), state: null };
}

export async function listJobs(printerName, platform = process.platform) {
  if (platform === 'win32') {
    return listWindowsJobs(printerName);
  }
  return listCupsJobs(printerName);
}

async function cancelWindowsJob(printerName, jobId) {
  const safePrinter = String(printerName).replace(/'/g, "''");
  const safeId = String(jobId).replace(/'/g, "''");
  const script = `
$ErrorActionPreference = 'Stop'
Remove-PrintJob -PrinterName '${safePrinter}' -ID ${safeId}
`;
  await execFileAsync(
    'powershell.exe',
    ['-NoProfile', '-NonInteractive', '-Command', script],
    { windowsHide: true, maxBuffer: 1024 * 1024 }
  );
  return { success: true, message: 'Job cancelled' };
}

async function cancelCupsJob(printerName, jobId) {
  const jobRef = String(jobId).includes('-') ? String(jobId) : `${printerName}-${jobId}`;
  await execFileAsync('cancel', [jobRef], { maxBuffer: 1024 * 1024 });
  return { success: true, message: 'Job cancelled' };
}

export async function cancelJob(printerName, jobId, platform = process.platform) {
  if (platform === 'win32') {
    return cancelWindowsJob(printerName, jobId);
  }
  return cancelCupsJob(printerName, jobId);
}
