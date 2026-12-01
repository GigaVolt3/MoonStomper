#!/usr/bin/env node











import fs from 'node:fs';
import path from 'node:path';
import crypto from 'node:crypto';
import { execFileSync, execSync } from 'node:child_process';
import { fileURLToPath } from 'node:url';

const __filename = fileURLToPath(import.meta.url);
const __dirname = path.dirname(__filename);
const ROOT = path.resolve(__dirname, '..');

function fail(message) {
  console.error(`\n[Build] FAILED: ${message}`);
  process.exit(1);
}


let appVer = '1.0.1';
try {
  const versionJson = JSON.parse(fs.readFileSync(path.join(ROOT, 'beta/version.json'), 'utf8'));
  appVer = versionJson.pc || appVer;
} catch {}

if (process.argv[2] && !process.argv[2].startsWith('--')) {
  appVer = process.argv[2];
}
if (!/^\d+\.\d+\.\d+$/.test(appVer)) {
  fail(`version "${appVer}" is not X.Y.Z; refusing to stamp an unversioned installer`);
}

console.log(`========================================================`);
console.log(`  MoonStomper Client - Full Build & Package (v${appVer})`);
console.log(`========================================================\n`);

try {
  console.log(`[1/3] Compiling Flutter Windows Release...`);
  execSync('flutter build windows --release', {
    cwd: path.join(ROOT, 'moonstomper_app'),
    stdio: 'inherit',
  });

  console.log(`\n[2/3] Locating NSIS Compiler...`);
  let makensis = 'makensis';
  const candidates = [
    'C:\\Program Files (x86)\\NSIS\\makensis.exe',
    'C:\\Program Files\\NSIS\\makensis.exe',
  ];
  try {
    execSync('where makensis', { stdio: 'pipe' });
  } catch {
    const found = candidates.find((c) => fs.existsSync(c));
    if (!found) {
      fail('NSIS (makensis.exe) not found. Install it: winget install -e --id NSIS.NSIS');
    }
    makensis = `"${found}"`;
  }

  console.log(`\n[3/3] Generating MoonStomper-Setup.exe Installer (v${appVer})...`);
  const distDir = path.join(ROOT, 'moonstomper_app/dist');
  fs.mkdirSync(distDir, { recursive: true });

  execSync(`${makensis} /DAPPVER=${appVer} installer.nsi`, {
    cwd: path.join(ROOT, 'moonstomper_app'),
    stdio: 'inherit',
  });

  const builtInstaller = path.join(distDir, 'MoonStomper-Setup.exe');
  if (!fs.existsSync(builtInstaller)) {
    fail(`NSIS reported success but ${path.relative(ROOT, builtInstaller)} does not exist`);
  }
  const builtSize = fs.statSync(builtInstaller).size;
  if (builtSize <= 0) {
    fail(`${path.relative(ROOT, builtInstaller)} is empty`);
  }

  const betaPcDir = path.join(ROOT, 'beta/pc');
  fs.mkdirSync(betaPcDir, { recursive: true });
  const publishedInstaller = path.join(betaPcDir, 'MoonStomper-Setup.exe');
  fs.copyFileSync(builtInstaller, publishedInstaller);



  if (!fs.existsSync(publishedInstaller)) {
    fail(`copy reported success but ${path.relative(ROOT, publishedInstaller)} does not exist`);
  }
  const publishedSize = fs.statSync(publishedInstaller).size;
  if (publishedSize !== builtSize) {
    fail(
      `${path.relative(ROOT, publishedInstaller)} is ${publishedSize} bytes, expected ${builtSize} (copy truncated?)`,
    );
  }

  const sha256 = crypto.createHash('sha256').update(fs.readFileSync(publishedInstaller)).digest('hex');

  let gitSha = null;
  let gitDirty = null;
  try {
    gitSha = execFileSync('git', ['rev-parse', 'HEAD'], { cwd: ROOT, encoding: 'utf8' }).trim();
    gitDirty = execFileSync('git', ['status', '--porcelain'], { cwd: ROOT, encoding: 'utf8' }).trim().length > 0;
  } catch {}

  const manifest = {
    platform: 'pc',
    version: appVer,
    bytes: publishedSize,
    sha256,
    file: path.basename(publishedInstaller),
    builtAt: new Date().toISOString(),
    gitSha,
    gitDirty,
  };
  fs.writeFileSync(
    path.join(betaPcDir, 'build-manifest.json'),
    `${JSON.stringify(manifest, null, 2)}\n`,
    'utf8',
  );

  console.log(`\n========================================================`);
  console.log(`  BUILD SUCCESSFUL! (v${appVer})`);
  console.log(`  Installer: ${path.relative(ROOT, builtInstaller)} (${publishedSize} bytes)`);
  console.log(`  Published: ${path.relative(ROOT, publishedInstaller)}`);
  console.log(`  Manifest:  beta/pc/build-manifest.json`);
  console.log(`  SHA256:    ${sha256}`);
  console.log(`========================================================`);
} catch (err) {
  fail(err && err.message ? err.message : String(err));
}
