# Windows: installs tribaton for this user. Usage: powershell -ExecutionPolicy Bypass -File install.ps1 [--only claude,codex,gemini] [--uninstall]
$py = (Get-Command python -ErrorAction SilentlyContinue).Source
if (-not $py) { $py = (Get-Command py -ErrorAction SilentlyContinue).Source }
if (-not $py) { Write-Error "Python 3.9+ is needed: https://www.python.org/downloads/"; exit 1 }
& $py "$PSScriptRoot\install.py" @args
