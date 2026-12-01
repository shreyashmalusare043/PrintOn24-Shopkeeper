export interface LocalPrinterAlert {
  printerName: string;
  code: string;
  message: string;
  severity: string;
  detectedAt: string;
}

export interface LocalPrinterAlertEvent extends LocalPrinterAlert {
  transition: 'active' | 'resolved';
  occurredAt: string;
}

export interface LocalPrinterAlertSnapshot {
  agentVersion: string;
  machineName: string;
  generatedAt: string;
  activeAlerts: LocalPrinterAlert[];
  recentEvents: LocalPrinterAlertEvent[];
}

export interface PrintJobCancellation {
  jobName: string;
  jobIdentifier: number | null;
  found: boolean;
  cancelRequested: boolean;
  removedFromQueue: boolean;
  error: string | null;
}

export interface CancelPrintJobsResponse {
  printerName: string;
  orderId: string;
  jobs: PrintJobCancellation[];
}

export function createPrintOn24JobName(orderId: string, segmentKey: string): string {
  const sanitize = (value: string) => value.trim().replace(/[^a-zA-Z0-9-]/g, '-');
  const nonce = `${Date.now()}-${Math.random().toString(36).slice(2, 8)}`;
  return `PrintOn24_${sanitize(orderId)}_${sanitize(segmentKey).slice(0, 40)}_${nonce}`;
}

export async function cancelQueuedPrintJobs(
  printerName: string,
  orderId: string,
  jobNames: string[]
): Promise<CancelPrintJobsResponse> {
  const response = await fetchLocalAgent(`${LOCAL_AGENT_URL}/print-jobs/cancel`, {
    method: 'POST',
    cache: 'no-store',
    headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify({ printerName, orderId, jobNames }),
  });

  if (!response.ok) {
    let detail = `Local printer agent returned HTTP ${response.status}.`;
    try {
      const error = (await response.json()) as { detail?: string; error?: string };
      detail = error.detail || error.error || detail;
    } catch {
      // Keep the HTTP status message when the agent does not return JSON.
    }
    throw new Error(detail);
  }

  return (await response.json()) as CancelPrintJobsResponse;
}

export function findBlockingPrinterAlert(
  snapshot: LocalPrinterAlertSnapshot,
  printerName: string,
  sinceTimestamp?: number
): LocalPrinterAlert | LocalPrinterAlertEvent | null {
  const activeAlert = snapshot.activeAlerts.find(
    (alert) => isAlertForPrinter(alert, printerName) && isBlockingPrinterAlert(alert)
  );
  if (activeAlert) return activeAlert;
  if (sinceTimestamp === undefined) return null;

  return (
    snapshot.recentEvents.find(
      (event) =>
        event.transition === 'active' &&
        Date.parse(event.occurredAt) >= sinceTimestamp &&
        isAlertForPrinter(event, printerName) &&
        isBlockingPrinterAlert(event)
    ) || null
  );
}

const BLOCKING_ALERT_CODES = new Set([
  'offline',
  'paper_jam',
  'paper_out',
  'toner_empty',
  'door_open',
  'user_intervention',
  'output_bin_full',
  'paper_problem',
  'not_available',
  'out_of_memory',
  'printer_error',
]);

const LOCAL_ALERTS_URL = 'http://127.0.0.1:48765/alerts';
const LOCAL_AGENT_URL = 'http://127.0.0.1:48765';

async function fetchLocalAgent(
  input: RequestInfo | URL,
  init?: RequestInit
): Promise<Response> {
  try {
    return await fetch(input, init);
  } catch (error) {
    const detail = error instanceof Error ? ` ${error.message}` : '';
    throw new Error(
      `Could not connect to the local PrintOn24 Printer Alert Agent at ${LOCAL_AGENT_URL}. Ensure agent version 0.3.1 or newer is running on this same PC. If it is running, the browser may be blocking local-network access or the website origin may not be allowed.${detail}`
    );
  }
}

export function isBlockingPrinterAlert(alert: Pick<LocalPrinterAlert, 'code' | 'severity'>): boolean {
  return alert.severity.toLowerCase() === 'error' || BLOCKING_ALERT_CODES.has(alert.code.toLowerCase());
}

export function isAlertForPrinter(alert: Pick<LocalPrinterAlert, 'printerName'>, printerName: string): boolean {
  return alert.printerName.trim().toLocaleLowerCase() === printerName.trim().toLocaleLowerCase();
}

export async function fetchLocalPrinterAlertSnapshot(
  signal?: AbortSignal
): Promise<LocalPrinterAlertSnapshot> {
  const response = await fetchLocalAgent(LOCAL_ALERTS_URL, {
    method: 'GET',
    cache: 'no-store',
    signal,
  });

  if (!response.ok) {
    throw new Error(`Local printer agent returned HTTP ${response.status}.`);
  }

  return (await response.json()) as LocalPrinterAlertSnapshot;
}
