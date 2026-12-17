export const PRINT_READY_BASE_DELAY_MS = 0;
export const PRINT_READY_BW_PAGE_DELAY_MS = 4_000;
export const PRINT_READY_COLOR_PAGE_DELAY_MS = 6_000;

export interface PrintFeedbackBatch {
  pageCount: number;
  colorMode: string;
}

function normalizePageCount(pageCount: number): number {
  return Number.isFinite(pageCount) ? Math.max(1, Math.floor(pageCount)) : 1;
}

export function getPrintReadyDelayDurationMs(pageCount: number, colorMode = 'B&W'): number {
  const perPageMs = /color|colour/i.test(colorMode)
    ? PRINT_READY_COLOR_PAGE_DELAY_MS
    : PRINT_READY_BW_PAGE_DELAY_MS;
  return PRINT_READY_BASE_DELAY_MS + normalizePageCount(pageCount) * perPageMs;
}

export function getPrintReadyDelayDurationForBatches(
  batches: readonly PrintFeedbackBatch[]
): number {
  return batches.reduce(
    (total, batch) => total + getPrintReadyDelayDurationMs(batch.pageCount, batch.colorMode),
    0
  );
}

export async function waitForPrintReadyDuration(
  dispatchAcceptedAt: number,
  durationMs: number,
  shouldContinue?: () => Promise<boolean>
): Promise<void> {
  while (true) {
    const remaining = Math.max(0, durationMs - (Date.now() - dispatchAcceptedAt));
    if (remaining === 0) return;

    await new Promise<void>((resolve) => setTimeout(resolve, Math.min(500, remaining)));
    if (shouldContinue && !(await shouldContinue())) return;
  }
}

export async function waitForPrintReadyDelay(
  dispatchAcceptedAt: number,
  pageCount = 1,
  shouldContinue?: () => Promise<boolean>,
  colorMode = 'B&W'
): Promise<void> {
  await waitForPrintReadyDuration(
    dispatchAcceptedAt,
    getPrintReadyDelayDurationMs(pageCount, colorMode),
    shouldContinue
  );
}
