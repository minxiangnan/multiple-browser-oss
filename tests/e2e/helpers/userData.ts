import { mkdirSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join, resolve } from 'node:path';

const SAFE_USER_DATA_PREFIX = 'multi-browser-';

export function createTestUserDataDir(prefix = 'multi-browser-e2e'): string {
  const safePrefix = prefix.startsWith(SAFE_USER_DATA_PREFIX) ? prefix : `${SAFE_USER_DATA_PREFIX}${prefix}`;
  const userDataDir = join(tmpdir(), `${safePrefix}-${Date.now()}-${process.pid}`);
  mkdirSync(userDataDir, { recursive: true });
  return userDataDir;
}

export async function removeTestUserDataDir(userDataDir: string): Promise<void> {
  assertSafeUserDataPath(userDataDir);
  await removeDirectoryWithRetry(userDataDir);
}

export async function removeDirectoryWithRetry(path: string): Promise<void> {
  let lastError: unknown;
  for (let attempt = 0; attempt < 30; attempt += 1) {
    try {
      rmSync(path, { recursive: true, force: true });
      return;
    } catch (error) {
      lastError = error;
      const delayMs = Math.min(1_000, 250 + attempt * 100);
      await new Promise((resolveDelay) => setTimeout(resolveDelay, delayMs));
    }
  }
  throw lastError;
}

function assertSafeUserDataPath(userDataDir: string): void {
  const resolved = resolve(userDataDir);
  const tempRoot = resolve(tmpdir());
  const artifactRoot = resolve(process.cwd(), 'tests', 'artifacts');
  const isUnderTemp = resolved.startsWith(`${tempRoot}\\`) || resolved.startsWith(`${tempRoot}/`);
  const isUnderArtifacts = resolved.startsWith(`${artifactRoot}\\`) || resolved.startsWith(`${artifactRoot}/`);
  if (!isUnderTemp && !isUnderArtifacts) {
    throw new Error(`Refusing to remove userData outside temp or test artifacts: ${userDataDir}`);
  }
}
