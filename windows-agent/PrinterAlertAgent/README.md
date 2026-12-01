# PrintOn24 Printer Alert Agent

The Windows tray agent polls the Windows print queues every second and reports status flags exposed by the installed print provider. New and resolved status transitions are shown as Windows notifications and appended to:

`%LOCALAPPDATA%\PrintOn24\PrinterAlertAgent\alerts.jsonl`

The initial version checks Windows-reported offline, paper jam/out, toner low/empty, open door, user intervention, output-bin full, paper problem, unavailable/server-unknown, memory, queue-paused, manual-feed, and page-punt statuses.

The agent exposes a local HTTP API on `127.0.0.1:48765`. The shopkeeper panel shows active alerts in a dismissible card and keeps active/recent alerts on the Printer Alerts page. In APM Services, operators can set the configured printer online/offline; only online printers appear in APM setup, and Self Service is unavailable while its printer is offline. A blocking alert takes only the matching APM-configured printer offline; it stays offline until manually enabled after the alert clears.

PrintOn24 jobs use order-scoped Windows spooler names. When a matching driver alert is detected during APM or Software Service printing, the website asks the agent to cancel only the PrintOn24 job(s) for that order and printer, confirms whether Windows removed them, then returns canceled pages to the website queue. QZ Tray does not confirm that paper physically exited the printer; if Windows already removed a job from its queue before cancellation, verify the page before retrying. Browser access is limited to the PrintOn24 site and local Vite development origins; data is not uploaded to the cloud. The website and agent must be running on the same PC.

If the website reports `Failed to fetch`, start the tray agent on the same PC and open `http://127.0.0.1:48765/health`; it should return `connected: true` and agent version `0.3.1`. The local API allows HTTPS origins on the `printon24.in` domain, plus the listed local development origins.

## Run locally

From this directory:

```powershell
dotnet run
```

Use the tray icon to show active alerts or open the local alert log.

## Publish a portable Windows package

```powershell
dotnet publish -c Release -r win-x64 --self-contained true -p:PublishSingleFile=true -p:EnableCompressionInSingleFile=true -p:DebugType=None -p:DebugSymbols=false -o ..\publish
```

Distribute the complete publish folder as a ZIP; the executable and the bundled Windows desktop runtime dependencies must stay together. Extract the ZIP and run `PrintOn24.PrinterAlertAgent.exe`. The portable package is currently unsigned. Code signing and a conventional installer can be added after the certificate is installed and verified on the build PC.

## Limits

The agent can only report statuses that Windows and the installed print provider expose through `PrintQueueStatus`. Many printer drivers do not publish ink, jam, or other hardware alerts to Windows, so this cannot guarantee every vendor popup.