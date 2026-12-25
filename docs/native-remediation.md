# Offline native remediation

For `ruby`, `maven` and `dotnet`, see [managed adapters](managed-adapters.md) for supported inputs and offline image requirements.

`npm run verify-app -- remediate ROOT REQUEST.json`

Point `ROOT` at one stable, secret-free project directory. Supply a trusted **operator-authored** JSON request outside the target repository. The image digest pins identity, not trust: never take this value from untrusted project input. Example for pinning an already locked npm package:

```json
{
  "ecosystem": "npm",
  "dependency": "is-number",
  "target": "7.0.0",
  "image": "node@sha256:83d923b3c7447fd998cbada9d918d67f64efc7375a104f4ce681f0e8cd496400"
}
```

The four fields are required; no paths, commands or extra options. Use stable three-part versions, with a leading `v` only for Go. Downgrades are rejected. An npm range can become an exact pin at the already locked version. Review the version and all transitive changes against the advisory.

Only the two listed ordinary files (both required, each ≤900,000 bytes, UTF-8, no links) enter the sandbox. Use a preloaded, digest-pinned Linux image with `sleep`, `tar`, `cat`, and the relevant tools accessible to UID 1000 with `HOME=/tmp`. Docker runs without pulls, networking or checkout mounts. Provide offline artifacts in the image, not credentials or host caches.

| ecosystem | files | requirements |
| --- | --- | --- |
| `npm` | `package.json`, `package-lock.json` | Node and npm; lock v2/v3; one direct plain, caret or tilde three-part dependency (including dev or optional), no workspaces. `npm install --package-lock-only --offline --ignore-scripts` needs a populated npm cache for new versions (configure `NPM_CONFIG_CACHE` in the image). The stock image only covers cases needing no downloads. |
| `python` | `requirements.in`, `requirements.txt` | Python and uv with a trusted wheelhouse at `/wheels`. Input is a flat list of exact numeric pins plus blank lines and full-line comments. `uv pip compile` resolves offline from wheels only; no sdists, markers, includes or editable installs. Output is a regenerated plain pin list, not a hash lock. |
| `go` | `go.mod`, `go.sum` | `env`, local Go toolchain and prefilled module/checksum cache. Direct module only; no replace or exclude directives. `go mod edit`, `go mod download` and `go list -m` check selection and both sums. No source-based tidy; old sums can remain. |
| `cargo` | `Cargo.toml`, `Cargo.lock` | Python 3.11+ and Cargo with cached crates.io index and crates. Single package, bare key with a literal `=1.2.3` string in one dependency, dev or build table and one matching registry lock entry. No aliases, workspace, target overrides or patches. A disposable empty library target lets `cargo update --offline --precise` resolve without building. |
| `composer` | `composer.json`, `composer.lock` | Python 3.11+, `env`, Composer 2 with cached metadata. One exact `1.2.3` in require or require-dev and one matching lock entry (optional `v` in lock). No custom repositories, replace or provide. Network disabled; update without installs, plugins or scripts. JSON formatting can change. |

Success returns `status: "review-only"` and `changes` containing `{path,before,after}` file replacements. Treat these as sensitive project contents. Compare `before` against the current file before applying elsewhere. Errors (including missing cache entries, unsupported inputs or oversized command output) abort without a proposal. No checkout writes, approval, build or behavioral verification. Independently verify the proposed tree before use.

Set `REMEDIATION_PYTHON_IMAGE` to a trusted preloaded Python 3.11+ image digest reference to test Cargo and Composer parsing in isolation without resolver caches.

Set `REMEDIATION_DOCKER=1` to include the real npm sandbox test in `test/verification-remediate.test.ts` with the example image preloaded.
