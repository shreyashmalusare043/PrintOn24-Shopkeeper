using System.IO;
using System.Text.Json;

namespace PrintOn24.PrinterAlertAgent;

public sealed class AlertTransitionJournal
{
    private readonly object sync = new();
    private readonly string filePath;
    private readonly JsonSerializerOptions jsonOptions = new(JsonSerializerDefaults.Web);

    public AlertTransitionJournal()
    {
        var directory = Path.Combine(
            Environment.GetFolderPath(Environment.SpecialFolder.LocalApplicationData),
            "PrintOn24",
            "PrinterAlertAgent");
        Directory.CreateDirectory(directory);
        filePath = Path.Combine(directory, "alerts.jsonl");
    }

    public string FilePath => filePath;

    public void Append(PrinterAlert alert, string transition, DateTimeOffset occurredAt)
    {
        var entry = new PrinterAlertEvent(
            alert.PrinterName,
            alert.Code,
            alert.Message,
            alert.Severity,
            alert.DetectedAt,
            transition,
            occurredAt);
        var serialized = JsonSerializer.Serialize(entry, jsonOptions);

        lock (sync)
        {
            File.AppendAllText(filePath, serialized + Environment.NewLine);
        }
    }

    public IReadOnlyList<PrinterAlertEvent> ReadRecent(int limit)
    {
        if (limit <= 0 || !File.Exists(filePath))
        {
            return [];
        }

        var recent = new Queue<PrinterAlertEvent>(limit);
        lock (sync)
        {
            foreach (var line in File.ReadLines(filePath))
            {
                var entry = JsonSerializer.Deserialize<PrinterAlertEvent>(line, jsonOptions);
                if (entry is null)
                {
                    continue;
                }

                if (recent.Count == limit)
                {
                    recent.Dequeue();
                }
                recent.Enqueue(entry);
            }
        }

        return recent.ToArray();
    }
}
