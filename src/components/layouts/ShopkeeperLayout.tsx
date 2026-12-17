import {
  AlertTriangle,
  BarChart3,
  BellRing,
  ChevronDown,
  CreditCard,
  DollarSign,
  FileText,
  Globe,
  HelpCircle,
  LayoutDashboard,
  LogOut,
  Menu,
  MessageSquare,
  Monitor,
  Moon,
  Printer,
  QrCode,
  Radio,
  RotateCcw,
  ScanLine,
  Settings,
  ShieldCheck,
  Sliders,
  Sparkles,
  Store,
  Sun,
  Users,
} from 'lucide-react';
import React, { useEffect, useRef, useState } from 'react';
import { Link, Navigate, NavLink, useLocation, useNavigate } from 'react-router-dom';
import { toast } from 'sonner';
import { GoForPrintModal } from '@/components/modals/GoForPrintModal';
import { Button } from '@/components/ui/button';
import {
  Dialog,
  DialogContent,
  DialogDescription,
  DialogFooter,
  DialogHeader,
  DialogTitle,
} from '@/components/ui/dialog';
import {
  DropdownMenu,
  DropdownMenuContent,
  DropdownMenuItem,
  DropdownMenuLabel,
  DropdownMenuSeparator,
  DropdownMenuTrigger,
} from '@/components/ui/dropdown-menu';
import { Sheet, SheetContent, SheetTrigger } from '@/components/ui/sheet';
import { Switch } from '@/components/ui/switch';
import { useShopkeeper } from '@/contexts/ShopkeeperContext';
import {
  fetchLocalPrinterAlertSnapshot,
  isAlertForPrinter,
  isBlockingPrinterAlert,
  type LocalPrinterAlert,
} from '@/services/localPrinterAlerts';
import { shopkeeperApi } from '@/services/shopkeeperApi';
import type { LanguageCode } from '@/types/shopkeeper';
import { isApmOnlyShop, normalizeApmMachineTypes } from '@/utils/apm';

interface NavItem {
  to: string;
  labelKey?:
    | 'dashboard'
    | 'orders'
    | 'qrPc'
    | 'printers'
    | 'pricing'
    | 'memberships'
    | 'feedback'
    | 'profile'
    | 'reports'
    | 'reminders'
    | 'support'
    | 'policy'
    | 'terms'
    | 'subscription'
    | 'settings';
  label?: string;
  badge?: string;
  icon: React.ComponentType<{ className?: string }>;
}

interface PrinterAlertCard extends LocalPrinterAlert {
  id: string;
}

const isPrinterAlertCardDismissed = (id: string) =>
  sessionStorage.getItem(`printer-alert-dismissed:${id}`) === 'true';

const navItems: NavItem[] = [
  { to: '/dashboard', labelKey: 'dashboard', icon: LayoutDashboard },
  { to: '/orders', labelKey: 'orders', icon: FileText },
  { to: '/qr-pc', labelKey: 'qrPc', icon: QrCode },
  { to: '/printers', labelKey: 'printers', icon: Sliders },
  { to: '/printer-alerts', label: 'Printer Alerts', icon: AlertTriangle },
  { to: '/apm-services', label: 'APM Services', icon: ScanLine },
  { to: '/apm-cancelled-orders', label: 'Cancelled APM Orders', icon: RotateCcw },
  { to: '/pricing-config', labelKey: 'pricing', icon: DollarSign },
  { to: '/memberships', labelKey: 'memberships', icon: Users },
  { to: '/feedback', labelKey: 'feedback', icon: MessageSquare },
  { to: '/profile', labelKey: 'profile', icon: Store },
  { to: '/reports', labelKey: 'reports', icon: BarChart3 },
  { to: '/reminders', labelKey: 'reminders', icon: BellRing },
  { to: '/support', labelKey: 'support', icon: HelpCircle },
  { to: '/policy', labelKey: 'policy', icon: ShieldCheck },
  { to: '/terms', labelKey: 'terms', icon: FileText },
  { to: '/subscription', labelKey: 'subscription', icon: CreditCard },
  { to: '/settings', labelKey: 'settings', icon: Settings },
];

export const ShopkeeperLayout: React.FC<{ children: React.ReactNode }> = ({ children }) => {
  const {
    user,
    shop,
    pcs,
    selectedPcId,
    setSelectedPcId,
    language,
    setLanguage,
    themeMode,
    setThemeMode,
    colorTheme,
    setColorTheme,
    logout,
    setShopOnlineStatus,
    t,
    reminder,
    isReminderModalOpen,
    setIsReminderModalOpen,
    activeReminderAlert,
    restartReminderCycle,
    acknowledgeReminder,
    postponeReminder,
    agentStatus,
    openGoForPrint,
  } = useShopkeeper();

  const [mobileOpen, setMobileOpen] = useState(false);
  const [updatingShopStatus, setUpdatingShopStatus] = useState(false);
  const [printerAlertCards, setPrinterAlertCards] = useState<PrinterAlertCard[]>([]);
  const seenPrinterAlertEvents = useRef(new Set<string>());
  const handledApmAlertKeys = useRef(new Set<string>());
  const reportedApmOfflineErrors = useRef(new Set<string>());
  const printerAlertHistoryInitialized = useRef(false);
  const printerAgentUnavailableLogged = useRef(false);
  const location = useLocation();
  const navigate = useNavigate();
  const isApmKioskDisplay =
    location.pathname === '/apm-services' &&
    new URLSearchParams(location.search).get('kiosk') === '1';

  // Enforce account status guard across all protected shopkeeper routes
  useEffect(() => {
    if (!user) {
      navigate(
        isApmKioskDisplay ? '/login?redirect=%2Fapm-services%3Fkiosk%3D1' : '/login'
      );
      return;
    }
    if (user.status === 'disabled' || user.status === 'inactive' || user.is_active === false) {
      logout();
      navigate('/login', {
        state: {
          accountDisabled: true,
          disabledReason:
            user.disabled_reason ||
            'Your shopkeeper account has been disabled by the Super Administrator. Access has been suspended. Please contact support or the administrator to restore your access.',
        },
      });
    }
  }, [user, navigate, logout, isApmKioskDisplay]);

  useEffect(() => {
    seenPrinterAlertEvents.current.clear();
    handledApmAlertKeys.current.clear();
    reportedApmOfflineErrors.current.clear();
    printerAlertHistoryInitialized.current = false;
    printerAgentUnavailableLogged.current = false;
    setPrinterAlertCards([]);
    if (!user?.shop_id) return;

    let disposed = false;
    let requestInProgress = false;
    const handleApmPrinterAlert = async (
      snapshotMachineName: string,
      alert: LocalPrinterAlert
    ) => {
      if (!isBlockingPrinterAlert(alert)) return;
      const alertKey = `${snapshotMachineName}|${alert.printerName}|${alert.code}|${alert.detectedAt}`;
      if (handledApmAlertKeys.current.has(alertKey)) return;
      handledApmAlertKeys.current.add(alertKey);

      try {
        const apmServices = await shopkeeperApi.getApmServices(user.shop_id);
        if (!apmServices.enabled) return;
        const apmPrinterIds = new Set(Object.values(apmServices.printerConfigs));
        if (apmPrinterIds.size === 0) return;

        const apmPrinters = await shopkeeperApi.getApmPrinters(user.shop_id);
        const printer = apmPrinters.find(
          (configuredPrinter) =>
            apmPrinterIds.has(configuredPrinter.id) &&
            isAlertForPrinter(alert, configuredPrinter.name)
        );
        if (!printer || printer.status === 'offline' || printer.is_online === false) return;
        if (apmServices.printerAvailability[printer.id] === false) return;

        await shopkeeperApi.setApmPrinterAvailability(user.shop_id, printer.id, false);
        reportedApmOfflineErrors.current.delete(alertKey);
      } catch (error) {
        handledApmAlertKeys.current.delete(alertKey);
        if (!disposed && !reportedApmOfflineErrors.current.has(alertKey)) {
          reportedApmOfflineErrors.current.add(alertKey);
          toast.error(
            error instanceof Error
              ? `Could not set the APM service offline: ${error.message}`
              : 'Could not set the APM service offline.'
          );
        }
      }
    };

    const pollPrinterAlerts = async () => {
      if (disposed || requestInProgress || document.visibilityState !== 'visible') return;
      requestInProgress = true;
      try {
        const snapshot = await fetchLocalPrinterAlertSnapshot();
        if (disposed) return;
        printerAgentUnavailableLogged.current = false;

        if (!printerAlertHistoryInitialized.current) {
          snapshot.recentEvents.forEach((event) => {
            seenPrinterAlertEvents.current.add(
              `${snapshot.machineName}|${event.printerName}|${event.code}|${event.transition}|${event.occurredAt}`
            );
          });
          printerAlertHistoryInitialized.current = true;
          setPrinterAlertCards(
            snapshot.activeAlerts.map((alert) => ({
              ...alert,
              id: `${snapshot.machineName}|${alert.printerName}|${alert.code}|${alert.detectedAt}`,
            })).filter((alert) => !isPrinterAlertCardDismissed(alert.id))
          );
          for (const alert of snapshot.activeAlerts) {
            await handleApmPrinterAlert(snapshot.machineName, alert);
          }
          return;
        }

        for (const alert of snapshot.activeAlerts) {
          await handleApmPrinterAlert(snapshot.machineName, alert);
        }

        for (const event of [...snapshot.recentEvents].reverse()) {
          const eventKey = `${snapshot.machineName}|${event.printerName}|${event.code}|${event.transition}|${event.occurredAt}`;
          if (seenPrinterAlertEvents.current.has(eventKey)) continue;

          seenPrinterAlertEvents.current.add(eventKey);
          if (event.transition === 'active') {
            const activeAlert = snapshot.activeAlerts.find(
              (alert) =>
                alert.code === event.code &&
                isAlertForPrinter(alert, event.printerName)
            );
            if (activeAlert) {
              const card = {
                ...activeAlert,
                id: `${snapshot.machineName}|${activeAlert.printerName}|${activeAlert.code}|${activeAlert.detectedAt}`,
              };
              if (!isPrinterAlertCardDismissed(card.id)) {
                setPrinterAlertCards((previous) =>
                  previous.some((item) => item.id === card.id) ? previous : [...previous, card]
                );
              }
              await handleApmPrinterAlert(snapshot.machineName, activeAlert);
            }
          } else {
            setPrinterAlertCards((previous) =>
              previous.filter(
                (card) =>
                  card.code !== event.code ||
                  !isAlertForPrinter(card, event.printerName)
              )
            );
          }
        }

        while (seenPrinterAlertEvents.current.size > 100) {
          const oldestEvent = seenPrinterAlertEvents.current.values().next().value;
          if (!oldestEvent) break;
          seenPrinterAlertEvents.current.delete(oldestEvent);
        }
      } catch (error) {
        if (!disposed && !printerAgentUnavailableLogged.current) {
          console.info('Local printer alert agent is unavailable on this workstation:', error);
          printerAgentUnavailableLogged.current = true;
        }
      } finally {
        requestInProgress = false;
      }
    };

    void pollPrinterAlerts();
    const interval = window.setInterval(() => void pollPrinterAlerts(), 1000);
    window.addEventListener('focus', pollPrinterAlerts);
    document.addEventListener('visibilitychange', pollPrinterAlerts);

    return () => {
      disposed = true;
      window.clearInterval(interval);
      window.removeEventListener('focus', pollPrinterAlerts);
      document.removeEventListener('visibilitychange', pollPrinterAlerts);
    };
  }, [user?.shop_id]);

  const handleLogout = () => {
    logout();
    navigate('/login');
  };

  const handleShopOnlineChange = async (isOnline: boolean) => {
    setUpdatingShopStatus(true);
    try {
      await setShopOnlineStatus(isOnline);
      toast.success(isOnline ? 'Shop is online and available to customers.' : 'Shop is offline and hidden from customers.');
    } catch (error) {
      console.error('Failed to update shop online status:', error);
      toast.error(error instanceof Error ? error.message : 'Failed to update shop availability.');
    } finally {
      setUpdatingShopStatus(false);
    }
  };

  const selectedPc = pcs.find((p) => p.id === selectedPcId);
  const apmOnly = isApmOnlyShop(shop);
  const hasApmService =
    shop?.apm_enabled === true && normalizeApmMachineTypes(shop.apm_machine_type).length > 0;
  const queueMode =
    location.pathname === '/orders' ? new URLSearchParams(location.search).get('queue') : null;
  const controlAccessValue =
    queueMode === 'apm' ? 'queue:apm' : queueMode === 'counter' ? 'queue:counter' : selectedPcId;
  const visibleNavItems = navItems.filter(
    (item) =>
      !['/apm-services', '/apm-cancelled-orders'].includes(item.to) ||
      hasApmService
  ).filter((item) => !apmOnly || !['/pricing-config', '/memberships'].includes(item.to));

  const handleControlAccessChange = (value: string) => {
    setMobileOpen(false);
    if (value === 'queue:apm') {
      setSelectedPcId('all');
      navigate('/orders?queue=apm');
      return;
    }
    if (value === 'queue:counter') {
      setSelectedPcId('all');
      navigate('/orders?queue=counter');
      return;
    }

    setSelectedPcId(value);
    if (location.pathname === '/orders' && queueMode) {
      navigate('/orders');
    }
  };

  const dismissPrinterAlertCard = (alertId: string) => {
    sessionStorage.setItem(`printer-alert-dismissed:${alertId}`, 'true');
    setPrinterAlertCards((previous) => previous.filter((alert) => alert.id !== alertId));
  };
  const activePrinterAlertCard = printerAlertCards[0] || null;

  if (apmOnly && location.pathname === '/orders' && queueMode === 'counter') {
    return <Navigate to="/orders?queue=apm" replace />;
  }

  if (
    apmOnly &&
    ['/pricing-config', '/shop-pricing', '/memberships'].includes(location.pathname)
  ) {
    return <Navigate to="/apm-services" replace />;
  }

  if (isApmKioskDisplay) {
    return <>{children}</>;
  }

  return (
    <div className="flex min-h-screen w-full bg-background text-foreground">
      {/* ---------------- DESKTOP SIDEBAR ---------------- */}
      <aside className="hidden md:flex flex-col w-64 shrink-0 bg-card border-r border-border h-screen sticky top-0 overflow-y-auto">
        {/* Top Shop Brand */}
        <div className="p-4 border-b border-border flex items-center justify-between mb-[0px] mt-[0px]">
          <div className="flex items-center gap-2.5 min-w-0">
            <img
              src="https://miaoda-edit-image.s3cdn.medo.dev/eteq08019atd/IMG-ezcrheaf25mo.png"
              alt="printOn24"
              className="h-9 sm:h-[38px] max-w-[155px] object-contain shrink-0"
              data-editor-config="%7B%22defaultSrc%22%3A%22https%3A%2F%2Fmiaoda-edit-image.s3cdn.medo.dev%2Feteq08019atd%2FIMG-ezcrheaf25mo.png%22%7D" />
            <span className="text-[10px] uppercase px-1.5 py-0.5 bg-primary/15 text-primary border border-primary/30 font-sans font-semibold rounded-md shrink-0">
              Admin
            </span>
          </div>
        </div>

        {/* Live Terminal Control Access Info (SRS 2.4) */}
        <div className="p-3 bg-muted/40 border-b border-border">
          <div className="flex items-center justify-between mb-1.5 text-xs font-sans text-muted-foreground">
            <span className="flex items-center gap-1.5 font-medium">
              <Radio className="w-3.5 h-3.5 text-primary animate-pulse" />
              {t('controlAccess')}
            </span>
            <span className="text-primary font-bold font-mono">
              {queueMode === 'apm'
                ? 'APM'
                : queueMode === 'counter'
                  ? 'COUNTER'
                  : selectedPc
                    ? selectedPc.pc_code
                    : 'ALL'}
            </span>
          </div>
          <select
            value={controlAccessValue}
            onChange={(e) => handleControlAccessChange(e.target.value)}
            className="w-full bg-card border border-border text-xs px-2.5 py-1.5 font-sans text-foreground rounded-lg focus:outline-none focus:border-primary shadow-sm"
          >
            <option value="all">{t('allPcs')}</option>
            {hasApmService && <option value="queue:apm">APM Service</option>}
            {!apmOnly && <option value="queue:counter">Counter</option>}
            {pcs.map((pc) => (
              <option key={pc.id} value={pc.id}>
                {pc.pc_name} ({pc.pc_code})
              </option>
            ))}
          </select>
        </div>

        {/* Navigation links - Font size increased by 1px (text-[13px]) with rounded highlight */}
        <nav className="flex-1 px-2.5 py-3 space-y-1 overflow-y-auto">
          {visibleNavItems.map((item) => {
            const Icon = item.icon;
            const isActive = location.pathname === item.to;
            return (
              <NavLink
                key={item.to}
                to={item.to}
                className={`flex items-center justify-between px-3 py-2 text-[13px] font-sans font-medium transition-all rounded-lg relative ${
                  isActive
                    ? 'bg-primary text-primary-foreground shadow-sm font-semibold'
                    : 'text-muted-foreground hover:text-foreground hover:bg-muted/70'
                }`}
              >
                <div className="flex items-center gap-3 truncate">
                  <Icon className={`w-4 h-4 shrink-0 ${isActive ? 'text-primary-foreground' : 'text-muted-foreground'}`} />
                  <span className="truncate">{item.label || (item.labelKey ? t(item.labelKey) : item.to)}</span>
                </div>
                {item.badge && (
                  <span className={`text-[9px] px-1.5 py-0.5 rounded-full font-mono font-bold ${
                    isActive ? 'bg-primary-foreground/20 text-primary-foreground' : 'bg-primary/20 text-primary'
                  }`}>
                    {item.badge}
                  </span>
                )}
                {item.to === '/reminders' && reminder && reminder.current_print_count >= reminder.page_threshold && (
                  <span className="ml-auto w-2 h-2 bg-destructive rounded-full animate-ping" />
                )}
              </NavLink>
            );
          })}
        </nav>

        {/* Sidebar Bottom: Theme Palette Switcher (B2) */}
        <div className="px-4 py-2.5 border-t border-border bg-card/60 flex items-center justify-between">
          <span className="text-[12px] font-sans font-medium text-muted-foreground">Palette:</span>
          <div className="flex items-center gap-2.5">
            {/* Red Circle (Default) */}
            <button
              type="button"
              onClick={() => setColorTheme('red')}
              title="Red Theme (Default)"
              className={`w-5 h-5 rounded-full bg-red-600 transition-all flex items-center justify-center cursor-pointer ${
                colorTheme === 'red' ? 'ring-2 ring-primary ring-offset-2 ring-offset-background scale-110 shadow-sm' : 'opacity-70 hover:opacity-100'
              }`}
            >
              {colorTheme === 'red' && <div className="w-1.5 h-1.5 bg-white rounded-full" />}
            </button>
            {/* Blue Circle */}
            <button
              type="button"
              onClick={() => setColorTheme('blue')}
              title="Blue Theme"
              className={`w-5 h-5 rounded-full bg-blue-600 transition-all flex items-center justify-center cursor-pointer ${
                colorTheme === 'blue' ? 'ring-2 ring-blue-600 ring-offset-2 ring-offset-background scale-110 shadow-sm' : 'opacity-70 hover:opacity-100'
              }`}
            >
              {colorTheme === 'blue' && <div className="w-1.5 h-1.5 bg-white rounded-full" />}
            </button>
          </div>
        </div>

        {/* Bottom User info & quick logout */}
        <div className="p-3 border-t border-border bg-card">
          <div className="flex items-center justify-between mb-1">
            <div className="min-w-0 pr-2">
              <p className="text-xs font-semibold text-foreground truncate font-sans">
                {user?.owner_name || 'Shopkeeper'}
              </p>
              <p className="text-[11px] text-muted-foreground truncate font-sans">
                {user?.email || ''}
              </p>
            </div>
            <Button
              variant="ghost"
              size="icon"
              onClick={handleLogout}
              title={t('logout')}
              className="text-muted-foreground hover:text-destructive h-8 w-8 shrink-0 rounded-lg"
            >
              <LogOut className="w-4 h-4" />
            </Button>
          </div>
        </div>
      </aside>
      {/* ---------------- MAIN CONTENT WRAPPER ---------------- */}
      <div className="flex-1 min-w-0 flex flex-col min-h-screen overflow-x-hidden">
        {/* Top Header Bar */}
        <header className="sticky top-0 z-30 flex items-center justify-between h-14 px-4 bg-card/95 backdrop-blur border-b border-border">
          <div className="flex items-center gap-3 min-w-0">
            {/* Mobile Hamburger Drawer Trigger */}
            <Sheet open={mobileOpen} onOpenChange={setMobileOpen}>
              <SheetTrigger asChild>
                <Button variant="ghost" size="icon" className="md:hidden shrink-0">
                  <Menu className="w-5 h-5 text-foreground" />
                </Button>
              </SheetTrigger>
              <SheetContent side="left" className="p-0 w-72 bg-card border-r border-border flex flex-col">
                <div className="p-4 border-b border-border flex items-center justify-between">
                  <div className="flex items-center gap-2.5 min-w-0">
                    <img
                      src="https://miaoda-edit-image.s3cdn.medo.dev/eteq08019atd/IMG-ezcrheaf25mo.png"
                      alt="printOn24"
                      className="h-9 max-w-[150px] object-contain shrink-0"
                    />
                    <span className="text-[10px] uppercase px-1.5 py-0.5 bg-primary/15 text-primary border border-primary/30 font-sans font-semibold rounded-md shrink-0">
                      Admin
                    </span>
                  </div>
                </div>

                <div className="p-3 bg-muted/40 border-b border-border">
                  <p className="text-xs font-sans text-muted-foreground uppercase mb-1">
                    {t('controlAccess')}
                  </p>
                  <select
                    value={controlAccessValue}
                    onChange={(e) => handleControlAccessChange(e.target.value)}
                    className="w-full bg-card border border-border text-xs px-2 py-1.5 font-sans text-foreground rounded-lg"
                  >
                    <option value="all">{t('allPcs')}</option>
                    {hasApmService && <option value="queue:apm">APM Service</option>}
                    {!apmOnly && <option value="queue:counter">Counter</option>}
                    {pcs.map((pc) => (
                      <option key={pc.id} value={pc.id}>
                        {pc.pc_name}
                      </option>
                    ))}
                  </select>
                </div>

                <nav className="flex-1 overflow-y-auto p-2.5 space-y-1">
                  {visibleNavItems.map((item) => {
                    const Icon = item.icon;
                    const isActive = location.pathname === item.to;
                    return (
                      <NavLink
                        key={item.to}
                        to={item.to}
                        onClick={() => setMobileOpen(false)}
                        className={`flex items-center justify-between px-3 py-2 text-[13px] font-sans font-medium transition-all rounded-lg ${
                          isActive
                            ? 'bg-primary text-primary-foreground font-semibold shadow-sm'
                            : 'text-muted-foreground hover:text-foreground hover:bg-muted/70'
                        }`}
                      >
                        <div className="flex items-center gap-3 truncate">
                          <Icon className={`w-4 h-4 shrink-0 ${isActive ? 'text-primary-foreground' : 'text-muted-foreground'}`} />
                          <span className="truncate">{item.label || (item.labelKey ? t(item.labelKey) : item.to)}</span>
                        </div>
                        {item.badge && (
                          <span className={`text-[9px] px-1.5 py-0.5 rounded-full font-mono font-bold ${
                            isActive ? 'bg-primary-foreground/20 text-primary-foreground' : 'bg-primary/20 text-primary'
                          }`}>
                            {item.badge}
                          </span>
                        )}
                      </NavLink>
                    );
                  })}
                </nav>

                {/* Mobile Drawer Palette Switcher */}
                <div className="px-4 py-2 border-t border-border bg-card/60 flex items-center justify-between">
                  <span className="text-[12px] font-sans font-medium text-muted-foreground">Palette:</span>
                  <div className="flex items-center gap-2">
                    <button
                      type="button"
                      onClick={() => setColorTheme('red')}
                      className={`w-5 h-5 rounded-full bg-red-600 transition-all flex items-center justify-center ${
                        colorTheme === 'red' ? 'ring-2 ring-primary ring-offset-2 ring-offset-background scale-110' : 'opacity-70'
                      }`}
                    >
                      {colorTheme === 'red' && <div className="w-1.5 h-1.5 bg-white rounded-full" />}
                    </button>
                    <button
                      type="button"
                      onClick={() => setColorTheme('blue')}
                      className={`w-5 h-5 rounded-full bg-blue-600 transition-all flex items-center justify-center ${
                        colorTheme === 'blue' ? 'ring-2 ring-blue-600 ring-offset-2 ring-offset-background scale-110' : 'opacity-70'
                      }`}
                    >
                      {colorTheme === 'blue' && <div className="w-1.5 h-1.5 bg-white rounded-full" />}
                    </button>
                  </div>
                </div>

                <div className="p-3 border-t border-border flex items-center justify-between">
                  <span className="text-xs font-sans truncate">{user?.owner_name}</span>
                  <Button variant="ghost" size="sm" onClick={handleLogout} className="text-xs text-destructive font-sans rounded-lg">
                    <LogOut className="w-3.5 h-3.5 mr-1" />
                    {t('logout')}
                  </Button>
                </div>
              </SheetContent>
            </Sheet>

            {/* Terminal Badge */}
            {shop && (
              <span className="hidden sm:inline-flex items-center gap-1 px-2.5 py-1 bg-muted border border-border text-foreground text-xs font-mono rounded-lg">
                <Store className="w-3.5 h-3.5 text-primary" />
                <span>{shop.name || 'Terminal'}</span>
                <span className="text-muted-foreground font-sans">({shop.terminal_code})</span>
              </span>
            )}
          </div>

          {/* Right Header Controls (Language, Theme, User Menu) */}
          <div className="flex items-center gap-1.5 sm:gap-2">
            {shop && (
              <div className="flex items-center gap-1.5 rounded-lg border border-border bg-muted/40 px-2 py-1">
                <span
                  className={`hidden text-[10px] font-semibold sm:inline ${
                    shop.is_online === false ? 'text-muted-foreground' : 'text-emerald-500'
                  }`}
                >
                  {shop.is_online === false ? 'Offline' : 'Online'}
                </span>
                <Switch
                  checked={shop.is_online !== false}
                  disabled={updatingShopStatus}
                  onCheckedChange={(checked) => void handleShopOnlineChange(checked)}
                  aria-label="Set shop online or offline"
                  title={shop.is_online === false ? 'Make shop visible to customers' : 'Hide shop from customers'}
                />
              </div>
            )}

            {/* Page Reminder Alert Pill (Global across Shopkeeper Panel) */}
            {activeReminderAlert && (
              <Button
                variant="destructive"
                size="sm"
                onClick={() => setIsReminderModalOpen(true)}
                className="h-8 px-2.5 text-xs font-heading font-bold flex items-center gap-1.5 animate-bounce shadow-sm"
              >
                <AlertTriangle className="w-3.5 h-3.5" />
                <span className="hidden sm:inline">
                  {activeReminderAlert.type === 'page' ? 'Page Alert!' : 'Ink Alert!'}
                </span>
              </Button>
            )}

            {/* Language Switcher Dropdown (SRS 15: English, Marathi, Hindi) */}
            <DropdownMenu>
              <DropdownMenuTrigger asChild>
                <Button variant="outline" size="sm" className="h-8 px-2 text-xs font-mono flex items-center gap-1">
                  <Globe className="w-3.5 h-3.5 text-primary" />
                  <span className="uppercase">{language}</span>
                  <ChevronDown className="w-3 h-3 text-muted-foreground" />
                </Button>
              </DropdownMenuTrigger>
              <DropdownMenuContent align="end" className="w-36 font-mono text-xs">
                <DropdownMenuLabel className="text-[10px] text-muted-foreground uppercase">
                  Select Language
                </DropdownMenuLabel>
                <DropdownMenuSeparator />
                <DropdownMenuItem
                  onClick={() => setLanguage('en')}
                  className={language === 'en' ? 'bg-primary/15 text-primary font-bold' : ''}
                >
                  English
                </DropdownMenuItem>
                <DropdownMenuItem
                  onClick={() => setLanguage('mr')}
                  className={language === 'mr' ? 'bg-primary/15 text-primary font-bold' : ''}
                >
                  मराठी (Marathi)
                </DropdownMenuItem>
                <DropdownMenuItem
                  onClick={() => setLanguage('hi')}
                  className={language === 'hi' ? 'bg-primary/15 text-primary font-bold' : ''}
                >
                  हिन्दी (Hindi)
                </DropdownMenuItem>
              </DropdownMenuContent>
            </DropdownMenu>

            {/* Theme Toggle (SRS 14: Light / Dark Mode) */}
            <Button
              variant="outline"
              size="icon"
              onClick={() => setThemeMode(themeMode === 'dark' ? 'light' : 'dark')}
              title={themeMode === 'dark' ? 'Switch to Light Mode' : 'Switch to Dark Mode'}
              className="h-8 w-8 text-primary"
            >
              {themeMode === 'dark' ? (
                <Sun className="w-4 h-4 text-primary" />
              ) : (
                <Moon className="w-4 h-4 text-primary" />
              )}
            </Button>

            {/* User Dropdown */}
            <DropdownMenu>
              <DropdownMenuTrigger asChild>
                <Button variant="ghost" size="sm" className="h-8 pl-1 pr-2 flex items-center gap-1.5 font-mono text-xs">
                  <div className="w-6 h-6 border border-primary bg-primary/20 flex items-center justify-center text-primary text-[11px] font-bold">
                    {user?.owner_name?.[0] || 'R'}
                  </div>
                  <span className="hidden md:inline truncate max-w-[100px] text-foreground">
                    {user?.owner_name?.split(' ')[0]}
                  </span>
                  <ChevronDown className="w-3 h-3 text-muted-foreground" />
                </Button>
              </DropdownMenuTrigger>
              <DropdownMenuContent align="end" className="w-48 font-mono text-xs">
                <DropdownMenuLabel className="text-foreground">
                  <p className="font-bold truncate">{user?.owner_name}</p>
                  <p className="text-[10px] text-muted-foreground font-normal truncate">{user?.email}</p>
                </DropdownMenuLabel>
                <DropdownMenuSeparator />
                <DropdownMenuItem onClick={() => navigate('/profile')}>
                  <Store className="w-3.5 h-3.5 mr-2 text-primary" />
                  {t('profile')}
                </DropdownMenuItem>
                <DropdownMenuItem onClick={() => navigate('/settings')}>
                  <Settings className="w-3.5 h-3.5 mr-2 text-primary" />
                  {t('settings')}
                </DropdownMenuItem>
                <DropdownMenuSeparator />
                <DropdownMenuItem onClick={handleLogout} className="text-destructive">
                  <LogOut className="w-3.5 h-3.5 mr-2" />
                  {t('logout')}
                </DropdownMenuItem>
              </DropdownMenuContent>
            </DropdownMenu>
          </div>
        </header>

        {/* Page Content Body */}
        <main
          className={`flex-1 min-w-0 w-full ${
            location.pathname === '/apm-services' ? 'max-w-none p-0' : 'max-w-7xl p-4 md:p-6 mx-auto'
          }`}
        >
          {children}
        </main>

        {/* ---------------- PAGE / INK REMINDER GLOBAL POPUP (Requirement 2) ---------------- */}
        <Dialog open={isReminderModalOpen && !!activeReminderAlert} onOpenChange={setIsReminderModalOpen}>
          <DialogContent className="max-w-[calc(100%-2rem)] md:max-w-md bg-card border-border font-sans rounded-xl shadow-2xl">
            <DialogHeader>
              <div className="w-12 h-12 rounded-xl bg-destructive/10 border border-destructive/20 flex items-center justify-center text-destructive mb-2">
                <AlertTriangle className="w-6 h-6" />
              </div>
              <DialogTitle className="text-base font-heading font-bold text-foreground uppercase tracking-tight flex items-center gap-2">
                <span>{activeReminderAlert?.type === 'page' ? 'Page Reminder' : 'Ink Reminder'}</span>
              </DialogTitle>
              <DialogDescription className="text-xs text-muted-foreground pt-1">
                {activeReminderAlert?.type === 'page'
                  ? 'Configured page capacity threshold has been reached or exceeded for this printer.'
                  : 'Configured ink reminder threshold has been reached or exceeded for this printer.'}
              </DialogDescription>
            </DialogHeader>

            {activeReminderAlert && (
              <div className="p-4 bg-muted/40 border border-border rounded-xl space-y-3 text-xs">
                <div className="flex justify-between items-center">
                  <span className="text-muted-foreground font-medium">Printer Name:</span>
                  <strong className="text-foreground font-semibold">{activeReminderAlert.printerName}</strong>
                </div>
                <div className="flex justify-between items-center">
                  <span className="text-muted-foreground font-medium">Current Page Count:</span>
                  <strong className="text-destructive font-mono font-bold text-sm">
                    {activeReminderAlert.currentCount.toLocaleString()} pages
                  </strong>
                </div>
                <div className="flex justify-between items-center">
                  <span className="text-muted-foreground font-medium">Configured Reminder Threshold:</span>
                  <strong className="text-foreground font-mono font-semibold">
                    {activeReminderAlert.threshold.toLocaleString()} pages
                  </strong>
                </div>

                <div className="w-full bg-muted h-2.5 rounded-full border border-border overflow-hidden">
                  <div
                    className="bg-destructive h-full transition-all"
                    style={{
                      width: `${Math.min(100, (activeReminderAlert.currentCount / activeReminderAlert.threshold) * 100)}%`,
                    }}
                  />
                </div>

                <p className="text-[11px] text-muted-foreground">
                  Click <strong>Cycle Restart</strong> to reset this printer&apos;s cycle count back to 0 and begin a new tracking cycle.
                </p>
              </div>
            )}

            <DialogFooter className="flex flex-col sm:flex-row gap-2 pt-2 border-t border-border">
              <Button
                variant="outline"
                onClick={() => setIsReminderModalOpen(false)}
                className="w-full sm:w-auto text-xs font-semibold rounded-lg"
              >
                Dismiss for Now
              </Button>
              <Button
                variant="default"
                onClick={() => restartReminderCycle()}
                className="w-full sm:w-auto bg-primary hover:bg-primary/90 text-primary-foreground font-heading font-bold text-xs rounded-lg gap-1.5 shadow-sm"
              >
                <RotateCcw className="w-3.5 h-3.5" />
                <span>Cycle Restart</span>
              </Button>
            </DialogFooter>
          </DialogContent>
        </Dialog>

        {/* Real Hardware Go For Print Execution Modal (Global) */}
        <GoForPrintModal />

        <Dialog
          open={!!activePrinterAlertCard}
          onOpenChange={(open) => {
            if (!open && activePrinterAlertCard) {
              dismissPrinterAlertCard(activePrinterAlertCard.id);
            }
          }}
        >
          <DialogContent className="max-w-[calc(100%-1rem)] gap-0 overflow-hidden rounded-lg border border-slate-400 bg-white p-0 font-sans text-slate-900 shadow-2xl sm:max-w-[38rem] [&>button:last-child]:right-2 [&>button:last-child]:top-2 [&>button:last-child]:rounded [&>button:last-child]:p-1 [&>button:last-child]:text-white [&>button:last-child]:opacity-100 [&>button:last-child]:hover:bg-white/20 [&>button:last-child]:hover:text-white [&>button:last-child]:focus:ring-white">
            {activePrinterAlertCard && (
              <>
                <DialogHeader className="flex flex-row items-center gap-2 space-y-0 bg-red-700 px-4 py-3 pr-12 text-white sm:text-left">
                  <div className="flex h-7 w-7 shrink-0 items-center justify-center rounded bg-white/15">
                    <Printer className="h-4 w-4" />
                  </div>
                  <div className="min-w-0">
                    <DialogTitle className="truncate text-sm font-medium leading-5 text-white">
                      PrintOn24 Printer Status Monitor · {activePrinterAlertCard.printerName}
                    </DialogTitle>
                    <DialogDescription className="sr-only">
                      Windows printer driver alert details.
                    </DialogDescription>
                  </div>
                </DialogHeader>

                <div className="space-y-4 p-4 sm:p-5">
                  <div className="grid gap-4 sm:grid-cols-[minmax(0,1fr)_9rem]">
                    <div className="min-w-0">
                      <p className="text-xs font-medium uppercase tracking-wide text-slate-500">
                        Printer alert
                      </p>
                      <h2 className="mt-1 text-lg font-semibold leading-snug text-slate-900">
                        {activePrinterAlertCard.message}
                      </h2>
                      <p className="mt-2 text-sm text-slate-600">
                        Check the printer and resolve this issue before continuing to print.
                      </p>
                    </div>
                    <div className="flex min-h-28 flex-col items-center justify-center rounded border border-slate-300 bg-gradient-to-b from-rose-100 to-white p-3 text-slate-500">
                      <Printer className="h-14 w-14" strokeWidth={1.5} />
                      <span className="mt-2 max-w-full truncate text-center text-xs font-medium text-slate-700">
                        {activePrinterAlertCard.printerName}
                      </span>
                    </div>
                  </div>

                  <div className="overflow-hidden rounded border border-slate-300">
                    <div className="border-b border-slate-300 bg-slate-100 px-3 py-2 text-xs font-semibold text-slate-700">
                      Alert details
                    </div>
                    <div className="grid gap-3 p-3 sm:grid-cols-2">
                      <div>
                        <p className="text-xs text-slate-500">Alert code</p>
                        <p className="mt-1 text-sm font-medium capitalize text-slate-800">
                          {activePrinterAlertCard.code.replace(/_/g, ' ')}
                        </p>
                      </div>
                      <div>
                        <p className="text-xs text-slate-500">Severity</p>
                        <p className="mt-1 text-sm font-medium capitalize text-slate-800">
                          {activePrinterAlertCard.severity}
                        </p>
                      </div>
                    </div>
                  </div>
                  <p className="text-xs text-slate-500">
                    Detected {new Date(activePrinterAlertCard.detectedAt).toLocaleString()}
                  </p>
                </div>

                <DialogFooter className="border-t border-slate-300 bg-slate-100 px-4 py-3 sm:flex-row">
                  <Button
                    variant="outline"
                    className="border-slate-400 bg-white text-slate-800 hover:bg-slate-200"
                    onClick={() => dismissPrinterAlertCard(activePrinterAlertCard.id)}
                  >
                    Close
                  </Button>
                  <Button
                    className="bg-red-700 text-white hover:bg-red-800"
                    onClick={() => {
                      dismissPrinterAlertCard(activePrinterAlertCard.id);
                      navigate('/printer-alerts');
                    }}
                  >
                    View alert history
                  </Button>
                </DialogFooter>
              </>
            )}
          </DialogContent>
        </Dialog>
      </div>
    </div>
  );
};

export default ShopkeeperLayout;
