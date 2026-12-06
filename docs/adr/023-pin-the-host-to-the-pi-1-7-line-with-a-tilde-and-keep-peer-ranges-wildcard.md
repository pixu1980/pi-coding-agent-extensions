# 023: Pin the host to the pi 1.7 line with a tilde and keep peer ranges wildcard

- **Date**: 2026-12-06
- **Status**: accepted
- **Supersedes**: [021]
- **Tags**: dependencies, packaging, pi, typescript, quality-gate, versioning
- **Author**: Emiliano Pisu <pisuemiliano.1980@gmail.com>

## Context

ADR 021 pinned every @earendil-works devDependency at ^1.6.0, and the lockfiles resolved 1.6.1. The pi that extensions actually run on is now 1.7.0, and a caret range resolves 1.8.0 on a fresh install, so the "pin" no longer names the host the suites and typechecks run against. Extension types are supplied by the host, so a gate that runs against an older minor than the runtime misses exactly the drift it exists to catch.

## Decision

Every @earendil-works devDependency in all ten packages moves to ~1.7.0, and every lockfile resolves 1.7.0. Peer ranges stay "*" as ADR 016 set, and no host package becomes a runtime dependency as ADR 015 set. The range is a tilde rather than a caret because a pi minor release can change extension-visible types, which is precisely what this gate has to notice; patch releases are still picked up without a manual bump.

## Consequences

Buys: the suite and the typecheck run against the host the maintainer runs, so a host drift is caught by `pnpm typecheck:all` instead of by a bug report. Costs: every pi minor release needs a deliberate manifest bump in ten packages plus new lockfiles, and `pnpm outdated` reports newer host versions on purpose, which is noise a reader has to recognise as intended.

## What would end this

pi states a compatibility guarantee for extension-visible types across minor releases, or a major release ships a migration path that makes a single range meaningful again.

## Alternatives Considered

1. Keep ^1.6.0 and rely on the lockfiles: rejected because a fresh install upgrades to the newest minor, so the effective baseline depends on when someone ran pnpm install.
1. Pin the host exactly at 1.7.0: rejected because a patch release with a type or runtime fix would need a manifest edit per package to be picked up.
1. Track the newest host continuously with no range: rejected because a gate that always runs against an unreviewed host reports drift as a broken suite.
