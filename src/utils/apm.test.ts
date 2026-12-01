import { describe, expect, it } from 'vitest';
import type { PrintOrder, ShopPrinter } from '@/types/shopkeeper';
import {
  canPrinterRunApmMachine,
  getApmPagePriceTypes,
  getApmPrinterColorModes,
  getApmPrinterSideModes,
  isApmOnlyShop,
  isShopPrinterOnline,
  matchesApmOrderIdentifier,
  normalizeApmMachineTypes,
  orderMatchesApmMachine,
} from './apm';

const printer: ShopPrinter = {
  id: 'printer-1',
  shop_id: 'shop-1',
  name: 'Color Duplex Printer',
  model: 'Color Duplex Printer',
  connection_type: 'usb',
  status: 'online',
  capabilities: {
    color: true,
    bw: true,
    single_side: true,
    double_side: true,
  },
  paper_sizes: ['A4'],
  is_default: true,
};

const order: Pick<PrintOrder, 'config_print_type' | 'config_sides'> = {
  config_print_type: 'Black & White',
  config_sides: 'Back-to-Back',
};

describe('APM machine permissions and print matching', () => {
  it('distinguishes APM-only access without changing existing software shops', () => {
    expect(isApmOnlyShop({ apm_enabled: true, software_service_enabled: false })).toBe(true);
    expect(isApmOnlyShop({ apm_enabled: true, software_service_enabled: true })).toBe(false);
    expect(isApmOnlyShop({ apm_enabled: false, software_service_enabled: false })).toBe(false);
    expect(isApmOnlyShop({ apm_enabled: true, software_service_enabled: undefined })).toBe(false);
  });

  it('recognizes the Super Admin APM-only schema markers when the access flag is missing', () => {
    expect(
      isApmOnlyShop({
        apm_enabled: true,
        payment_method_config: 'payu',
        pc_limit: 1,
        membership_enabled: false,
        services: ['Single Print'],
      })
    ).toBe(true);
    expect(
      isApmOnlyShop({
        apm_enabled: true,
        payment_method_config: 'razorpay',
        pc_limit: 1,
        membership_enabled: false,
        services: ['Single Print'],
      })
    ).toBe(true);
    expect(
      isApmOnlyShop({
        apm_enabled: true,
        software_service_enabled: true,
        payment_method_config: 'payu',
        pc_limit: 1,
        membership_enabled: false,
        services: ['Single Print'],
      })
    ).toBe(false);
  });

  it('keeps only unique, supported machine permissions', () => {
    expect(
      normalizeApmMachineTypes([
        'bw_single_side',
        'bw_duplex',
        'bw_duplex',
        'unknown',
        'color_single_side',
      ])
    ).toEqual(['bw_single_side', 'bw_duplex', 'color_single_side']);
  });

  it('limits printer color and side modes to the Super Admin machine permissions', () => {
    expect(getApmPrinterColorModes(['bw_single_side'])).toEqual(['bw']);
    expect(getApmPrinterSideModes(['bw_single_side'])).toEqual(['single']);
    expect(getApmPrinterColorModes(['bw_duplex'])).toEqual(['bw']);
    expect(getApmPrinterSideModes(['bw_duplex'])).toEqual(['both', 'single', 'duplex']);
    expect(getApmPrinterColorModes(['color_single_side'])).toEqual(['color']);
    expect(getApmPrinterSideModes(['color_single_side'])).toEqual(['single']);
    expect(getApmPrinterColorModes(['bw_color_single_side'])).toEqual(['both', 'bw', 'color']);
    expect(getApmPrinterSideModes(['bw_color_single_side', 'bw_duplex'])).toEqual([
      'both',
      'single',
      'duplex',
    ]);
  });

  it('only treats explicitly offline printers as unavailable', () => {
    expect(isShopPrinterOnline({ status: 'online' })).toBe(true);
    expect(isShopPrinterOnline({ status: 'offline', is_online: true })).toBe(false);
    expect(isShopPrinterOnline({ status: 'online', is_online: false })).toBe(false);
  });

  it('offers independent B&W and colour prices for each enabled side mode', () => {
    expect(getApmPagePriceTypes(['bw_color_single_side'])).toEqual([
      'bw_single_side',
      'color_single_side',
    ]);
    expect(getApmPagePriceTypes(['bw_color_duplex'])).toEqual([
      'bw_single_side',
      'bw_duplex',
      'color_single_side',
      'color_duplex',
    ]);
    expect(getApmPagePriceTypes(['bw_duplex', 'color_single_side'])).toEqual([
      'bw_single_side',
      'bw_duplex',
      'color_single_side',
    ]);
    expect(getApmPagePriceTypes(['bw_color_duplex'], 'bw_color_duplex')).toEqual([
      'bw_single_side',
      'bw_duplex',
      'color_single_side',
      'color_duplex',
    ]);
  });

  it('checks printer capability against each permitted machine type', () => {
    expect(canPrinterRunApmMachine(printer, 'bw_single_side')).toBe(true);
    expect(canPrinterRunApmMachine(printer, 'bw_duplex')).toBe(true);
    expect(canPrinterRunApmMachine(printer, 'bw_color_single_side')).toBe(true);
    expect(
      canPrinterRunApmMachine(
        { ...printer, capabilities: { ...printer.capabilities, double_side: false } },
        'bw_duplex'
      )
    ).toBe(false);
    expect(
      canPrinterRunApmMachine(
        { ...printer, capabilities: { ...printer.capabilities, single_side: false } },
        'bw_duplex'
      )
    ).toBe(false);
    expect(
      canPrinterRunApmMachine(
        { ...printer, capabilities: { ...printer.capabilities, color: false } },
        'bw_color_duplex'
      )
    ).toBe(false);
  });

  it('routes only orders matching the selected machine configuration', () => {
    expect(orderMatchesApmMachine({ ...order, config_sides: 'Single Side' }, 'bw_single_side')).toBe(true);
    expect(orderMatchesApmMachine(order, 'bw_single_side')).toBe(false);
    expect(orderMatchesApmMachine({ ...order, config_sides: 'Single Side' }, 'bw_duplex')).toBe(true);
    expect(orderMatchesApmMachine(order, 'bw_duplex')).toBe(true);
    expect(
      orderMatchesApmMachine(
        { ...order, config_print_type: 'Color', config_sides: 'Single Side' },
        'bw_color_duplex'
      )
    ).toBe(true);
    expect(orderMatchesApmMachine(order, 'color_single_side')).toBe(false);
    expect(orderMatchesApmMachine(order, 'bw_color_duplex')).toBe(true);
  });

  it('distinguishes B&W single-side and duplex page-price categories', () => {
    expect(orderMatchesApmMachine({ ...order, config_sides: 'Single Side' }, 'bw_color_single_side')).toBe(true);
    expect(orderMatchesApmMachine({ ...order, config_sides: 'Back-to-Back' }, 'bw_color_single_side')).toBe(false);
  });

  it('finds a queued order from scanned or manually entered 3-digit tokens', () => {
    const queuedOrder = {
      id: 'order-454',
      order_number: 'CG-2026-1454',
      token_number: 'TK-454',
    };

    expect(matchesApmOrderIdentifier(queuedOrder, '#454')).toBe(true);
    expect(matchesApmOrderIdentifier(queuedOrder, '454')).toBe(true);
    expect(matchesApmOrderIdentifier(queuedOrder, 'TK-454')).toBe(true);
    expect(matchesApmOrderIdentifier(queuedOrder, 'tk-454')).toBe(true);
    expect(matchesApmOrderIdentifier(queuedOrder, '455')).toBe(false);
    expect(matchesApmOrderIdentifier({ ...queuedOrder, id: '454' }, '#454')).toBe(true);
    expect(matchesApmOrderIdentifier({ ...queuedOrder, id: '454' }, 'TK-454')).toBe(true);
  });
});
