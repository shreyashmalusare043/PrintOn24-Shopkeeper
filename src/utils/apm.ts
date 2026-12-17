import type { PrintOrder, ShopPrinter } from '@/types/shopkeeper';

export const APM_MACHINE_TYPES = [
  'bw_single_side',
  'bw_duplex',
  'color_single_side',
  'bw_color_single_side',
  'bw_color_duplex',
] as const;

export type APMMachineType = (typeof APM_MACHINE_TYPES)[number];
export type APMPagePriceType =
  | 'bw_single_side'
  | 'bw_duplex'
  | 'color_single_side'
  | 'color_duplex';
export type APMPrinterColorMode = 'bw' | 'color' | 'both';
export type APMPrinterSideMode = 'single' | 'duplex' | 'both';

const APM_PAGE_PRICE_MACHINE_TYPES: Record<APMPagePriceType, APMMachineType[]> = {
  bw_single_side: ['bw_single_side', 'bw_duplex', 'bw_color_single_side', 'bw_color_duplex'],
  bw_duplex: ['bw_duplex', 'bw_color_duplex'],
  color_single_side: ['color_single_side', 'bw_color_single_side', 'bw_color_duplex'],
  color_duplex: ['bw_color_duplex'],
};

export const APM_PAGE_PRICE_LABELS: Record<APMPagePriceType, string> = {
  bw_single_side: 'B&W · Single-side',
  bw_duplex: 'B&W · Back-to-back',
  color_single_side: 'Colour · Single-side',
  color_duplex: 'Colour · Back-to-back',
};

export function getApmPagePriceTypes(
  machineTypes: readonly APMMachineType[],
  targetMachineType?: APMMachineType
): APMPagePriceType[] {
  return (Object.keys(APM_PAGE_PRICE_MACHINE_TYPES) as APMPagePriceType[]).filter((priceType) => {
    const ownerMachineType = machineTypes.find((type) =>
      APM_PAGE_PRICE_MACHINE_TYPES[priceType].includes(type)
    );
    return ownerMachineType !== undefined &&
      (targetMachineType === undefined || ownerMachineType === targetMachineType);
  });
}

export function getApmPrinterColorModes(
  machineTypes: readonly APMMachineType[]
): APMPrinterColorMode[] {
  const supportsBw = machineTypes.some((type) => type !== 'color_single_side');
  const supportsColor = machineTypes.some((type) =>
    type === 'color_single_side' || type === 'bw_color_single_side' || type === 'bw_color_duplex'
  );
  return [
    ...(supportsBw && supportsColor ? (['both'] as const) : []),
    ...(supportsBw ? (['bw'] as const) : []),
    ...(supportsColor ? (['color'] as const) : []),
  ];
}

export function getApmPrinterSideModes(
  machineTypes: readonly APMMachineType[]
): APMPrinterSideMode[] {
  const supportsSingleSide = machineTypes.some(
    (type) =>
      type === 'bw_single_side' ||
      type === 'bw_duplex' ||
      type === 'color_single_side' ||
      type === 'bw_color_single_side' ||
      type === 'bw_color_duplex'
  );
  const supportsDuplex = machineTypes.some(
    (type) => type === 'bw_duplex' || type === 'bw_color_duplex'
  );
  return [
    ...(supportsSingleSide && supportsDuplex ? (['both'] as const) : []),
    ...(supportsSingleSide ? (['single'] as const) : []),
    ...(supportsDuplex ? (['duplex'] as const) : []),
  ];
}

export interface ApmShopAccess {
  apm_enabled?: boolean | null;
  software_service_enabled?: boolean | null;
  payment_method_config?: string | null;
  pc_limit?: number | string | null;
  membership_enabled?: boolean | null;
  services?: unknown;
}

export function isApmOnlyShop(shop: ApmShopAccess | null | undefined): boolean {
  if (!shop?.apm_enabled) return false;
  if (shop.software_service_enabled === false) return true;
  if (shop.software_service_enabled === true) return false;

  const services = Array.isArray(shop.services) ? shop.services : [];
  return (
    ['payu', 'razorpay'].includes((shop.payment_method_config || '').toLowerCase()) &&
    Number(shop.pc_limit) === 1 &&
    shop.membership_enabled === false &&
    services.length === 1 &&
    services[0] === 'Single Print'
  );
}

export const APM_MACHINE_LABELS: Record<APMMachineType, string> = {
  bw_single_side: 'Black & White · Single-side',
  bw_duplex: 'Black & White · Single-side & Back-to-back',
  color_single_side: 'Color · Single-side',
  bw_color_single_side: 'Black & White + Color · Single-side',
  bw_color_duplex: 'Black & White + Color · Single-side & Back-to-back',
};

export function isApmMachineType(value: string): value is APMMachineType {
  return APM_MACHINE_TYPES.includes(value as APMMachineType);
}

export function normalizeApmMachineTypes(value: unknown): APMMachineType[] {
  const values = Array.isArray(value) ? value : typeof value === 'string' ? [value] : [];
  return [...new Set(values.filter((item): item is APMMachineType =>
    typeof item === 'string' && isApmMachineType(item)
  ))];
}

export function canPrinterRunApmMachine(
  printer: ShopPrinter,
  machineType: APMMachineType
): boolean {
  const { bw, color, single_side, double_side } = printer.capabilities || {};
  const supportsBw = bw ?? printer.usage_type !== 'Color Only';
  const supportsColor = color ?? printer.is_color === true;
  const supportsSingleSide = single_side ?? true;
  const supportsDuplex = double_side ?? printer.is_duplex === true;

  switch (machineType) {
    case 'bw_single_side':
      return supportsBw && supportsSingleSide;
    case 'bw_duplex':
      return supportsBw && supportsSingleSide && supportsDuplex;
    case 'color_single_side':
      return supportsColor && supportsSingleSide;
    case 'bw_color_single_side':
      return supportsBw && supportsColor && supportsSingleSide;
    case 'bw_color_duplex':
      return supportsBw && supportsColor && supportsSingleSide && supportsDuplex;
  }
}

export function isShopPrinterOnline(
  printer: Pick<ShopPrinter, 'status' | 'is_online'>
): boolean {
  return printer.status === 'online' && printer.is_online !== false;
}

export function isApmPrinterAvailable(
  printer: ShopPrinter,
  availability: Readonly<Record<string, boolean>>
): boolean {
  return isShopPrinterOnline(printer) && availability[printer.id] !== false;
}

export function getApmReservedPrinterIds(
  printerConfigs: Readonly<Partial<Record<APMMachineType, string>>>
): Set<string> {
  return new Set(Object.values(printerConfigs).filter((printerId): printerId is string => !!printerId));
}

export function excludeApmReservedPrinters(
  printers: readonly ShopPrinter[],
  printerConfigs: Readonly<Partial<Record<APMMachineType, string>>>
): ShopPrinter[] {
  const reservedPrinterIds = getApmReservedPrinterIds(printerConfigs);
  return printers.filter((printer) => !reservedPrinterIds.has(printer.id));
}

export function orderMatchesApmMachine(
  order: Pick<PrintOrder, 'config_print_type' | 'config_sides'>,
  machineType: APMMachineType
): boolean {
  const isColor = /color|colour/i.test(order.config_print_type || '');
  const isDuplex = /back|double|duplex/i.test(order.config_sides || '');

  switch (machineType) {
    case 'bw_single_side':
      return !isColor && !isDuplex;
    case 'bw_duplex':
      return !isColor;
    case 'color_single_side':
      return isColor && !isDuplex;
    case 'bw_color_single_side':
      return !isDuplex;
    case 'bw_color_duplex':
      return true;
  }
}

export function matchesApmOrderIdentifier(
  order: Pick<PrintOrder, 'id' | 'order_number' | 'token_number'>,
  rawIdentifier: string
): boolean {
  const identifier = rawIdentifier.trim().replace(/^#/, '').toLowerCase();
  if (!identifier) return false;

  const exactMatches = [order.id, order.order_number, order.token_number].some(
    (value) => value?.trim().replace(/^#/, '').toLowerCase() === identifier
  );
  if (exactMatches) return true;

  const digits = identifier.match(/^(?:tk|t)?[-\s]*(\d{3})$/)?.[1];
  if (!digits) return false;

  const tokenDigits = order.token_number?.trim().match(/^(?:#\s*)?(?:tk|t)?[-\s]*(\d{3})$/i)?.[1]
    || order.token_number?.trim().match(/^#?(\d{3})$/)?.[1];
  return tokenDigits === digits;
}
