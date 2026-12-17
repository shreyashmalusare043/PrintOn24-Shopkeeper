import {
  Activity,
  Check,
  Power,
  Printer,
  Smartphone,
} from 'lucide-react';
import React, { useCallback, useEffect, useRef, useState } from 'react';
import { createPortal } from 'react-dom';
import { useLocation } from 'react-router-dom';
import { toast } from 'sonner';
import { Badge } from '@/components/ui/badge';
import { Button } from '@/components/ui/button';
import { Card, CardContent, CardDescription, CardHeader, CardTitle } from '@/components/ui/card';
import QRCodeDataUrl from '@/components/ui/qrcodedataurl';
import { Switch } from '@/components/ui/switch';
import { useShopkeeper } from '@/contexts/ShopkeeperContext';
import { isPhysicalPrinter } from '@/services/qzTrayService';
import { shopkeeperApi } from '@/services/shopkeeperApi';
import {
  cancelQueuedPrintJobs,
  createPrintOn24JobName,
  findBlockingPrinterAlert,
  fetchLocalPrinterAlertSnapshot,
  isAlertForPrinter,
  isBlockingPrinterAlert,
  type LocalPrinterAlertSnapshot,
} from '@/services/localPrinterAlerts';
import type { PrintedSegment, PrintOrder, ShopPrinter } from '@/types/shopkeeper';
import {
  APM_MACHINE_LABELS,
  APM_PAGE_PRICE_LABELS,
  type APMMachineType,
  type APMPagePriceType,
  canPrinterRunApmMachine,
  getApmPagePriceTypes,
  isApmPrinterAvailable,
  isShopPrinterOnline,
  orderMatchesApmMachine,
} from '@/utils/apm';
import { computeDocumentPageStatuses, getUnprintedSubRanges } from '@/utils/printRangeUtils';
import { waitForPrintReadyDelay } from '@/utils/printFeedback';

interface APMServices {
  enabled: boolean;
  machineTypes: APMMachineType[];
  printerConfigs: Partial<Record<APMMachineType, string>>;
  printerAvailability: Record<string, boolean>;
  pagePrices: Partial<Record<APMPagePriceType, number>>;
}

const APM_DISPLAY_BACKGROUND = "url('/display-window-background.jpeg')";
const APM_DISPLAY_LOGO = '/images/logo/printon24-logo.png';

const sortApmPrinters = (printers: ShopPrinter[]) =>
  printers
    .filter((printer) => isPhysicalPrinter(printer.name))
    .sort(
      (left, right) =>
        (left.pc_id || '').localeCompare(right.pc_id || '') ||
        left.name.localeCompare(right.name) ||
        left.id.localeCompare(right.id)
    );

const APMKioskStatus: React.FC<{ message: string }> = ({ message }) => (
  <main
    aria-live="polite"
    className="fixed inset-0 z-[9999] grid place-items-center bg-[#252629] bg-cover bg-center px-6 text-center text-white"
    style={{ backgroundImage: APM_DISPLAY_BACKGROUND }}
  >
    <p className="rounded-xl bg-black/50 px-6 py-4 text-lg font-medium">{message}</p>
  </main>
);

export const APMServicesPage: React.FC = () => {
  const { user, shop, pcs } = useShopkeeper();
  const location = useLocation();
  const kioskMode = new URLSearchParams(location.search).get('kiosk') === '1';
  const [displayStage, setDisplayStage] = useState<'idle' | 'printing' | 'complete'>('idle');
  const [returnCountdown, setReturnCountdown] = useState(6);
  const [services, setServices] = useState<APMServices | null>(null);
  const [printers, setPrinters] = useState<ShopPrinter[]>([]);
  const [loading, setLoading] = useState(true);
  const [savingType, setSavingType] = useState<APMMachineType | null>(null);
  const [savingAvailabilityPrinterId, setSavingAvailabilityPrinterId] = useState<string | null>(null);
  const [activeMachine, setActiveMachine] = useState<APMMachineType | null>(null);
  const [scanStatus, setScanStatus] = useState('');
  const [scanError, setScanError] = useState(false);
  const [printing, setPrinting] = useState(false);
  const [lastOrder, setLastOrder] = useState<PrintOrder | null>(null);
  const [pagePriceDrafts, setPagePriceDrafts] = useState<Partial<Record<APMPagePriceType, string>>>({});
  const [savingPriceType, setSavingPriceType] = useState<APMPagePriceType | null>(null);
  const [manualToken, setManualToken] = useState('');
  const [indiaNow, setIndiaNow] = useState(() => new Date());
  const scannerRef = useRef<HTMLInputElement>(null);
  const manualTokenRef = useRef<HTMLInputElement>(null);
  const displayRef = useRef<HTMLElement>(null);
  const scanLockRef = useRef(false);
  const printerRefreshErrorNotified = useRef(false);
  const kioskAutoOpenHandled = useRef(false);
  const resetTimerRef = useRef<number | null>(null);
  const shopCode = shop?.shop_code || shop?.terminal_code || '';
  const shopQrUrl = shopCode
    ? `https://printon24.in/shop/${encodeURIComponent(shopCode.trim().toUpperCase())}`
    : '';
  const totalPagesToPrint = lastOrder
    ? (Number(lastOrder.total_pages) || 1) * (Number(lastOrder.config_copies) || 1)
    : 0;
  const indiaDate = new Intl.DateTimeFormat('en-IN', {
    timeZone: 'Asia/Kolkata',
    day: '2-digit',
    month: '2-digit',
    year: 'numeric',
  }).format(indiaNow);
  const indiaTime = new Intl.DateTimeFormat('en-IN', {
    timeZone: 'Asia/Kolkata',
    hour: '2-digit',
    minute: '2-digit',
    second: '2-digit',
    hour12: true,
  }).format(indiaNow);

  const loadData = useCallback(async () => {
    if (!user?.shop_id) return;
    setLoading(true);
    try {
      const [serviceData, shopPrinters] = await Promise.all([
        shopkeeperApi.getApmServices(user.shop_id),
        shopkeeperApi.getApmPrinters(user.shop_id),
      ]);
      setServices(serviceData);
      setPagePriceDrafts(
        Object.fromEntries(
          Object.entries(serviceData.pagePrices).map(([type, price]) => [type, String(price)])
        )
      );
      setPrinters(sortApmPrinters(shopPrinters));
    } catch (error) {
      const message = error instanceof Error ? error.message : 'Failed to load APM services.';
      toast.error(message);
      setServices(null);
    } finally {
      setLoading(false);
    }
  }, [user?.shop_id]);

  useEffect(() => {
    void loadData();
  }, [loadData]);

  useEffect(() => {
    const shopId = user?.shop_id;
    if (!shopId) return;

    let disposed = false;
    let requestInProgress = false;
    const refreshConfiguredPrinters = async () => {
      if (disposed || requestInProgress || document.visibilityState !== 'visible') return;
      requestInProgress = true;
      try {
        const [latestPrinters, latestServices] = await Promise.all([
          shopkeeperApi.getApmPrinters(shopId),
          shopkeeperApi.getApmServices(shopId),
        ]);
        if (disposed) return;
        const sortedPrinters = sortApmPrinters(latestPrinters);
        setPrinters((previous) =>
          JSON.stringify(previous) === JSON.stringify(sortedPrinters) ? previous : sortedPrinters
        );
        setServices((previous) =>
          JSON.stringify(previous) === JSON.stringify(latestServices) ? previous : latestServices
        );
        printerRefreshErrorNotified.current = false;
      } catch (error) {
        if (!disposed && !printerRefreshErrorNotified.current) {
          printerRefreshErrorNotified.current = true;
          toast.error(
            error instanceof Error ? error.message : 'Could not refresh APM printer status.'
          );
        }
      } finally {
        requestInProgress = false;
      }
    };

    const interval = window.setInterval(() => void refreshConfiguredPrinters(), 5000);
    document.addEventListener('visibilitychange', refreshConfiguredPrinters);
    void refreshConfiguredPrinters();
    return () => {
      disposed = true;
      window.clearInterval(interval);
      document.removeEventListener('visibilitychange', refreshConfiguredPrinters);
    };
  }, [user?.shop_id]);

  useEffect(() => {
    const timer = window.setInterval(() => setIndiaNow(new Date()), 1000);
    return () => window.clearInterval(timer);
  }, []);

  useEffect(() => {
    if (!activeMachine) return;
    document.body.classList.add('apm-display-active');
    return () => document.body.classList.remove('apm-display-active');
  }, [activeMachine]);

  useEffect(() => {
    if (displayStage !== 'complete') return;
    setReturnCountdown(6);
    const timer = window.setInterval(() => {
      setReturnCountdown((remaining) => {
        if (remaining <= 1) {
          window.clearInterval(timer);
          setDisplayStage('idle');
          setLastOrder(null);
          setScanStatus('');
          setScanError(false);
          return 0;
        }
        return remaining - 1;
      });
    }, 1000);
    return () => window.clearInterval(timer);
  }, [displayStage]);

  useEffect(() => {
    if (!activeMachine) return;
    const focusScanner = () => {
      if (document.activeElement !== manualTokenRef.current) scannerRef.current?.focus();
    };
    focusScanner();
    const timer = window.setInterval(focusScanner, 1000);
    return () => window.clearInterval(timer);
  }, [activeMachine]);

  useEffect(
    () => () => {
      if (resetTimerRef.current !== null) window.clearTimeout(resetTimerRef.current);
    },
    []
  );

  useEffect(() => {
    if (!activeMachine) return;
    const handleShortcut = (event: KeyboardEvent) => {
      if (event.ctrlKey && event.key.toLowerCase() === 'h') {
        event.preventDefault();
        event.stopPropagation();
        setActiveMachine(null);
        if (document.fullscreenElement) {
          void document.exitFullscreen().catch((error: unknown) => {
            toast.error(error instanceof Error ? error.message : 'Could not exit fullscreen mode.');
          });
        }
      }
    };
    window.addEventListener('keydown', handleShortcut, true);
    return () => window.removeEventListener('keydown', handleShortcut, true);
  }, [activeMachine]);

  const configuredPrinterForMachine = useCallback(
    (machineType: APMMachineType): ShopPrinter | undefined => {
      const printerId = services?.printerConfigs[machineType];
      return printers.find(
        (printer) => printer.id === printerId && canPrinterRunApmMachine(printer, machineType)
      );
    },
    [printers, services?.printerConfigs]
  );
  const selectedPrinterForMachine = useCallback(
    (machineType: APMMachineType): ShopPrinter | undefined => {
      const printer = configuredPrinterForMachine(machineType);
      return printer && isApmPrinterAvailable(printer, services?.printerAvailability || {})
        ? printer
        : undefined;
    },
    [configuredPrinterForMachine, services?.printerAvailability]
  );
  const activePrinter = activeMachine ? selectedPrinterForMachine(activeMachine) : undefined;

  useEffect(() => {
    if (!kioskMode || kioskAutoOpenHandled.current || loading || !services) return;

    const machineType = services.machineTypes.find((type) => selectedPrinterForMachine(type));
    if (!machineType) return;

    kioskAutoOpenHandled.current = true;
    setDisplayStage('idle');
    setScanStatus('');
    setScanError(false);
    setLastOrder(null);
    setManualToken('');
    scanLockRef.current = false;
    setActiveMachine(machineType);
  }, [kioskMode, loading, services, selectedPrinterForMachine]);

  useEffect(() => {
    if (!activeMachine || selectedPrinterForMachine(activeMachine)) return;
    setActiveMachine(null);
    scanLockRef.current = false;
    if (document.fullscreenElement) {
      void document.exitFullscreen().catch((error: unknown) => {
        toast.error(error instanceof Error ? error.message : 'Could not exit fullscreen mode.');
      });
    }
  }, [activeMachine, selectedPrinterForMachine]);

  const handlePrinterChange = async (machineType: APMMachineType, printerId: string) => {
    if (!user?.shop_id) return;
    setSavingType(machineType);
    try {
      await shopkeeperApi.saveApmPrinterSelection(user.shop_id, machineType, printerId || null);
      setServices((previous) => {
        if (!previous) return previous;
        const printerConfigs = { ...previous.printerConfigs };
        if (printerId) {
          printerConfigs[machineType] = printerId;
        } else {
          delete printerConfigs[machineType];
        }
        return { ...previous, printerConfigs };
      });
      toast.success('APM printer setup saved.');
    } catch (error) {
      toast.error(error instanceof Error ? error.message : 'Could not save APM printer setup.');
    } finally {
      setSavingType(null);
    }
  };

  const handlePrinterAvailabilityToggle = async (printer: ShopPrinter) => {
    const isAvailable =
      isShopPrinterOnline(printer) && services?.printerAvailability[printer.id] !== false;
    const nextAvailability = !isAvailable;
    if (nextAvailability) {
      if (!isShopPrinterOnline(printer)) {
        toast.error(`${printer.name} is physically offline. Reconnect it before enabling APM.`);
        return;
      }
      try {
        const snapshot = await fetchLocalPrinterAlertSnapshot();
        const activeBlockingAlert = snapshot.activeAlerts.find(
          (alert) =>
            isAlertForPrinter(alert, printer.name) && isBlockingPrinterAlert(alert)
        );
        if (activeBlockingAlert) {
          toast.error(
            `Cannot enable ${printer.name} while its driver alert is active: ${activeBlockingAlert.message}`
          );
          return;
        }
      } catch (error) {
        toast.error(
          error instanceof Error
            ? `Could not verify ${printer.name} before enabling APM: ${error.message}`
            : `Could not verify ${printer.name} before enabling APM.`
        );
        return;
      }
    }

    setSavingAvailabilityPrinterId(printer.id);
    try {
      if (!user?.shop_id) throw new Error('Shop is not available.');
      await shopkeeperApi.setApmPrinterAvailability(
        user.shop_id,
        printer.id,
        nextAvailability
      );
      setServices((previous) =>
        previous
          ? {
              ...previous,
              printerAvailability: {
                ...previous.printerAvailability,
                [printer.id]: nextAvailability,
              },
            }
          : previous
      );
      toast.success(`APM service for ${printer.name} set ${nextAvailability ? 'online' : 'offline'}.`);
    } catch (error) {
      toast.error(error instanceof Error ? error.message : 'Could not update APM printer status.');
    } finally {
      setSavingAvailabilityPrinterId(null);
    }
  };

  const handleSavePagePrice = async (priceType: APMPagePriceType) => {
    if (!user?.shop_id) return;
    const value = pagePriceDrafts[priceType]?.trim() || '';
    const price = Number(value);
    if (!value || !Number.isFinite(price) || price < 0) {
      toast.error('Enter a valid non-negative page price.');
      return;
    }

    setSavingPriceType(priceType);
    try {
      const savedPrice = await shopkeeperApi.saveApmPagePrice(user.shop_id, priceType, price);
      setServices((previous) =>
        previous
          ? { ...previous, pagePrices: { ...previous.pagePrices, [priceType]: savedPrice } }
          : previous
      );
      toast.success(`${APM_PAGE_PRICE_LABELS[priceType]} price saved: ₹${savedPrice.toFixed(2)} per page.`);
    } catch (error) {
      toast.error(error instanceof Error ? error.message : 'Could not save APM page price.');
    } finally {
      setSavingPriceType(null);
    }
  };

  const handleDisplayToggle = async (machineType: APMMachineType, enabled: boolean) => {
    if (!enabled) {
      setActiveMachine(null);
      scanLockRef.current = false;
      if (document.fullscreenElement) {
        try {
          await document.exitFullscreen();
        } catch (error) {
          toast.error(error instanceof Error ? error.message : 'Could not exit fullscreen mode.');
        }
      }
      return;
    }

    const printer = selectedPrinterForMachine(machineType);
    if (!printer) {
      toast.error('Select an online compatible printer in Print Setup before opening Self Service.');
      return;
    }

    try {
      const snapshot = await fetchLocalPrinterAlertSnapshot();
      const activeBlockingAlert = snapshot.activeAlerts.find(
        (alert) =>
          isAlertForPrinter(alert, printer.name) && isBlockingPrinterAlert(alert)
      );
      if (activeBlockingAlert) {
        toast.error(
          `Self Service is unavailable while ${printer.name} has an active alert: ${activeBlockingAlert.message}`
        );
        return;
      }
    } catch (error) {
      console.info('Could not verify local printer alerts before opening APM Self Service:', error);
    }

    setScanStatus('');
    setScanError(false);
    setLastOrder(null);
    setManualToken('');
    setDisplayStage('idle');
    setReturnCountdown(6);
    if (resetTimerRef.current !== null) {
      window.clearTimeout(resetTimerRef.current);
      resetTimerRef.current = null;
    }
    scanLockRef.current = false;
    setActiveMachine(machineType);
    try {
      await displayRef.current?.requestFullscreen();
    } catch (error) {
      toast.error(
        error instanceof Error ? error.message : 'Could not open the APM display in fullscreen mode.'
      );
    }
    window.setTimeout(() => scannerRef.current?.focus(), 0);
  };

  const handleBarcode = async (rawBarcode: string) => {
    const barcode = rawBarcode.trim();
    const machineType = activeMachine;
    if (!barcode || !machineType || scanLockRef.current) return;
    if (!user?.shop_id) {
      toast.error('Shopkeeper session is unavailable.');
      return;
    }

    scanLockRef.current = true;
    if (resetTimerRef.current !== null) {
      window.clearTimeout(resetTimerRef.current);
      resetTimerRef.current = null;
    }
    let dispatchStarted = false;
    let printFailed = false;
    let orderReturnedToQueue = false;
    setDisplayStage('printing');
    setPrinting(true);
    setScanError(false);
    setScanStatus(`Searching for order ${barcode}...`);
    setLastOrder(null);

    try {
      const matches = await shopkeeperApi.findApmOrdersByBarcode(user.shop_id, barcode);

      if (matches.length === 0) {
        throw new Error('No active order in this shop matches that ID. Check the TK number and try again.');
      }
      if (matches.length > 1) {
        throw new Error('This barcode matches multiple orders. Scan the unique order ID barcode.');
      }

      const order = matches[0];
      setScanStatus(`Order found · verifying order #${order.token_number || order.id}...`);
      setLastOrder(order);
      if (
        ![
          'Received',
          'In Queue',
          'Queued',
          'Pending',
          'No Compatible Printer',
          'Partially Printed',
        ].includes(order.order_status)
      ) {
        throw new Error(`Order ${order.token_number || order.id} is ${order.order_status} and will not be auto-printed.`);
      }
      if (!orderMatchesApmMachine(order, machineType)) {
        throw new Error(`This order does not match the ${APM_MACHINE_LABELS[machineType]} machine.`);
      }

      const printer = selectedPrinterForMachine(machineType);
      if (!printer) throw new Error('The configured APM printer is unavailable or no longer compatible.');

      const match = shopkeeperApi.findCompatiblePrinterForOrder(order, [printer]);
      if (!match.compatiblePrinter) {
        throw new Error(match.reasonIfNotCompatible || 'Order configuration does not match the selected printer.');
      }

      let beforePrintSnapshot: LocalPrinterAlertSnapshot | null = null;
      try {
        beforePrintSnapshot = await fetchLocalPrinterAlertSnapshot();
      } catch (error) {
        throw new Error(
          error instanceof Error
            ? `Could not verify printer driver status before printing: ${error.message}`
            : 'Could not verify printer driver status before printing.'
        );
      }
      const blockingAlert = beforePrintSnapshot
        ? findBlockingPrinterAlert(beforePrintSnapshot, printer.name)
        : null;
      if (blockingAlert) {
        const cancellation = await cancelQueuedPrintJobs(printer.name, order.id, []);
        const canceledCount = cancellation.jobs.filter((job) => job.removedFromQueue).length;
        throw new Error(
          `${printer.name} has an active alert: ${blockingAlert.message} ${canceledCount} queued PrintOn24 job(s) canceled. The order remains in the queue.`
        );
      }

      const totalPages = Math.max(1, Number(order.total_pages) || 1);
      const copies = Math.max(1, Number(order.config_copies) || 1);
      const duplex = order.config_sides === 'Back-to-Back';
      const progressDocument = {
        id: order.id,
        file_name: order.document_name,
        print_config: { pageRangeType: 'All Pages' },
      };
      const printedSegments: PrintedSegment[] = [...(order.printed_segments || [])];
      const submittedJobNames: string[] = [];
      const pageRangeByJobName = new Map<string, string>();
      const cancelSubmittedJobs = async () => {
        if (submittedJobNames.length === 0) return null;
        const cancellation = await cancelQueuedPrintJobs(
          printer.name,
          order.id,
          submittedJobNames
        );
        const canceledRanges = new Set(
          cancellation.jobs
            .filter((job) => job.removedFromQueue)
            .map((job) => pageRangeByJobName.get(job.jobName))
            .filter((range): range is string => Boolean(range))
        );
        if (canceledRanges.size > 0) {
          const retainedSegments = printedSegments.filter(
            (segment) => !canceledRanges.has(String(segment.page_range || ''))
          );
          printedSegments.splice(0, printedSegments.length, ...retainedSegments);
        }
        return cancellation;
      };
      const getPendingPages = () => {
        const pageStatuses = computeDocumentPageStatuses(progressDocument, printedSegments, totalPages);
        const ranges = getUnprintedSubRanges(
          1,
          totalPages,
          (page) => pageStatuses[page - 1]?.status === 'Printed'
        );
        return ranges.flatMap(({ fromPage, toPage }) =>
          Array.from({ length: toPage - fromPage + 1 }, (_, index) => fromPage + index)
        );
      };
      const getPendingPayload = (pages: number[], reason: string) => {
        const allPageStatuses = computeDocumentPageStatuses(progressDocument, printedSegments, totalPages);
        return pages.map((page) => ({
          doc_id: order.id,
          docName: order.document_name,
          pageRange: String(page),
          reason,
          pagesCount: 1,
          status: 'Pending',
          all_page_statuses: allPageStatuses,
        }));
      };

      let pagesToPrint = getPendingPages();
      let interruptionMessage = '';
      let reminderCountWarningShown = false;
      setScanStatus(`Verified · printing order #${order.token_number || order.id}...`);

      while (pagesToPrint.length > 0) {
        const page = pagesToPrint[0];
        const pageChunk =
          duplex && page % 2 === 1 && pagesToPrint.includes(page + 1) ? [page, page + 1] : [page];
        const pageRange =
          pageChunk.length === 1 ? String(pageChunk[0]) : `${pageChunk[0]}-${pageChunk[1]}`;
        const jobName = createPrintOn24JobName(order.id, `page-${pageRange}`);
        let beforePageSnapshot: LocalPrinterAlertSnapshot | null = null;
        try {
          beforePageSnapshot = await fetchLocalPrinterAlertSnapshot();
        } catch (error) {
          interruptionMessage =
            error instanceof Error
              ? `Could not verify ${printer.name} driver status before printing: ${error.message}`
              : `Could not verify ${printer.name} driver status before printing.`;
          break;
        }

        const beforePageAlert = beforePageSnapshot
          ? findBlockingPrinterAlert(beforePageSnapshot, printer.name)
          : null;
        if (beforePageAlert) {
          try {
            const cancellation = await cancelSubmittedJobs();
            const canceledCount =
              cancellation?.jobs.filter((job) => job.removedFromQueue).length || 0;
            interruptionMessage = `${printer.name} has an active alert: ${beforePageAlert.message} ${canceledCount} queued PrintOn24 page job(s) canceled.`;
          } catch (error) {
            interruptionMessage = `${printer.name} has an active alert: ${beforePageAlert.message} Windows queue cancellation failed: ${error instanceof Error ? error.message : 'unknown agent error'}. Verify output before retrying.`;
          }
          break;
        }

        setScanStatus(
          `Printing page${pageChunk.length > 1 ? 's' : ''} ${pageRange} of ${totalPages} · order #${order.token_number || order.id}...`
        );
        dispatchStarted = true;
        const dispatchStartedAt = Date.now();
        submittedJobNames.push(jobName);
        pageRangeByJobName.set(jobName, pageRange);
        const result = await shopkeeperApi.executeDirectOneClickPrint({
          order,
          matchedPrinter: printer,
          pcId: printer.pc_id || order.target_pc_id || pcs[0]?.id || 'pc_01',
          jobName,
          pageRange,
          printPageCount: pageChunk.length,
          deferOrderCompletion: true,
          specificDoc: {
            id: order.id,
            file_name: order.document_name,
            file_url: order.file_url || '',
            print_config: { copies },
            total_pages: totalPages,
          },
        });

        if (!result.success) {
          printFailed = true;
          orderReturnedToQueue = result.orderReturnedToQueue === true;
          interruptionMessage = result.message || `Page range ${pageRange} could not be printed.`;
          break;
        }

        let afterPageSnapshot: LocalPrinterAlertSnapshot | null = null;
        try {
          const colorMode =
            order.config_print_type === 'Colour' || order.config_print_type === 'Color'
              ? 'Color'
              : 'B&W';
          await waitForPrintReadyDelay(
            Date.now(),
            pageChunk.length * copies,
            async () => {
              afterPageSnapshot = await fetchLocalPrinterAlertSnapshot();
              return !findBlockingPrinterAlert(
                afterPageSnapshot,
                printer.name,
                dispatchStartedAt
              );
            },
            colorMode
          );
        } catch (error) {
          interruptionMessage =
            error instanceof Error
              ? `Page ${pageRange} was sent, but ${printer.name} driver status could not be verified: ${error.message}`
              : `Page ${pageRange} was sent, but ${printer.name} driver status could not be verified.`;
          break;
        }

        const blockingAlert = afterPageSnapshot
          ? findBlockingPrinterAlert(afterPageSnapshot, printer.name, dispatchStartedAt)
          : null;
        if (blockingAlert) {
          try {
            const cancellation = await cancelSubmittedJobs();
            const canceledCount =
              cancellation?.jobs.filter((job) => job.removedFromQueue).length || 0;
            const uncanceledCount =
              cancellation?.jobs.filter((job) => !job.removedFromQueue).length || 0;
            interruptionMessage = `${printer.name} reported an alert: ${blockingAlert.message} ${canceledCount} queued PrintOn24 page job(s) canceled.${uncanceledCount > 0 ? ` ${uncanceledCount} job(s) could not be confirmed canceled; verify output before retrying.` : ''}`;
          } catch (error) {
            interruptionMessage = `${printer.name} reported an alert: ${blockingAlert.message} The Windows print job could not be canceled: ${error instanceof Error ? error.message : 'unknown agent error'}. Verify output before retrying.`;
          }
          break;
        }

        try {
          await shopkeeperApi.incrementPrinterPageCount(
            order.shop_id,
            printer.id,
            pageChunk.length * copies,
            /colou?r/i.test(order.config_print_type || '')
          );
        } catch (error) {
          console.error('Could not update the printer page reminder count:', error);
          if (!reminderCountWarningShown) {
            reminderCountWarningShown = true;
            toast.warning('Print was sent, but the printer page reminder count could not be updated.');
          }
        }

        const printedAt = new Date().toISOString();
        printedSegments.push({
          id: `apm-seg-${Date.now()}-${Math.random().toString(36).slice(2, 8)}`,
          doc_id: order.id,
          doc_name: order.document_name,
          page_range: pageRange,
          pages_count: pageChunk.length,
          copies,
          color_mode:
            order.config_print_type === 'Colour' || order.config_print_type === 'Color' ? 'Color' : 'B&W',
          duplex: order.config_sides === 'Back-to-Back' ? 'Back-to-Back' : 'Single Side',
          page_size: order.config_page_size,
          status: 'printed',
          printer_name: printer.name,
          printed_at: printedAt,
        });

        pagesToPrint = getPendingPages();
        await shopkeeperApi.saveOrderPrintedSegments(
          order.id,
          printedSegments,
          getPendingPayload(pagesToPrint, 'Waiting to print'),
          'Printing'
        );
      }

      pagesToPrint = getPendingPages();
      if (pagesToPrint.length > 0 || interruptionMessage) {
        const orderStatus = printedSegments.length > 0 ? 'Partially Printed' : 'In Queue';
        const reason = interruptionMessage || 'Printing stopped before all pages were dispatched.';
        const remainingPayload = getPendingPayload(pagesToPrint, reason);
        await shopkeeperApi.saveOrderPrintedSegments(
          order.id,
          printedSegments,
          remainingPayload,
          orderStatus
        );
        const recordedPageCount = totalPages - pagesToPrint.length;
        setLastOrder({
          ...order,
          order_status: orderStatus,
          printed_segments: printedSegments,
          remaining_pages_info: remainingPayload,
        });
        printFailed = true;
        orderReturnedToQueue = true;
        const retryMessage =
          pagesToPrint.length > 0
            ? `Retry resumes at page ${pagesToPrint[0]}.`
            : 'No pages remain to dispatch; the order is kept in the live queue for review.';
        setScanStatus(
          `${reason} ${recordedPageCount} page(s) recorded; order returned to the queue. ${retryMessage}`
        );
        setScanError(true);
        setDisplayStage('idle');
        toast.error(
          `${reason} Order ${order.token_number || order.id} was returned to the live queue.`
        );
        setManualToken('');
        resetTimerRef.current = window.setTimeout(() => {
          setLastOrder(null);
          setScanStatus('');
          setScanError(false);
          resetTimerRef.current = null;
        }, 5000);
        return;
      }

      await shopkeeperApi.saveOrderPrintedSegments(order.id, printedSegments, [], 'Completed');
      await shopkeeperApi.updateOrderStatus(order.id, 'Completed', 'Completed');
      setLastOrder({
        ...order,
        order_status: 'Completed',
        printed_segments: printedSegments,
        remaining_pages_info: [],
      });
      setScanStatus(`Print completed successfully · Order #${order.token_number || order.id}`);
      setScanError(false);
      setDisplayStage('complete');
      toast.success(`Order ${order.token_number || order.id} printed on ${printer.name}.`);
      setManualToken('');
    } catch (error) {
      const errorMessage = error instanceof Error ? error.message : 'Automatic printing failed.';
      const message = errorMessage;
      setScanStatus(message);
      setScanError(true);
      setDisplayStage('idle');
      toast.error(message);
      if (dispatchStarted && printFailed && orderReturnedToQueue) {
        setManualToken('');
        resetTimerRef.current = window.setTimeout(() => {
          setLastOrder(null);
          setScanStatus('');
          setScanError(false);
          resetTimerRef.current = null;
        }, 5000);
      }
    } finally {
      setPrinting(false);
      scanLockRef.current = false;
      window.setTimeout(() => {
        if (document.activeElement !== manualTokenRef.current) scannerRef.current?.focus();
      }, 0);
    }
  };

  if (loading) {
    if (kioskMode) {
      return <APMKioskStatus message="Starting APM display..." />;
    }

    return (
      <div className="mx-auto w-full max-w-7xl p-4 text-sm text-muted-foreground md:p-6">
        Loading APM services...
      </div>
    );
  }

  if (!services?.enabled || services.machineTypes.length === 0) {
    if (kioskMode) {
      return <APMKioskStatus message="APM service is not enabled for this shop." />;
    }

    return (
      <div className="mx-auto w-full max-w-7xl p-4 md:p-6">
        <Card>
          <CardContent className="flex flex-col items-center gap-3 py-12 text-center">
            <Printer className="h-10 w-10 text-muted-foreground" />
            <h1 className="text-xl font-semibold">APM Services</h1>
            <p className="max-w-lg text-sm text-muted-foreground">
              Automated Printing Machine access has not been enabled for this shop. Contact your Super Admin to enable APM services.
            </p>
          </CardContent>
        </Card>
      </div>
    );
  }

  if (kioskMode && !activeMachine) {
    const hasOnlinePrinter = services.machineTypes.some((type) => selectedPrinterForMachine(type));
    return (
      <APMKioskStatus
        message={
          hasOnlinePrinter
            ? 'Opening APM display...'
            : 'No online APM printer is ready for this display.'
        }
      />
    );
  }

  return (
    <>
    <div className="mx-auto w-full max-w-7xl space-y-4 p-4 md:p-6">
      <header>
        <div className="flex items-center gap-2 text-primary">
          <Activity className="h-5 w-5" />
          <span className="text-xs font-semibold uppercase tracking-[0.18em]">Automated printing</span>
        </div>
        <h1 className="mt-2 text-2xl font-bold tracking-tight">APM Services</h1>
        <p className="mt-1 text-sm text-muted-foreground">
          Configure only the machine types enabled by your Super Admin. Scan an order barcode to print it automatically.
        </p>
      </header>

      {printers.length === 0 && (
        <div className="rounded-lg border border-border bg-muted/40 p-4 text-sm text-muted-foreground">
          No physical printers are configured. Add and configure printers on the Print Configuration page first.
        </div>
      )}

      <div className="grid gap-4 md:grid-cols-2">
        {services.machineTypes.map((machineType) => {
          const compatiblePrinters = printers.filter(
            (printer) =>
              isApmPrinterAvailable(printer, services.printerAvailability) &&
              canPrinterRunApmMachine(printer, machineType)
          );
          const configuredPrinter = configuredPrinterForMachine(machineType);
          const selectedPrinter = selectedPrinterForMachine(machineType);
          const configuredId = services.printerConfigs[machineType] || '';
          const selectablePrinterId = compatiblePrinters.some(
            (printer) => printer.id === configuredId
          )
            ? configuredId
            : '';
          const priceTypes = getApmPagePriceTypes(services.machineTypes, machineType);

          return (
            <Card key={machineType} className="overflow-hidden">
              <CardHeader className="pb-3">
                <div className="flex items-start justify-between gap-3">
                  <div className="flex items-start gap-3">
                    <div className="rounded-xl bg-primary/10 p-2.5 text-primary">
                      <Printer className="h-5 w-5" />
                    </div>
                    <div>
                      <CardTitle className="text-base">{APM_MACHINE_LABELS[machineType]}</CardTitle>
                      <CardDescription className="mt-1">Enabled by Super Admin</CardDescription>
                    </div>
                  </div>
                  <Badge
                    variant={
                      selectedPrinter ? 'default' : configuredPrinter ? 'destructive' : 'secondary'
                    }
                  >
                    {selectedPrinter ? 'Online' : configuredPrinter ? 'Offline' : 'Setup required'}
                  </Badge>
                </div>
              </CardHeader>
              <CardContent className="space-y-4">
                <div className="space-y-2">
                  <label htmlFor={`apm-printer-${machineType}`} className="text-sm font-medium">
                    Print Setup
                  </label>
                  <select
                    id={`apm-printer-${machineType}`}
                    value={selectablePrinterId}
                    disabled={savingType !== null || compatiblePrinters.length === 0}
                    onChange={(event) => void handlePrinterChange(machineType, event.target.value)}
                    className="w-full rounded-lg border border-border bg-background px-3 py-2.5 text-sm text-foreground"
                  >
                    <option value="">Select an online configured printer</option>
                    {compatiblePrinters.map((printer) => (
                      <option key={printer.id} value={printer.id}>
                        {printer.name} · {printer.pc_id ? pcs.find((pc) => pc.id === printer.pc_id)?.pc_name || 'Assigned PC' : 'Any PC'}
                      </option>
                    ))}
                  </select>
                  <p className="text-xs text-muted-foreground">
                    Only online printers configured in Print Configuration are available here.
                  </p>
                </div>

                {priceTypes.length > 0 && (
                  <div className="space-y-3">
                    <p className="text-sm font-medium">Page pricing</p>
                    {priceTypes.map((type) => {
                      const draft = pagePriceDrafts[type]?.trim() ?? '';
                      const isSaved =
                        draft !== '' && Number(draft) === services.pagePrices[type];
                      return (
                        <div key={type} className="flex items-center gap-2">
                          <label htmlFor={`apm-price-${type}`} className="w-36 shrink-0 text-xs text-muted-foreground">
                            {APM_PAGE_PRICE_LABELS[type]}
                          </label>
                          <div className="flex min-w-0 flex-1 items-center rounded-lg border border-border bg-background">
                            <span className="border-r border-border px-3 py-2.5 text-sm text-muted-foreground">₹</span>
                            <input
                              id={`apm-price-${type}`}
                              type="number"
                              min="0"
                              step="0.01"
                              inputMode="decimal"
                              value={pagePriceDrafts[type] ?? ''}
                              onChange={(event) =>
                                setPagePriceDrafts((previous) => ({
                                  ...previous,
                                  [type]: event.target.value,
                                }))
                              }
                              placeholder="Per page"
                              className="w-full bg-transparent px-3 py-2.5 text-sm text-foreground outline-none"
                            />
                          </div>
                          <Button
                            type="button"
                            variant="outline"
                            disabled={savingPriceType !== null || isSaved}
                            onClick={() => void handleSavePagePrice(type)}
                            className="shrink-0"
                          >
                            {savingPriceType === type ? 'Saving...' : isSaved ? 'Saved' : 'Save'}
                          </Button>
                        </div>
                      );
                    })}
                    <p className="text-xs text-muted-foreground">
                      Separate APM rates; customer order billing is unchanged.
                    </p>
                  </div>
                )}

                <div className="flex items-center justify-between gap-3 rounded-lg bg-muted/50 px-3 py-2.5">
                  {configuredPrinter ? (
                    <div className="min-w-0">
                      <p className="truncate text-sm font-medium">{configuredPrinter.name}</p>
                      <p className="text-xs text-muted-foreground">
                        {configuredPrinter.model || configuredPrinter.connection_type} ·{' '}
                        {isApmPrinterAvailable(configuredPrinter, services.printerAvailability)
                          ? 'Online'
                          : 'Offline'}
                      </p>
                    </div>
                  ) : (
                    <p className="text-xs text-muted-foreground">
                      Choose an online compatible printer to enable Self Service.
                    </p>
                  )}
                  <div className="flex shrink-0 items-center gap-2">
                    {configuredPrinter && (
                      <Button
                        type="button"
                        size="sm"
                        variant={
                          isApmPrinterAvailable(configuredPrinter, services.printerAvailability)
                            ? 'outline'
                            : 'default'
                        }
                        disabled={savingAvailabilityPrinterId === configuredPrinter.id}
                        onClick={() => void handlePrinterAvailabilityToggle(configuredPrinter)}
                      >
                        <Power className="mr-1.5 h-3.5 w-3.5" />
                        {savingAvailabilityPrinterId === configuredPrinter.id
                          ? 'Saving...'
                          : isApmPrinterAvailable(configuredPrinter, services.printerAvailability)
                            ? 'Set Offline'
                            : 'Set Online'}
                      </Button>
                    )}
                    {selectedPrinter ? (
                      <>
                        <span className="text-xs text-muted-foreground">Self Service</span>
                        <Switch
                          checked={activeMachine === machineType}
                          onCheckedChange={(checked) => void handleDisplayToggle(machineType, checked)}
                          aria-label={`Open ${APM_MACHINE_LABELS[machineType]} self-service display`}
                        />
                      </>
                    ) : configuredPrinter ? (
                      <span className="text-xs font-medium text-destructive">
                        Self Service unavailable
                      </span>
                    ) : null}
                  </div>
                </div>
              </CardContent>
            </Card>
          );
        })}
      </div>
    </div>
    {createPortal(
      <section
        ref={displayRef}
        aria-hidden={!activeMachine}
        style={{
          backgroundImage: APM_DISPLAY_BACKGROUND,
          backgroundPosition: 'center',
          backgroundSize: 'cover',
          backgroundRepeat: 'no-repeat',
        }}
        className={`fixed inset-0 z-[9999] flex h-[100dvh] w-screen flex-col overflow-hidden bg-[#252629] text-white ${
          activeMachine ? 'visible opacity-100' : 'invisible pointer-events-none opacity-0'
        }`}
      >
        {activeMachine && (
          <div
            className="relative flex-1 font-[Lexend]"
            style={{ fontFamily: "'Lexend', sans-serif" }}
          >
            <div className="absolute inset-0 bg-[#090b14]/35" />
            {displayStage === 'idle' && (
              <div className="relative grid h-full grid-cols-1 items-center gap-8 px-[7vw] pb-[12vh] pt-8 md:grid-cols-2 md:gap-[6vw]">
            <div className="relative z-10 mx-auto flex w-full max-w-[46rem] flex-col items-start gap-[2.4vh] text-left md:mx-0 md:w-[38vw]">
              <img
                src={APM_DISPLAY_LOGO}
                alt="PrintOn24"
                className="-translate-y-[1vh] h-auto w-[clamp(110px,16vw,22rem)] object-contain"
              />
              <h2 className="max-w-full text-[clamp(2rem,4.5vw,5.75rem)] font-semibold leading-[1.05]">
                Enter your token ID
              </h2>
              <div className="flex w-full translate-y-[1.5vh] flex-col items-start gap-[2.4vh]">
                <p className="mt-[1.2vh] text-[clamp(0.9rem,1.3vw,1.75rem)] text-white/75">
                  Enter the 3-digit ID from your order receipt.
                </p>
                <div className="w-full">
                <label htmlFor="apm-manual-token" className="sr-only">Order token ID</label>
                <div className="flex h-[clamp(3rem,7vh,5.5rem)] items-center overflow-hidden rounded-xl border border-red-400/80 bg-white text-[clamp(1.1rem,1.6vw,2rem)] text-[#202027] focus-within:ring-2 focus-within:ring-red-400/50">
                  <span className="border-r border-gray-200 px-[1.2vw] font-semibold text-gray-600">TK-</span>
                  <input
                    ref={manualTokenRef}
                    id="apm-manual-token"
                    type="text"
                    inputMode="numeric"
                    autoComplete="off"
                    maxLength={3}
                    value={manualToken}
                    disabled={printing}
                    placeholder="000"
                    onChange={(event) =>
                      setManualToken(event.target.value.replace(/\D/g, '').slice(0, 3))
                    }
                    onKeyDown={(event) => {
                      if (event.key === 'Enter') {
                        event.preventDefault();
                        void handleBarcode(`TK-${manualToken}`);
                      }
                    }}
                    className="h-full min-w-0 flex-1 bg-transparent px-[1vw] tracking-[0.3em] outline-none placeholder:tracking-normal placeholder:text-gray-400"
                  />
                </div>
                </div>
                <Button
                  type="button"
                  disabled={printing || manualToken.length !== 3}
                  onClick={() => void handleBarcode(`TK-${manualToken}`)}
                  className={`h-[clamp(2.5rem,6vh,4.5rem)] w-full rounded-xl text-[clamp(0.8rem,1.1vw,1.35rem)] text-white ${
                    manualToken.length === 3 && !printing
                      ? 'bg-[#ff334f] hover:bg-[#e31f3b]'
                      : 'bg-[#25252b] hover:bg-[#34343b] disabled:bg-[#25252b]/70'
                  }`}
                >
                  {printing ? 'Printing...' : 'Print my documents'}
                </Button>

                <input
                  ref={scannerRef}
                  aria-label="Barcode scanner input"
                  autoComplete="off"
                  disabled={printing}
                  onKeyDown={(event) => {
                    if (event.key === 'Enter') {
                      event.preventDefault();
                      const input = event.currentTarget;
                      const value = input.value;
                      input.value = '';
                      void handleBarcode(value);
                    }
                  }}
                  className="absolute h-px w-px opacity-0"
                  tabIndex={0}
                />

                <div
                  role="status"
                  aria-live="polite"
                  className={`min-h-[clamp(2.75rem,6vh,4rem)] w-full px-[1.2vw] py-[1vh] text-center text-[clamp(0.8rem,1vw,1.2rem)] ${
                    scanStatus
                      ? scanError
                        ? 'text-rose-100'
                        : 'text-emerald-100'
                      : 'text-white/80'
                  }`}
                >
                  {scanStatus || 'Ready to scan'}
                  {lastOrder && !scanError && <span className="ml-2">· {lastOrder.document_name}</span>}
                </div>
              </div>
          </div>

          <div className="relative z-10 mx-auto flex w-full max-w-[46rem] flex-col items-center gap-[2vh] text-center md:w-[38vw]">
            {shopQrUrl ? (
              <>
                <div className="rounded-xl bg-white p-1 shadow-[0_8px_35px_rgba(0,0,0,0.3)]">
                  <div className="relative">
                    <QRCodeDataUrl
                      text={shopQrUrl}
                      width={420}
                      backgroundColor="#ffffff"
                      className="block h-[min(24vw,44vh)] w-[min(24vw,44vh)] [&>img]:h-full [&>img]:w-full"
                    />
                    <span className="absolute left-1/2 top-1/2 grid h-[16%] w-[16%] -translate-x-1/2 -translate-y-1/2 place-items-center rounded-full bg-[#ff334f] ring-[0.4vw] ring-white">
                      <Printer className="h-1/2 w-1/2 text-white" aria-hidden="true" />
                    </span>
                  </div>
                </div>
                <div className="rounded-xl border border-white/70 bg-black/20 px-[2vw] py-[1.2vh] backdrop-blur-sm">
                  <p className="text-[clamp(0.75rem,1vw,1.25rem)] text-white/80">Scan with your phone to visit</p>
                  <p className="mt-[0.5vh] text-[clamp(1rem,1.8vw,2.2rem)] font-semibold">
                    printon24.in/{shopCode.trim().toUpperCase()}
                  </p>
                </div>
              </>
            ) : (
              <p className="rounded-xl border border-white/30 bg-black/25 px-5 py-3 text-sm text-white/80">
                Shop QR is not available yet.
              </p>
            )}
          </div>
              </div>
            )}

            {displayStage === 'printing' && (
              <div className="relative z-10 flex h-full flex-col items-center justify-center px-6 pb-[10vh] pt-[12vh] text-center">
                <img
                  src={APM_DISPLAY_LOGO}
                  alt="PrintOn24"
                  className="absolute left-[5vw] top-[3vh] h-auto w-[clamp(110px,16vw,22rem)] object-contain"
                />
                <div className="mb-[2vh] flex items-center gap-[3vw]">
                  <Smartphone className="h-[6vh] w-[6vh] text-white" strokeWidth={1.5} />
                  <span className="flex items-center gap-2 text-red-400" aria-hidden="true">
                    <span className="h-2 w-2 animate-pulse rounded-full bg-current" />
                    <span className="h-2 w-2 animate-pulse rounded-full bg-current [animation-delay:150ms]" />
                    <span className="h-2 w-2 animate-pulse rounded-full bg-current [animation-delay:300ms]" />
                  </span>
                  <Printer className="h-[6vh] w-[6vh] text-white" strokeWidth={1.5} />
                </div>
                <h2 className="text-[clamp(1.75rem,3vw,3rem)] font-semibold">
                  Printing your documents
                </h2>
                <div className="mt-[2vh] w-full max-w-[48vw]">
                  <div
                    role="progressbar"
                    aria-label="Sending print job"
                    aria-valuetext="Waiting for printer response"
                    className="h-[1.2vh] min-h-2 overflow-hidden rounded-full bg-white/20"
                  >
                    <div className="apm-progress-indicator h-full w-1/4 rounded-full bg-[#ff334f]" />
                  </div>
                  <p className="mt-2 text-sm text-white/65">Sending your order to the printer...</p>
                </div>
                <div className="mt-[3vh] w-full max-w-[48vw] rounded-xl border border-white/15 bg-black/25 px-[2vw] py-[1.2vh] text-left">
                  <div className="flex justify-between gap-6 border-b border-white/10 py-[0.8vh] text-sm">
                    <span className="text-white/60">Order</span>
                    <span className="font-semibold">
                      {lastOrder?.token_number
                        ? lastOrder.token_number.toUpperCase().startsWith('TK-')
                          ? lastOrder.token_number
                          : `TK-${lastOrder.token_number}`
                        : 'Looking up order...'}
                    </span>
                  </div>
                  <div className="flex justify-between gap-6 border-b border-white/10 py-[0.8vh] text-sm">
                    <span className="text-white/60">Pages requested</span>
                    <span className="font-semibold">
                      {totalPagesToPrint > 0 ? totalPagesToPrint : '—'}
                    </span>
                  </div>
                  <div className="flex justify-between gap-6 py-[0.8vh] text-sm">
                    <span className="text-white/60">Paper · Mode</span>
                    <span className="font-semibold">
                      {lastOrder
                        ? `${lastOrder.config_page_size || 'A4'} · ${
                            /colou?r/i.test(lastOrder.config_print_type || '') ? 'Color' : 'Black & white'
                          }`
                        : 'Preparing...'}
                    </span>
                  </div>
                </div>
              </div>
            )}

            {displayStage === 'complete' && (
              <div className="relative z-10 flex h-full flex-col items-center justify-center gap-[2vh] px-6 pb-[10vh] pt-[12vh] text-center">
                <img
                  src={APM_DISPLAY_LOGO}
                  alt="PrintOn24"
                  className="absolute left-[5vw] top-[3vh] h-auto w-[clamp(110px,16vw,22rem)] object-contain"
                />
                <div className="grid h-[10vh] w-[10vh] place-items-center rounded-full bg-emerald-500">
                  <Check className="h-1/2 w-1/2 text-white" strokeWidth={3} />
                </div>
                <div>
                  <h2 className="text-[clamp(1.75rem,3vw,3rem)] font-semibold">
                    All done! Collect your prints
                  </h2>
                  <p className="mt-2 text-sm text-white/70">
                    Please take your documents from the output tray.
                  </p>
                </div>
                <div className="grid w-full max-w-[42vw] grid-cols-3 divide-x divide-white/15 rounded-xl border border-white/15 bg-black/20 py-[1.5vh]">
                  <div className="px-3">
                    <p className="text-xs uppercase text-white/50">Order</p>
                    <p className="mt-1 font-semibold">
                      {lastOrder?.token_number
                        ? lastOrder.token_number.toUpperCase().startsWith('TK-')
                          ? lastOrder.token_number
                          : `TK-${lastOrder.token_number}`
                        : '—'}
                    </p>
                  </div>
                  <div className="px-3">
                    <p className="text-xs uppercase text-white/50">Pages</p>
                    <p className="mt-1 font-semibold">{totalPagesToPrint || '—'}</p>
                  </div>
                  <div className="px-3">
                    <p className="text-xs uppercase text-white/50">Status</p>
                    <p className="mt-1 font-semibold text-emerald-400">Completed</p>
                  </div>
                </div>
                {scanError && (
                  <p className="max-w-[42vw] text-sm text-amber-200">
                    The print was sent, but the order status could not be saved.
                  </p>
                )}
                <div className="rounded-full bg-white px-8 py-3 text-sm font-semibold text-[#17171c]">
                  Done · returning in {returnCountdown}s
                </div>
              </div>
            )}

          <footer
            className="absolute bottom-[2.5vh] left-[5vw] right-[5vw] z-10 flex items-end justify-between gap-4 text-white/80"
            style={{ fontSize: 'calc(clamp(0.65rem, 0.8vw, 1rem) + 2px)' }}
          >
            <p>Need Help? info@hrsactech.in</p>
            <p className="text-right">
              <span>{indiaDate}</span>
              <span className="ml-3">{indiaTime} IST</span>
            </p>
          </footer>
          </div>
        )}
      </section>,
      document.body
    )}
    </>
  );
};

export default APMServicesPage;
