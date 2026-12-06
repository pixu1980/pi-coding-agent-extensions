# Architecture Decision Records

Every decision this project has taken, newest first. The numbered files in
this directory are the source of truth; this index is generated from them by
`rule_tool_process_adr`, so editing it by hand is work the next call throws away.

## Index

| #                                                                                              | Title                                                                                            | Date       | Status     | Tags                                                                       |
| ---------------------------------------------------------------------------------------------- | ------------------------------------------------------------------------------------------------ | ---------- | ---------- | -------------------------------------------------------------------------- |
| [023](023-pin-the-host-to-the-pi-1-7-line-with-a-tilde-and-keep-peer-ranges-wildcard.md)       | Pin the host to the pi 1.7 line with a tilde and keep peer ranges wildcard                       | 2026-12-06 | accepted   | dependencies, packaging, pi, typescript, quality-gate, versioning          |
| [022](022-give-every-pi-session-a-socket-endpoint-and-a-registry-record-for-inter-session-.md) | Give every pi session a socket endpoint and a registry record for inter-session messaging        | 2026-12-06 | accepted   | pi-intercom, transport, ipc, unix-socket, registry, security, architecture |
| [021](021-pin-the-host-at-1-6-0-and-gate-type-checking-across-all-nine-packages.md)            | Pin the host at ^1.6.0 and gate type checking across all nine packages                           | 2026-11-27 | superseded | dependencies, packaging, pi, typescript, quality-gate                      |
| [020](020-render-the-session-name-on-the-editor-s-top-border-instead-of-the-footer.md)         | Render the session name on the editor's top border instead of the footer                         | 2026-11-27 | accepted   | pi-statusline, tui, editor, session-name, pi                               |
| [019](019-delegate-lyceum-to-pi-s-openai-completions-api-and-overlay-a-bundled-catalog-wit.md) | Delegate Lyceum to pi's openai-completions API and overlay a bundled catalog with live discovery | 2026-11-27 | accepted   | pi-lyceum, provider, openai-completions, models, discovery, security       |
| [018](018-keep-pi-mcp-unpublished-with-three-independent-stops-not-one-manifest-field.md)      | Keep pi-mcp unpublished with three independent stops, not one manifest field                     | 2026-10-01 | accepted   | pi-mcp, deprecation, release, npm, packaging, testing                      |
| [017](017-deprecate-pi-mcp-in-favor-of-pi-s-built-in-mcp-support.md)                           | Deprecate pi-mcp in favor of pi's built-in MCP support                                           | 2026-10-01 | accepted   | pi-mcp, mcp, deprecation, release, packaging                               |
| [016](016-use-a-wildcard-peer-range-for-every-host-provided-pi-package-and-pin-the-host-in.md) | Use a wildcard peer range for every host-provided pi package and pin the host in devDependencies | 2026-10-01 | superseded | dependencies, packaging, pi, peer-dependencies, typebox, testing           |
| [015](015-declare-host-provided-pi-packages-as-peers-never-as-dependencies.md)                 | Declare host-provided pi packages as peers, never as dependencies                                | 2026-10-01 | accepted   | dependencies, packaging, pi, typebox, peer-dependencies                    |
| [014](014-commit-the-app-bridge-browser-bundle-built-by-a-pinned-script.md)                    | Commit the app bridge browser bundle, built by a pinned script                                   | 2026-09-16 | accepted   | build, pi-mcp, bundle, supply-chain, reproducibility                       |
| [013](013-publish-locally-without-ci-and-accept-the-provenance-gap.md)                         | Publish locally without CI and accept the provenance gap                                         | 2026-09-16 | accepted   | release, supply-chain, npm, ci, policy, oss, provenance                    |
| [012](012-remove-the-dependency-cooldown-and-consume-the-newest-dependency-versions.md)        | Remove the dependency cooldown and consume the newest dependency versions                        | 2026-09-15 | accepted   | dependencies, supply-chain, npm, pnpm, policy, oss                         |
| [011](011-keep-a-fork-s-upstream-copyright-notice-instead-of-homogenizing-package-license-.md) | Keep a fork's upstream copyright notice instead of homogenizing package LICENSE files            | 2026-09-15 | accepted   | licensing, compliance, npm, packaging, oss, forks                          |
| [010](010-keep-a-free-plan-model-discovery-failure-off-the-startup-banner.md)                  | Keep a Free-plan model discovery failure off the startup banner                                  | 2026-09-15 | accepted   | pi-cursor, cursor-sdk, models, diagnostics                                 |
| [009](009-publish-the-local-cursor-model-catalog-to-the-sdk-instead-of-relying-on-the-clou.md) | Publish the local Cursor model catalog to the SDK instead of relying on the Cloud catalog        | 2026-09-15 | accepted   | pi-cursor, cursor-sdk, models, environment-variables                       |
| [008](008-make-the-pi-sessions-listing-cache-filesystem-free-with-explicit-invalidation.md)    | Make the pi-sessions listing cache filesystem-free with explicit invalidation                    | 2026-09-15 | accepted   | performance, caching, pi-sessions, invalidation                            |
| [007](007-lazy-startup-graph-verified-by-bench-in-pi-mcp.md)                                   | Lazy startup graph verified by bench in pi-mcp                                                   | 2026-09-15 | accepted   | architecture, performance, pi-mcp, startup                                 |
| [006](006-bounded-concurrent-reconnect-and-coalesced-panel-renders.md)                         | Bounded concurrent reconnect and coalesced panel renders                                         | 2026-09-15 | accepted   | architecture, performance, pi-mcp, backpressure                            |
| [005](005-cache-counters-and-explicit-invalidation-contracts.md)                               | Cache counters and explicit invalidation contracts                                               | 2026-09-15 | accepted   | architecture, performance, caching, observability                          |
| [004](004-bounded-session-discovery-in-pi-sessions.md)                                         | Bounded session discovery in pi-sessions                                                         | 2026-09-15 | accepted   | architecture, performance, pi-sessions                                     |
| [003](003-read-through-metadata-cache-for-pi-mcp.md)                                           | Read-through metadata cache for pi-mcp                                                           | 2026-09-15 | accepted   | architecture, performance, pi-mcp, caching                                 |
| [002](002-async-secret-command-resolution-in-pi-mcp.md)                                        | Async secret command resolution in pi-mcp                                                        | 2026-09-15 | accepted   | architecture, performance, pi-mcp                                          |
| [001](001-stale-while-revalidate-for-statusline-render-path-caches.md)                         | Stale-while-revalidate for statusline render-path caches                                         | 2026-09-14 | accepted   | architecture, performance, pi-statusline                                   |

## What each decision says

The opening sentence of each decision and of what it cost, lifted from the
file. Where a line stops short the rest is in the ADR.

| ADR                                                                                            | Decision                                                                                                                                                                                                                        | Consequence                                                                                                                                                                                                                     |
| ---------------------------------------------------------------------------------------------- | ------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- | ------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| [023](023-pin-the-host-to-the-pi-1-7-line-with-a-tilde-and-keep-peer-ranges-wildcard.md)       | Every @earendil-works devDependency in all ten packages moves to ~1.7.0, and every lockfile resolves 1.7.0. Peer ranges stay "*" as ADR 016 set, and no host package becomes a runtime dependency as ADR 015 set.               | Buys: the suite and the typecheck run against the host the maintainer runs, so a host drift is caught by `pnpm typecheck:all` instead of by a bug report.                                                                       |
| [022](022-give-every-pi-session-a-socket-endpoint-and-a-registry-record-for-inter-session-.md) | Each session binds its own unix domain socket whose short /tmp path respects the ~100-byte socket limit, and writes one owner-only JSON record per session under getAgentDir()/intercom/peers/. A send is one connection...     | Buys: no daemon to supervise, no port, no shared mutable state beyond the registry, and a crash on either side is recovered by PID pruning; the receiver decides how a peer interrupts it; and registry directory 0700 plus...  |
| [021](021-pin-the-host-at-1-6-0-and-gate-type-checking-across-all-nine-packages.md)            | Every @earendil-works devDependency in all nine packages moves from 0.99.1 to ^1.6.0, and each lockfile resolves 1.6.1. Peer ranges stay "*" as ADR 016 set.                                                                    | Buys: host drift is now caught by a command rather than by a release.                                                                                                                                                           |
| [020](020-render-the-session-name-on-the-editor-s-top-border-instead-of-the-footer.md)         | Mirror the session name on the right edge of the editor's top border, opposite pi's status block, from a CustomEditor subclass that overrides the protected renderTopBorder hook and calls super first.                         | Buys: the label inherits pi's own border composition, so the spinner, the `↑ N more` overflow label and app keybindings keep working untouched; a rename appears without reloading extensions; and nothing is drawn for...      |
| [019](019-delegate-lyceum-to-pi-s-openai-completions-api-and-overlay-a-bundled-catalog-wit.md) | Register a complete pi provider that delegates every chat turn to pi-ai's openai-completions implementation and ships a bundled catalog snapshot (16 chat models; the embedding model excluded) with context windows,...        | Buys: chat traffic uses the host transport (no custom streaming code to keep in sync), the model list is priced and usable offline, a discovery failure cannot empty the picker, and exactly one host is reachable from this... |
| [018](018-keep-pi-mcp-unpublished-with-three-independent-stops-not-one-manifest-field.md)      | Keep pi-mcp unpublished through three stops that fail independently: the manifest carries both `private: true` and a non-empty `deprecated` message; `scripts/release.mjs` skips the package on either key before the...        | Buys: three independent stops. release.mjs, the only publish path in this repository, skips the package on `private` before it reaches the publish step; the registry flag tells every consumer, in the install output, that... |
| [017](017-deprecate-pi-mcp-in-favor-of-pi-s-built-in-mcp-support.md)                           | Mark pi-mcp deprecated and make the deprecation durable.                                                                                                                                                                        | Buys: the built-in mcp extension and its /mcp command load again for anyone who had pi-mcp installed, pi stops maintaining a shadow of a core feature, and the release loop can no longer republish the fork by accident.       |
| [016](016-use-a-wildcard-peer-range-for-every-host-provided-pi-package-and-pin-the-host-in.md) | Every host-provided package is declared in peerDependencies with a "*" range, matching pi's own guidance, and the host is pinned in devDependencies at the installed version, 0.99.1, so local typecheck and the package...     | Buys: the peer range stops making a claim the repository cannot support, the tested host is visible and reproducible, and the two facts - what may load, and what was verified - live where each belongs.                       |
| [015](015-declare-host-provided-pi-packages-as-peers-never-as-dependencies.md)                 | Split the two cases by whether pi itself supplies the module.                                                                                                                                                                   | Buys: pi stops reporting the extension warning, the extension loader maps typebox to its single bundled copy at runtime, and no duplicate typebox classes, registries or initialization work can be created by a physical...    |
| [014](014-commit-the-app-bridge-browser-bundle-built-by-a-pinned-script.md)                    | Commit the bundle, and build it with a script that is part of the repository.                                                                                                                                                   | Buys: the file served to the UI always corresponds to the dependency version the package pins, and that correspondence is enforced rather than hoped for.                                                                       |
| [013](013-publish-locally-without-ci-and-accept-the-provenance-gap.md)                         | Keep publishing locally with no CI, and stop treating the provenance gap as a gap to be closed.                                                                                                                                 | Buys: one person can cut a release without a runner, a secret store or a third-party action in the release path, which removes the class of attack that targets CI workflows and the tokens they hold.                          |
| [012](012-remove-the-dependency-cooldown-and-consume-the-newest-dependency-versions.md)        | Remove the cooldown.                                                                                                                                                                                                            | Buys: the configuration stops fighting the working method.                                                                                                                                                                      |
| [011](011-keep-a-fork-s-upstream-copyright-notice-instead-of-homogenizing-package-license-.md) | Pin the exception in the test instead of erasing the difference.                                                                                                                                                                | Buys: all eight published packages now carry the license text in their tarball, so the published artifacts stop breaching the terms they are distributed under, and the check is enforced by `pnpm test` instead of by...       |
| [010](010-keep-a-free-plan-model-discovery-failure-off-the-startup-banner.md)                  | Treat a plan-blocked discovery failure as expected rather than reportable.                                                                                                                                                      | Buys: a Free-plan startup prints nothing about the catalog, so a supported configuration stops looking broken; the explanation stays reachable on demand; other failures keep their diagnostics.                                |
| [009](009-publish-the-local-cursor-model-catalog-to-the-sdk-instead-of-relying-on-the-clou.md) | Keep the Cloud catalog as the live source but stop depending on it.                                                                                                                                                             | pi-cursor runs on a Free Cursor plan, because the Auto model is listed and local validation no longer needs the Cloud catalog.                                                                                                  |
| [008](008-make-the-pi-sessions-listing-cache-filesystem-free-with-explicit-invalidation.md)    | Make the pi-sessions cached path filesystem-free and move freshness to an explicit invalidation contract.                                                                                                                       | The cached listing path is filesystem-free and deterministically invalidated, at the cost of a bounded staleness window.                                                                                                        |
| [007](007-lazy-startup-graph-verified-by-bench-in-pi-mcp.md)                                   | Verify and lock the lazy startup graph with a runnable bench instead of rewriting it: panels stay behind dynamic imports, the bench gates that the heavy panel stays lazy, and the ui-server deferral is documented as an...    | Pi-mcp ships with `bench/startup.bench.mjs` (pnpm bench) proving the heavy interactive panel stays out of the barrel graph (576ms cold after barrel import) and that no panel module regresses to eager.                        |
| [006](006-bounded-concurrent-reconnect-and-coalesced-panel-renders.md)                         | Make reconnect concurrent with a bounded limit, per-attempt timeout with abort, and jittered exponential backoff per server; coalesce panel renders through a single microtask scheduler (createRenderCoalescer) wired at...    | checkConnections is public and takes an optional lifecycle options object (connectTimeoutMs, backoffBaseMs, backoffMaxMs, reconnectLimit) with defaults 20s/1s/60s/4. Reconnects now run concurrently with a per-attempt...     |
| [005](005-cache-counters-and-explicit-invalidation-contracts.md)                               | Add per-cache counters with stats getters, a /statusline debug command that prints hit rates, explicit branch-change invalidation wired into the footer onBranchChange hook, and an identity-keyed read-through memory cache... | Each cache exposes its own stats getter (getGitCacheStats, getProjectPathStats, getMcpStats, getMetadataCacheStats, getNpxCacheStats) with a /statusline debug command printing hit rates.                                      |
| [004](004-bounded-session-discovery-in-pi-sessions.md)                                         | Bound session discovery: top-k candidate selection by mtime (binary-search insert capped at MAX_SESSIONS), a per-file scan cap (MAX_SESSION_SCAN_LINES), an explicit concurrency limit with documented backpressure on the...   | findSessionCandidates keeps at most MAX_SESSIONS candidates via binary-search insert (memory O(500)); parseSessionFileAsync stops scanning a file at MAX_SESSION_SCAN_LINES (50k) so pathological JSONL files are never read... |
| [003](003-read-through-metadata-cache-for-pi-mcp.md)                                           | Add an identity-keyed read-through memory cache to loadMetadataCache (key: mtimeMs + size), invalidated on every saveMetadataCache, with getMetadataCacheStats() counters and shallow-copy return to prevent caller mutation... | loadMetadataCache reads the file at most once per identity change instead of once per call; repeated calls on an unchanged file are served from memory with a shallow copy defense. saveMetadataCache invalidates the memory... |
| [002](002-async-secret-command-resolution-in-pi-mcp.md)                                        | Replace spawnSync with async node:child_process exec in resolveCommandSecret, resolved under a 10s timeout and 1MiB cap with the identical error shapes; resolveCommandSecretsRecord aggregates with parallelLimit at...        | resolveCommandSecret and resolveCommandSecretsRecord are now async; callers in _server-manager.ts (connect/createConnection/createHttpTransport) and _mcp-oauth-provider.ts await them.                                         |
| [001](001-stale-while-revalidate-for-statusline-render-path-caches.md)                         | Serve stale-while-revalidate from lib/_git.ts and lib/_helpers.ts: fresh hits served from cache, stale hits served while an async execFile refresh runs, cold misses served a neutral fallback (no git, bare dirname) while...  | First frame after cold start or cwd change renders without git/project detail until the backfill lands (~100ms); force=true synchronous query retained for tests and explicit invalidation.                                     |

## By theme

Tags carried by 3 or more decisions. A decision appears under every
theme it carries, and the early ADRs that predate the tag field are listed last.

### architecture

- [022](022-give-every-pi-session-a-socket-endpoint-and-a-registry-record-for-inter-session-.md) Give every pi session a socket endpoint and a registry record for inter-session messaging
- [007](007-lazy-startup-graph-verified-by-bench-in-pi-mcp.md) Lazy startup graph verified by bench in pi-mcp
- [006](006-bounded-concurrent-reconnect-and-coalesced-panel-renders.md) Bounded concurrent reconnect and coalesced panel renders
- [005](005-cache-counters-and-explicit-invalidation-contracts.md) Cache counters and explicit invalidation contracts
- [004](004-bounded-session-discovery-in-pi-sessions.md) Bounded session discovery in pi-sessions
- [003](003-read-through-metadata-cache-for-pi-mcp.md) Read-through metadata cache for pi-mcp
- [002](002-async-secret-command-resolution-in-pi-mcp.md) Async secret command resolution in pi-mcp
- [001](001-stale-while-revalidate-for-statusline-render-path-caches.md) Stale-while-revalidate for statusline render-path caches

### performance

- [008](008-make-the-pi-sessions-listing-cache-filesystem-free-with-explicit-invalidation.md) Make the pi-sessions listing cache filesystem-free with explicit invalidation
- [007](007-lazy-startup-graph-verified-by-bench-in-pi-mcp.md) Lazy startup graph verified by bench in pi-mcp
- [006](006-bounded-concurrent-reconnect-and-coalesced-panel-renders.md) Bounded concurrent reconnect and coalesced panel renders
- [005](005-cache-counters-and-explicit-invalidation-contracts.md) Cache counters and explicit invalidation contracts
- [004](004-bounded-session-discovery-in-pi-sessions.md) Bounded session discovery in pi-sessions
- [003](003-read-through-metadata-cache-for-pi-mcp.md) Read-through metadata cache for pi-mcp
- [002](002-async-secret-command-resolution-in-pi-mcp.md) Async secret command resolution in pi-mcp
- [001](001-stale-while-revalidate-for-statusline-render-path-caches.md) Stale-while-revalidate for statusline render-path caches

### packaging

- [023](023-pin-the-host-to-the-pi-1-7-line-with-a-tilde-and-keep-peer-ranges-wildcard.md) Pin the host to the pi 1.7 line with a tilde and keep peer ranges wildcard
- [021](021-pin-the-host-at-1-6-0-and-gate-type-checking-across-all-nine-packages.md) Pin the host at ^1.6.0 and gate type checking across all nine packages
- [018](018-keep-pi-mcp-unpublished-with-three-independent-stops-not-one-manifest-field.md) Keep pi-mcp unpublished with three independent stops, not one manifest field
- [017](017-deprecate-pi-mcp-in-favor-of-pi-s-built-in-mcp-support.md) Deprecate pi-mcp in favor of pi's built-in MCP support
- [016](016-use-a-wildcard-peer-range-for-every-host-provided-pi-package-and-pin-the-host-in.md) Use a wildcard peer range for every host-provided pi package and pin the host in devDependencies
- [015](015-declare-host-provided-pi-packages-as-peers-never-as-dependencies.md) Declare host-provided pi packages as peers, never as dependencies
- [011](011-keep-a-fork-s-upstream-copyright-notice-instead-of-homogenizing-package-license-.md) Keep a fork's upstream copyright notice instead of homogenizing package LICENSE files

### pi-mcp

- [018](018-keep-pi-mcp-unpublished-with-three-independent-stops-not-one-manifest-field.md) Keep pi-mcp unpublished with three independent stops, not one manifest field
- [017](017-deprecate-pi-mcp-in-favor-of-pi-s-built-in-mcp-support.md) Deprecate pi-mcp in favor of pi's built-in MCP support
- [014](014-commit-the-app-bridge-browser-bundle-built-by-a-pinned-script.md) Commit the app bridge browser bundle, built by a pinned script
- [007](007-lazy-startup-graph-verified-by-bench-in-pi-mcp.md) Lazy startup graph verified by bench in pi-mcp
- [006](006-bounded-concurrent-reconnect-and-coalesced-panel-renders.md) Bounded concurrent reconnect and coalesced panel renders
- [003](003-read-through-metadata-cache-for-pi-mcp.md) Read-through metadata cache for pi-mcp
- [002](002-async-secret-command-resolution-in-pi-mcp.md) Async secret command resolution in pi-mcp

### dependencies

- [023](023-pin-the-host-to-the-pi-1-7-line-with-a-tilde-and-keep-peer-ranges-wildcard.md) Pin the host to the pi 1.7 line with a tilde and keep peer ranges wildcard
- [021](021-pin-the-host-at-1-6-0-and-gate-type-checking-across-all-nine-packages.md) Pin the host at ^1.6.0 and gate type checking across all nine packages
- [016](016-use-a-wildcard-peer-range-for-every-host-provided-pi-package-and-pin-the-host-in.md) Use a wildcard peer range for every host-provided pi package and pin the host in devDependencies
- [015](015-declare-host-provided-pi-packages-as-peers-never-as-dependencies.md) Declare host-provided pi packages as peers, never as dependencies
- [012](012-remove-the-dependency-cooldown-and-consume-the-newest-dependency-versions.md) Remove the dependency cooldown and consume the newest dependency versions

### pi

- [023](023-pin-the-host-to-the-pi-1-7-line-with-a-tilde-and-keep-peer-ranges-wildcard.md) Pin the host to the pi 1.7 line with a tilde and keep peer ranges wildcard
- [021](021-pin-the-host-at-1-6-0-and-gate-type-checking-across-all-nine-packages.md) Pin the host at ^1.6.0 and gate type checking across all nine packages
- [020](020-render-the-session-name-on-the-editor-s-top-border-instead-of-the-footer.md) Render the session name on the editor's top border instead of the footer
- [016](016-use-a-wildcard-peer-range-for-every-host-provided-pi-package-and-pin-the-host-in.md) Use a wildcard peer range for every host-provided pi package and pin the host in devDependencies
- [015](015-declare-host-provided-pi-packages-as-peers-never-as-dependencies.md) Declare host-provided pi packages as peers, never as dependencies

### npm

- [018](018-keep-pi-mcp-unpublished-with-three-independent-stops-not-one-manifest-field.md) Keep pi-mcp unpublished with three independent stops, not one manifest field
- [013](013-publish-locally-without-ci-and-accept-the-provenance-gap.md) Publish locally without CI and accept the provenance gap
- [012](012-remove-the-dependency-cooldown-and-consume-the-newest-dependency-versions.md) Remove the dependency cooldown and consume the newest dependency versions
- [011](011-keep-a-fork-s-upstream-copyright-notice-instead-of-homogenizing-package-license-.md) Keep a fork's upstream copyright notice instead of homogenizing package LICENSE files

### caching

- [008](008-make-the-pi-sessions-listing-cache-filesystem-free-with-explicit-invalidation.md) Make the pi-sessions listing cache filesystem-free with explicit invalidation
- [005](005-cache-counters-and-explicit-invalidation-contracts.md) Cache counters and explicit invalidation contracts
- [003](003-read-through-metadata-cache-for-pi-mcp.md) Read-through metadata cache for pi-mcp

### models

- [019](019-delegate-lyceum-to-pi-s-openai-completions-api-and-overlay-a-bundled-catalog-wit.md) Delegate Lyceum to pi's openai-completions API and overlay a bundled catalog with live discovery
- [010](010-keep-a-free-plan-model-discovery-failure-off-the-startup-banner.md) Keep a Free-plan model discovery failure off the startup banner
- [009](009-publish-the-local-cursor-model-catalog-to-the-sdk-instead-of-relying-on-the-clou.md) Publish the local Cursor model catalog to the SDK instead of relying on the Cloud catalog

### oss

- [013](013-publish-locally-without-ci-and-accept-the-provenance-gap.md) Publish locally without CI and accept the provenance gap
- [012](012-remove-the-dependency-cooldown-and-consume-the-newest-dependency-versions.md) Remove the dependency cooldown and consume the newest dependency versions
- [011](011-keep-a-fork-s-upstream-copyright-notice-instead-of-homogenizing-package-license-.md) Keep a fork's upstream copyright notice instead of homogenizing package LICENSE files

### release

- [018](018-keep-pi-mcp-unpublished-with-three-independent-stops-not-one-manifest-field.md) Keep pi-mcp unpublished with three independent stops, not one manifest field
- [017](017-deprecate-pi-mcp-in-favor-of-pi-s-built-in-mcp-support.md) Deprecate pi-mcp in favor of pi's built-in MCP support
- [013](013-publish-locally-without-ci-and-accept-the-provenance-gap.md) Publish locally without CI and accept the provenance gap

### supply-chain

- [014](014-commit-the-app-bridge-browser-bundle-built-by-a-pinned-script.md) Commit the app bridge browser bundle, built by a pinned script
- [013](013-publish-locally-without-ci-and-accept-the-provenance-gap.md) Publish locally without CI and accept the provenance gap
- [012](012-remove-the-dependency-cooldown-and-consume-the-newest-dependency-versions.md) Remove the dependency cooldown and consume the newest dependency versions

## Operating rules

- Write an ADR with rule_tool_process_adr when the project ADR policy allows it (default: at handoff; mid-task only under full).
- Never rewrite an accepted decision. Supersede it with a new one that says why.
- Never edit this file. Edit the ADR and let the next call regenerate it.
