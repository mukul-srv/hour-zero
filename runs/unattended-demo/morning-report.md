# Hour Zero Morning Report

Generated 2026-12-21T19:25:26.838Z. Readiness tool: drafts only, no regulator filing, no compliance claim.

## Clock board

| Advisory | Awareness | Deadline | Due | Hours left |
|---|---|---|---|---|
| CVE-2020-11023 | 2026-12-21T19:25:26.556Z | Early warning (template) | 2026-12-22T19:25:26.556Z | 24 |
| CVE-2020-11023 | 2026-12-21T19:25:26.556Z | Notification (template) | 2026-12-24T19:25:26.556Z | 72 |
| CVE-2025-29927 | 2026-12-21T19:25:26.603Z | Early warning (template) | 2026-12-22T19:25:26.603Z | 24 |
| CVE-2025-29927 | 2026-12-21T19:25:26.603Z | Notification (template) | 2026-12-24T19:25:26.603Z | 72 |
| CVE-2021-21315 | 2026-12-21T19:25:26.618Z | Early warning (template) | 2026-12-22T19:25:26.618Z | 24 |
| CVE-2021-21315 | 2026-12-21T19:25:26.618Z | Notification (template) | 2026-12-24T19:25:26.618Z | 72 |
| CVE-2025-31125 | 2026-12-21T19:25:26.649Z | Early warning (template) | 2026-12-22T19:25:26.649Z | 24 |
| CVE-2025-31125 | 2026-12-21T19:25:26.649Z | Notification (template) | 2026-12-24T19:25:26.649Z | 72 |
| CVE-2019-10758 | 2026-12-21T19:25:26.686Z | Early warning (template) | 2026-12-22T19:25:26.686Z | 24 |
| CVE-2019-10758 | 2026-12-21T19:25:26.686Z | Notification (template) | 2026-12-24T19:25:26.686Z | 72 |
| CVE-2025-54313 | 2026-12-21T19:25:26.701Z | Early warning (template) | 2026-12-22T19:25:26.701Z | 24 |
| CVE-2025-54313 | 2026-12-21T19:25:26.701Z | Notification (template) | 2026-12-24T19:25:26.701Z | 72 |
| CVE-2026-140097 | 2026-12-21T19:25:26.766Z | Early warning (template) | 2026-12-22T19:25:26.766Z | 24 |
| CVE-2026-140097 | 2026-12-21T19:25:26.766Z | Notification (template) | 2026-12-24T19:25:26.766Z | 72 |
| CVE-2025-68613 | 2026-12-21T19:25:26.805Z | Early warning (template) | 2026-12-22T19:25:26.805Z | 24 |
| CVE-2025-68613 | 2026-12-21T19:25:26.805Z | Notification (template) | 2026-12-24T19:25:26.805Z | 72 |
| CVE-2025-11953 | 2026-12-21T19:25:26.822Z | Early warning (template) | 2026-12-22T19:25:26.822Z | 24 |
| CVE-2025-11953 | 2026-12-21T19:25:26.822Z | Notification (template) | 2026-12-24T19:25:26.822Z | 72 |

## CVE-2020-11023 (jquery)

Potential XSS vulnerability in jQuery

Awareness: 2026-12-21T19:25:26.556Z

| Release | Exposure | Role | Resolved | Support |
|---|---|---|---|---|
| v0.9.0 | exposed | prod | 3.4.1 | end-of-support |
| v1.0.0 | not-exposed | prod | 3.5.1 | supported |
| v1.1.0 | not-exposed | prod | 3.7.1 | supported |

| Fix PR | Tag | Needs human | Note |
|---|---|---|---|
| mock://pull/hz/fix-jquery-v0.9.0 | v0.9.0 | yes | end-of-support release |

| Gate | Tag | Tests | Sonar | Merge allowed | Merged |
|---|---|---|---|---|---|
| mock://pull/hz/fix-jquery-v0.9.0 | v0.9.0 | pass | OK | no | no |

**Needs a human:** 
- v0.9.0: fix needs a human (end-of-support release)
- v0.9.0: merge blocked (tests pass, gate OK)

## CVE-2025-29927 (next)

Authorization Bypass in Next.js Middleware

Awareness: 2026-12-21T19:25:26.603Z

| Release | Exposure | Role | Resolved | Support |
|---|---|---|---|---|
| v0.9.0 | not-exposed | - | - | end-of-support |
| v1.0.0 | not-exposed | - | - | supported |
| v1.1.0 | not-exposed | - | - | supported |

| Fix PR | Tag | Needs human | Note |
|---|---|---|---|

| Gate | Tag | Tests | Sonar | Merge allowed | Merged |
|---|---|---|---|---|---|

**Needs a human:** nothing

## CVE-2021-21315 (systeminformation)

Command Injection Vulnerability

Awareness: 2026-12-21T19:25:26.618Z

| Release | Exposure | Role | Resolved | Support |
|---|---|---|---|---|
| v0.9.0 | exposed | prod | 5.0.4 | end-of-support |
| v1.0.0 | exposed | prod | 5.0.4 | supported |
| v1.1.0 | not-exposed | prod | 5.3.1 | supported |

| Fix PR | Tag | Needs human | Note |
|---|---|---|---|
| mock://pull/hz/fix-systeminformation-v0.9.0 | v0.9.0 | yes | end-of-support release |
| mock://pull/hz/fix-systeminformation-v1.0.0 | v1.0.0 | no | - |

| Gate | Tag | Tests | Sonar | Merge allowed | Merged |
|---|---|---|---|---|---|
| mock://pull/hz/fix-systeminformation-v0.9.0 | v0.9.0 | pass | OK | no | no |
| mock://pull/hz/fix-systeminformation-v1.0.0 | v1.0.0 | pass | OK | yes | yes |

**Needs a human:** 
- v0.9.0: fix needs a human (end-of-support release)
- v0.9.0: merge blocked (tests pass, gate OK)

## CVE-2025-31125 (vite)

Vite has a `server.fs.deny` bypassed for `inline` and `raw` with `?import` query

Awareness: 2026-12-21T19:25:26.649Z

| Release | Exposure | Role | Resolved | Support |
|---|---|---|---|---|
| v0.9.0 | exposed | dev | 4.5.0 | end-of-support |
| v1.0.0 | exposed | dev | 5.4.10 | supported |
| v1.1.0 | exposed | dev | 6.2.3 | supported |

| Fix PR | Tag | Needs human | Note |
|---|---|---|---|
| mock://pull/hz/fix-vite-v0.9.0 | v0.9.0 | yes | end-of-support release |
| mock://pull/hz/fix-vite-v1.0.0 | v1.0.0 | no | - |
| mock://pull/hz/fix-vite-v1.1.0 | v1.1.0 | no | - |

| Gate | Tag | Tests | Sonar | Merge allowed | Merged |
|---|---|---|---|---|---|
| mock://pull/hz/fix-vite-v0.9.0 | v0.9.0 | pass | OK | no | no |
| mock://pull/hz/fix-vite-v1.0.0 | v1.0.0 | pass | OK | yes | yes |
| mock://pull/hz/fix-vite-v1.1.0 | v1.1.0 | pass | OK | yes | yes |

**Needs a human:** 
- v0.9.0: fix needs a human (end-of-support release)
- v0.9.0: merge blocked (tests pass, gate OK)

## CVE-2019-10758 (mongo-express)

Remote Code Execution Vulnerability in NPM mongo-express

Awareness: 2026-12-21T19:25:26.686Z

| Release | Exposure | Role | Resolved | Support |
|---|---|---|---|---|
| v0.9.0 | not-exposed | - | - | end-of-support |
| v1.0.0 | not-exposed | - | - | supported |
| v1.1.0 | not-exposed | - | - | supported |

| Fix PR | Tag | Needs human | Note |
|---|---|---|---|

| Gate | Tag | Tests | Sonar | Merge allowed | Merged |
|---|---|---|---|---|---|

**Needs a human:** nothing

## CVE-2025-54313 (eslint-config-prettier)

eslint-config-prettier, eslint-plugin-prettier, synckit, @pkgr/core, napi-postinstall have embedded malicious code

Awareness: 2026-12-21T19:25:26.701Z

| Release | Exposure | Role | Resolved | Support |
|---|---|---|---|---|
| v0.9.0 | exposed | dev | 8.10.1 | end-of-support |
| v1.0.0 | not-exposed | dev | 8.10.0 | supported |
| v1.1.0 | not-exposed | dev | 9.1.0 | supported |

| Fix PR | Tag | Needs human | Note |
|---|---|---|---|
| mock://pull/hz/fix-eslint-config-prettier-v0.9.0 | v0.9.0 | yes | end-of-support release |

| Gate | Tag | Tests | Sonar | Merge allowed | Merged |
|---|---|---|---|---|---|
| mock://pull/hz/fix-eslint-config-prettier-v0.9.0 | v0.9.0 | pass | OK | no | no |

**Needs a human:** 
- v0.9.0: fix needs a human (end-of-support release)
- v0.9.0: merge blocked (tests pass, gate OK)

## CVE-2026-140097 (vite)

Vite: Network-exposed development server permits remote code execution

Awareness: 2026-12-21T19:25:26.766Z

| Release | Exposure | Role | Resolved | Support |
|---|---|---|---|---|
| v0.9.0 | exposed | dev | 4.5.0 | end-of-support |
| v1.0.0 | exposed | dev | 5.4.10 | supported |
| v1.1.0 | exposed | dev | 6.2.3 | supported |

| Fix PR | Tag | Needs human | Note |
|---|---|---|---|
| mock://pull/hz/fix-vite-v0.9.0 | v0.9.0 | yes | major bump, no backport, end-of-support release; supersedes CVE-2025-31125:v0.9.0 |
| mock://pull/hz/fix-vite-v1.0.0 | v1.0.0 | yes | major bump, no backport; supersedes CVE-2025-31125:v1.0.0 |
| mock://pull/hz/fix-vite-v1.1.0 | v1.1.0 | no | supersedes CVE-2025-31125:v1.1.0 |

| Gate | Tag | Tests | Sonar | Merge allowed | Merged |
|---|---|---|---|---|---|
| mock://pull/hz/fix-vite-v0.9.0 | v0.9.0 | pass | OK | no | no |
| mock://pull/hz/fix-vite-v1.0.0 | v1.0.0 | pass | OK | no | no |
| mock://pull/hz/fix-vite-v1.1.0 | v1.1.0 | pass | OK | yes | yes |

**Needs a human:** 
- v0.9.0: fix needs a human (major bump, no backport, end-of-support release)
- v1.0.0: fix needs a human (major bump, no backport)
- v0.9.0: merge blocked (tests pass, gate OK)
- v1.0.0: merge blocked (tests pass, gate OK)

## CVE-2025-68613 (n8n)

n8n Vulnerable to Remote Code Execution via Expression Injection

Awareness: 2026-12-21T19:25:26.805Z

| Release | Exposure | Role | Resolved | Support |
|---|---|---|---|---|
| v0.9.0 | not-exposed | - | - | end-of-support |
| v1.0.0 | not-exposed | - | - | supported |
| v1.1.0 | not-exposed | - | - | supported |

| Fix PR | Tag | Needs human | Note |
|---|---|---|---|

| Gate | Tag | Tests | Sonar | Merge allowed | Merged |
|---|---|---|---|---|---|

**Needs a human:** nothing

## CVE-2025-11953 (@react-native-community/cli)

@react-native-community/cli has arbitrary OS command injection

Awareness: 2026-12-21T19:25:26.822Z

| Release | Exposure | Role | Resolved | Support |
|---|---|---|---|---|
| v0.9.0 | not-exposed | - | - | end-of-support |
| v1.0.0 | not-exposed | - | - | supported |
| v1.1.0 | not-exposed | - | - | supported |

| Fix PR | Tag | Needs human | Note |
|---|---|---|---|

| Gate | Tag | Tests | Sonar | Merge allowed | Merged |
|---|---|---|---|---|---|

**Needs a human:** nothing

## Summary

9 advisories tracked. 5 need a human.
