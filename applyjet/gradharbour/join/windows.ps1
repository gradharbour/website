# Puts the ApplyJet app on this Windows computer and adds it to GradHarbour's team. The line that started this is good once.
# It needs no administrator and asks nothing. Everything lies in one folder of yours, and "remove" takes all of it away again:
#   %LOCALAPPDATA%\GradHarbour\python   a Python for ApplyJet alone. One that you have is not touched
#   %LOCALAPPDATA%\GradHarbour\app      the program itself, from the website of GradHarbour
# LibreOffice and Claude come later, in the app, where you see each of them.
& {
  $ErrorActionPreference = 'Stop'
  $ProgressPreference = 'SilentlyContinue' # with its own bar on, PowerShell loads a file ten times slower
  $url = '{{URL}}'; $ticket = '{{TICKET}}'; $at = 'python'
  $full = "$($ExecutionContext.SessionState.LanguageMode)" -eq 'FullLanguage'
  # One release for all systems, because CPython 3.12 is what our tests run with. A newer one: github.com/astral-sh/python-build-standalone/releases, its name and its line in SHA256SUMS, here and in mac-linux.sh.
  $release = '20261215/cpython-3.12.16+20261215'
  $build = 'x86_64-pc-windows-msvc'; $sum = '51ce1061f62891598a63d3adefd55d4e6381ac82f2d2dbc7fe352511789831da' # an ARM Windows runs it too, and all our packages are made for it

  # Which step is finished, or what stops it, for the window in Operations. Nothing here waits for it or ends because of it.
  function Tell($step, $stuck) {
    $body = @{ step = $step; stuck = $stuck } | ConvertTo-Json -Compress
    if ($full) { $body = [Text.Encoding]::UTF8.GetBytes($body) }
    try { Invoke-RestMethod -Method Post -Uri "$url/api/agent/join/$ticket/step" -ContentType 'application/json' -Body $body -TimeoutSec 10 | Out-Null } catch { }
  }
  # Does this Python start, and has it what we need?
  function Works($python) {
    $ErrorActionPreference = 'Continue'
    if (-not (Test-Path $python)) { return $false }
    try { & $python -c 'import sys, ensurepip, ssl, venv; sys.exit(sys.version_info < (3, 10))' 2>$null | Out-Null; return $LASTEXITCODE -eq 0 } catch { return $false }
  }
  function Sum-Of($file) {
    $stream = [IO.File]::OpenRead($file)
    try { return [BitConverter]::ToString([Security.Cryptography.SHA256]::Create().ComputeHash($stream)).Replace('-', '').ToLower() } finally { $stream.Close() }
  }
  # A Python of our own: loaded, compared with the sum above, unpacked beside its place, and only then put there.
  function Get-Python {
    Write-Host 'Loading Python for ApplyJet, 22 MB, from github.com/astral-sh/python-build-standalone.'
    $tar = @("$env:SystemRoot\Sysnative\tar.exe", "$env:SystemRoot\System32\tar.exe") | Where-Object { Test-Path $_ } | Select-Object -First 1
    if (-not $tar) { throw 'This Windows is too old. ApplyJet needs Windows 10 or 11, with its updates.' }
    Push-Location $dir # short names from here on: a folder of yours can have letters that tar does not know
    try {
      $new = 'python.new'; $file = Join-Path $dir 'python.tar.gz'
      if (Test-Path $new) { Remove-Item -Recurse -Force $new }
      New-Item -ItemType Directory $new | Out-Null
      Invoke-WebRequest -UseBasicParsing -UserAgent 'setup/1.0' "https://github.com/astral-sh/python-build-standalone/releases/download/$release-$build-install_only_stripped.tar.gz".Replace('+', '%2B') -OutFile $file
      if ((Sum-Of $file) -ne $sum) { throw 'Python did not arrive as its maker published it.' }
      & $tar -xzf python.tar.gz -C $new
      if ($LASTEXITCODE -ne 0) { throw 'Python could not be unpacked. Is the disk full?' }
      if (Test-Path 'python') { Remove-Item -Recurse -Force 'python' }
      for ($n = 0; -not (Test-Path 'python'); $n++) { # an antivirus holds new files for a moment
        try { Move-Item "$new\python" 'python' } catch { if ($n -ge 20) { throw 'Windows did not let it be put in its place.' }; Start-Sleep -Milliseconds 500 }
      }
    } finally {
      Remove-Item -Recurse -Force 'python.new', 'python.tar.gz' -ErrorAction SilentlyContinue
      Pop-Location
    }
  }
  # Only when ours can not be loaded: one that you have.
  function Find-Python {
    try { [Console]::OutputEncoding = New-Object Text.UTF8Encoding $false } catch { } # the path comes back with all its letters
    $ErrorActionPreference = 'Continue' # "no Python found" is an answer here, not the end
    foreach ($try in @(@('py', '-3'), @('python'), @('python3'))) {
      $cmd = Get-Command $try[0] -ErrorAction SilentlyContinue
      if (-not $cmd -or $cmd.Source -like '*\WindowsApps\python*') { continue } # that one only opens the Store
      $more = @($try | Select-Object -Skip 1)
      $path = & $try[0] @more -X utf8 -c 'import sys; print(sys.executable)' 2>$null
      if ($LASTEXITCODE -eq 0 -and $path -and (Works "$path".Trim())) { return "$path".Trim() }
    }
  }

  try {
    if (-not $full) { throw 'The rules of your company do not let this computer run it. Ask who looks after your computers, or use another one.' }
    if (-not [Environment]::Is64BitOperatingSystem) { throw 'This Windows is a 32-bit one. ApplyJet needs a 64-bit Windows 10 or 11.' }
    [Net.ServicePointManager]::SecurityProtocol = [Net.ServicePointManager]::SecurityProtocol -bor [Net.SecurityProtocolType]::Tls12
    $dir = if ($env:GRADHARBOUR_HOME) { $env:GRADHARBOUR_HOME } else { Join-Path $env:LOCALAPPDATA 'GradHarbour' }
    New-Item -ItemType Directory -Force $dir | Out-Null
    Write-Host 'This puts ApplyJet on your computer. It takes about a minute, and the app opens by itself.'

    # A computer that has ApplyJet already goes on with the Python that it has.
    $python = @("$dir\py\Scripts\python.exe", "$dir\python\python.exe") | Where-Object { Works $_ } | Select-Object -First 1
    if (-not $python) {
      try { Get-Python; $why = 'Windows did not let it start.' } catch { $why = $_.Exception.Message }
      $python = if (Works "$dir\python\python.exe") { "$dir\python\python.exe" } else { Find-Python }
      if (-not $python) { throw "Python could not be put on this computer. $why" }
    }
    Tell $at; $at = 'program'

    $zip = Join-Path $dir 'app.zip'; $first = Join-Path $dir 'first'
    Invoke-WebRequest -UseBasicParsing "$url/api/agent/join/$ticket/app" -OutFile $zip
    if (Test-Path $first) { Remove-Item -Recurse -Force $first }
    & $python -m zipfile -e $zip $first
    if ($LASTEXITCODE -ne 0) { throw 'The program could not be unpacked. Is the disk full?' }
    $env:GRADHARBOUR_TICKET = $ticket
    & $python -X utf8 (Join-Path $first 'gradharbour\pc.py') setup --url $url --zip $zip # from here on the program says itself what happens
  } catch {
    Tell $at "$($_.Exception.Message)"
    Write-Host "ApplyJet was not installed. $($_.Exception.Message)" -ForegroundColor Red
  } finally {
    $env:GRADHARBOUR_TICKET = $null
  }
}
