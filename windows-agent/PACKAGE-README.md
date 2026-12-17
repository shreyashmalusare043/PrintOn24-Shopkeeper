# PrintOn24 Kiosk and Printer Alert Agent

The kiosk ZIP contains only the self-contained `PrinterAlertAgent.exe`. When opened, it starts the local printer alert service and launches the APM sign-in/display in Microsoft Edge kiosk mode.

## Setup

1. Extract the ZIP.
2. Double-click `PrinterAlertAgent.exe` once. It installs itself under `%LOCALAPPDATA%\PrintOn24\PrinterAlertAgent` and enables startup for the current Windows user.
3. Sign in to the partner account if prompted; the configured APM display opens automatically.

On subsequent Windows sign-ins, the printer agent and APM display start automatically. The kiosk display is loaded from `partner.printon24.in`; website code and image assets are not included in this ZIP. The Edge profile remembers the sign-in for this Windows account. Keep the workstation account protected.


## Kiosk controls

- Edge opens in fullscreen kiosk mode without minimize, maximize, or close controls.
- With the kiosk Edge window active, press **Win+E** to close that kiosk window. It will not open File Explorer in that case.
- If another app is active, Win+E works normally.
- **Win+L** keeps its standard Windows behavior and locks the workstation; unlock Windows to return to the kiosk.
- Use the PrintOn24 printer icon in the system tray and choose **Open APM display** to reopen the kiosk after closing it.

## Printer Alert Agent

- Checks Windows printer queue alerts and offers a local API at `http://127.0.0.1:48765`.
- The website and alert agent must run on the same workstation.
- The agent runs while the kiosk app is open and displays alerts through a system tray icon.
- Local alert history is kept at `%LOCALAPPDATA%\PrintOn24\PrinterAlertAgent\alerts.jsonl`.

## Website assets

The APM background and logo remain in the website source and are not part of the kiosk ZIP. Deploy the website build separately to publish website changes.

The executable is unsigned and intended for the shop's trusted Windows workstation. Keep it in a trusted folder.
