import { describe, expect, it } from 'vitest';
import {
  createPrintOn24JobName,
  findBlockingPrinterAlert,
  isAlertForPrinter,
  isBlockingPrinterAlert,
  type LocalPrinterAlertSnapshot,
} from './localPrinterAlerts';

describe('local printer alert handling', () => {
  it('creates a uniquely identifiable spooler job name scoped to its order', () => {
    const jobName = createPrintOn24JobName('order-123', 'document-a-page-2');

    expect(jobName).toMatch(/^PrintOn24_order-123_document-a-page-2_/);
  });

  it('treats print-stopping paper errors as blocking even when the driver labels them warnings', () => {
    expect(isBlockingPrinterAlert({ code: 'paper_out', severity: 'warning' })).toBe(true);
    expect(isBlockingPrinterAlert({ code: 'paper_jam', severity: 'error' })).toBe(true);
    expect(isBlockingPrinterAlert({ code: 'toner_low', severity: 'warning' })).toBe(false);
  });

  it('matches alert printer names without case or surrounding-space differences', () => {
    expect(isAlertForPrinter({ printerName: ' Epson L3200 ' }, 'epson l3200')).toBe(true);
    expect(isAlertForPrinter({ printerName: 'Epson L3200' }, 'HP LaserJet')).toBe(false);
  });

  it('finds a new matching driver alert before a print segment is marked complete', () => {
    const snapshot: LocalPrinterAlertSnapshot = {
      agentVersion: '0.2.0',
      machineName: 'WORKSTATION',
      generatedAt: '2026-11-30T00:00:02.000Z',
      activeAlerts: [],
      recentEvents: [
        {
          printerName: 'Epson L3200',
          code: 'paper_jam',
          message: 'Paper jam reported by Windows.',
          severity: 'error',
          detectedAt: '2026-11-30T00:00:01.000Z',
          transition: 'active',
          occurredAt: '2026-11-30T00:00:01.000Z',
        },
      ],
    };

    expect(findBlockingPrinterAlert(snapshot, 'epson l3200', Date.parse('2026-11-30T00:00:00.500Z')))
      .toEqual(snapshot.recentEvents[0]);
    expect(findBlockingPrinterAlert(snapshot, 'HP LaserJet', Date.parse('2026-11-30T00:00:00.500Z')))
      .toBeNull();
    expect(findBlockingPrinterAlert(snapshot, 'Epson L3200', Date.parse('2026-11-30T00:00:01.500Z')))
      .toBeNull();
  });
});
