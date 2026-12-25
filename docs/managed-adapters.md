# Offline managed dependency drafts

These adapters produce review-only changes, not build or behavior verification. Use a trusted Linux sandbox image with `sed`, `cat`, no network, and the required tools and caches. Stage only the files listed below. Never copy repository settings, wrappers, build extensions or scripts. A missing cache entry, unsupported layout or unexpected output rejects the draft.

Each manifest must contain just one direct dependency, with no transitives in the resulting graph. Use increasing three-part numeric versions (up to nine digits per part, no leading zeros). The old version must occur once in the manifest. See `test/verification-managed.test.ts` for accepted formatting.

- `ruby`: `Gemfile` with the HTTPS RubyGems source and one double-quoted `gem` pin; LF-only `Gemfile.lock` with just the ruby platform and Bundler 2.x. Supply the matching Bundler and a local gem cache. `bundle lock --local` must change only the two lock versions.
- `maven`: `pom.xml` with model 4.0.0, project coordinates and one literal dependency, in that order. Request `groupId:artifactId`. Preload the Maven dependency plugin 3.8.1 and its dependencies plus package metadata. The offline dependency tree must show exactly one compile JAR. This checks selection, not JAR availability or compilation. Only the POM is returned.
- `dotnet`: `App.csproj` with Microsoft.NET.Sdk, net8.0 and a single `PackageReference` using `Version="[1.2.3]"` (bare versions are minima). Supply a .NET 8 SDK and local `/nuget` feed. Require a version 1 `packages.lock.json` in NuGet's two-space LF format before and after restore. The adapter checks the requested range, resolved version and hash shape, not package provenance.

The tests simulate sandbox output; verify real command and serialization compatibility against each approved image before deployment.
