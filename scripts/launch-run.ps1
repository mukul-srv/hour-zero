# Launches the unattended run detached from the tag checkout ../hour-zero-run. Reads secrets only via node --env-file.
$ErrorActionPreference = 'Stop'
$run = 'C:\Coding\hour-zero-run'
$envFile = 'C:\Coding\nightshift\.env'
$rid = 'unattended-1'
$env:HZ_SAMPLE_DIR = 'C:\Coding\hour-zero-sample-app'
$env:HZ_WORK_DIR = 'C:\Coding\hour-zero-run-work'
$env:HZ_PUBLISH = '1'
$env:HZ_TIRION = 'real'
$env:HZ_TIRION_BIN = 'C:\Users\Paradox\AppData\Local\Programs\tirion\tirion.exe'
$env:HZ_MODE = 'replay'
$env:HZ_REPLAY_SPEEDUP = '1'
$env:HZ_SONAR_WAIT_MS = '180000'
$t0 = Get-Date
$p = Start-Process -FilePath node -ArgumentList "--env-file=$envFile", '--import', 'tsx', 'src/unattended.ts', '--run-id', $rid -WorkingDirectory $run -WindowStyle Hidden -PassThru -RedirectStandardOutput 'C:\Coding\hour-zero-run-sup.out' -RedirectStandardError 'C:\Coding\hour-zero-run-sup.err'
"T0 IST=$($t0.ToString('yyyy-MM-dd HH:mm:ss')) UTC=$($t0.ToUniversalTime().ToString('o')) run=$rid pid=$($p.Id)"
Start-Sleep -Seconds 20
Get-Content "$run\runs\$rid\supervisor.log" -ErrorAction SilentlyContinue
Get-Content "$run\runs\$rid\steps.log" -Tail 3 -ErrorAction SilentlyContinue
