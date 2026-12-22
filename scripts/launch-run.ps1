# Launches the unattended run detached from the tag checkout ../hour-zero-run. Reads secrets only via node --env-file.
param([string]$RunId = 'unattended-2')
$ErrorActionPreference = 'Stop'
$run = 'C:\Coding\hour-zero-run'
$envFile = 'C:\Coding\nightshift\.env'
# Without Ollama every fix would land through the deterministic fallback and wait for a human.
try { $models = (Invoke-RestMethod -Uri 'http://127.0.0.1:11434/api/tags' -TimeoutSec 10).models.name }
catch { throw 'Ollama is not running. Start the Ollama app, then run this again.' }
foreach ($m in 'qwen2.5:3b', 'qwen2.5:7b-instruct') { if ($models -notcontains $m) { throw "Ollama model $m is missing" } }
if (Test-Path "$run\runs\$RunId") { throw "run $RunId already exists in $run\runs" }
$env:HZ_SAMPLE_DIR = 'C:\Coding\hour-zero-sample-app'
$env:HZ_WORK_DIR = 'C:\Coding\hour-zero-run-work'
$env:HZ_PUBLISH = '1'
$env:HZ_TIRION = 'real'
$env:HZ_TIRION_PROVIDER = 'ollama'
$env:HZ_TIRION_MODEL = 'qwen2.5:3b'
$env:HZ_OMEGA_HANDOFF = 'fixed-order'
# Skip Groq even if an inherited environment or .env contains a key.
$env:HZ_SKIP_GROQ = '1'
$env:HZ_TIRION_BIN = 'C:\Users\Paradox\AppData\Local\Programs\tirion\tirion.exe'
$env:HZ_MODE = 'replay'
# The feed spans 390 min; 0.95 stretches the run to about 6 h 50 min.
$env:HZ_REPLAY_SPEEDUP = '0.95'
$env:HZ_SONAR_WAIT_MS = '180000'
$env:HZ_SONAR_POLL_MS = '15000'
# Turns on the 7b rung; the speed was measured (docs/evidence/tirion-local.txt).
$env:OLLAMA_CONTEXT_LENGTH = '4096'
$env:HZ_FIXER_7B_TPS = '16'
$env:HZ_OMEGA_MODEL = 'qwen2.5:3b'
$t0 = Get-Date
$p = Start-Process -FilePath node -ArgumentList "--env-file=$envFile", '--import', 'tsx', 'src/unattended.ts', '--run-id', $RunId -WorkingDirectory $run -WindowStyle Hidden -PassThru -RedirectStandardOutput 'C:\Coding\hour-zero-run-sup.out' -RedirectStandardError 'C:\Coding\hour-zero-run-sup.err'
"T0 IST=$($t0.ToString('yyyy-MM-dd HH:mm:ss')) UTC=$($t0.ToUniversalTime().ToString('o')) run=$RunId pid=$($p.Id)"
Start-Sleep -Seconds 20
Get-Content "$run\runs\$RunId\supervisor.log" -ErrorAction SilentlyContinue
Get-Content "$run\runs\$RunId\steps.log" -Tail 3 -ErrorAction SilentlyContinue
