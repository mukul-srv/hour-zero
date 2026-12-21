#!/usr/bin/env bash
# Whole pipeline with the mock B-modules (archaeologist, fixer, verifier, tirion, sonar), fast, into work/ (gitignored).
set -euo pipefail
cd "$(dirname "$0")/.."

export HZ_MODE=replay
node --import tsx src/index.ts start --runs-dir work --run-id "mock-$(date -u +%Y%m%dT%H%M%SZ)" --speedup "${HZ_REPLAY_SPEEDUP:-100000}"
