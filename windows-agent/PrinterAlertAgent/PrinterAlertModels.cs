namespace PrintOn24.PrinterAlertAgent;

public sealed record PrinterAlert(
    string PrinterName,
    string Code,
    string Message,
    string Severity,
    DateTimeOffset DetectedAt);

public sealed record PrinterAlertEvent(
    string PrinterName,
    string Code,
    string Message,
    string Severity,
    DateTimeOffset DetectedAt,
    string Transition,
    DateTimeOffset OccurredAt);

public sealed class PrinterMonitorUpdateEventArgs(
    IReadOnlyList<PrinterAlert> activeAlerts,
    IReadOnlyList<PrinterAlert> newAlerts,
    IReadOnlyList<string> errors) : EventArgs
{
    public IReadOnlyList<PrinterAlert> ActiveAlerts { get; } = activeAlerts;
    public IReadOnlyList<PrinterAlert> NewAlerts { get; } = newAlerts;
    public IReadOnlyList<string> Errors { get; } = errors;
}
