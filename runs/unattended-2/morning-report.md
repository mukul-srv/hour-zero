# Hour Zero Morning Report

Generated 2026-12-23T09:53:47.688Z. Readiness tool: drafts only, no regulator filing, no compliance claim.

## Clock board

| Advisory | Awareness | Deadline | Due | Hours left |
|---|---|---|---|---|
| CVE-2020-11023 | 2026-12-23T03:03:07.882Z | Early warning, CRA Art. 14(2) (template) | 2026-12-24T03:03:07.882Z | 17.2 |
| CVE-2020-11023 | 2026-12-23T03:03:07.882Z | Vulnerability notification, CRA Art. 14(2) (template) | 2026-12-26T03:03:07.882Z | 65.2 |
| CVE-2025-29927 | 2026-12-23T03:50:30.026Z | Early warning, CRA Art. 14(2) (template) | 2026-12-24T03:50:30.026Z | 17.9 |
| CVE-2025-29927 | 2026-12-23T03:50:30.026Z | Vulnerability notification, CRA Art. 14(2) (template) | 2026-12-26T03:50:30.026Z | 65.9 |
| CVE-2021-21315 | 2026-12-23T04:37:52.125Z | Early warning, CRA Art. 14(2) (template) | 2026-12-24T04:37:52.125Z | 18.7 |
| CVE-2021-21315 | 2026-12-23T04:37:52.125Z | Vulnerability notification, CRA Art. 14(2) (template) | 2026-12-26T04:37:52.125Z | 66.7 |
| CVE-2025-31125 | 2026-12-23T05:30:30.026Z | Early warning, CRA Art. 14(2) (template) | 2026-12-24T05:30:30.026Z | 19.6 |
| CVE-2025-31125 | 2026-12-23T05:30:30.026Z | Vulnerability notification, CRA Art. 14(2) (template) | 2026-12-26T05:30:30.026Z | 67.6 |
| CVE-2019-10758 | 2026-12-23T06:23:07.903Z | Early warning, CRA Art. 14(2) (template) | 2026-12-24T06:23:07.903Z | 20.5 |
| CVE-2019-10758 | 2026-12-23T06:23:07.903Z | Vulnerability notification, CRA Art. 14(2) (template) | 2026-12-26T06:23:07.903Z | 68.5 |
| CVE-2025-54313 | 2026-12-23T07:15:45.801Z | Early warning, CRA Art. 14(2) (template) | 2026-12-24T07:15:45.801Z | 21.4 |
| CVE-2025-54313 | 2026-12-23T07:15:45.801Z | Vulnerability notification, CRA Art. 14(2) (template) | 2026-12-26T07:15:45.801Z | 69.4 |
| CVE-2026-140097 | 2026-12-23T08:50:30.029Z | Early warning, CRA Art. 14(2) (template) | 2026-12-24T08:50:30.029Z | 22.9 |
| CVE-2026-140097 | 2026-12-23T08:50:30.029Z | Vulnerability notification, CRA Art. 14(2) (template) | 2026-12-26T08:50:30.029Z | 70.9 |
| CVE-2025-68613 | 2026-12-23T09:32:36.310Z | Early warning, CRA Art. 14(2) (template) | 2026-12-24T09:32:36.310Z | 23.6 |
| CVE-2025-68613 | 2026-12-23T09:32:36.310Z | Vulnerability notification, CRA Art. 14(2) (template) | 2026-12-26T09:32:36.310Z | 71.6 |
| CVE-2025-11953 | 2026-12-23T09:53:39.471Z | Early warning, CRA Art. 14(2) (template) | 2026-12-24T09:53:39.471Z | 24 |
| CVE-2025-11953 | 2026-12-23T09:53:39.471Z | Vulnerability notification, CRA Art. 14(2) (template) | 2026-12-26T09:53:39.471Z | 72 |

## CVE-2020-11023 (jquery)

Potential XSS vulnerability in jQuery

Awareness: 2026-12-23T03:03:07.882Z

| Release | Exposure | Role | Resolved | Support |
|---|---|---|---|---|
| v0.9.0 | exposed | prod | 3.4.1 | end-of-support |
| v1.0.0 | not-exposed | prod | 3.5.1 | supported |
| v1.1.0 | not-exposed | prod | 3.7.1 | supported |

| Release | Import signal | Vendored copies | Base images |
|---|---|---|---|
| v0.9.0 | not-imported | none-found | none listed |
| v1.0.0 | - | none-found | none listed |
| v1.1.0 | - | none-found | none listed |

Static signals: the import signal is not call-graph proof, copies without package.json are not detected, base images are an inventory and not a CVE scan.

| Fix PR | Tag | Needs human | Note |
|---|---|---|---|

| Gate | Tag | Tests | Sonar | Merge allowed | Merged |
|---|---|---|---|---|---|

**Needs a human:** nothing

## CVE-2025-29927 (next)

Authorization Bypass in Next.js Middleware

Awareness: 2026-12-23T03:50:30.026Z

| Release | Exposure | Role | Resolved | Support |
|---|---|---|---|---|
| v0.9.0 | not-exposed | - | - | end-of-support |
| v1.0.0 | not-exposed | - | - | supported |
| v1.1.0 | not-exposed | - | - | supported |

| Release | Import signal | Vendored copies | Base images |
|---|---|---|---|
| v0.9.0 | - | none-found | none listed |
| v1.0.0 | - | none-found | none listed |
| v1.1.0 | - | none-found | none listed |

Static signals: the import signal is not call-graph proof, copies without package.json are not detected, base images are an inventory and not a CVE scan.

| Fix PR | Tag | Needs human | Note |
|---|---|---|---|

| Gate | Tag | Tests | Sonar | Merge allowed | Merged |
|---|---|---|---|---|---|

**Needs a human:** nothing

## CVE-2021-21315 (systeminformation)

Command Injection Vulnerability

Awareness: 2026-12-23T04:37:52.125Z

| Release | Exposure | Role | Resolved | Support |
|---|---|---|---|---|
| v0.9.0 | exposed | prod | 5.0.4 | end-of-support |
| v1.0.0 | exposed | prod | 5.0.4 | supported |
| v1.1.0 | not-exposed | prod | 5.3.1 | supported |

| Release | Import signal | Vendored copies | Base images |
|---|---|---|---|
| v0.9.0 | not-imported | none-found | none listed |
| v1.0.0 | not-imported | none-found | none listed |
| v1.1.0 | - | none-found | none listed |

Static signals: the import signal is not call-graph proof, copies without package.json are not detected, base images are an inventory and not a CVE scan.

| Fix PR | Tag | Needs human | Note |
|---|---|---|---|
| https://github.com/mukul-srv/hour-zero-sample-app/pull/7 | v1.0.0 | no | - |

| Gate | Tag | Tests | Sonar | Merge allowed | Merged |
|---|---|---|---|---|---|
| https://github.com/mukul-srv/hour-zero-sample-app/pull/7 | v1.0.0 | pass | OK | yes | yes |

**Needs a human:** nothing

## CVE-2025-31125 (vite)

Vite has a `server.fs.deny` bypassed for `inline` and `raw` with `?import` query

Awareness: 2026-12-23T05:30:30.026Z

| Release | Exposure | Role | Resolved | Support |
|---|---|---|---|---|
| v0.9.0 | exposed | dev | 4.5.0 | end-of-support |
| v1.0.0 | exposed | dev | 5.4.10 | supported |
| v1.1.0 | exposed | dev | 6.2.3 | supported |

| Release | Import signal | Vendored copies | Base images |
|---|---|---|---|
| v0.9.0 | not-imported | none-found | none listed |
| v1.0.0 | not-imported | none-found | none listed |
| v1.1.0 | not-imported | none-found | none listed |

Static signals: the import signal is not call-graph proof, copies without package.json are not detected, base images are an inventory and not a CVE scan.

| Fix PR | Tag | Needs human | Note |
|---|---|---|---|
| https://github.com/mukul-srv/hour-zero-sample-app/pull/8 | v1.0.0 | no | - |
| https://github.com/mukul-srv/hour-zero-sample-app/pull/9 | v1.1.0 | no | - |

| Gate | Tag | Tests | Sonar | Merge allowed | Merged |
|---|---|---|---|---|---|
| https://github.com/mukul-srv/hour-zero-sample-app/pull/8 | v1.0.0 | pass | OK | yes | yes |
| https://github.com/mukul-srv/hour-zero-sample-app/pull/9 | v1.1.0 | pass | OK | yes | yes |

**Needs a human:** nothing

## CVE-2019-10758 (mongo-express)

Remote Code Execution Vulnerability in NPM mongo-express

Awareness: 2026-12-23T06:23:07.903Z

| Release | Exposure | Role | Resolved | Support |
|---|---|---|---|---|
| v0.9.0 | not-exposed | - | - | end-of-support |
| v1.0.0 | not-exposed | - | - | supported |
| v1.1.0 | not-exposed | - | - | supported |

| Release | Import signal | Vendored copies | Base images |
|---|---|---|---|
| v0.9.0 | - | none-found | none listed |
| v1.0.0 | - | none-found | none listed |
| v1.1.0 | - | none-found | none listed |

Static signals: the import signal is not call-graph proof, copies without package.json are not detected, base images are an inventory and not a CVE scan.

| Fix PR | Tag | Needs human | Note |
|---|---|---|---|

| Gate | Tag | Tests | Sonar | Merge allowed | Merged |
|---|---|---|---|---|---|

**Needs a human:** nothing

## CVE-2025-54313 (eslint-config-prettier)

eslint-config-prettier, eslint-plugin-prettier, synckit, @pkgr/core, napi-postinstall have embedded malicious code

Awareness: 2026-12-23T07:15:45.801Z

| Release | Exposure | Role | Resolved | Support |
|---|---|---|---|---|
| v0.9.0 | exposed | dev | 8.10.1 | end-of-support |
| v1.0.0 | not-exposed | dev | 8.10.0 | supported |
| v1.1.0 | not-exposed | dev | 9.1.0 | supported |

| Release | Import signal | Vendored copies | Base images |
|---|---|---|---|
| v0.9.0 | not-imported | none-found | none listed |
| v1.0.0 | - | none-found | none listed |
| v1.1.0 | - | none-found | none listed |

Static signals: the import signal is not call-graph proof, copies without package.json are not detected, base images are an inventory and not a CVE scan.

| Fix PR | Tag | Needs human | Note |
|---|---|---|---|

| Gate | Tag | Tests | Sonar | Merge allowed | Merged |
|---|---|---|---|---|---|

**Needs a human:** nothing

## CVE-2026-140097 (vite)

Vite: Network-exposed development server permits remote code execution

Awareness: 2026-12-23T08:50:30.029Z

| Release | Exposure | Role | Resolved | Support |
|---|---|---|---|---|
| v0.9.0 | exposed | dev | 4.5.0 | end-of-support |
| v1.0.0 | exposed | dev | 5.4.10 | supported |
| v1.1.0 | exposed | dev | 6.2.3 | supported |

| Release | Import signal | Vendored copies | Base images |
|---|---|---|---|
| v0.9.0 | not-imported | none-found | none listed |
| v1.0.0 | not-imported | none-found | none listed |
| v1.1.0 | not-imported | none-found | none listed |

Static signals: the import signal is not call-graph proof, copies without package.json are not detected, base images are an inventory and not a CVE scan.

| Fix PR | Tag | Needs human | Note |
|---|---|---|---|
| https://github.com/mukul-srv/hour-zero-sample-app/pull/10 | v1.0.0 | yes | major bump, no backport; supersedes CVE-2025-31125:v1.0.0 |
| https://github.com/mukul-srv/hour-zero-sample-app/pull/11 | v1.1.0 | no | supersedes CVE-2025-31125:v1.1.0 |

| Gate | Tag | Tests | Sonar | Merge allowed | Merged |
|---|---|---|---|---|---|
| https://github.com/mukul-srv/hour-zero-sample-app/pull/10 | v1.0.0 | pass | OK | no | no |
| https://github.com/mukul-srv/hour-zero-sample-app/pull/11 | v1.1.0 | pass | OK | yes | yes |

**Needs a human:** 
- v1.0.0: fix needs a human (major bump, no backport)
- v1.0.0: merge blocked (tests pass, gate OK)

## CVE-2025-68613 (n8n)

n8n Vulnerable to Remote Code Execution via Expression Injection

Awareness: 2026-12-23T09:32:36.310Z

| Release | Exposure | Role | Resolved | Support |
|---|---|---|---|---|
| v0.9.0 | not-exposed | - | - | end-of-support |
| v1.0.0 | not-exposed | - | - | supported |
| v1.1.0 | not-exposed | - | - | supported |

| Release | Import signal | Vendored copies | Base images |
|---|---|---|---|
| v0.9.0 | - | none-found | none listed |
| v1.0.0 | - | none-found | none listed |
| v1.1.0 | - | none-found | none listed |

Static signals: the import signal is not call-graph proof, copies without package.json are not detected, base images are an inventory and not a CVE scan.

| Fix PR | Tag | Needs human | Note |
|---|---|---|---|

| Gate | Tag | Tests | Sonar | Merge allowed | Merged |
|---|---|---|---|---|---|

**Needs a human:** nothing

## CVE-2025-11953 (@react-native-community/cli)

@react-native-community/cli has arbitrary OS command injection

Awareness: 2026-12-23T09:53:39.471Z

| Release | Exposure | Role | Resolved | Support |
|---|---|---|---|---|
| v0.9.0 | not-exposed | - | - | end-of-support |
| v1.0.0 | not-exposed | - | - | supported |
| v1.1.0 | not-exposed | - | - | supported |

| Release | Import signal | Vendored copies | Base images |
|---|---|---|---|
| v0.9.0 | - | none-found | none listed |
| v1.0.0 | - | none-found | none listed |
| v1.1.0 | - | none-found | none listed |

Static signals: the import signal is not call-graph proof, copies without package.json are not detected, base images are an inventory and not a CVE scan.

| Fix PR | Tag | Needs human | Note |
|---|---|---|---|

| Gate | Tag | Tests | Sonar | Merge allowed | Merged |
|---|---|---|---|---|---|

**Needs a human:** nothing

## Summary

9 advisories tracked. 1 need a human.
