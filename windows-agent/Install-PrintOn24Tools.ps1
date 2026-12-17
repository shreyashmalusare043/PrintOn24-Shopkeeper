$ErrorActionPreference = 'Stop'

$agentExecutable = Join-Path $PSScriptRoot 'PrinterAlertAgent\PrinterAlertAgent.exe'
$agentInstaller = Join-Path $PSScriptRoot 'PrinterAlertAgent\Install-AutoStart.ps1'

foreach ($requiredPath in @($agentExecutable, $agentInstaller)) {
  if (-not (Test-Path -LiteralPath $requiredPath -PathType Leaf)) {
    throw "Required PrintOn24 setup file was not found: $requiredPath"
  }
}

& $agentInstaller -ExecutablePath $agentExecutable
if ($LASTEXITCODE -and $LASTEXITCODE -ne 0) {
  throw "Printer alert agent setup exited with code $LASTEXITCODE."
}
