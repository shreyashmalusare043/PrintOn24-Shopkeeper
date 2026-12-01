import { AlertTriangle, Bell, Check, Clock3, RefreshCw } from 'lucide-react';
import React, { useCallback, useEffect, useState } from 'react';
import { Badge } from '@/components/ui/badge';
import { Button } from '@/components/ui/button';
import { Card, CardContent, CardDescription, CardHeader, CardTitle } from '@/components/ui/card';
import {
  fetchLocalPrinterAlertSnapshot,
  type LocalPrinterAlert,
  type LocalPrinterAlertSnapshot,
} from '@/services/localPrinterAlerts';

const acknowledgementKey = (machineName: string, alert: LocalPrinterAlert) =>
  `printer-alert-ack:${machineName}|${alert.printerName}|${alert.code}|${alert.detectedAt}`;

const formatDate = (value: string) => {
  const date = new Date(value);
  return Number.isNaN(date.getTime()) ? 'Unknown time' : date.toLocaleString();
};

const PrinterAlertsPage: React.FC = () => {
  const [snapshot, setSnapshot] = useState<LocalPrinterAlertSnapshot | null>(null);
  const [agentError, setAgentError] = useState<string | null>(null);
  const [acknowledgedAlerts, setAcknowledgedAlerts] = useState<Set<string>>(new Set());

  const refreshAlerts = useCallback(async () => {
    try {
      const currentSnapshot = await fetchLocalPrinterAlertSnapshot();
      setSnapshot(currentSnapshot);
      setAgentError(null);
    } catch (error) {
      setAgentError(error instanceof Error ? error.message : 'Could not connect to the local printer alert agent.');
    }
  }, []);

  useEffect(() => {
    void refreshAlerts();
    const interval = window.setInterval(() => void refreshAlerts(), 5000);
    window.addEventListener('focus', refreshAlerts);
    return () => {
      window.clearInterval(interval);
      window.removeEventListener('focus', refreshAlerts);
    };
  }, [refreshAlerts]);

  const acknowledgeAlert = (alert: LocalPrinterAlert) => {
    if (!snapshot) return;
    const key = acknowledgementKey(snapshot.machineName, alert);
    sessionStorage.setItem(key, 'true');
    setAcknowledgedAlerts((previous) => new Set(previous).add(key));
  };

  return (
    <div className="space-y-5">
      <div className="flex flex-col gap-3 sm:flex-row sm:items-end sm:justify-between">
        <div>
          <h1 className="text-xl font-heading font-bold uppercase tracking-tight text-foreground md:text-2xl">
            Printer Alerts
          </h1>
          <p className="mt-1 text-sm text-muted-foreground">
            Current and recent Windows printer-driver alerts on this PC.
          </p>
        </div>
        <Button variant="outline" size="sm" onClick={() => void refreshAlerts()}>
          <RefreshCw className="mr-2 h-4 w-4" />
          Refresh
        </Button>
      </div>

      <Card>
        <CardHeader className="pb-3">
          <div className="flex flex-wrap items-center justify-between gap-2">
            <div>
              <CardTitle className="flex items-center gap-2 text-sm font-bold">
                <Bell className="h-4 w-4 text-primary" />
                Windows Driver Alerts
              </CardTitle>
              <CardDescription className="mt-1">
                {snapshot
                  ? `Live alerts from ${snapshot.machineName} · Agent ${snapshot.agentVersion}`
                  : 'Checking the Windows printer alert agent...'}
              </CardDescription>
            </div>
            <Badge variant={agentError ? 'destructive' : snapshot ? 'default' : 'secondary'}>
              {agentError ? 'Not connected' : snapshot ? 'Connected' : 'Connecting'}
            </Badge>
          </div>
        </CardHeader>
        <CardContent className="space-y-5">
          {agentError && (
            <p className="rounded-lg border border-amber-500/30 bg-amber-500/5 p-3 text-sm text-muted-foreground">
              {agentError} Start the Printer Alert Agent on the PC connected to the printer.
            </p>
          )}

          <section className="space-y-2">
            <h2 className="text-xs font-semibold uppercase tracking-wide text-muted-foreground">
              Active alerts ({snapshot?.activeAlerts.length ?? 0})
            </h2>
            {snapshot?.activeAlerts.length ? (
              snapshot.activeAlerts.map((alert) => {
                const key = acknowledgementKey(snapshot.machineName, alert);
                const acknowledged =
                  acknowledgedAlerts.has(key) || sessionStorage.getItem(key) === 'true';
                return (
                  <div
                    key={`${alert.printerName}-${alert.code}`}
                    className="flex flex-col gap-3 rounded-xl border border-destructive/30 bg-destructive/5 p-4 sm:flex-row sm:items-center sm:justify-between"
                  >
                    <div className="flex gap-3">
                      <AlertTriangle className="mt-0.5 h-5 w-5 shrink-0 text-destructive" />
                      <div>
                        <p className="font-semibold text-foreground">{alert.printerName}</p>
                        <p className="mt-1 text-sm text-muted-foreground">{alert.message}</p>
                        <p className="mt-1 text-xs text-muted-foreground">
                          Active since {formatDate(alert.detectedAt)}
                        </p>
                      </div>
                    </div>
                    {acknowledged ? (
                      <Badge variant="secondary" className="w-fit">
                        <Check className="mr-1 h-3 w-3" />
                        Acknowledged
                      </Badge>
                    ) : (
                      <Button size="sm" variant="outline" onClick={() => acknowledgeAlert(alert)}>
                        Acknowledge
                      </Button>
                    )}
                  </div>
                );
              })
            ) : (
              <p className="rounded-lg border border-border bg-muted/30 p-4 text-sm text-muted-foreground">
                {snapshot ? 'No active printer alerts.' : 'Waiting for the local agent...'}
              </p>
            )}
          </section>

          <section className="space-y-2">
            <h2 className="flex items-center gap-2 text-xs font-semibold uppercase tracking-wide text-muted-foreground">
              <Clock3 className="h-3.5 w-3.5" />
              Recent history
            </h2>
            {snapshot?.recentEvents.length ? (
              <div className="max-h-[28rem] overflow-auto rounded-lg border border-border">
                <table className="w-full min-w-[680px] border-collapse text-left text-sm">
                  <thead className="sticky top-0 z-10 bg-muted/90 text-xs uppercase tracking-wide text-muted-foreground">
                    <tr>
                      <th scope="col" className="px-4 py-3 font-semibold">Printer</th>
                      <th scope="col" className="px-4 py-3 font-semibold">Reason</th>
                      <th scope="col" className="px-4 py-3 font-semibold">Date &amp; Time</th>
                      <th scope="col" className="px-4 py-3 font-semibold">Status</th>
                    </tr>
                  </thead>
                  <tbody className="divide-y divide-border">
                    {snapshot.recentEvents.map((event, index) => (
                      <tr
                        key={`${event.printerName}-${event.code}-${event.occurredAt}-${index}`}
                        className="bg-card transition-colors hover:bg-muted/40"
                      >
                        <td className="whitespace-nowrap px-4 py-3 font-medium text-foreground">
                          {event.printerName}
                        </td>
                        <td className="px-4 py-3 text-muted-foreground">{event.message}</td>
                        <td className="whitespace-nowrap px-4 py-3 text-muted-foreground">
                          {formatDate(event.occurredAt)}
                        </td>
                        <td className="px-4 py-3">
                          <Badge variant={event.transition === 'active' ? 'destructive' : 'secondary'}>
                            {event.transition === 'active' ? 'Active' : 'Resolved'}
                          </Badge>
                        </td>
                      </tr>
                    ))}
                  </tbody>
                </table>
              </div>
            ) : (
              <p className="rounded-lg border border-border bg-muted/30 p-4 text-sm text-muted-foreground">
                {snapshot ? 'No recent printer alerts recorded on this PC.' : 'History will appear when the agent connects.'}
              </p>
            )}
          </section>
        </CardContent>
      </Card>
    </div>
  );
};

export default PrinterAlertsPage;
