import { chromium, expect, test } from '@playwright/test';
import type { Browser, Locator, Page } from '@playwright/test';
import { existsSync, statSync } from 'node:fs';
import { extname } from 'node:path';
import { startFixtureServer } from '../fixtures/server';
import { getCompiledAppExePath, getFreePort, killProcessTree, launchCompiledApp, waitForCdp } from '../helpers/launchApp';
import { createTestUserDataDir, removeTestUserDataDir } from '../helpers/userData';

const bitwardenPath = process.env.MB_BITWARDEN_EXTENSION_PATH;
const bitwardenLiveCredentialKeys = [
  'MB_BITWARDEN_TEST_EMAIL',
  'MB_BITWARDEN_TEST_MASTER_PASSWORD',
  'MB_BITWARDEN_TEST_LOGIN_USERNAME',
  'MB_BITWARDEN_TEST_LOGIN_PASSWORD'
] as const;

type BitwardenLiveCredentials = {
  email: string;
  masterPassword: string;
  loginUsername: string;
  loginPassword: string;
};

test('validates Bitwarden Password Manager 2026.6.1 against the extension compatibility layer', async () => {
  test.skip(!bitwardenPath || !existsSync(bitwardenPath), 'MB_BITWARDEN_EXTENSION_PATH is required for real Bitwarden validation');
  test.setTimeout(180_000);

  const userDataDir = createTestUserDataDir('multi-browser-bitwarden');
  const exePath = getCompiledAppExePath();
  const cdpPort = await getFreePort();
  let appProcess = launchCompiledApp({ exePath, cdpPort, userDataDir, bitwardenExtensionPath: bitwardenPath });
  let browser: Browser | null = null;

  try {
    await waitForCdp(cdpPort, appProcess);
    browser = await chromium.connectOverCDP(`http://127.0.0.1:${cdpPort}`);
    const shell = await waitForRendererPage(browser);
    await expect(shell.getByText('Multi Browser')).toBeVisible();
    const adminId = await shell.evaluate(async () => (await window.multiBrowser.stateGet()).activeContainerId);
    if (!adminId) {
      throw new Error('Expected default Admin container');
    }

    const workspace = await installBitwarden(shell, bitwardenPath!);
    const extension = workspace?.extensions.find((item) => /bitwarden/i.test(item.name));
    if (!workspace || !extension) {
      throw new Error('Expected Bitwarden extension to be installed');
    }
    expect(extension.name).toMatch(/Bitwarden/i);
    expect(extension.version).toBe('2026.6.1');
    expect(extension.compatibilityRecord).toMatchObject({ result: 'partial', testedVersion: '2026.6.1' });
    expect(JSON.stringify(extension.compatibilityRecord?.passedScenarios)).toMatch(/popup intro and login entry UI rendered/i);
    expect(JSON.stringify(extension.compatibilityRecord?.failedScenarios)).toMatch(/login|unlock|autofill/i);

    await shell.getByTitle('扩展程序').click();
    await shell.getByRole('menu', { name: '扩展程序菜单' }).getByRole('menuitem', { name: '管理扩展程序' }).click();
    const extensionPage = shell.getByRole('region', { name: '扩展程序' });
    await expect(extensionPage).toContainText(/Bitwarden/i);
    const card = extensionPage.locator('article').filter({ hasText: /Bitwarden/i });
    await expect(card).toContainText('2026.6.1');
    await card.getByRole('button', { name: /详情 .*Bitwarden/i }).click();
    const details = shell.getByRole('dialog', { name: '扩展详情' });
    await expect(details).toContainText('2026.6.1');
    await expect(details).toContainText(/partial|supported|blocked/);
    await expect(details).toContainText(/权限|Host 权限/);
    await details.getByRole('button', { name: '关闭' }).click();

    await expect(bitwardenToolbarButton(shell)).toBeVisible();
    const popupResult = await shell.evaluate((id) => window.multiBrowser.openExtensionPopup(id), extension.id);
    expect(popupResult.ok).toBe(true);
    let popup = await waitForExtensionPopupPage(browser, extension.runtimeExtensionId ?? 'chrome-extension://');
    await expectBitwardenPopupRendersLoginEntry(popup);
    await popup.close();

    await card.getByRole('button', { name: /停用 .*Bitwarden/i }).click();
    await expect(card.getByRole('button', { name: /启用 .*Bitwarden/i, exact: true })).toBeVisible();
    await card.getByRole('button', { name: /启用 .*Bitwarden/i, exact: true }).click();
    await expect(card.getByRole('button', { name: /停用 .*Bitwarden/i })).toBeVisible();
    await shell.getByRole('button', { name: '返回浏览器' }).click();

    const clientId = await shell.evaluate(async () => {
      const workspaceWithClient = await window.multiBrowser.createContainer({
        groupId: 'g_work',
        name: 'Bitwarden Client',
        color: '#ff6a00'
      });
      return workspaceWithClient?.activeContainerId ?? null;
    });
    if (!clientId) {
      throw new Error('Expected Bitwarden Client container');
    }
    const scoped = await shell.evaluate(
      async ({ id, containerId }) =>
        window.multiBrowser.setExtensionScope(id, { type: 'selected-containers', containerIds: [containerId] }),
      { id: extension.id, containerId: clientId }
    );
    expect(scoped?.extensions.find((item) => item.id === extension.id)?.installScope).toMatchObject({
      type: 'selected-containers',
      containerIds: [clientId]
    });
    await shell.evaluate(async (containerId) => window.multiBrowser.activateContainer(containerId), adminId);
    await expect(bitwardenToolbarButton(shell)).toHaveCount(0);
    await expect.poll(async () => shell.evaluate((id) => window.multiBrowser.openExtensionPopup(id), extension.id)).toMatchObject({
      ok: false
    });
    await shell.evaluate(async (containerId) => window.multiBrowser.activateContainer(containerId), clientId);
    await expect(bitwardenToolbarButton(shell)).toBeVisible();

    await browser.close();
    browser = null;
    await killProcessTree(appProcess);

    const restartPort = await getFreePort();
    appProcess = launchCompiledApp({ exePath, cdpPort: restartPort, userDataDir, bitwardenExtensionPath: bitwardenPath });
    await waitForCdp(restartPort, appProcess);
    browser = await chromium.connectOverCDP(`http://127.0.0.1:${restartPort}`);
    const restartedShell = await waitForRendererPage(browser);
    const restored = await restartedShell.evaluate(async () => window.multiBrowser.stateGet());
    expect(restored.extensions.find((item) => item.id === extension.id)).toMatchObject({
      name: extension.name,
      version: '2026.6.1',
      installScope: { type: 'selected-containers', containerIds: [clientId] }
    });
    await restartedShell.evaluate(async (containerId) => window.multiBrowser.activateContainer(containerId), adminId);
    await expect(bitwardenToolbarButton(restartedShell)).toHaveCount(0);
    await restartedShell.evaluate(async (containerId) => window.multiBrowser.activateContainer(containerId), clientId);
    await expect(bitwardenToolbarButton(restartedShell)).toBeVisible();
    const restoredPopupResult = await restartedShell.evaluate((id) => window.multiBrowser.openExtensionPopup(id), extension.id);
    expect(restoredPopupResult.ok).toBe(true);
    popup = await waitForExtensionPopupPage(browser, extension.runtimeExtensionId ?? 'chrome-extension://');
    await expectBitwardenPopupRendersLoginEntry(popup);
    await popup.close();

    await restartedShell.getByTitle('扩展程序').click();
    await restartedShell.getByRole('menu', { name: '扩展程序菜单' }).getByRole('menuitem', { name: '管理扩展程序' }).click();
    const restartedExtensionPage = restartedShell.getByRole('region', { name: '扩展程序' });
    const restartedCard = restartedExtensionPage.locator('article').filter({ hasText: /Bitwarden/i });
    await restartedCard.getByRole('button', { name: /移除 .*Bitwarden/i }).click();
    await expect(restartedExtensionPage).not.toContainText(/Bitwarden Password Manager/i);
    const afterRemove = await restartedShell.evaluate(async () => window.multiBrowser.stateGet());
    expect(afterRemove.extensions.some((item) => item.id === extension.id)).toBe(false);
  } finally {
    await browser?.close().catch(() => undefined);
    await killProcessTree(appProcess);
    await removeTestUserDataDir(userDataDir);
  }
});

test('validates Bitwarden live vault login and fixture autofill when internal credentials are provided', async () => {
  test.skip(!bitwardenPath || !existsSync(bitwardenPath), 'MB_BITWARDEN_EXTENSION_PATH is required for real Bitwarden validation');
  const missingCredentials = missingBitwardenLiveCredentialKeys();
  test.skip(
    missingCredentials.length > 0,
    `Set ${missingCredentials.join(', ')} to run the controlled Bitwarden vault login, unlock, and autofill proof`
  );
  test.setTimeout(240_000);

  const credentials = getBitwardenLiveCredentials();
  const userDataDir = createTestUserDataDir('multi-browser-bitwarden-live');
  const exePath = getCompiledAppExePath();
  const cdpPort = await getFreePort();
  const fixtureServer = await startFixtureServer();
  const appProcess = launchCompiledApp({
    exePath,
    cdpPort,
    userDataDir,
    fixtureBaseUrl: fixtureServer.baseUrl,
    bitwardenExtensionPath: bitwardenPath
  });
  let browser: Browser | null = null;

  try {
    await waitForCdp(cdpPort, appProcess);
    browser = await chromium.connectOverCDP(`http://127.0.0.1:${cdpPort}`);
    const shell = await waitForRendererPage(browser);
    const workspace = await installBitwarden(shell, bitwardenPath!);
    const extension = workspace?.extensions.find((item) => /bitwarden/i.test(item.name));
    if (!workspace || !extension) {
      throw new Error('Expected Bitwarden extension to be installed');
    }

    const popupResult = await shell.evaluate((id) => window.multiBrowser.openExtensionPopup(id), extension.id);
    expect(popupResult.ok).toBe(true);
    const popup = await waitForExtensionPopupPage(browser, extension.runtimeExtensionId ?? 'chrome-extension://');
    await loginOrUnlockBitwardenPopup(popup, credentials);
    await popup.close();

    const loginPage = await navigateActiveTab(shell, browser, `${fixtureServer.baseUrl}/autofill-login`);
    await triggerBitwardenAutofill(loginPage);
    await expectBitwardenFilledFixture(loginPage, credentials);
  } finally {
    await browser?.close().catch(() => undefined);
    await killProcessTree(appProcess);
    await fixtureServer.close();
    await removeTestUserDataDir(userDataDir);
  }
});

async function installBitwarden(shell: Page, path: string) {
  if (statSync(path).isDirectory() || extname(path).toLocaleLowerCase() !== '.zip') {
    return shell.evaluate((extensionPath) => window.multiBrowser.installUnpackedExtension({ path: extensionPath }), path);
  }
  return shell.evaluate((extensionPath) => window.multiBrowser.installZipExtension({ path: extensionPath }), path);
}

async function waitForRendererPage(browser: Browser): Promise<Page> {
  const deadline = Date.now() + 30_000;
  while (Date.now() < deadline) {
    for (const context of browser.contexts()) {
      for (const page of context.pages()) {
        if (!page.url().startsWith('devtools://') && !page.url().startsWith('http') && !page.url().startsWith('chrome-extension://')) {
          await page.waitForLoadState('domcontentloaded').catch(() => undefined);
          return page;
        }
      }
    }
    await new Promise((resolveDelay) => setTimeout(resolveDelay, 250));
  }
  throw new Error('Timed out waiting for renderer page from compiled app');
}

async function waitForExtensionPopupPage(browser: Browser, expectedUrlPart: string): Promise<Page> {
  const deadline = Date.now() + 30_000;
  while (Date.now() < deadline) {
    for (const context of browser.contexts()) {
      for (const page of context.pages()) {
        if (page.url().startsWith('chrome-extension://') && page.url().includes(expectedUrlPart.replace('chrome-extension://', ''))) {
          await page.waitForLoadState('domcontentloaded').catch(() => undefined);
          return page;
        }
      }
    }
    await new Promise((resolveDelay) => setTimeout(resolveDelay, 250));
  }
  throw new Error('Timed out waiting for Bitwarden popup page');
}

function bitwardenToolbarButton(shell: Page) {
  return shell.locator('.navBar .extensionActionButton[title*="Bitwarden"]');
}

async function navigateActiveTab(shell: Page, browser: Browser, url: string): Promise<Page> {
  await shell.evaluate(async (targetUrl) => window.multiBrowser.navigateActiveTab(targetUrl), url);
  return waitForPageUrl(browser, url);
}

async function waitForPageUrl(browser: Browser, url: string): Promise<Page> {
  const deadline = Date.now() + 30_000;
  while (Date.now() < deadline) {
    for (const context of browser.contexts()) {
      for (const page of context.pages()) {
        if (page.url() === url) {
          await page.waitForLoadState('domcontentloaded').catch(() => undefined);
          return page;
        }
      }
    }
    await new Promise((resolveDelay) => setTimeout(resolveDelay, 250));
  }
  throw new Error(`Timed out waiting for page URL ${url}`);
}

async function expectBitwardenPopupRendersLoginEntry(popup: Page): Promise<void> {
  const deadline = Date.now() + 20_000;
  while (Date.now() < deadline) {
    const text = (await popup.locator('body').innerText().catch(() => '')).trim();
    if (/Security, prioritized|Log in|Email address|Unlock/i.test(text)) {
      expect(text).toMatch(/Security, prioritized|Log in|Email address|Unlock/i);
      const loginButton = popup.locator('app-intro-carousel button').filter({ hasText: /^Log in$/i }).last();
      if (await loginButton.isVisible().catch(() => false)) {
        await loginButton.click();
        await expect
          .poll(async () => (await popup.locator('body').innerText().catch(() => '')).trim(), { timeout: 20_000 })
          .toMatch(/Email address|Master password|Log in with/i);
      }
      return;
    }
    await new Promise((resolveDelay) => setTimeout(resolveDelay, 500));
  }

  throw new Error('Bitwarden popup did not render the intro or login entry UI');
}

async function loginOrUnlockBitwardenPopup(popup: Page, credentials: BitwardenLiveCredentials): Promise<void> {
  await expectBitwardenPopupRendersLoginEntry(popup);
  let popupText = await bodyText(popup);

  if (/two-step|verification code|authenticator|email verification/i.test(popupText)) {
    throw new Error('Bitwarden live E2E requires a controlled test vault without interactive two-step verification');
  }

  if (/Email address/i.test(popupText)) {
    await fillFirstVisible(
      [
        popup.getByLabel(/Email address/i),
        popup.locator('input[type="email"]').first(),
        popup.locator('input[autocomplete="username"]').first()
      ],
      credentials.email
    );
  }

  await fillFirstVisible(
    [
      popup.getByLabel(/Master password|Password/i),
      popup.locator('input[type="password"]').first(),
      popup.locator('input[autocomplete="current-password"]').first()
    ],
    credentials.masterPassword
  );
  await clickFirstVisible([
    popup.getByRole('button', { name: /Log in with master password/i }),
    popup.getByRole('button', { name: /^Log in$/i }).last(),
    popup.getByRole('button', { name: /^Unlock$/i }).last(),
    popup.locator('button[type="submit"]').last()
  ]);

  await expect
    .poll(async () => bodyText(popup), { timeout: 60_000 })
    .not.toMatch(/Email address|Master password|Log in with master password/i);

  popupText = await bodyText(popup);
  if (/two-step|verification code|authenticator|email verification/i.test(popupText)) {
    throw new Error('Bitwarden live E2E reached interactive two-step verification; use a dedicated non-2FA test vault');
  }
  if (/invalid|incorrect|failed|error/i.test(popupText)) {
    throw new Error('Bitwarden live E2E did not authenticate with the provided controlled vault credentials');
  }
}

async function triggerBitwardenAutofill(page: Page): Promise<void> {
  await page.getByTestId('autofill-username').click();
  await page.keyboard.press(process.platform === 'darwin' ? 'Meta+Shift+L' : 'Control+Shift+L');
}

async function expectBitwardenFilledFixture(page: Page, credentials: BitwardenLiveCredentials): Promise<void> {
  const deadline = Date.now() + 20_000;
  let usernameValue = '';
  let passwordValue = '';
  while (Date.now() < deadline) {
    usernameValue = await page.getByTestId('autofill-username').inputValue();
    passwordValue = await page.getByTestId('autofill-password').inputValue();
    if (usernameValue === credentials.loginUsername && passwordValue === credentials.loginPassword) {
      return;
    }
    await new Promise((resolveDelay) => setTimeout(resolveDelay, 500));
  }
  throw new Error(
    `Expected Bitwarden to fill the configured fixture credentials; received username length ${usernameValue.length}, password length ${passwordValue.length}`
  );
}

async function fillFirstVisible(candidates: Locator[], value: string): Promise<void> {
  const locator = await firstVisibleLocator(candidates);
  await locator.fill(value);
}

async function clickFirstVisible(candidates: Locator[]): Promise<void> {
  const locator = await firstVisibleLocator(candidates);
  await locator.click();
}

async function firstVisibleLocator(candidates: Locator[]): Promise<Locator> {
  for (const locator of candidates) {
    if (await locator.isVisible().catch(() => false)) {
      return locator;
    }
  }
  await candidates[0].waitFor({ state: 'visible', timeout: 10_000 });
  return candidates[0];
}

async function bodyText(page: Page): Promise<string> {
  return (await page.locator('body').innerText().catch(() => '')).trim();
}

function missingBitwardenLiveCredentialKeys(): string[] {
  return bitwardenLiveCredentialKeys.filter((key) => !process.env[key]);
}

function getBitwardenLiveCredentials(): BitwardenLiveCredentials {
  return {
    email: process.env.MB_BITWARDEN_TEST_EMAIL!,
    masterPassword: process.env.MB_BITWARDEN_TEST_MASTER_PASSWORD!,
    loginUsername: process.env.MB_BITWARDEN_TEST_LOGIN_USERNAME!,
    loginPassword: process.env.MB_BITWARDEN_TEST_LOGIN_PASSWORD!
  };
}
