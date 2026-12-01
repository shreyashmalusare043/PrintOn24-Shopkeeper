namespace PrintOn24.PrinterAlertAgent;

public sealed record CancelPrintJobsRequest(
    string PrinterName,
    string OrderId,
    IReadOnlyList<string> JobNames);

public sealed record PrintJobCancellation(
    string JobName,
    int? JobIdentifier,
    bool Found,
    bool CancelRequested,
    bool RemovedFromQueue,
    string? Error);

public sealed record CancelPrintJobsResponse(
    string PrinterName,
    string OrderId,
    IReadOnlyList<PrintJobCancellation> Jobs);
