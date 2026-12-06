import { join } from 'node:path';

/**
 * Ensures npm authentication is available before publishing packages.
 *
 * @param {{ whoami: () => void, login: () => void, log?: (message: string) => void }} options
 * @returns {void}
 */
export function ensureNpmAuthentication({ whoami, login, log = () => {} }) {
  try {
    whoami();

    return;
  } catch {
    log('⚠  npm not authenticated. Starting npm login...');
  }

  try {
    login();
    whoami();
  } catch (error) {
    throw new Error('npm login failed.', { cause: error });
  }
}

/**
 * Lists the files under `pkgDir` that changed since `tag`, keeping only the
 * ones that count as release-worthy.
 *
 * A file is NOT release-worthy when it is auto-generated and can change
 * without the package itself gaining new functionality — currently:
 *   - CHANGELOG.md  (regenerated per release; in this monorepo the central
 *     changelogs contain cross-package entries, so a commit that rewrites
 *     history wording touches every package's CHANGELOG without any of them
 *     actually changing)
 *
 * @param {string} tag git tag to diff from (the package's last release tag)
 * @param {string} pkgDir repository-relative package directory, e.g. 'packages/pi-ask'
 * @param {(cmd: string) => string} exec command runner bound to the repo cwd
 * @returns {string[]} release-worthy changed files; `null` when the diff could
 *   not be computed (unknown tag / git error) so callers can err on the side
 *   of releasing rather than silently skipping.
 */
export function changedFilesSinceTag(tag, pkgDir, exec) {
  let output;
  try {
    output = exec(`git diff --name-only "${tag}" -- "${pkgDir}"`);
  } catch {
    return null;
  }
  return output
    .split('\n')
    .map((f) => f.trim())
    .filter(Boolean)
    .filter(isReleaseTriggerFile);
}

/**
 * Whether a changed file should trigger a package release.
 *
 * Files that never reach a consumer do not count:
 *   - CHANGELOG.md: regenerated per release, rewritten without new function.
 *   - pnpm-lock.yaml: not published, and a consumer resolves peers itself.
 *   - pnpm-workspace.yaml: install-time policy for this repository only.
 *
 * @param {string} relPath
 * @returns {boolean}
 */
export function isReleaseTriggerFile(relPath) {
  if (/\/CHANGELOG\.md$/.test(relPath)) {
    return false;
  }

  if (/\/(pnpm-lock\.yaml|pnpm-workspace\.yaml)$/.test(relPath)) {
    return false;
  }

  return true;
}

/**
 * The part of a manifest a consumer receives. A devDependency pin changes
 * nothing in the tarball, so it must not produce a new version; anything else,
 * including scripts and files, is kept and therefore still counts.
 *
 * @param {string | Record<string, unknown>} manifest package.json contents or parsed value
 * @returns {string} a stable form for comparison
 */
export function shippedManifest(manifest) {
  const parsed = typeof manifest === 'string' ? JSON.parse(manifest) : manifest;
  const shipped = { ...parsed };

  delete shipped.devDependencies;

  return JSON.stringify(shipped);
}

/**
 * @param {string | Record<string, unknown>} before manifest at the tag
 * @param {string | Record<string, unknown>} after manifest at HEAD
 * @returns {boolean} whether a consumer would see any difference
 */
export function shippedManifestChanged(before, after) {
  return shippedManifest(before) !== shippedManifest(after);
}

/**
 * Release-worthy files for a package, with the two rules that keep a
 * devDependency bump from publishing nine packages: the lockfile and workspace
 * policy never count, and a manifest whose only change is `devDependencies`
 * does not count either.
 *
 * @param {{ tag: string, pkgDir: string, exec: (cmd: string) => string, manifest: string | Record<string, unknown> }} options
 * @returns {string[] | null} trigger files; `null` when the diff is unknown, which the caller treats as "release"
 */
export function releaseWorthyChanges({ tag, pkgDir, exec, manifest }) {
  const changed = changedFilesSinceTag(tag, pkgDir, exec);

  if (changed === null || changed.length === 0) {
    return changed;
  }

  const manifestPath = `${pkgDir}/package.json`;

  if (!changed.every((file) => file === manifestPath)) {
    return changed;
  }

  let before;

  try {
    before = exec(`git show "${tag}:${manifestPath}"`);
  } catch {
    return [manifestPath];
  }

  return shippedManifestChanged(before, manifest) ? [manifestPath] : [];
}

/**
 * Builds the commit-and-tag-version invocation for one package.
 *
 * @param {string} root repository root, where the binary is installed
 * @param {string} packageName package name, used as the tag prefix
 * @param {boolean} dryRun simulate the release instead of writing it
 * @param {boolean} [firstRelease] omit the version bump for a package with no tag yet
 * @returns {string} the command to run from the package directory
 */
export function standardVersionCommand(root, packageName, dryRun, firstRelease = false) {
  const executable = join(root, 'node_modules', '.bin', 'commit-and-tag-version');
  const mode = dryRun ? '--dry-run' : '--no-verify';
  const firstReleaseFlag = firstRelease ? '--first-release ' : '';

  return `"${executable}" ${firstReleaseFlag}${mode} --tag-prefix "${packageName}@"`;
}

/**
 * Builds the GitHub release that documents one published tag.
 *
 * The notes come from the package CHANGELOG.md, which
 * commit-and-tag-version just rewrote for this version, so the note and the
 * tag it describes cannot drift apart. The caller runs this from the package
 * directory, so `notesFile` is a bare filename.
 *
 * @param {string} packageName package name, used as the tag prefix
 * @param {string} version version that was just published
 * @param {string} notesFile file holding the release notes, relative to the package directory
 * @returns {string} the command to run from the package directory
 */
export function ghReleaseCommand(packageName, version, notesFile) {
  const tag = `${packageName}@${version}`;

  return `gh release create "${tag}" --title "${tag}" --notes-file "${notesFile}"`;
}

/**
 * The closing summary of a release run.
 *
 * A dry run never reaches the publish step, so it cannot report the `released`
 * counter: doing so made every dry run claim it had released nothing, even when
 * it had just decided to release the whole monorepo. The two counts are passed
 * in separately and only the one matching the mode is printed.
 *
 * @param {{ released: number, wouldRelease: number, skipped: number, total: number, dryRun: boolean }} counts
 * @returns {string[]} lines, ready to be logged one by one
 */
export function releaseSummaryLines({ released, wouldRelease, skipped, total, dryRun }) {
  const headline = dryRun ? `would release: ${wouldRelease}` : `released:     ${released}`;

  return ['  Summary:', `  - ${headline}`, `  - skipped:      ${skipped}`, `  - total pkgs:   ${total}`];
}
