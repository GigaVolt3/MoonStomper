#!/usr/bin/env node

import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';

const __filename = fileURLToPath(import.meta.url);
const __dirname = path.dirname(__filename);
const ROOT = path.resolve(__dirname, '..');
const CHANGELOG = path.join(ROOT, 'CHANGELOG.md');

export const ALLOWED_SECTIONS = new Set([
  '✨ New Features',
  '🚀 Improvements',
  '🐛 Bug Fixes',
  '🎨 UI & Experience',
  '⚡ Performance',
]);

// Developer-only vocabulary that must never reach user-facing notes.
const BANNED_TERMS = [
  /\bAPI\b/,
  /\bback-?end\b/i,
  /\bfront-?end\b/i,
  /\bSQLite\b/i,
  /\bWebSocket\b/i,
  /\bHTTP\b/,
  /\bJSON\b/,
  /\bSDK\b/,
  /\bCI\b/,
  /\brefactor(?:ed|ing)?\b/i,
  /\bregression test/i,
  /\bunit tests?\b/i,
  /\bendpoint\b/i,
  /\bdatabase migration/i,
  /\bcommit\b/i,
  /\bOAuth\b/i,
  /\bDart\b/,
  /\bFlutter\b/,
  /\bNullPointer\b/,
  /`[^`]+`/,
  /\bSHA-?256\b/i,
  /\bchecksum\b/i,
  /\b[A-Za-z]:\\/,
  /\bhttps?:\/\//i,
];

export function parseChangelog(markdown) {
  const releases = [];
  const parts = String(markdown || '').split(/^##\s+\[/m).slice(1);

  for (const part of parts) {
    const closing = part.indexOf(']');
    if (closing === -1) continue;
    const version = part.slice(0, closing).trim();
    const rest = part.slice(closing + 1);
    const headerEnd = rest.indexOf('\n');
    const date = (headerEnd === -1 ? rest : rest.slice(0, headerEnd))
      .replace(/^\s*-\s*/, '')
      .trim();
    const body = headerEnd === -1 ? '' : rest.slice(headerEnd + 1).replace(/---+\s*$/, '').trim();
    releases.push({ version, date, body });
  }

  return releases;
}

export function parseSections(body) {
  const sections = [];
  let current = null;

  for (const rawLine of String(body || '').split(/\r?\n/)) {
    const line = rawLine.trimEnd();
    const heading = line.match(/^###\s+(.+)$/);
    if (heading) {
      current = { title: heading[1].trim(), items: [] };
      sections.push(current);
      continue;
    }
    const item = line.match(/^-\s+(.+)$/);
    if (item && current) current.items.push(item[1].trim());
  }

  return sections;
}

export function validateReleaseNotes(markdown) {
  const errors = [];
  const releases = parseChangelog(markdown);

  if (releases.length === 0) {
    errors.push('CHANGELOG.md has no "## [version] - date" sections.');
    return { releases, errors };
  }

  const seenVersions = new Set();
  let previous = null;

  for (const release of releases) {
    const label = `[${release.version}]`;

    if (!/^\d+\.\d+\.\d+$/.test(release.version)) {
      errors.push(`${label}: version must be X.Y.Z`);
    }
    if (seenVersions.has(release.version)) {
      errors.push(`${label}: duplicate version`);
    }
    seenVersions.add(release.version);

    if (!/^\d{4}-\d{2}-\d{2}$/.test(release.date)) {
      errors.push(`${label}: date "${release.date}" must be YYYY-MM-DD`);
    }

    if (previous) {
      const a = previous.version.split('.').map(Number);
      const b = release.version.split('.').map(Number);
      const older = a[0] !== b[0] ? a[0] > b[0]
        : a[1] !== b[1] ? a[1] > b[1]
          : a[2] > b[2];
      if (!older) errors.push(`${label}: releases must be newest-first (after ${previous.version})`);
    }
    previous = release;

    const sections = parseSections(release.body);
    if (sections.length === 0) {
      errors.push(`${label}: no category sections`);
      continue;
    }

    let itemCount = 0;
    for (const section of sections) {
      if (!ALLOWED_SECTIONS.has(section.title)) {
        errors.push(`${label}: unknown section "${section.title}"`);
      }
      if (section.items.length === 0) {
        errors.push(`${label}: section "${section.title}" has no entries`);
      }
      for (const item of section.items) {
        itemCount += 1;
        if (!item.endsWith('.')) {
          errors.push(`${label}: entry must end with a period: "${item}"`);
        }
        for (const term of BANNED_TERMS) {
          const match = item.match(term);
          if (match) {
            errors.push(`${label}: developer-only wording "${match[0]}" in: "${item}"`);
          }
        }
      }
    }

    if (itemCount > 12) {
      errors.push(`${label}: ${itemCount} entries is too many; keep the most important user-facing changes`);
    }
  }

  return { releases, errors };
}

if (process.argv[1] && path.resolve(process.argv[1]) === __filename) {
  const { releases, errors } = validateReleaseNotes(fs.readFileSync(CHANGELOG, 'utf8'));
  if (errors.length > 0) {
    console.error(`[Release notes] ${errors.length} problem(s) found:`);
    for (const error of errors) console.error(`  - ${error}`);
    process.exit(1);
  }
  console.log(`[Release notes] ${releases.length} releases checked. All user-facing and consistent.`);
}
