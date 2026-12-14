#!/usr/bin/env node
// Release asset retention.
//
// Policy:
//   - keep assets of the newest N releases (default 10)
//   - always keep the newest release that contains BOTH the legacy webpage
//     shell EXE and APK (MoonStomperChat-*.webpage.based.*)
//   - delete assets on older releases; tags/releases themselves stay
//
// Usage:
//   node scripts/prune-release-assets.mjs            # dry run
//   node scripts/prune-release-assets.mjs --apply    # delete assets
//   node scripts/prune-release-assets.mjs --keep 10 --pin v1.0.23 --apply

import { execFileSync } from 'node:child_process';
import path from 'node:path';
import { pathToFileURL } from 'node:url';

const DEFAULT_REPO = 'GigaVolt3/MoonStomper';
const DEFAULT_KEEP = 10;

const SHELL_EXE = /webpage\.based.*\.exe$/i;
const SHELL_APK = /webpage\.based.*\.apk$/i;

function releaseTime(release) {
  const raw = release.published_at || release.created_at || 0;
  const t = Date.parse(raw);
  return Number.isFinite(t) ? t : 0;
}

function hasShellPair(release) {
  const names = (release.assets || []).map((a) => a.name);
  return names.some((n) => SHELL_EXE.test(n)) && names.some((n) => SHELL_APK.test(n));
}

/**
 * Pure plan builder. `releases` is the GitHub API shape.
 * Returns { keepTags, prune: [{ tag, assets, mb }], newestShellTag }.
 */
export function selectPrunePlan(releases, { keep = DEFAULT_KEEP, pins = [] } = {}) {
  const sorted = [...(releases || [])]
    .filter((r) => !r.draft)
    .sort((a, b) => releaseTime(b) - releaseTime(a));
  const keepCount = Math.max(0, Number(keep) || 0);
  const keepTags = new Set(sorted.slice(0, keepCount).map((r) => r.tag_name));
  for (const pin of pins || []) {
    if (pin && sorted.some((r) => r.tag_name === pin)) keepTags.add(pin);
  }
  const shellRelease = sorted.find((r) => hasShellPair(r));
  if (shellRelease) keepTags.add(shellRelease.tag_name);

  const prune = [];
  for (const release of sorted) {
    if (keepTags.has(release.tag_name)) continue;
    const assets = release.assets || [];
    if (!assets.length) continue;
    const mb = assets.reduce((sum, a) => sum + (Number(a.size) || 0), 0) / 1048576;
    prune.push({ tag: release.tag_name, assets, mb });
  }
  return { keepTags, prune, newestShellTag: shellRelease?.tag_name || null };
}

function fetchReleases(repo) {
  const all = [];
  for (let page = 1; page <= 20; page++) {
    const raw = execFileSync(
      'gh',
      ['api', `repos/${repo}/releases?per_page=100&page=${page}`],
      { encoding: 'utf8', maxBuffer: 64 * 1024 * 1024 },
    );
    const batch = JSON.parse(raw);
    if (!Array.isArray(batch) || !batch.length) break;
    all.push(...batch);
    if (batch.length < 100) break;
  }
  return all;
}

function deleteAsset(repo, assetId) {
  execFileSync(
    'gh',
    ['api', '-X', 'DELETE', `repos/${repo}/releases/assets/${assetId}`],
    { stdio: 'pipe' },
  );
}

export function pruneOldReleaseAssets({
  repo = DEFAULT_REPO,
  keep = DEFAULT_KEEP,
  pins = [],
  apply = false,
  log = console.log,
} = {}) {
  const releases = fetchReleases(repo);
  const plan = selectPrunePlan(releases, { keep, pins });
  const totalMb = plan.prune.reduce((sum, p) => sum + p.mb, 0);
  const totalAssets = plan.prune.reduce((sum, p) => sum + p.assets.length, 0);

  log(`[Retention] Releases: ${releases.length}; keep newest ${keep}${plan.newestShellTag ? ` + shell ${plan.newestShellTag}` : ''}.`);
  if (!plan.prune.length) {
    log('[Retention] Nothing to prune.');
    return { ...plan, deletedAssets: 0, deletedMb: 0, applied: apply };
  }
  for (const entry of plan.prune) {
    log(`[Retention] ${apply ? 'Deleting' : 'Would delete'} ${entry.assets.length} asset(s) from ${entry.tag} (${entry.mb.toFixed(1)} MB)`);
  }
  log(`[Retention] ${apply ? 'Deleting' : 'Would delete'} ${totalAssets} asset(s), ${totalMb.toFixed(1)} MB. Releases/tags stay.`);

  let deletedAssets = 0;
  if (apply) {
    for (const entry of plan.prune) {
      for (const asset of entry.assets) {
        try {
          deleteAsset(repo, asset.id);
          deletedAssets++;
        } catch (err) {
          log(`[Retention] WARN could not delete ${entry.tag}/${asset.name}: ${err.message}`);
        }
      }
    }
    log(`[Retention] Deleted ${deletedAssets}/${totalAssets} asset(s).`);
  }
  return { ...plan, deletedAssets, deletedMb: totalMb, applied: apply };
}

const invokedDirectly = process.argv[1]
  && import.meta.url === pathToFileURL(path.resolve(process.argv[1])).href;
if (invokedDirectly) {
  const argv = process.argv.slice(2);
  const valueAfter = (flag) => {
    const i = argv.indexOf(flag);
    return i >= 0 ? argv[i + 1] : null;
  };
  const keep = Number(valueAfter('--keep') || DEFAULT_KEEP);
  const repo = valueAfter('--repo') || DEFAULT_REPO;
  const pins = [];
  for (let i = 0; i < argv.length; i++) if (argv[i] === '--pin' && argv[i + 1]) pins.push(argv[i + 1]);
  const apply = argv.includes('--apply');
  pruneOldReleaseAssets({ repo, keep, pins, apply });
}
