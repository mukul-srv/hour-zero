# Social drafts (do not post; the owner posts)

## X
Hour Zero: an overnight crew for the first 24h after a vulnerability announcement. Replays real advisories, finds which shipped releases are exposed, drafts fix PRs with @Tirion, merges nothing until the @SonarSource quality gate is OK. Built on @FutureAGI_ Omega for @wemakedevs Night Shift. Readiness tool, not legal advice. https://github.com/mukul-srv/hour-zero

## LinkedIn
I built Hour Zero for the WeMakeDevs Night Shift hackathon. After a vulnerability announcement, teams must answer "what shipped, and when did you know?" The crew (Watcher, Archaeologist, Fixer, Verifier, Scribe) keeps a hash-chained ledger, reads lockfiles at every release tag, drafts fix PRs through Tirion, and only the Verifier may merge, and only when tests pass and the SonarQube quality gate is OK. A kill -9 test shows the ledger and the awareness timestamps survive a crash. It is a readiness tool: humans file anything with regulators. Thanks Sonar, Future AGI and WeMakeDevs. https://github.com/mukul-srv/hour-zero
