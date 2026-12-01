using System.Printing;
using System.Text.RegularExpressions;

namespace PrintOn24.PrinterAlertAgent;

public sealed class WindowsPrinterMonitor(AlertTransitionJournal journal) : IDisposable
{
    private static readonly TimeSpan QueueCancelConfirmationTimeout = TimeSpan.FromSeconds(2);
    private sealed record AlertMapping(PrintQueueStatus Flag, string Code, string Message, string Severity);

    private sealed record PrinterScanResult(
        Dictionary<string, List<AlertMapping>> AlertsByPrinter,
        HashSet<string> FailedPrinters,
        List<string> Errors);

    private static readonly AlertMapping[] AlertMappings =
    [
        new(PrintQueueStatus.Offline, "offline", "Printer is offline.", "error"),
        new(PrintQueueStatus.PaperJam, "paper_jam", "Paper jam reported by Windows.", "error"),
        new(PrintQueueStatus.PaperOut, "paper_out", "Printer is out of paper.", "warning"),
        new(PrintQueueStatus.NoToner, "toner_empty", "Printer reports no toner.", "error"),
        new(PrintQueueStatus.TonerLow, "toner_low", "Printer reports low toner.", "warning"),
        new(PrintQueueStatus.DoorOpen, "door_open", "Printer cover or door is open.", "warning"),
        new(PrintQueueStatus.UserIntervention, "user_intervention", "Printer requires user intervention.", "warning"),
        new(PrintQueueStatus.OutputBinFull, "output_bin_full", "Printer output bin is full.", "warning"),
        new(PrintQueueStatus.PaperProblem, "paper_problem", "Printer reports a paper problem.", "warning"),
        new(PrintQueueStatus.NotAvailable, "not_available", "Printer is not available.", "error"),
        new(PrintQueueStatus.ServerUnknown, "server_unknown", "Print server status is unknown.", "warning"),
        new(PrintQueueStatus.OutOfMemory, "out_of_memory", "Printer reports insufficient memory.", "error"),
        new(PrintQueueStatus.Error, "printer_error", "Windows reports a printer error.", "error"),
        new(PrintQueueStatus.Paused, "queue_paused", "Printer queue is paused.", "info"),
        new(PrintQueueStatus.ManualFeed, "manual_feed", "Printer is waiting for manual paper feed.", "info"),
        new(PrintQueueStatus.PagePunt, "page_punt", "Printer could not print a page.", "warning"),
    ];

    private readonly SemaphoreSlim scanLock = new(1, 1);
    private readonly Dictionary<string, PrinterAlert> activeAlerts = new(StringComparer.OrdinalIgnoreCase);
    private System.Threading.Timer? timer;
    private volatile bool disposed;

    public event EventHandler<PrinterMonitorUpdateEventArgs>? Updated;

    public IReadOnlyList<PrinterAlert> ActiveAlerts
    {
        get
        {
            lock (activeAlerts)
            {
                return activeAlerts.Values
                    .OrderBy(alert => alert.PrinterName)
                    .ThenBy(alert => alert.Code)
                    .ToArray();
            }
        }
    }

    public CancelPrintJobsResponse CancelPrintJobs(CancelPrintJobsRequest request)
    {
        if (string.IsNullOrWhiteSpace(request.PrinterName))
        {
            throw new ArgumentException("A printer name is required.", nameof(request));
        }

        if (string.IsNullOrWhiteSpace(request.OrderId))
        {
            throw new ArgumentException("An order ID is required.", nameof(request));
        }

        if (request.JobNames is null)
        {
            throw new ArgumentException("Job names must be provided as a list.", nameof(request));
        }

        var prefix = $"PrintOn24_{SanitizeJobNamePart(request.OrderId)}_";
        var legacyJobName = $"printOn24_{SanitizeJobNamePart(request.OrderId)}";
        using var server = new PrintServer();
        using var queue = server.GetPrintQueue(request.PrinterName);
        queue.Refresh();
        var jobNames = request.JobNames.Count == 0
            ? queue.GetPrintJobInfoCollection()
                .Cast<PrintSystemJobInfo>()
                .Select(job => job.JobName)
                .Where(jobName =>
                    string.Equals(jobName, legacyJobName, StringComparison.OrdinalIgnoreCase) ||
                    jobName.StartsWith(prefix, StringComparison.OrdinalIgnoreCase))
                .Distinct(StringComparer.OrdinalIgnoreCase)
                .ToArray()
            : request.JobNames;
        var results = new List<PrintJobCancellation>(jobNames.Count);

        foreach (var jobName in jobNames.Distinct(StringComparer.OrdinalIgnoreCase))
        {
            if (string.IsNullOrWhiteSpace(jobName) ||
                (!jobName.StartsWith(prefix, StringComparison.OrdinalIgnoreCase) &&
                 !string.Equals(jobName, legacyJobName, StringComparison.OrdinalIgnoreCase)))
            {
                results.Add(new PrintJobCancellation(
                    jobName ?? string.Empty,
                    null,
                    false,
                    false,
                    false,
                    "Job name does not belong to this PrintOn24 order."));
                continue;
            }

            try
            {
                queue.Refresh();
                var matchingJob = queue
                    .GetPrintJobInfoCollection()
                    .Cast<PrintSystemJobInfo>()
                    .FirstOrDefault(job =>
                        string.Equals(job.JobName, jobName, StringComparison.OrdinalIgnoreCase));

                if (matchingJob is null)
                {
                    results.Add(new PrintJobCancellation(jobName, null, false, false, false, null));
                    continue;
                }

                var jobIdentifier = matchingJob.JobIdentifier;
                matchingJob.Cancel();

                var removed = WaitForJobRemoval(queue, jobIdentifier);
                results.Add(new PrintJobCancellation(
                    jobName,
                    jobIdentifier,
                    true,
                    true,
                    removed,
                    removed ? null : "Windows accepted the cancel request but still reports the job in its queue."));
            }
            catch (Exception error)
            {
                results.Add(new PrintJobCancellation(
                    jobName,
                    null,
                    true,
                    false,
                    false,
                    error.Message));
            }
        }

        return new CancelPrintJobsResponse(request.PrinterName, request.OrderId, results);
    }

    private static bool WaitForJobRemoval(PrintQueue queue, int jobIdentifier)
    {
        var deadline = DateTime.UtcNow + QueueCancelConfirmationTimeout;
        do
        {
            queue.Refresh();
            var stillPresent = queue
                .GetPrintJobInfoCollection()
                .Cast<PrintSystemJobInfo>()
                .Any(job => job.JobIdentifier == jobIdentifier);
            if (!stillPresent) return true;
            Thread.Sleep(100);
        } while (DateTime.UtcNow < deadline);

        return false;
    }

    private static string SanitizeJobNamePart(string value) =>
        Regex.Replace(value.Trim(), @"[^a-zA-Z0-9-]", "-");

    public void Start(TimeSpan? interval = null)
    {
        ObjectDisposedException.ThrowIf(disposed, this);
        timer ??= new System.Threading.Timer(
            OnTimer,
            null,
            TimeSpan.Zero,
            interval ?? TimeSpan.FromSeconds(1));
    }

    private void OnTimer(object? state)
    {
        _ = PollAsync();
    }

    private async Task PollAsync()
    {
        if (disposed || !await scanLock.WaitAsync(0))
        {
            return;
        }

        try
        {
            var scan = await Task.Run(ReadPrinterStatuses);
            var newAlerts = new List<PrinterAlert>();
            var errors = scan.Errors;
            var observedAlerts = new Dictionary<string, PrinterAlert>(StringComparer.OrdinalIgnoreCase);
            var now = DateTimeOffset.UtcNow;
            PrinterAlert[] activeSnapshot;

            lock (activeAlerts)
            {
                foreach (var (printerName, mappings) in scan.AlertsByPrinter)
                {
                    foreach (var mapping in mappings)
                    {
                        var key = GetAlertKey(printerName, mapping.Code);
                        var detectedAt = activeAlerts.TryGetValue(key, out var previous)
                            ? previous.DetectedAt
                            : now;
                        var alert = new PrinterAlert(
                            printerName,
                            mapping.Code,
                            mapping.Message,
                            mapping.Severity,
                            detectedAt);
                        observedAlerts[key] = alert;

                        if (previous is null)
                        {
                            newAlerts.Add(alert);
                            AppendTransition(alert, "active", now, errors);
                        }
                    }
                }

                foreach (var (key, previous) in activeAlerts)
                {
                    if (observedAlerts.ContainsKey(key) || scan.FailedPrinters.Contains(previous.PrinterName))
                    {
                        continue;
                    }

                    AppendTransition(previous, "resolved", now, errors);
                }

                foreach (var (key, alert) in activeAlerts)
                {
                    if (scan.FailedPrinters.Contains(alert.PrinterName) && !observedAlerts.ContainsKey(key))
                    {
                        observedAlerts[key] = alert;
                    }
                }

                activeAlerts.Clear();
                foreach (var pair in observedAlerts)
                {
                    activeAlerts[pair.Key] = pair.Value;
                }

                activeSnapshot = activeAlerts.Values
                    .OrderBy(alert => alert.PrinterName)
                    .ThenBy(alert => alert.Code)
                    .ToArray();
            }

            Updated?.Invoke(
                this,
                new PrinterMonitorUpdateEventArgs(activeSnapshot, newAlerts, errors.ToArray()));
        }
        catch (Exception error)
        {
            Updated?.Invoke(
                this,
                new PrinterMonitorUpdateEventArgs(
                    ActiveAlerts,
                    [],
                    [$"Could not read Windows printer status: {error.Message}"]));
        }
        finally
        {
            scanLock.Release();
        }
    }

    private PrinterScanResult ReadPrinterStatuses()
    {
        var alertsByPrinter = new Dictionary<string, List<AlertMapping>>(StringComparer.OrdinalIgnoreCase);
        var failedPrinters = new HashSet<string>(StringComparer.OrdinalIgnoreCase);
        var errors = new List<string>();

        using var server = new PrintServer();
        foreach (PrintQueue queue in server.GetPrintQueues())
        {
            using (queue)
            {
                var name = queue.Name;
                try
                {
                    queue.Refresh();
                    var status = queue.QueueStatus;
                    var printerAlerts = AlertMappings
                        .Where(mapping => (status & mapping.Flag) == mapping.Flag)
                        .ToList();
                    alertsByPrinter[name] = printerAlerts;
                }
                catch (Exception error)
                {
                    failedPrinters.Add(name);
                    errors.Add($"Could not read status for '{name}': {error.Message}");
                }
            }
        }

        return new PrinterScanResult(alertsByPrinter, failedPrinters, errors);
    }

    private void AppendTransition(
        PrinterAlert alert,
        string transition,
        DateTimeOffset occurredAt,
        ICollection<string> errors)
    {
        try
        {
            journal.Append(alert, transition, occurredAt);
        }
        catch (Exception error)
        {
            errors.Add($"Could not write the alert log: {error.Message}");
        }
    }

    private static string GetAlertKey(string printerName, string code) => $"{printerName}\0{code}";

    public void Dispose()
    {
        if (disposed)
        {
            return;
        }

        disposed = true;
        timer?.Dispose();
    }
}