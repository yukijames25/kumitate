# Bench watchdog: while bench/run_all.sh is running, stop any process that a
# benchmarked Claude started and left running in the foreground for over 5 minutes
# (e.g. `node server.js`). Only processes that descend from `node bench/run.mjs`
# are touched. Every stop is logged to bench/results/watchdog.log.
param([int]$LimitMinutes = 5)
$log = Join-Path $PSScriptRoot 'results\watchdog.log'

function Get-BenchAncestor($p, $all) {
  $seen = 0
  while ($p -and $seen -lt 12) {
    if ($p.Name -eq 'node.exe' -and $p.CommandLine -match 'bench/run\.mjs\s+(\w)\s+(\d+)') { return "$($Matches[1])-$($Matches[2])" }
    $p = $all[[int]$p.ParentProcessId]; $seen++
  }
  return $null
}

while ($true) {
  $procs = Get-CimInstance Win32_Process
  if (-not ($procs | Where-Object { $_.CommandLine -match 'run_all\.sh' })) { break }
  $all = @{}; foreach ($p in $procs) { $all[[int]$p.ProcessId] = $p }
  foreach ($p in $procs | Where-Object { $_.Name -eq 'node.exe' -and $_.CommandLine -notmatch 'run\.mjs|acceptance' }) {
    $run = Get-BenchAncestor $all[[int]$p.ParentProcessId] $all
    if (-not $run) { continue }
    $age = (Get-Date) - $p.CreationDate
    if ($age.TotalMinutes -ge $LimitMinutes) {
      Stop-Process -Id $p.ProcessId -Force -ErrorAction SilentlyContinue
      "$(Get-Date -Format 'yyyy-MM-dd HH:mm:ss') run=$run stopped pid=$($p.ProcessId) age=$([int]$age.TotalMinutes)m cmd=$($p.CommandLine)" | Add-Content -Encoding utf8 $log
    }
  }
  Start-Sleep -Seconds 30
}
"$(Get-Date -Format 'yyyy-MM-dd HH:mm:ss') watchdog exit (run_all finished)" | Add-Content -Encoding utf8 $log
