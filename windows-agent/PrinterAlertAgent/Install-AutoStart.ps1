param(
  [Parameter(Mandatory = $true)]
  [string]$ExecutablePath
)

$ErrorActionPreference = 'Stop'

$resolvedExecutable = Resolve-Path -LiteralPath $ExecutablePath -ErrorAction Stop
if (-not (Test-Path -LiteralPath $resolvedExecutable.Path -PathType Leaf)) {
  throw "Printer Alert Agent executable was not found: $ExecutablePath"
}

Start-Process `
  -FilePath $resolvedExecutable.Path `
  -WorkingDirectory (Split-Path -Parent $resolvedExecutable.Path)
