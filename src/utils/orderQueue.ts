import type { PrintOrderSource } from '@/types/shopkeeper';

/**
 * Maps the `?queue=` URL mode on the Orders page to the order source filter.
 * - `apm`     → self-service (APM) orders only
 * - `counter` → counter orders only
 * - anything else → no filter (all orders)
 */
export function getOrderSourceForQueueMode(
  queueMode: string | null | undefined
): PrintOrderSource | undefined {
  switch (queueMode?.toLowerCase()) {
    case 'apm':
      return 'self_service';
    case 'counter':
      return 'counter';
    default:
      return undefined;
  }
}

/** Human-readable label for an online (APM) payment status. */
export function getApmPaymentStatusLabel(paymentStatus: string | null | undefined): string {
  switch (paymentStatus?.toLowerCase()) {
    case 'completed':
      return 'Online Paid';
    case 'failed':
      return 'Payment Failed';
    default:
      return 'Payment Pending';
  }
}
