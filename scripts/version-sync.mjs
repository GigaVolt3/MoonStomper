#!/usr/bin/env node


















import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';

const __filename = fileURLToPath(import.meta.url);
const __dirname = path.dirname(__filename);
const ROOT = path.resolve(__dirname, '..');

const CHECK = process.argv.includes('--check');

const PATHS = {
  packageJson: path.join(ROOT, 'package.json'),
  pubspec: path.join(ROOT, 'moonstomper_app/pubspec.yaml'),
  versionJson: path.join(ROOT, 'beta/version.json'),
  installerNsi: path.join(ROOT, 'moonstomper_app/installer.nsi'),
  appVersionDart: path.join(ROOT, 'moonstomper_app/lib/core/constants/app_version.dart'),
  packageLock: path.join(ROOT, 'package-lock.json'),
};

const REL = Object.fromEntries(
  Object.entries(PATHS).map(([key, value]) => [key, path.relative(ROOT, value).split(path.sep).join('/')]),
);

function fail(message) {
  console.error(`[Version] FAILED: ${message}`);
  process.exit(1);
}

function read(file) {
  // A Windows checkout (core.autocrlf=true) writes CRLF into the worktree while
  // the generated files are authored with LF. Normalise line endings before
  // comparing/parsing so `version:check` is platform-independent; the file
  // itself is never rewritten by --check.
  return fs.readFileSync(file, 'utf8').replace(/\r\n/g, '\n');
}


if (!fs.existsSync(PATHS.packageJson)) fail(`missing ${REL.packageJson}`);
let pcVersion;
try {
  pcVersion = JSON.parse(read(PATHS.packageJson)).version;
} catch (err) {
  fail(`cannot parse ${REL.packageJson}: ${err.message}`);
}
if (!/^\d+\.\d+\.\d+$/.test(String(pcVersion || ''))) {
  fail(`${REL.packageJson} version "${pcVersion}" is not X.Y.Z`);
}

if (!fs.existsSync(PATHS.pubspec)) fail(`missing ${REL.pubspec}`);
const pubspecRaw = read(PATHS.pubspec);
const pubspecMatch = pubspecRaw.match(/^version:\s*(\d+\.\d+\.\d+)(?:\+(\d+))?\s*$/m);
if (!pubspecMatch) {
  fail(`${REL.pubspec} has no "version: X.Y.Z[+build]" line`);
}
const [, mobileVersion, mobileBuild] = pubspecMatch;


const expected = new Map();

expected.set(
  REL.versionJson,
  `${JSON.stringify({ pc: pcVersion, mobile: mobileVersion }, null, 2)}\n`,
);

if (!fs.existsSync(PATHS.installerNsi)) fail(`missing ${REL.installerNsi}`);
const nsiRaw = read(PATHS.installerNsi);
const nsiPattern = /!define APPVER "[^"]*"/;
if (!nsiPattern.test(nsiRaw)) {
  fail(`${REL.installerNsi} has no '!define APPVER "..."' line to keep in sync`);
}
expected.set(REL.installerNsi, nsiRaw.replace(nsiPattern, `!define APPVER "${pcVersion}"`));





if (!fs.existsSync(PATHS.appVersionDart)) {
  fail(`missing ${REL.appVersionDart}`);
}
const appVersionRaw = read(PATHS.appVersionDart);
const appVersionPattern = /static const String version = '[^']*';/;
const buildNumberPattern = /static const int buildNumber = \d+;/;
if (!appVersionPattern.test(appVersionRaw) || !buildNumberPattern.test(appVersionRaw)) {
  fail(`${REL.appVersionDart} has no "static const String version = '...'" / "static const int buildNumber = N" lines to keep in sync`);
}
expected.set(
  REL.appVersionDart,
  appVersionRaw
    .replace(appVersionPattern, `static const String version = '${mobileVersion}';`)
    .replace(buildNumberPattern, `static const int buildNumber = ${mobileBuild || '0'};`),
);



if (fs.existsSync(PATHS.packageLock)) {
  const lock = JSON.parse(read(PATHS.packageLock));
  let touched = false;
  if (lock.version !== undefined && lock.version !== pcVersion) {
    lock.version = pcVersion;
    touched = true;
  }
  if (lock.packages && lock.packages[''] && lock.packages[''].version !== undefined
    && lock.packages[''].version !== pcVersion) {
    lock.packages[''].version = pcVersion;
    touched = true;
  }
  if (touched) expected.set(REL.packageLock, `${JSON.stringify(lock, null, 2)}\n`);
}


const drifted = [];
for (const [rel, desired] of expected) {
  const current = read(path.join(ROOT, rel));
  if (current === desired) continue;
  drifted.push(rel);
  if (!CHECK) {
    fs.writeFileSync(path.join(ROOT, rel), desired, 'utf8');
    console.log(`[Version] updated ${rel}`);
  }
}

const sources = `${REL.packageJson} pc=${pcVersion}; ${REL.pubspec} mobile=${mobileVersion}${mobileBuild ? `+${mobileBuild}` : ''}`;

if (CHECK) {
  if (drifted.length > 0) {
    console.error(`[Version] sources: ${sources}`);
    for (const rel of drifted) console.error(`[Version] DRIFT: ${rel} does not match its source`);
    console.error(`[Version] ${drifted.length} derived file(s) out of sync; run: npm run version:sync`);
    process.exit(1);
  }
  console.log(`[Version] in sync (${sources})`);
} else if (drifted.length === 0) {
  console.log(`[Version] already in sync (${sources})`);
} else {
  console.log(`[Version] ${drifted.length} derived file(s) rewritten from ${sources}`);
}
