using System.Diagnostics;
using System.Drawing;
using System.IO;
using System.Net;
using System.Net.Sockets;
using Microsoft.Win32;
using System.Windows.Forms;

namespace PrintOn24.PrinterAlertAgent;

internal static class Program
{
    [STAThread]
    private static void Main()
    {
        ApplicationConfiguration.Initialize();

        try
        {
            if (InstallForCurrentUser())
            {
                return;
            }
        }
        catch (Exception error)
        {
            MessageBox.Show(
                $"PrintOn24 could not configure automatic startup: {error.Message}",
                "PrintOn24 Kiosk",
                MessageBoxButtons.OK,
                MessageBoxIcon.Error);
            Environment.ExitCode = 1;
            return;
        }

        using var instanceMutex = new Mutex(
            initiallyOwned: true,
            name: @"Local\PrintOn24.PrinterAlertAgent",
            createdNew: out var isFirstInstance);
        if (!isFirstInstance)
        {
            return;
        }

        var journal = new AlertTransitionJournal();
        var monitor = new WindowsPrinterMonitor(journal);
        var api = new LocalPrinterAlertApi(monitor, journal);
        ApmKioskLauncher? kiosk = null;

        try
        {
            kiosk = new ApmKioskLauncher();
            if (!IsAlertPortAvailable())
            {
                Application.Run(
                    new KioskOnlyTrayContext(
                        kiosk,
                        "Printer alert port is busy. The kiosk is open; check the alert agent if printer alerts are unavailable."));
                return;
            }

            api.StartAsync().GetAwaiter().GetResult();
            monitor.Start();
            Application.Run(new PrinterAlertTrayContext(monitor, journal, kiosk));
        }
        catch (Exception error)
        {
            MessageBox.Show(
                $"Printer Alert Agent could not start: {error.Message}",
                "PrintOn24 Printer Alert Agent",
                MessageBoxButtons.OK,
                MessageBoxIcon.Error);
            Environment.ExitCode = 1;
        }
        finally
        {
            kiosk?.Dispose();
            monitor.Dispose();
            api.DisposeAsync().AsTask().GetAwaiter().GetResult();
        }
    }

    private static bool InstallForCurrentUser()
    {
        var currentExecutable = Environment.ProcessPath
            ?? throw new InvalidOperationException("Could not determine the kiosk application path.");
        var installDirectory = Path.Combine(
            Environment.GetFolderPath(Environment.SpecialFolder.LocalApplicationData),
            "PrintOn24",
            "PrinterAlertAgent");
        var installedExecutable = Path.Combine(installDirectory, "PrinterAlertAgent.exe");

        if (!string.Equals(
                Path.GetFullPath(currentExecutable),
                Path.GetFullPath(installedExecutable),
                StringComparison.OrdinalIgnoreCase))
        {
            Directory.CreateDirectory(installDirectory);
            File.Copy(currentExecutable, installedExecutable, overwrite: true);
        }

        using (var startupKey = Registry.CurrentUser.CreateSubKey(
                   @"Software\Microsoft\Windows\CurrentVersion\Run",
                   writable: true))
        {
            if (startupKey is null)
            {
                throw new InvalidOperationException("Could not access the current user's startup settings.");
            }

            startupKey.SetValue(
                "PrintOn24 Printer Alert Agent",
                $"\"{installedExecutable}\"",
                RegistryValueKind.String);
        }

        if (string.Equals(
                Path.GetFullPath(currentExecutable),
                Path.GetFullPath(installedExecutable),
                StringComparison.OrdinalIgnoreCase))
        {
            return false;
        }

        using var installedProcess = Process.Start(new ProcessStartInfo
        {
            FileName = installedExecutable,
            UseShellExecute = false,
        });
        if (installedProcess is null)
        {
            throw new InvalidOperationException("Could not start the installed kiosk application.");
        }

        return true;
    }

    private static bool IsAlertPortAvailable()
    {
        using var listener = new TcpListener(IPAddress.Loopback, LocalPrinterAlertApi.Port);
        try
        {
            listener.Start();
            return true;
        }
        catch (SocketException error) when (error.SocketErrorCode == SocketError.AddressAlreadyInUse)
        {
            return false;
        }
        finally
        {
            listener.Stop();
        }
    }
}

internal sealed class KioskOnlyTrayContext : ApplicationContext
{
    private readonly ApmKioskLauncher kiosk;
    private readonly ContextMenuStrip menu;
    private readonly NotifyIcon trayIcon;

    public KioskOnlyTrayContext(ApmKioskLauncher kiosk, string warningMessage)
    {
        this.kiosk = kiosk;
        menu = new ContextMenuStrip();
        menu.Items.Add("Open APM display", null, (_, _) => kiosk.Open());
        menu.Items.Add("Exit", null, (_, _) => ExitThread());
        trayIcon = new NotifyIcon
        {
            Icon = SystemIcons.Application,
            Text = "PrintOn24 Kiosk",
            ContextMenuStrip = menu,
            BalloonTipTitle = "PrintOn24 Kiosk",
            BalloonTipText = warningMessage,
            Visible = true,
        };
        trayIcon.ShowBalloonTip(5000);
    }

    protected override void ExitThreadCore()
    {
        trayIcon.Visible = false;
        trayIcon.Dispose();
        menu.Dispose();
        base.ExitThreadCore();
    }
}

internal sealed class PrinterAlertTrayContext : ApplicationContext
{
    private readonly WindowsPrinterMonitor monitor;
    private readonly AlertTransitionJournal journal;
    private readonly ApmKioskLauncher kiosk;
    private readonly Control dispatcher;
    private readonly ContextMenuStrip menu;
    private readonly NotifyIcon trayIcon;

    public PrinterAlertTrayContext(
        WindowsPrinterMonitor monitor,
        AlertTransitionJournal journal,
        ApmKioskLauncher kiosk)
    {
        this.monitor = monitor;
        this.journal = journal;
        this.kiosk = kiosk;
        dispatcher = new Control();
        _ = dispatcher.Handle;

        menu = new ContextMenuStrip();
        menu.Items.Add("Open APM display", null, (_, _) => kiosk.Open());
        menu.Items.Add("Show active printer alerts", null, (_, _) => ShowActiveAlerts());
        menu.Items.Add("Open alert log", null, (_, _) => OpenAlertLog());
        menu.Items.Add(new ToolStripSeparator());
        menu.Items.Add("Exit", null, (_, _) => ExitThread());

        trayIcon = new NotifyIcon
        {
            Icon = SystemIcons.Application,
            Text = "PrintOn24 Printer Alert Agent",
            ContextMenuStrip = menu,
            Visible = true,
        };

        monitor.Updated += HandleMonitorUpdate;
    }

    private void HandleMonitorUpdate(object? sender, PrinterMonitorUpdateEventArgs update)
    {
        if (update.NewAlerts.Count == 0 || !dispatcher.IsHandleCreated)
        {
            return;
        }

        try
        {
            dispatcher.BeginInvoke((Action)(() =>
            {
                var alert = update.NewAlerts[0];
                var message = update.NewAlerts.Count == 1
                    ? $"{alert.PrinterName}: {alert.Message}"
                    : $"{alert.PrinterName}: {alert.Message} (+{update.NewAlerts.Count - 1} more)";
                trayIcon.BalloonTipTitle = "PrintOn24 printer alert";
                trayIcon.BalloonTipText = message;
                trayIcon.ShowBalloonTip(5000);
            }));
        }
        catch (InvalidOperationException)
        {
            // The UI thread is shutting down.
        }
    }

    private void ShowActiveAlerts()
    {
        var activeAlerts = monitor.ActiveAlerts;
        var message = activeAlerts.Count == 0
            ? "No active printer alerts."
            : string.Join(
                Environment.NewLine,
                activeAlerts.Select(alert => $"{alert.PrinterName}: {alert.Message}"));

        MessageBox.Show(
            message,
            "PrintOn24 active printer alerts",
            MessageBoxButtons.OK,
            activeAlerts.Count == 0 ? MessageBoxIcon.Information : MessageBoxIcon.Warning);
    }

    private void OpenAlertLog()
    {
        var path = journal.FilePath;
        if (!File.Exists(path))
        {
            MessageBox.Show(
                "There are no printer alert events yet.",
                "PrintOn24 printer alert log",
                MessageBoxButtons.OK,
                MessageBoxIcon.Information);
            return;
        }

        Process.Start(new ProcessStartInfo
        {
            FileName = path,
            UseShellExecute = true,
        });
    }

    protected override void ExitThreadCore()
    {
        monitor.Updated -= HandleMonitorUpdate;
        trayIcon.Visible = false;
        trayIcon.Dispose();
        menu.Dispose();
        dispatcher.Dispose();
        base.ExitThreadCore();
    }
}
