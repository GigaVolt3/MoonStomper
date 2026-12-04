#!/usr/bin/env node

import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { execFileSync } from 'node:child_process';
import { fileURLToPath } from 'node:url';
import { parseChangelog } from './check-release-notes.mjs';

const __filename = fileURLToPath(import.meta.url);
const __dirname = path.dirname(__filename);
const ROOT = path.resolve(__dirname, '..');
const CHANGELOG = path.join(ROOT, 'CHANGELOG.md');
const REPO = 'GigaVolt3/MoonStomper';

function gh(args, options = {}) {
  return execFileSync('gh', args, { cwd: ROOT, encoding: 'utf8', ...options });
}

function releaseTags() {
  const raw = gh([
    'release', 'list', '--repo', REPO, '--limit', '200',
    '--json', 'tagName,isDraft,isPrerelease',
  ]);
  return JSON.parse(raw)
    .filter((release) => !release.isDraft && !release.isPrerelease)
    .map((release) => release.tagName)
    .filter((tag) => /^v\d+\.\d+\.\d+$/.test(tag));
}

function versionFromTag(tag) {
  return tag.replace(/^v/, '');
}

function releaseBody(tag) {
  return gh(['release', 'view', tag, '--repo', REPO, '--json', 'body', '-q', '.body']);
}

function platformLine(body) {
  const match = String(body).match(/^\*\*Platform:\*\*\s*(.+)$/m);
  if (match) return `**Platform:** ${match[1].trim()}`;
  return '**Platform:** Desktop (Windows) + Mobile (Android)';
}

function downloadBlock(body) {
  const text = String(body);
  const start = text.search(/^\*\*(?:Assets|Downloads)\*\*\s*$/m);
  if (start === -1) return '';

  let block = text.slice(start);
  const end = block.slice(1).search(/\n(?:###\s|##\s|---|<\/details>)/);
  if (end !== -1) block = block.slice(0, end + 1);
  return block.replace(/^\*\*Assets\*\*/m, '**Downloads**').trim();
}

export function buildBody({ oldBody, notes }) {
  const parts = [platformLine(oldBody), '', notes.trim()];

  const downloads = downloadBlock(oldBody);
  if (downloads) {
    parts.push('', '---', '', '<details>', '<summary>Download details</summary>', '', downloads, '', '</details>');
  }

  return parts.join('\n') + '\n';
}

function main() {
  const argv = process.argv.slice(2);
  const apply = argv.includes('--apply');
  const onlyTag = argv.find((arg) => !arg.startsWith('--')) || null;

  const releases = parseChangelog(fs.readFileSync(CHANGELOG, 'utf8'));
  const byVersion = new Map(releases.map((release) => [release.version, release]));
  const tags = releaseTags().filter((tag) => !onlyTag || tag === onlyTag);

  if (tags.length === 0) {
    console.log('[Release notes] No published GitHub releases matched.');
    return;
  }

  let updated = 0;
  for (const tag of tags) {
    const version = versionFromTag(tag);
    const release = byVersion.get(version);
    if (!release || !release.body) {
      console.log(`[Release notes] ${tag}: no changelog section, skipped.`);
      continue;
    }

    const oldBody = releaseBody(tag);
    const nextBody = buildBody({ oldBody, notes: release.body });
    if (oldBody.trim() === nextBody.trim()) {
      console.log(`[Release notes] ${tag}: already up to date.`);
      continue;
    }

    if (!apply) {
      console.log(`[Release notes] ${tag}: would replace the body (${oldBody.length} -> ${nextBody.length} chars).`);
      updated += 1;
      continue;
    }

    const notesFile = path.join(os.tmpdir(), `moonstomper-notes-${tag}-${process.pid}.md`);
    fs.writeFileSync(notesFile, nextBody, 'utf8');
    try {
      gh(['release', 'edit', tag, '--repo', REPO, '--notes-file', notesFile]);
      console.log(`[Release notes] ${tag}: updated.`);
      updated += 1;
    } finally {
      try { fs.unlinkSync(notesFile); } catch {}
    }
  }

  const mode = apply ? 'updated' : 'pending';
  console.log(`[Release notes] ${updated} release(s) ${mode}.`);
  if (!apply && updated > 0) {
    console.log('[Release notes] Re-run with --apply to publish these bodies to GitHub.');
  }
}

if (process.argv[1] && path.resolve(process.argv[1]) === __filename) {
  main();
}
