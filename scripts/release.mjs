#!/usr/bin/env node

/**
 * release.mjs
 *
 * Releases ALL extensions (non-private packages in packages/) but ONLY
 * those that have changes since their last git tag (identified as
 * <package-name>@<current-version>).
 *
 * "Changes" means release-worthy files under packages/<pkg> — anything
 * except the auto-generated CHANGELOG.md, which is regenerated per release
 * and contains cross-package entries, so non-functional changelog rewrites
 * do NOT trigger a release.
 *
 * For each changed package:
 *   1. Local commit-and-tag-version --no-verify --tag-prefix "<name>@"
 *      → bump semver, CHANGELOG, commit + tag
 *   2. Push the tag
 *   3. npm publish locally with the user's npm credentials
 *
 * Usage:
 *   node scripts/release.mjs
 *   node scripts/release.mjs --dry-run            (simulation only)
 *   node scripts/release.mjs --force / -f         (force release even without changes)
 */

import { existsSync, readdirSync, readFileSync } from 'node:fs';
import { join } from 'node:path';
import { execSync } from 'node:child_process';
import { fileURLToPath } from 'node:url';
import {
  ensureNpmAuthentication,
  ghReleaseCommand,
  releaseSummaryLines,
  releaseWorthyChanges,
  standardVersionCommand,
} from './release-helpers.mjs';

const __dirname = fileURLToPath(new URL('.', import.meta.url));
const ROOT = join(__dirname, '..');
const PACKAGES_DIR = join(ROOT, 'packages');

const isDryRun = process.argv.includes('--dry-run') || process.argv.includes('-n');
const isForced = process.argv.includes('--force') || process.argv.includes('-f');

// ── Helper: runs a command and returns stdout, or throws ──────────────
function exec(cmd, opts = {}) {
  return execSync(cmd, { cwd: ROOT, stdio: 'pipe', encoding: 'utf-8', ...opts });
}

function execIn(pkgDir, cmd, opts = {}) {
  return execSync(cmd, { cwd: pkgDir, stdio: 'inherit', encoding: 'utf-8', ...opts });
}

// ── Helper: does the git tag exist? ────────────────────────────────────
function tagExists(tag) {
  try {
    exec(`git rev-parse "${tag}"`, { stdio: 'pipe' });
    return true;
  } catch {
    return false;
  }
}

// ── Helper: is the working tree clean? ─────────────────────────────────
function isWorkingTreeClean() {
  try {
    const status = exec(`git status --porcelain`, { stdio: 'pipe' }).trim();
    return status.length === 0;
  } catch {
    return false;
  }
}

// ── Main ──────────────────────────────────────────────────────────────
console.log('═══════════════════════════════════════════');
console.log('  release — extension publishing');
console.log(`  dry-run: ${isDryRun ? '✓' : '✗'}`);
console.log(`  force:   ${isForced ? '✓' : '✗'}`);
console.log('═══════════════════════════════════════════\n');

if (!isWorkingTreeClean()) {
  if (isDryRun) {
    console.log('⚠  Working tree is dirty — dry-run proceeds anyway (no real changes).\n');
  } else {
    console.error('✗ Working tree is not clean. Commit or stash before releasing.');
    process.exit(1);
  }
}

if (!isDryRun) {
  try {
    ensureNpmAuthentication({
      whoami: () => exec('npm whoami'),
      login: () =>
        execIn(ROOT, 'npm login', {
          stdio: 'inherit',
        }),
      log: console.log,
    });
  } catch (err) {
    console.error(`✗ ${err.message}`);
    process.exit(1);
  }
}

const packages = readdirSync(PACKAGES_DIR, { withFileTypes: true })
  .filter((d) => d.isDirectory())
  .map((d) => d.name);

let released = 0;
let wouldRelease = 0;
let skipped = 0;

for (const pkg of packages) {
  const pkgPath = join(PACKAGES_DIR, pkg);
  const pkgJsonPath = join(pkgPath, 'package.json');

  let pkgJson;
  try {
    pkgJson = JSON.parse(readFileSync(pkgJsonPath, 'utf-8'));
  } catch {
    console.log(`⚠  ${pkg}: invalid package.json, skipped`);
    continue;
  }

  if (pkgJson.private) {
    console.log(`⏭  ${pkgJson.name}: private, skipped`);
    skipped++;
    continue;
  }

  // A deprecated package stays on npm so an existing install keeps resolving,
  // but it is never republished: the deprecation notice is a registry flag set
  // with `npm deprecate`, and a fresh version would need it applied again.
  if (pkgJson.deprecated) {
    console.log(`⏭  ${pkgJson.name}: deprecated, skipped`);
    skipped++;
    continue;
  }

  // ── Dual-use validation (npm contentPolicy) ──
  if (pkgJson.contentPolicy === 'dual-use') {
    const disclosurePath = join(pkgPath, 'DISCLOSURE');
    if (!existsSync(disclosurePath)) {
      console.error(`✗ ${pkgJson.name}: contentPolicy=dual-use but DISCLOSURE not found.`);
      console.error(`  Create packages/${pkg}/DISCLOSURE and try again.`);
      process.exit(1);
    }
    console.log(`   🔒 dual-use: DISCLOSURE present ✓`);
    if (!isDryRun) {
      console.log(`   ⚠  Dual-use publishing requires npm authentication with 2FA.`);
      console.log(`   Make sure the npm account has 2FA enabled.`);
    }
  }

  const name = pkgJson.name;
  const version = pkgJson.version;
  const tag = `${name}@${version}`;

  console.log(`\n── ${name} ────────────────────────────────`);
  console.log(`   current version: ${version}`);

  // A missing tag indicates a first release for this version.
  const isFirstRelease = !tagExists(tag);

  // Check whether the tag already exists
  if (!isFirstRelease) {
    console.log(`   tag found: ${tag}`);

    const changedFiles = releaseWorthyChanges({
      tag,
      pkgDir: `packages/${pkg}`,
      exec,
      manifest: pkgJson,
    });
    const hasChanges = changedFiles !== null && changedFiles.length > 0;

    if (!hasChanges) {
      if (isForced) {
        console.log(`   ⚑ no release-worthy changes but --force present, proceeding anyway`);
      } else {
        console.log(`   ✓ no release-worthy changes, skipped`);
        skipped++;
        continue;
      }
    }
    console.log(`   ↻ release-worthy changes detected (${changedFiles.length}):`);
    for (const changedFile of changedFiles) {
      console.log(`       ${changedFile}`);
    }
  } else {
    console.log(`   ⚑ no tag found, initial release`);
  }

  // ── Release ──
  if (isDryRun) {
    console.log(`   [dry-run] commit-and-tag-version --tag-prefix "${name}@"`);
    execIn(pkgPath, standardVersionCommand(ROOT, name, true, isFirstRelease), { stdio: 'inherit' });
    console.log(`   [dry-run] ${ghReleaseCommand(name, version, 'CHANGELOG.md')}`);
    console.log(`   [dry-run] npm publish --access public (skipped)`);
    wouldRelease++;
  } else {
    try {
      // Bump + tag
      execIn(pkgPath, standardVersionCommand(ROOT, name, false, isFirstRelease), { stdio: 'inherit' });

      // Push tag
      console.log(`   → pushing tag...`);
      execIn(pkgPath, `git push --follow-tags origin main`, { stdio: 'inherit' });

      // The note is created before the publish, so a failed publish never
      // leaves a note pointing at a version npm does not have. The version is
      // re-read because commit-and-tag-version just bumped it.
      const publishedVersion = JSON.parse(readFileSync(pkgJsonPath, 'utf-8')).version;

      console.log(`   → gh release create...`);
      execIn(pkgPath, ghReleaseCommand(name, publishedVersion, 'CHANGELOG.md'), { stdio: 'inherit' });

      // Publish locally using the user's npm credentials.
      console.log(`   → npm publish...`);
      execIn(pkgPath, `npm publish --access public`, { stdio: 'inherit' });

      released++;
      console.log(`   ✅ ${name}: published and tag pushed`);
    } catch (err) {
      console.error(`   ❌ Error during release of ${name}:`, err.message);
      process.exit(1);
    }
  }
}

console.log('\n═══════════════════════════════════════════');
console.log(
  releaseSummaryLines({ released, wouldRelease, skipped, total: packages.length, dryRun: isDryRun }).join('\n')
);
console.log('═══════════════════════════════════════════\n');
