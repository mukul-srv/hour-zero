# Static platform inventory

`inventory(files)` reads supplied text only. It never runs repository code, installs packages, follows references or fetches data. `isManifest(path)` selects the same filenames at any depth. One component represents a distinct name/version per source file, not an installation count. Warnings identify files with skipped or unresolved declarations. An empty inventory is **unknown**, not evidence of safety.

- **npm** — `package-lock.json` and `npm-shrinkwrap.json`: installed `packages` entries (v2/v3) or nested `dependencies` (v1). Includes development and optional packages. Skips the root, workspace links and non-semver sources; `package.json` ranges alone are not pins.
- **PyPI** — `requirements.txt` and variants such as `requirements-dev.txt`: exact `==` pins, including extras and common hash continuations. Names use lowercase and normalized hyphens. Includes conditional pins without evaluating markers. No wildcard, include, constraint or URL resolution.
- **Maven** — `pom.xml`: direct `project/dependencies` as `groupId:artifactId`, with literal versions or a single local `${property}`. This is a limited element reader, not XML validation or an effective POM. No external declarations, parent inheritance, profiles, plugins, managed versions, ranges or transitive resolution.
- **Go** — `go.mod`: single and grouped `require` directives, including indirect entries. Versions have one leading `v`. These are requested versions; replacements, exclusions and module graph selection are not applied.
- **OCI** — Dockerfile, Containerfile, dot-suffixed variants and `*.Dockerfile`: literal `FROM` references, excluding `scratch` and prior stages. Keeps registry ports. A full `sha256:…` digest takes precedence over a tag. Tags are mutable. No default `latest`, argument expansion, layer inspection or registry lookup. Parsing stops at possible heredocs.

These readers target common syntax, not full language grammars. Unsupported files are ignored; novel syntax or malformed input can cause omissions or false matches. A warning-free inventory does not establish complete coverage, runtime use or vulnerability status.
