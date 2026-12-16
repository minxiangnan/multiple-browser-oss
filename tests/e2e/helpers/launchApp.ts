import { execFile, spawn, type ChildProcess } from 'node:child_process';
import { createServer } from 'node:net';
import { resolve } from 'node:path';
import { promisify } from 'node:util';
import type { Page } from '@playwright/test';

const execFileAsync = promisify(execFile);

export const E2E_ENV_KEYS = [
  'MB_E2E',
  'MB_TEST_USER_DATA',
  'MB_FIXTURE_BASE_URL',
  'MB_FIXTURE_EXTENSION_PATH',
  'MB_FIXTURE_EXTENSION_ZIP',
  'MB_BITWARDEN_EXTENSION_PATH',
  'MB_COMPILED_APP_EXE_PATH'
] as const;

export const E2E_SECRET_ENV_KEYS = [
  'MB_BITWARDEN_TEST_EMAIL',
  'MB_BITWARDEN_TEST_MASTER_PASSWORD',
  'MB_BITWARDEN_TEST_LOGIN_USERNAME',
  'MB_BITWARDEN_TEST_LOGIN_PASSWORD'
] as const;

const e2eSecretEnvKeySet = new Set<string>(E2E_SECRET_ENV_KEYS);
const e2eControlEnvKeySet = new Set<string>(E2E_ENV_KEYS);
const chromiumUnsafePorts = new Set([
  1,
  7,
  9,
  11,
  13,
  15,
  17,
  19,
  20,
  21,
  22,
  23,
  25,
  37,
  42,
  43,
  53,
  69,
  77,
  79,
  87,
  95,
  101,
  102,
  103,
  104,
  109,
  110,
  111,
  113,
  115,
  117,
  119,
  123,
  135,
  137,
  139,
  143,
  161,
  179,
  389,
  427,
  465,
  512,
  513,
  514,
  515,
  526,
  530,
  531,
  532,
  540,
  548,
  554,
  556,
  563,
  587,
  601,
  636,
  989,
  990,
  993,
  995,
  1719,
  1720,
  1723,
  2049,
  3659,
  4045,
  4190,
  5060,
  5061,
  6000,
  6566,
  6665,
  6666,
  6667,
  6668,
  6669,
  6697,
  10080
]);

export type E2EEnvOptions = {
  userDataDir: string;
  fixtureBaseUrl?: string;
  fixtureExtensionPath?: string;
  fixtureExtensionZip?: string;
  bitwardenExtensionPath?: string;
  extraEnv?: NodeJS.ProcessEnv;
};

export type CompiledAppLaunchOptions = E2EEnvOptions & {
  exePath?: string;
  cdpPort: number;
  cwd?: string;
};

export type CompiledAppLaunchConfig = {
  exePath: string;
  args: string[];
  cwd: string;
  env: NodeJS.ProcessEnv;
};

export function getCompiledAppExePath(platform = process.platform, arch = process.arch): string {
  if (process.env.MB_COMPILED_APP_EXE_PATH) {
    return resolve(process.env.MB_COMPILED_APP_EXE_PATH);
  }
  if (platform === 'darwin') {
    return resolve('release', arch === 'arm64' ? 'mac-arm64' : 'mac', 'Multi Browser.app', 'Contents', 'MacOS', 'Multi Browser');
  }
  return resolve('release', 'win-unpacked', 'Multi Browser.exe');
}

export function createE2EEnv(options: E2EEnvOptions): NodeJS.ProcessEnv {
  return withoutUndefined({
    ...withoutE2ESecrets(process.env),
    ...withoutE2ESecrets(options.extraEnv ?? {}),
    MB_E2E: '1',
    MB_TEST_USER_DATA: options.userDataDir,
    MB_FIXTURE_BASE_URL: options.fixtureBaseUrl,
    MB_FIXTURE_EXTENSION_PATH: options.fixtureExtensionPath,
    MB_FIXTURE_EXTENSION_ZIP: options.fixtureExtensionZip,
    MB_BITWARDEN_EXTENSION_PATH: options.bitwardenExtensionPath
  });
}

export function createProductionAppEnv(extraEnv: NodeJS.ProcessEnv = {}): NodeJS.ProcessEnv {
  return withoutUndefined({
    ...withoutE2EControlEnv(process.env),
    ...withoutE2EControlEnv(extraEnv)
  });
}

export function buildCompiledAppLaunchConfig(options: CompiledAppLaunchOptions): CompiledAppLaunchConfig {
  const exePath = options.exePath ?? getCompiledAppExePath();
  return {
    exePath,
    args: [`--remote-debugging-port=${options.cdpPort}`, `--user-data-dir=${options.userDataDir}`],
    cwd: options.cwd ?? process.cwd(),
    env: createE2EEnv(options)
  };
}

export function launchCompiledApp(options: CompiledAppLaunchOptions): ChildProcess {
  const config = buildCompiledAppLaunchConfig(options);
  return spawn(config.exePath, config.args, {
    cwd: config.cwd,
    env: config.env,
    stdio: 'ignore'
  });
}

export function launchProductionCompiledApp(options: Pick<CompiledAppLaunchOptions, 'exePath' | 'cdpPort' | 'userDataDir' | 'cwd' | 'extraEnv'>): ChildProcess {
  const exePath = options.exePath ?? getCompiledAppExePath();
  return spawn(exePath, [`--remote-debugging-port=${options.cdpPort}`, `--user-data-dir=${options.userDataDir}`], {
    cwd: options.cwd ?? process.cwd(),
    env: createProductionAppEnv(options.extraEnv),
    stdio: 'ignore'
  });
}

export async function getFreePort(host = '127.0.0.1'): Promise<number> {
  return new Promise((resolvePort, rejectPort) => {
    const server = createServer();
    server.once('error', rejectPort);
    server.listen(0, host, () => {
      const address = server.address();
      if (!address || typeof address === 'string') {
        server.close(() => rejectPort(new Error('Unable to allocate a TCP port')));
        return;
      }
      const port = address.port;
      server.close(() => {
        if (chromiumUnsafePorts.has(port)) {
          getFreePort(host).then(resolvePort, rejectPort);
          return;
        }
        resolvePort(port);
      });
    });
  });
}

export async function waitForCdp(port: number, appProcess: ChildProcess): Promise<void> {
  const deadline = Date.now() + 30_000;
  let lastError: unknown;
  while (Date.now() < deadline) {
    if (appProcess.exitCode !== null) {
      throw new Error(`Compiled app exited before CDP became available: ${appProcess.exitCode}`);
    }
    try {
      const response = await fetch(`http://127.0.0.1:${port}/json/version`);
      if (response.ok) {
        return;
      }
    } catch (error) {
      lastError = error;
    }
    await new Promise((resolveDelay) => setTimeout(resolveDelay, 250));
  }
  throw new Error(`Timed out waiting for compiled app CDP port ${port}: ${String(lastError)}`);
}

export async function closeMainWindow(shell: Page): Promise<void> {
  if (shell.isClosed()) return;
  await shell.evaluate(() => window.multiBrowser.closeWindow());
  await Promise.all([
    shell.waitForEvent('close'),
    shell.getByRole('button', { name: '确认关闭' }).click().catch((error) => {
      if (!shell.isClosed()) throw error;
    })
  ]);
}

export async function killProcessTree(processToKill: ChildProcess): Promise<void> {
  if (processToKill.exitCode !== null || !processToKill.pid) {
    return;
  }
  if (process.platform === 'win32') {
    await execFileAsync('taskkill', ['/PID', String(processToKill.pid), '/T', '/F']).catch(() => undefined);
    return;
  }
  processToKill.kill('SIGTERM');
  await new Promise<void>((resolveKill) => {
    const timeout = setTimeout(resolveKill, 2_000);
    processToKill.once('exit', () => {
      clearTimeout(timeout);
      resolveKill();
    });
  });
}

function withoutUndefined(env: NodeJS.ProcessEnv): NodeJS.ProcessEnv {
  return Object.fromEntries(Object.entries(env).filter(([, value]) => value !== undefined)) as NodeJS.ProcessEnv;
}

function withoutE2ESecrets(env: NodeJS.ProcessEnv): NodeJS.ProcessEnv {
  return Object.fromEntries(Object.entries(env).filter(([key]) => !e2eSecretEnvKeySet.has(key))) as NodeJS.ProcessEnv;
}

function withoutE2EControlEnv(env: NodeJS.ProcessEnv): NodeJS.ProcessEnv {
  return Object.fromEntries(
    Object.entries(env).filter(([key]) => !e2eSecretEnvKeySet.has(key) && !e2eControlEnvKeySet.has(key))
  ) as NodeJS.ProcessEnv;
}
