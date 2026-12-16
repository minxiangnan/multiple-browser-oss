import { createHash } from 'node:crypto';
import { createReadStream, existsSync, readFileSync } from 'node:fs';
import { isAbsolute, join, relative, resolve } from 'node:path';

const repoRoot = process.cwd();
const releaseDir = join(repoRoot, 'release');
const checksumPath = join(releaseDir, 'CHECKSUMS.sha256');

if (!existsSync(checksumPath)) {
  fail(`Missing checksum file: ${checksumPath}`);
}

const lines = readFileSync(checksumPath, 'utf8')
  .split(/\r?\n/)
  .map((line) => line.trim())
  .filter(Boolean);

if (lines.length === 0) {
  fail(`Checksum file is empty: ${checksumPath}`);
}

const results = [];
for (const line of lines) {
  const match = /^([a-fA-F0-9]{64}) \*(.+)$/.exec(line);
  if (!match) {
    fail(`Invalid checksum line: ${line}`);
  }

  const expectedHash = match[1].toUpperCase();
  const relativePath = match[2];
  const artifactPath = resolve(releaseDir, ...relativePath.split('/'));
  const pathFromRelease = relative(releaseDir, artifactPath);
  if (pathFromRelease.startsWith('..') || isAbsolute(pathFromRelease)) {
    fail(`Checksum entry points outside release directory: ${relativePath}`);
  }
  if (!existsSync(artifactPath)) {
    fail(`Missing release artifact: ${artifactPath}`);
  }

  const hash = createHash('sha256');
  for await (const chunk of createReadStream(artifactPath)) hash.update(chunk);
  const actualHash = hash.digest('hex').toUpperCase();
  if (actualHash !== expectedHash) {
    fail(`Checksum mismatch for ${relativePath}: expected ${expectedHash}, got ${actualHash}`);
  }
  results.push({ relativePath, sha256: actualHash });
}

for (const result of results) {
  console.log(`OK ${result.sha256} ${result.relativePath}`);
}
console.log(`Verified ${results.length} release artifact(s).`);

function fail(message) {
  console.error(message);
  process.exit(1);
}
