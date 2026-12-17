using System.Diagnostics;
using System.IO;
using System.Runtime.InteropServices;
using System.Windows.Forms;

namespace PrintOn24.PrinterAlertAgent;

internal sealed class ApmKioskLauncher : IDisposable
{
    private const int WhKeyboardLl = 13;
    private const int WmKeyDown = 0x0100;
    private const int WmSysKeyDown = 0x0104;
    private const uint VkE = 0x45;
    private const int VkLWin = 0x5B;
    private const int VkRWin = 0x5C;
    private const uint WmClose = 0x0010;

    private static readonly HookProc Callback = HookCallback;
    private static ApmKioskLauncher? current;
    private readonly string browserPath;
    private readonly string profilePath;
    private Process? browserProcess;
    private IntPtr keyboardHook;

    public ApmKioskLauncher()
    {
        browserPath = FindBrowserPath();
        profilePath = Path.Combine(
            Environment.GetFolderPath(Environment.SpecialFolder.LocalApplicationData),
            "PrintOn24",
            "ApmDisplayKiosk");
        Directory.CreateDirectory(profilePath);
        current = this;
        keyboardHook = SetWindowsHookEx(WhKeyboardLl, Callback, GetModuleHandle(null), 0);
        if (keyboardHook == IntPtr.Zero)
        {
            throw new InvalidOperationException("Could not register the kiosk exit hotkey.");
        }

        Open();
    }

    public void Open()
    {
        if (browserProcess is { HasExited: false })
        {
            return;
        }

        browserProcess?.Dispose();
        var startInfo = new ProcessStartInfo
        {
            FileName = browserPath,
            UseShellExecute = false,
        };
        startInfo.ArgumentList.Add("--kiosk");
        startInfo.ArgumentList.Add("https://partner.printon24.in/login?redirect=%2Fapm-services%3Fkiosk%3D1");
        startInfo.ArgumentList.Add("--edge-kiosk-type=fullscreen");
        startInfo.ArgumentList.Add("--no-first-run");
        startInfo.ArgumentList.Add("--no-default-browser-check");
        startInfo.ArgumentList.Add($"--user-data-dir={profilePath}");

        browserProcess = Process.Start(startInfo)
            ?? throw new InvalidOperationException("Microsoft Edge could not be started.");
    }

    public void Dispose()
    {
        if (keyboardHook != IntPtr.Zero)
        {
            UnhookWindowsHookEx(keyboardHook);
            keyboardHook = IntPtr.Zero;
        }

        if (browserProcess is { HasExited: false })
        {
            browserProcess.CloseMainWindow();
        }

        browserProcess?.Dispose();
        browserProcess = null;
        current = null;
    }

    private static string FindBrowserPath()
    {
        var candidates = new[]
        {
            Path.Combine(
                Environment.GetFolderPath(Environment.SpecialFolder.ProgramFiles),
                "Microsoft",
                "Edge",
                "Application",
                "msedge.exe"),
            Path.Combine(
                Environment.GetFolderPath(Environment.SpecialFolder.ProgramFilesX86),
                "Microsoft",
                "Edge",
                "Application",
                "msedge.exe"),
        };

        return candidates.FirstOrDefault(File.Exists)
            ?? throw new FileNotFoundException("Microsoft Edge was not found on this PC.");
    }

    private static IntPtr HookCallback(int code, IntPtr message, IntPtr data)
    {
        if (code >= 0 &&
            (message.ToInt64() == WmKeyDown || message.ToInt64() == WmSysKeyDown))
        {
            var key = Marshal.PtrToStructure<KeyboardData>(data);
            var windowsKeyPressed =
                (GetAsyncKeyState(VkLWin) & 0x8000) != 0 ||
                (GetAsyncKeyState(VkRWin) & 0x8000) != 0;

            if (key.VirtualKey == VkE &&
                windowsKeyPressed &&
                current?.browserProcess is { HasExited: false } process)
            {
                var window = GetForegroundWindow();
                GetWindowThreadProcessId(window, out var foregroundProcessId);
                if (foregroundProcessId == (uint)process.Id)
                {
                    PostMessage(window, WmClose, IntPtr.Zero, IntPtr.Zero);
                    return new IntPtr(1);
                }
            }
        }

        return CallNextHookEx(current?.keyboardHook ?? IntPtr.Zero, code, message, data);
    }

    [StructLayout(LayoutKind.Sequential)]
    private struct KeyboardData
    {
        public uint VirtualKey;
        public uint ScanCode;
        public uint Flags;
        public uint Time;
        public IntPtr ExtraInfo;
    }

    private delegate IntPtr HookProc(int code, IntPtr message, IntPtr data);

    [DllImport("user32.dll", SetLastError = true)]
    private static extern IntPtr SetWindowsHookEx(
        int idHook,
        HookProc callback,
        IntPtr module,
        uint threadId);

    [DllImport("user32.dll", SetLastError = true)]
    private static extern bool UnhookWindowsHookEx(IntPtr hook);

    [DllImport("user32.dll")]
    private static extern IntPtr CallNextHookEx(IntPtr hook, int code, IntPtr message, IntPtr data);

    [DllImport("user32.dll")]
    private static extern short GetAsyncKeyState(int virtualKey);

    [DllImport("user32.dll")]
    private static extern IntPtr GetForegroundWindow();

    [DllImport("user32.dll")]
    private static extern uint GetWindowThreadProcessId(IntPtr window, out uint processId);

    [DllImport("user32.dll", SetLastError = true)]
    private static extern bool PostMessage(IntPtr window, uint message, IntPtr wParam, IntPtr lParam);

    [DllImport("kernel32.dll", CharSet = CharSet.Unicode)]
    private static extern IntPtr GetModuleHandle(string? moduleName);
}
