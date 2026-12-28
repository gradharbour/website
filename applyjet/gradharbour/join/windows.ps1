# Adds this computer to GradHarbour's team. The line that started this is good once.
& {
  $ErrorActionPreference = 'Stop'
  $ProgressPreference = 'SilentlyContinue'
  [Net.ServicePointManager]::SecurityProtocol = [Net.SecurityProtocolType]::Tls12
  $url = '{{URL}}'; $ticket = '{{TICKET}}'
  $dir = if ($env:GRADHARBOUR_HOME) { $env:GRADHARBOUR_HOME } else { Join-Path $env:LOCALAPPDATA 'GradHarbour' }
  function Refresh { $env:Path = [Environment]::GetEnvironmentVariable('Path', 'Machine') + ';' + [Environment]::GetEnvironmentVariable('Path', 'User') + ';' + (Join-Path $env:USERPROFILE '.local\bin') }
  function FindPython {
    # The path comes back in UTF-8: a person's folder can have letters that the old code page of this window spoils.
    try { [Console]::OutputEncoding = New-Object Text.UTF8Encoding $false } catch { }
    $ErrorActionPreference = 'Continue' # here only: "no Python found" from the launcher is an answer, not the end
    foreach ($try in @(@('py', '-3'), @('python'), @('python3'))) {
      $cmd = Get-Command $try[0] -ErrorAction SilentlyContinue
      if (-not $cmd -or $cmd.Source -like '*\WindowsApps\python*') { continue }
      $more = @($try | Select-Object -Skip 1)
      $path = & $try[0] @more -X utf8 -c 'import sys; print(sys.executable if sys.version_info >= (3, 10) else str())' 2>$null
      if ($LASTEXITCODE -eq 0 -and $path) { return $path.Trim() }
    }
  }
  # Which step is finished, or what stops it, for the window in Operations. Nothing here waits for it or ends because of it.
  function Tell($step, $stuck) {
    $body = [Text.Encoding]::UTF8.GetBytes((@{ step = $step; stuck = $stuck } | ConvertTo-Json -Compress))
    try { Invoke-RestMethod -Method Post -Uri "$url/api/agent/join/$ticket/step" -ContentType 'application/json' -Body $body -TimeoutSec 10 | Out-Null } catch { }
  }
  function Get-Program($id, $name, $site) {
    if (-not (Get-Command winget -ErrorAction SilentlyContinue)) { throw "$name is missing. Install it from $site, then paste a new line." }
    Write-Host "$name is missing. Installing it now. Windows may ask you once."
    winget install --id $id -e --silent --accept-source-agreements --accept-package-agreements | Out-Null
    Refresh
  }
  $at = 'python'
  try {
    Write-Host 'This adds your computer to GradHarbour. While it is on, it finds roles and writes CVs by itself.'
    Write-Host 'It needs Python, LibreOffice and Claude. What is missing is installed now.'
    $python = FindPython
    if (-not $python) { Get-Program 'Python.Python.3.12' 'Python' 'python.org'; $python = FindPython }
    if (-not $python) { throw 'Python was installed, but this window does not see it yet. Close it, open PowerShell again and paste a new line.' }
    Tell $at; $at = 'office'
    $office = @("$env:ProgramFiles\LibreOffice\program\soffice.exe", "${env:ProgramFiles(x86)}\LibreOffice\program\soffice.exe")
    if (-not ($office | Where-Object { Test-Path $_ })) { Get-Program 'TheDocumentFoundation.LibreOffice' 'LibreOffice' 'libreoffice.org' }
    if (-not ($office | Where-Object { Test-Path $_ })) { throw 'LibreOffice was not installed. Install it from libreoffice.org, then paste a new line.' }
    Refresh
    Tell $at; $at = 'claude'
    if (-not (Get-Command claude -ErrorAction SilentlyContinue)) {
      Write-Host 'Claude is missing. Installing it now from claude.ai.'
      Invoke-RestMethod 'https://claude.ai/install.ps1' | Invoke-Expression
      Refresh
      if (-not (Get-Command claude -ErrorAction SilentlyContinue)) { throw 'Claude was not installed. Install it from claude.ai, then paste a new line.' }
    }
    Tell $at; $at = 'program'
    New-Item -ItemType Directory -Force $dir | Out-Null
    $zip = Join-Path $dir 'app.zip'; $first = Join-Path $dir 'first'
    Invoke-WebRequest -UseBasicParsing "$url/api/agent/join/$ticket/app" -OutFile $zip
    if (Test-Path $first) { Remove-Item -Recurse -Force $first }
    Expand-Archive $zip $first
    $env:GRADHARBOUR_TICKET = $ticket
    & $python -X utf8 (Join-Path $first 'gradharbour\pc.py') setup --url $url --zip $zip
  } catch {
    Tell $at "$($_.Exception.Message)"
    Write-Host "This computer was not added: $($_.Exception.Message)" -ForegroundColor Red
  } finally {
    $env:GRADHARBOUR_TICKET = $null
  }
}
