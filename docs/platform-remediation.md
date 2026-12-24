# Review-only pin changes

`propose(snapshot, finding)` reads strings only. A `review` is one unified diff against the supplied file, not a verified fix or permission to merge. `blocked` has no patch or check. No checkout, installation, build, target code, shell or network runs during proposal generation.

The caller must supply applicable advisory fixes for this component. Only stable `X.Y.Z` decimal triples (1–9 digits per field, no leading zeros) compete. Pick the numerically lowest newer fix on the same major, preferring the current minor by construction. For major zero, stay on the same minor. Ignore malformed, prerelease, build and major-change candidates. This is a selection heuristic, not a guarantee of compatibility, package availability, provenance or lack of other vulnerabilities.

## Supported subset

- `requirements.txt` and `requirements-…`, `requirements_…`, `requirements.…` text variants: a single `name == version`, with optional whitespace-separated inline comment. Normalize case and runs of `-_.`. No extras, markers, hashes, ranges or continuations on the target; no resolution of included files.
- `go.mod`: literal `require module vX.Y.Z` or a line in a `require (` block; `// indirect` is preserved. Accept Go findings/fixes with or without `v`; emit a `v` tag. Decline files with `replace` or `exclude`. No module graph resolution or `go.sum` update.
- `pom.xml`: one literal `groupId:artifactId` pair; `<dependency>` followed immediately by plain `groupId`, `artifactId`, `version` elements in order, whitespace allowed. No properties, comments, DTD, CDATA, inheritance or effective-POM evaluation.
- Dockerfile/Containerfile, including dotted suffixes and `*.Dockerfile`: literal `FROM image:X.Y.Z` with optional `AS stage`. The finding name excludes the tag. No digest, variants, variables or platform flags on the target. Decline files with heredocs or continued lines. No image inspection.
- npm: only a direct exact string in `dependencies`, `devDependencies` or `optionalDependencies` of `package.json`, with one literal occurrence of that key and no JSON escapes. Any visible npm lock/shrinkwrap, Yarn lock or pnpm lock blocks the edit. Lock-only inventory findings therefore require manual package-manager regeneration. Never update lock entries, URLs or integrity fields by substitution.

These are narrow text recognizers, not complete parsers. Supply well-formed UTF-8 manifests; unrecognized constructs and dependencies in other files may affect resolution. Only safe relative ASCII paths with letters, digits, `_`, `-`, `.` and `/` are eligible. Reject traversal, `.git`, Windows device names, bidi controls and unusual line separators. Review diff context as untrusted repository text.

## Trusted source backports and runtime checks

For an operator-reviewed local Git repository, use full 40-character commit IDs reachable from its branches. `BASE` is the release commit; `FIX` is a single upstream fix commit. Alternatively pass a reviewed patch (including a generated pin patch) instead of `--fix`.

```sh
npm run --silent backport -- --repo PATH --base BASE --fix FIX --trusted-check check.cjs
npm run --silent backport -- --repo PATH --base BASE --patch proposed.patch --trusted-check check.cjs
```

The command uses a temporary clone, checks that the change can be reversed to the original tree and reapplied exactly, and runs the same external Node check on both revisions. Conflicts, empty changes, unexpected test results or checkout mutations block output. The CLI emits the patch only on standard output. Capture it privately without changing encoding or line endings. Git must be installed at `/usr/bin/git` or `C:\Program Files\Git\cmd\git.exe`. No automatic push, commit, install or merge. Keep patch contents private.

The check runs with the temporary checkout as its working directory. Exit **10 only for the exact known regression**, **0 for the corrected behavior**, and any other code for setup errors or unrelated failures. For example, for a sum function that incorrectly subtracts:

```js
const sum = require(process.cwd() + '/sum.cjs');
const result = sum(2, 3);
process.exitCode = result === -1 ? 10 : result === 5 ? 0 : 1;
```

This is **not a sandbox**. Both the harness and imported project code execute as the operator. Review them first and run inside a disposable, secret-free environment with networking disabled. Never accept repository, patch or harness inputs from public visitors. Dependencies are not installed; supply a trusted test environment and run the normal compatibility suite separately. A pass establishes only the behavior tested, not general compatibility.

## Offline review and rollback

Use an isolated clean checkout of the snapshot revision, with identical file bytes and line endings. Save `patch` as `fix.patch` and `regression` as `check.cjs` outside the checkout. Review both before use. From the checkout root, with a trusted Node environment and Git configuration:

```sh
git -c core.autocrlf=false apply --check ../fix.patch
git -c core.autocrlf=false apply ../fix.patch
node ../check.cjs
```

The check rejects symlink redirection and compares the entire file's SHA-256 with the expected post-edit bytes. It catches drift, not runtime behavior or exploitability. Separately review compatibility, regenerate checksums/locks if needed, and use trusted CI for project tests. Reverse with `git -c core.autocrlf=false apply -R ../fix.patch` and restore any related metadata from the original revision. Do not overwrite unrelated edits.
