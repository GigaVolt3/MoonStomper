import { describe, it, expect } from 'vitest';
import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';

// PRJ-66: every dashboard session token must flow through authTokens.js so
// the HS256 pin and the owner-claim binding cannot be bypassed. A raw
// jwt.verify/jwt.sign anywhere else in src fails here, and so does a pin
// removed from authTokens.js itself.

const dashboardDir = path.dirname(fileURLToPath(import.meta.url));
const srcRoot = path.resolve(dashboardDir, '..');
const MODULE = path.join(dashboardDir, 'authTokens.js');

function listSourceFiles(dir) {
  const out = [];
  for (const entry of fs.readdirSync(dir, { withFileTypes: true })) {
    const full = path.join(dir, entry.name);
    if (entry.isDirectory()) out.push(...listSourceFiles(full));
    else if (entry.name.endsWith('.js') && !/\.test\.js$/.test(entry.name)) out.push(full);
  }
  return out;
}

describe('raw jsonwebtoken calls stay consolidated in authTokens.js', () => {
  it('no non-test source file calls jwt.sign/jwt.verify directly', () => {
    const offenders = listSourceFiles(srcRoot)
      .filter((file) => file !== MODULE)
      .flatMap((file) => {
        const lines = fs.readFileSync(file, 'utf8').split(/\r?\n/);
        const hits = [];
        lines.forEach((line, i) => {
          if (/jwt\.(?:sign|verify)\(/.test(line)) hits.push(`${path.relative(srcRoot, file)}:${i + 1}`);
        });
        return hits;
      });
    expect(offenders, `raw jsonwebtoken calls outside authTokens.js:\n${offenders.join('\n')}`).toEqual([]);
  });

  it('authTokens.js pins HS256 on both the sign and the verify call', () => {
    const lines = fs.readFileSync(MODULE, 'utf8').split(/\r?\n/);
    const verifyLine = lines.find((line) => line.includes('jwt.verify('));
    const signLine = lines.find((line) => line.includes('jwt.sign('));
    expect(verifyLine, 'authTokens.js must keep its jwt.verify call').toBeDefined();
    expect(signLine, 'authTokens.js must keep its jwt.sign call').toBeDefined();
    expect(verifyLine, 'jwt.verify must pin HS256').toContain("algorithms: ['HS256']");
    expect(signLine, 'jwt.sign must pin HS256').toContain("algorithm: 'HS256'");
  });
});
