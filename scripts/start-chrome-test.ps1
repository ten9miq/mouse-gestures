param(
  [string]$ChromePath = "$env:ProgramFiles\Google\Chrome\Application\chrome.exe",
  [switch]$Visible
)

$ErrorActionPreference = 'Stop'
$chromeBinary = Get-Item -LiteralPath $ChromePath
if ($chromeBinary.VersionInfo.ProductName -notlike 'Google Chrome*') {
  throw 'ChromePath must point to a Google Chrome executable.'
}
$chromeExe = $chromeBinary.FullName
$profileName = 'Chrome-MCP-Mouse-Gestures'
$chromeProfile = Join-Path $env:LOCALAPPDATA $profileName
$debugPort = 9223
$profileArg = '--user-data-dir=' + $chromeProfile
$profilePattern = '(^|\s)"?--user-data-dir="?{0}(?="|\s|$)' -f [regex]::Escape($chromeProfile)
$portArg = "--remote-debugging-port=$debugPort"
$portPattern = '(^|\s)"?{0}(?="|\s|$)' -f $portArg
$debugEndpoint = "http://127.0.0.1:$debugPort"

function Get-DedicatedChrome {
  $listeners = @(Get-NetTCPConnection -LocalPort $debugPort -State Listen -ErrorAction SilentlyContinue)
  if ($listeners.Count -eq 0) { return }

  $owners = @($listeners.OwningProcess | Sort-Object -Unique)
  if ($owners.Count -ne 1 -or ($listeners.LocalAddress | Where-Object { $_ -notin '127.0.0.1', '::1' })) {
    throw "Port $debugPort does not belong to a single loopback browser."
  }

  $browser = Get-CimInstance Win32_Process -Filter "ProcessId=$($owners[0])"
  if ($browser.ExecutablePath -ne $chromeExe -or
      $browser.CommandLine -notmatch $profilePattern -or
      $browser.CommandLine -notmatch $portPattern) {
    throw "Port $debugPort is in use by a different browser or profile."
  }
  return $browser
}

$browser = Get-DedicatedChrome
if (!$browser) {
  $profileInUse = Get-CimInstance Win32_Process -Filter "Name='chrome.exe'" |
    Where-Object { $_.ExecutablePath -eq $chromeExe -and $_.CommandLine -match $profilePattern }
  if ($profileInUse) {
    throw "$profileName is running without the debug port. Close its window and rerun this script."
  }

  $windowStyle = if ($Visible) { 'Normal' } else { 'Hidden' }
  Start-Process -FilePath $chromeExe -WindowStyle $windowStyle -ArgumentList @(
    $portArg, ('"{0}"' -f $profileArg), '--no-first-run', 'about:blank'
  )

  for ($attempt = 0; $attempt -lt 15 -and !$browser; $attempt++) {
    Start-Sleep -Milliseconds 300
    $browser = Get-DedicatedChrome
  }
  if (!$browser) { throw 'Chrome did not open the loopback debug port.' }
}

$version = Invoke-RestMethod -Uri "$debugEndpoint/json/version" -TimeoutSec 5
if ($version.Browser -notmatch '^Chrome/') { throw 'Expected a Chrome DevTools endpoint.' }

[pscustomobject]@{
  Browser = $version.Browser
  Executable = $browser.ExecutablePath
  Profile = $chromeProfile
  DebugUrl = $debugEndpoint
}
