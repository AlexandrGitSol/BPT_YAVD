param([switch]$Preview)
$ErrorActionPreference = 'Stop'
$root = (Get-Item $PSScriptRoot).Parent.FullName
$entry = Join-Path $PSScriptRoot 'public-host.mjs'
$processes = @(Get-CimInstance Win32_Process)
$hostsToStop = @($processes | Where-Object {
    $_.Name -eq 'node.exe' -and $_.CommandLine -and $_.CommandLine.IndexOf($entry, [StringComparison]::OrdinalIgnoreCase) -ge 0
})
# Запуск через npm передаёт относительное имя скрипта. Проверяем путь проекта у потомков.
foreach ($candidate in $processes | Where-Object { $_.Name -eq 'node.exe' -and $_.CommandLine -match 'scripts[/\\]public-host\.mjs"?\s*$' }) {
    if ($candidate.ProcessId -in $hostsToStop.ProcessId) { continue }
    $ids = @($candidate.ProcessId)
    while ($ids.Count) {
        $children = @($processes | Where-Object { $_.ParentProcessId -in $ids })
        if ($children | Where-Object { $_.CommandLine -and $_.CommandLine.IndexOf(($root + '\node_modules\'), [StringComparison]::OrdinalIgnoreCase) -ge 0 }) {
            $hostsToStop += $candidate
            break
        }
        $ids = @($children | ForEach-Object ProcessId)
    }
}
if (!$hostsToStop.Count) { Write-Host 'Фоновый запуск платформы из этой папки не найден.'; exit 0 }
foreach ($owner in $hostsToStop) {
    Write-Host "Процесс платформы: $($owner.ProcessId)"
    if (!$Preview) {
        taskkill.exe /PID $owner.ProcessId /T /F
        if ($LASTEXITCODE) { exit $LASTEXITCODE }
    }
}
if (!$Preview) { Write-Host 'Платформа и её туннель остановлены.' }
