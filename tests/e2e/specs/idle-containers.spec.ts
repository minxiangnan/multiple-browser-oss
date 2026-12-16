import { chromium, expect, test } from '@playwright/test';
import type { Browser, Page } from '@playwright/test';
import { execFileSync } from 'node:child_process';
import { startFixtureServer } from '../fixtures/server';
import { getCompiledAppExePath, getFreePort, killProcessTree, launchCompiledApp, waitForCdp } from '../helpers/launchApp';
import { createTestUserDataDir, removeTestUserDataDir } from '../helpers/userData';

test.use({ trace: 'off', video: 'off' });

test('shows sleep details and handles manual sleep and wake without switching containers', async () => {
  const cdpPort = await getFreePort();
  const userDataDir = createTestUserDataDir('multi-browser-manual-sleep');
  const server = await startFixtureServer();
  const app = launchCompiledApp({ cdpPort, userDataDir, fixtureBaseUrl: server.baseUrl });
  const endpoint = 'http://127.0.0.1:' + cdpPort;
  let browser: Browser | null = null;
  try {
    await waitForCdp(cdpPort, app);
    browser = await chromium.connectOverCDP(endpoint);
    const shell = await waitForRendererPage(browser);
    await expect(shell.getByText('Multi Browser')).toBeVisible();
    const admin = shell.locator('.containerRow').first();
    const tip = admin.getByRole('tooltip');
    await admin.hover();
    await expect(tip).toContainText('前台使用');
    await admin.click({ button: 'right' });
    const sleep = shell.getByRole('menuitem', { name: '手动休眠' });
    await sleep.click();
    await expect(shell.locator('.sleepFeedback')).toContainText('前台使用');
    await shell.keyboard.press('Escape');
    const url = server.baseUrl + '/whoami?manual';
    const page = await navigateActiveTab(shell, browser, url);
    await page.evaluate(() => { sessionStorage.setItem('mb_user', 'manual'); });
    await shell.evaluate(() => window.multiBrowser.createContainer({ groupId: 'g_work', name: 'Foreground' }));
    await admin.hover();
    await expect(tip).toContainText('下次检查');
    await page.evaluate(() => {
      void fetch('/slow?ms=3500').then(r => r.text()).then(() => { document.body.dataset.done = 'yes'; });
    });
    await expect(tip).toContainText('网络请求尚未完成');
    await admin.click({ button: 'right' });
    await sleep.click();
    await expect(shell.locator('.sleepFeedback')).toContainText('网络请求尚未完成');
    await expect(page.locator('body')).toHaveAttribute('data-done', 'yes');
    await shell.keyboard.press('Escape');
    await admin.press('Shift+F10');
    await shell.getByRole('menuitem', { name: '保持运行' }).click();
    await admin.hover();
    await expect(tip).toContainText('已开启「保持运行」');
    await admin.click({ button: 'right' });
    await sleep.click();
    await expect(shell.locator('.sleepFeedback')).toContainText('保持运行');
    await shell.getByRole('menuitem', { name: '允许自动休眠' }).click();
    await admin.click({ button: 'right' });
    // Playwright captures attached tabs. Trigger the actual menu after disconnecting.
    await expect(sleep).toBeEnabled();
    await sleep.evaluate(button => { setTimeout(() => (button as HTMLButtonElement).click(), 500); });
    await browser.close();
    await expect.poll(async () => {
      const targets: { url: string }[] = await fetch(endpoint + '/json/list').then(r => r.json());
      return targets.some(target => target.url === url);
    }, { timeout: 8000 }).toBe(false);
    browser = await chromium.connectOverCDP(endpoint);
    const resumed = await waitForRendererPage(browser);
    const row = resumed.locator('.containerRow').first();
    const icon = row.getByRole('img', { name: '深度休眠' });
    await icon.hover();
    const sleepTip = row.getByRole('tooltip');
    await expect(sleepTip).toContainText('已释放网页内存');
    await expect(sleepTip).toContainText('休眠时间');
    await expect(sleepTip).toContainText('已休眠');
    await expect(sleepTip).toBeInViewport();
    const elapsed = sleepTip.locator('b').last();
    const initialTime = await elapsed.textContent();
    await expect(elapsed).not.toHaveText(initialTime!);
    await expect(sleepTip).toBeVisible();
    await expect(resumed.locator('.containerRow.isActive')).toContainText('Foreground');
    await row.click({ button: 'right' });
    await resumed.getByRole('menuitem', { name: '唤醒容器' }).click();
    await expect(icon).toHaveCount(0);
    const restored = await waitForTabPage(browser, url);
    await expect(restored.locator('#session-user')).toHaveText('manual');
    await expect(resumed.locator('.containerRow.isActive')).toContainText('Foreground');
  } finally {
    await browser?.close().catch(() => undefined);
    await killProcessTree(app);
    await server.close();
    await removeTestUserDataDir(userDataDir);
  }
});

test('deep sleep releases inactive renderers and restores isolated logins, caches and history', async () => {
  const measure = process.platform === 'win32' && process.env.MB_MEASURE_IDLE === '1';
  test.setTimeout(measure ? 150_000 : 60_000);
  const cdpPort = await getFreePort();
  const userDataDir = createTestUserDataDir('multi-browser-deep-idle');
  const server = await startFixtureServer();
  const app = launchCompiledApp({ cdpPort, userDataDir, fixtureBaseUrl: server.baseUrl,
    extraEnv: { MB_IDLE_TEST_MS: measure ? '' : '1000' } });
  const endpoint = 'http://127.0.0.1:' + cdpPort;
  let browser: Browser | null = null;
  try {
    await waitForCdp(cdpPort, app);
    browser = await chromium.connectOverCDP(endpoint);
    const shell = await waitForRendererPage(browser);
    await expect(shell.getByText('Multi Browser')).toBeVisible();
    await shell.evaluate(() => window.multiBrowser.updateUiPreferences({ deepSleepMinutes: 0 }));
    const ids: string[] = [];
    const urls: string[] = [];
    for (let i = 0; i < 6; i++) {
      const name = 'user' + i;
      const state = await shell.evaluate(n => n === 'user0' ? window.multiBrowser.stateGet()
        : window.multiBrowser.createContainer({ groupId: 'g_work', name: n }), name);
      ids.push(state!.activeContainerId!);
      const login = server.baseUrl + '/login?user=' + name;
      await shell.evaluate(url => window.multiBrowser.navigateActiveTab(url), login);
      const page = await waitForTabPage(browser, login);
      await page.evaluate(async user => {
        document.cookie = 'session=' + user + '; Path=/';
        await caches.open('sleep').then(cache => cache.put('/saved', new Response(user)));
        await fetch('/partition-cache').then(response => response.text());
      }, name);
      const url = server.baseUrl + '/whoami?i=' + i;
      urls.push(url);
      await page.goto(url);
      await expect(page.locator('#session-user')).toHaveText(name);
    }
    const settings = shell.getByRole('dialog', { name: '全局设置' });
    await shell.getByTitle('更多', { exact: true }).click();
    await shell.getByRole('menuitem', { name: '全局设置' }).click();
    const choice = settings.getByRole('combobox', { name: '后台容器深度休眠' });
    await expect(choice).toContainText('从不休眠');
    await choice.click();
    await choice.press('Escape');
    await expect(settings).toBeVisible();
    await choice.click();
    await settings.getByRole('option', { name: '闲置 1 分钟后' }).click();
    await settings.getByText('保存设置').click();
    await expect(settings).toBeHidden();
    await browser.close();
    if (measure) {
      await new Promise(resolve => setTimeout(resolve, 5000));
      logMemory('before', app.pid!);
      await new Promise(resolve => setTimeout(resolve, 61_000));
      logMemory('after', app.pid!);
    }
    const livePages = async () => {
      const targets: { url: string }[] = await fetch(endpoint + '/json/list').then(response => response.json());
      return targets.filter(target => urls.includes(target.url)).map(target => target.url);
    };
    await expect.poll(livePages, { timeout: 12_000 }).toEqual([urls[5]]);
    browser = await chromium.connectOverCDP(endpoint);
    const restored = await waitForRendererPage(browser);
    const state = await restored.evaluate(() => window.multiBrowser.stateGet());
    expect(state!.tabs).toHaveLength(6);
    expect(state!.ui.deepSleepMinutes).toBe(1);
    expect(state!.activeContainerId).toBe(ids[5]);
    await expect(restored.locator('.sleepIcon.deep')).toHaveCount(5);
    for (const index of [0, 1]) {
      await restored.evaluate(id => window.multiBrowser.activateContainer(id), ids[index]);
      const page = await waitForTabPage(browser, urls[index]);
      await expect(restored.locator('.sleepIcon.deep')).toHaveCount(4 - index);
      const name = 'user' + index;
      await expect(page.locator('#cookie-user')).toHaveText(name);
      await expect(page.locator('#local-user')).toHaveText(name);
      await expect(page.locator('#session-user')).toHaveText(name);
      expect(await page.evaluate(async () => ({
        cookie: document.cookie, cache: await (await caches.match('/saved'))?.text(),
        http: await fetch('/partition-cache', { cache: 'only-if-cached', mode: 'same-origin' }).then(r => r.text()),
        databases: (await indexedDB.databases()).map(db => db.name)
      }))).toMatchObject({ cookie: expect.stringContaining('session=' + name), cache: name, http: name,
        databases: expect.arrayContaining(['mb-fixture-login']) });
      await page.goBack();
      await expect(page.locator('#user')).toHaveText(name);
    }
  } finally {
    await browser?.close().catch(() => undefined);
    await killProcessTree(app);
    await server.close();
    await removeTestUserDataDir(userDataDir);
  }
});

function logMemory(stage: string, root: number) {
  const script = `
    $all = Get-CimInstance Win32_Process -Filter "Name='Multi Browser.exe'"
    $ids = @(${root})
    do {
      $children = @($all | Where-Object { $_.ParentProcessId -in $ids -and $_.ProcessId -notin $ids })
      $ids += @($children | ForEach-Object { $_.ProcessId })
    } while ($children.Count)
    $processes = Get-Process -Id $ids
    [pscustomobject]@{
      count = $processes.Count
      workingSetMiB = [math]::Round(($processes | Measure-Object WorkingSet64 -Sum).Sum / 1MB, 1)
      privateMiB = [math]::Round(($processes | Measure-Object PrivateMemorySize64 -Sum).Sum / 1MB, 1)
    } | ConvertTo-Json -Compress`;
  console.log(stage, execFileSync('powershell.exe', ['-NoProfile', '-Command', script], { windowsHide: true, encoding: 'utf8' }).trim());
}

test('preserves background sessions and active jobs across idle sleep', async () => {
  const cdpPort = await getFreePort();
  const fixturePort = await getFreePort();
  const userDataDir = createTestUserDataDir('multi-browser-idle');
  const fixtureServer = await startFixtureServer({ port: fixturePort });
  const appProcess = launchCompiledApp({
    exePath: getCompiledAppExePath(),
    extraEnv: { MB_IDLE_TEST_MS: '1000' },
    cdpPort,
    userDataDir,
    fixtureBaseUrl: fixtureServer.baseUrl
  });
  let browser: Browser | null = null;

  try {
    await waitForCdp(cdpPort, appProcess);
    browser = await chromium.connectOverCDP(`http://127.0.0.1:${cdpPort}`);
    const shell = await waitForRendererPage(browser);
    await expect(shell.getByText('Multi Browser')).toBeVisible();

    const first = (await shell.evaluate(() => window.multiBrowser.stateGet())).activeContainerId!;
    const idleUrl = fixtureServer.baseUrl + '/login?user=idle';
    const busyUrl = fixtureServer.baseUrl + '/login?user=busy';
    for (const url of [idleUrl, busyUrl]) {
      if (url === busyUrl) await shell.evaluate(() => window.multiBrowser.createContainer({ groupId: 'g_work', name: 'Busy' }));
      const page = await navigateActiveTab(shell, browser, url);
      await page.evaluate(async dirty => {
        if (dirty) {
          const draft = document.createElement('textarea');
          draft.value = '未保存草稿';
          document.body.prepend(draft);
        }
        sessionStorage.setItem('draft', 'session');
        await caches.open('idle').then(cache => cache.put('/cached', new Response('cached')));
        let frames = 0;
        const draw = () => {
          document.body.dataset.frames = String(++frames);
          requestAnimationFrame(draw);
        };
        draw();
      }, url === idleUrl);
    }
    const busy = await waitForTabPage(browser, busyUrl);
    const siblingUrl = fixtureServer.baseUrl + '/whoami?sibling';
    await shell.evaluate(url => window.multiBrowser.createActiveTab(url), siblingUrl);
    const sibling = await waitForTabPage(browser, siblingUrl);
    await sibling.evaluate(() => { document.body.dataset.marker = 'original'; });
    await shell.evaluate(() => window.multiBrowser.createContainer({ groupId: 'g_work', name: 'Pinned' }));
    const pinnedUrl = fixtureServer.baseUrl + '/whoami?pinned';
    const pinned = await navigateActiveTab(shell, browser, pinnedUrl);
    await pinned.evaluate(() => { document.body.dataset.marker = 'original'; });
    await shell.getByTitle('容器操作 Pinned').click();
    await shell.getByRole('menuitem', { name: '保持运行' }).click();
    await expect(shell.getByLabel('保持运行')).toBeVisible();
    await shell.evaluate(() => window.multiBrowser.createContainer({ groupId: 'g_work', name: 'Computing' }));
    const computeUrl = fixtureServer.baseUrl + '/whoami?worker';
    const computing = await navigateActiveTab(shell, browser, computeUrl);
    await computing.evaluate(() => {
      const source = 'const end = performance.now() + 6000; while (performance.now() < end) {} postMessage("done");';
      const worker = new Worker(URL.createObjectURL(new Blob([source], { type: 'text/javascript' })));
      worker.onmessage = event => { document.body.dataset.worker = event.data; worker.terminate(); };
    });
    await busy.evaluate(() => {
      void fetch('/slow?ms=5000').then(response => response.text()).then(() => { document.body.dataset.done = 'yes'; });
    });
    await shell.evaluate(() => window.multiBrowser.createContainer({ groupId: 'g_work', name: 'Foreground' }));
    // CDP capture keeps pages awake. Disconnect for more than two test idle intervals.
    await browser.close();
    await new Promise(resolve => setTimeout(resolve, 3200));
    browser = await chromium.connectOverCDP('http://127.0.0.1:' + cdpPort);
    const idle = await waitForTabPage(browser, idleUrl);
    const running = await waitForTabPage(browser, busyUrl);
    expect(await (await waitForTabPage(browser, siblingUrl)).locator('body').getAttribute('data-marker')).toBe('original');
    expect(await (await waitForTabPage(browser, pinnedUrl)).locator('body').getAttribute('data-marker')).toBe('original');
    const frames = (page: Page) => page.evaluate(() => Number(document.body.dataset.frames));
    const sleepingFrames = await frames(idle);
    const runningFrames = await frames(running);
    await expect.poll(() => frames(running)).toBeGreaterThan(runningFrames);
    await expect(running.locator('body')).toHaveAttribute('data-done', 'yes');
    await expect((await waitForTabPage(browser, computeUrl)).locator('body')).toHaveAttribute('data-worker', 'done');
    expect(await frames(idle)).toBe(sleepingFrames);
    const restored = await waitForRendererPage(browser);
    await expect(restored.getByRole('img', { name: '轻度休眠' })).toBeVisible();
    await restored.evaluate(id => window.multiBrowser.activateContainer(id), first);
    await expect(restored.locator('.sleepIcon.light')).toHaveCount(0);
    await expect.poll(() => frames(idle)).toBeGreaterThan(sleepingFrames);
    await expect(idle.locator('textarea')).toHaveValue('未保存草稿');
    expect(await idle.evaluate(async () => ({
      cookie: document.cookie,
      local: localStorage.getItem('mb_user'),
      session: sessionStorage.getItem('draft'),
      cache: await (await caches.match('/cached'))?.text()
    }))).toMatchObject({ cookie: expect.stringContaining('mb_user=idle'), local: 'idle', session: 'session', cache: 'cached' });
    await browser.close();
    await expect.poll(async () => {
      const targets: { url: string }[] = await fetch('http://127.0.0.1:' + cdpPort + '/json/list').then(r => r.json());
      return targets.filter(target => [busyUrl, siblingUrl, pinnedUrl, computeUrl].includes(target.url)).map(target => target.url);
    }, { timeout: 12_000 }).toEqual([pinnedUrl]);
  } finally {
    await browser?.close().catch(() => undefined);
    await killProcessTree(appProcess);
    await fixtureServer.close();
    await removeTestUserDataDir(userDataDir);
  }
});

async function navigateActiveTab(shell: Page, browser: Browser, url: string): Promise<Page> {
  await shell.getByRole('textbox', { name: '地址栏' }).fill(url);
  await shell.getByRole('textbox', { name: '地址栏' }).press('Enter');
  return waitForTabPage(browser, url);
}

async function waitForRendererPage(browser: Browser): Promise<Page> {
  const deadline = Date.now() + 30_000;
  while (Date.now() < deadline) {
    for (const context of browser.contexts()) {
      for (const page of context.pages()) {
        if (!page.url().startsWith('devtools://') && !page.url().startsWith('http')) {
          await page.waitForLoadState('domcontentloaded').catch(() => undefined);
          return page;
        }
      }
    }
    await new Promise((resolveDelay) => setTimeout(resolveDelay, 250));
  }
  throw new Error('Timed out waiting for renderer page from compiled app');
}

async function waitForTabPage(browser: Browser, expectedUrl: string): Promise<Page> {
  const deadline = Date.now() + 30_000;
  while (Date.now() < deadline) {
    for (const context of browser.contexts()) {
      for (const page of context.pages()) {
        if (page.url() === expectedUrl) {
          await page.waitForLoadState('domcontentloaded').catch(() => undefined);
          return page;
        }
      }
    }
    await new Promise((resolveDelay) => setTimeout(resolveDelay, 250));
  }
  throw new Error(`Timed out waiting for tab page: ${expectedUrl}`);
}
