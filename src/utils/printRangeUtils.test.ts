import { describe, expect, it } from 'vitest';
import type { PrintedSegment } from '@/types/shopkeeper';
import { computeDocumentPageStatuses, getUnprintedSubRanges } from './printRangeUtils';

describe('APM print recovery ranges', () => {
  it('resumes at page 3 when pages 1 and 2 have already printed from a five-page PDF', () => {
    const document = { id: 'order-1', file_name: 'document.pdf', print_config: { pageRangeType: 'All Pages' } };
    const printedSegments: PrintedSegment[] = [1, 2].map((page) => ({
      id: `segment-${page}`,
      doc_id: 'order-1',
      doc_name: 'document.pdf',
      page_range: String(page),
      pages_count: 1,
      copies: 1,
      color_mode: 'B&W',
      duplex: 'Single Side',
      status: 'printed',
    }));
    const pageStatuses = computeDocumentPageStatuses(document, printedSegments, 5);
    const remainingRanges = getUnprintedSubRanges(
      1,
      5,
      (page) => pageStatuses[page - 1]?.status === 'Printed'
    );

    expect(remainingRanges).toEqual([{ fromPage: 3, toPage: 5 }]);
  });
});
