import { existsSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join, normalize } from 'node:path';
import { describe, expect, it } from 'vitest';
import {
  E2E_ENV_KEYS,
  E2E_SECRET_ENV_KEYS,
  buildCompiledAppLaunchConfig,
  createE2EEnv,
  createProductionAppEnv,
  getCompiledAppExePath
} from '../e2e/helpers/launchApp';
import { createTestUserDataDir, removeTestUserDataDir } from '../e2e/helpers/userData';

describe('E2E launch helpers', () => {
  it('creates and removes isolated userData directories under the OS temp directory', async () => {
    const userDataDir = createTestUserDataDir('multi-browser-helper-test');

    try {
      expect(existsSync(userDataDir)).toBe(true);
      expect(normalize(userDataDir)).toContain(normalize(tmpdir()));
      expect(userDataDir).toContain('multi-browser-helper-test');
    } finally {
      await removeTestUserDataDir(userDataDir);
    }

    expect(existsSync(userDataDir)).toBe(false);
  });

  it('builds the complete documented E2E environment without leaking undefined values', () => {
    const env = createE2EEnv({
      userDataDir: join(tmpdir(), 'multi-browser-e2e-env'),
      fixtureBaseUrl: 'http://127.0.0.1:3010',
      fixtureExtensionPath: 'D:/fixtures/unpacked',
      fixtureExtensionZip: 'D:/fixtures/extension.zip',
      bitwardenExtensionPath: 'D:/fixtures/bitwarden',
      extraEnv: { KEEP_ME: '1', UNDEFINED_VALUE: undefined }
    });

    expect(E2E_ENV_KEYS).toEqual([
      'MB_E2E',
      'MB_TEST_USER_DATA',
      'MB_FIXTURE_BASE_URL',
      'MB_FIXTURE_EXTENSION_PATH',
      'MB_FIXTURE_EXTENSION_ZIP',
      'MB_BITWARDEN_EXTENSION_PATH',
      'MB_COMPILED_APP_EXE_PATH'
    ]);
    expect(env).toMatchObject({
      KEEP_ME: '1',
      MB_E2E: '1',
      MB_TEST_USER_DATA: join(tmpdir(), 'multi-browser-e2e-env'),
      MB_FIXTURE_BASE_URL: 'http://127.0.0.1:3010',
      MB_FIXTURE_EXTENSION_PATH: 'D:/fixtures/unpacked',
      MB_FIXTURE_EXTENSION_ZIP: 'D:/fixtures/extension.zip',
      MB_BITWARDEN_EXTENSION_PATH: 'D:/fixtures/bitwarden'
    });
    expect(env.UNDEFINED_VALUE).toBeUndefined();
  });

  it('keeps Bitwarden live-test credentials inside the Playwright process', () => {
    const previousEmail = process.env.MB_BITWARDEN_TEST_EMAIL;
    process.env.MB_BITWARDEN_TEST_EMAIL = 'vault-owner@example.test';

    try {
      const env = createE2EEnv({
        userDataDir: join(tmpdir(), 'multi-browser-e2e-secret-env'),
        extraEnv: {
          MB_BITWARDEN_TEST_MASTER_PASSWORD: 'master-password',
          MB_BITWARDEN_TEST_LOGIN_USERNAME: 'fixture-user',
          MB_BITWARDEN_TEST_LOGIN_PASSWORD: 'fixture-password'
        }
      });

      expect(E2E_SECRET_ENV_KEYS).toEqual([
        'MB_BITWARDEN_TEST_EMAIL',
        'MB_BITWARDEN_TEST_MASTER_PASSWORD',
        'MB_BITWARDEN_TEST_LOGIN_USERNAME',
        'MB_BITWARDEN_TEST_LOGIN_PASSWORD'
      ]);
      for (const key of E2E_SECRET_ENV_KEYS) {
        expect(env[key]).toBeUndefined();
      }
      expect(env.MB_E2E).toBe('1');
    } finally {
      if (previousEmail === undefined) {
        delete process.env.MB_BITWARDEN_TEST_EMAIL;
      } else {
        process.env.MB_BITWARDEN_TEST_EMAIL = previousEmail;
      }
    }
  });

  it('removes all E2E control variables from production app launches', () => {
    const previous = captureEnv([...E2E_ENV_KEYS, ...E2E_SECRET_ENV_KEYS]);
    process.env.MB_E2E = '1';
    process.env.MB_TEST_USER_DATA = 'D:/real-user-data-must-not-be-used';
    process.env.MB_COMPILED_APP_EXE_PATH = 'D:/installed/Multi Browser.exe';
    process.env.MB_BITWARDEN_TEST_MASTER_PASSWORD = 'master-password';

    try {
      const env = createProductionAppEnv({
        KEEP_ME: '1',
        MB_FIXTURE_BASE_URL: 'http://127.0.0.1:3010',
        MB_BITWARDEN_TEST_LOGIN_PASSWORD: 'fixture-password'
      });

      expect(env.KEEP_ME).toBe('1');
      for (const key of E2E_ENV_KEYS) {
        expect(env[key]).toBeUndefined();
      }
      for (const key of E2E_SECRET_ENV_KEYS) {
        expect(env[key]).toBeUndefined();
      }
    } finally {
      restoreEnv(previous);
    }
  });

  it('builds compiled EXE launch arguments from the documented env and isolated userData', () => {
    const userDataDir = join(tmpdir(), 'multi-browser-e2e-launch');
    const exePath = getCompiledAppExePath();

    expect(exePath).toContain('release');
    expect(getCompiledAppExePath('win32', 'x64')).toBe(join(process.cwd(), 'release', 'win-unpacked', 'Multi Browser.exe'));
    for (const [arch, dir] of [['x64', 'mac'], ['arm64', 'mac-arm64']] as const) {
      expect(getCompiledAppExePath('darwin', arch)).toBe(join(process.cwd(), 'release', dir, 'Multi Browser.app', 'Contents', 'MacOS', 'Multi Browser'));
    }

    const config = buildCompiledAppLaunchConfig({
      exePath,
      cdpPort: 9229,
      userDataDir,
      fixtureBaseUrl: 'http://127.0.0.1:3010',
      fixtureExtensionZip: 'D:/fixtures/extension.zip'
    });

    expect(config.exePath).toBe(exePath);
    expect(config.args).toEqual([`--remote-debugging-port=9229`, `--user-data-dir=${userDataDir}`]);
    expect(config.env).toMatchObject({
      MB_E2E: '1',
      MB_TEST_USER_DATA: userDataDir,
      MB_FIXTURE_BASE_URL: 'http://127.0.0.1:3010',
      MB_FIXTURE_EXTENSION_ZIP: 'D:/fixtures/extension.zip'
    });
  });

  it('allows smoke tests to target an installed EXE path', () => {
    const previousExePath = process.env.MB_COMPILED_APP_EXE_PATH;
    const installedExePath = join(tmpdir(), 'multi-browser-installed', 'Multi Browser.exe');
    process.env.MB_COMPILED_APP_EXE_PATH = installedExePath;

    try {
      expect(getCompiledAppExePath()).toBe(normalize(installedExePath));
    } finally {
      if (previousExePath === undefined) {
        delete process.env.MB_COMPILED_APP_EXE_PATH;
      } else {
        process.env.MB_COMPILED_APP_EXE_PATH = previousExePath;
      }
    }
  });
});

function captureEnv(keys: readonly string[]): Map<string, string | undefined> {
  return new Map(keys.map((key) => [key, process.env[key]]));
}

function restoreEnv(previous: Map<string, string | undefined>): void {
  for (const [key, value] of previous) {
    if (value === undefined) {
      delete process.env[key];
    } else {
      process.env[key] = value;
    }
  }
}
