import { describe, expect, it } from 'vitest';
import { startFixtureServer } from '../e2e/fixtures/server';

describe('E2E fixture server', () => {
  it('serves the required isolation, DevTools, permission, download, responsive, and history fixtures', async () => {
    const server = await startFixtureServer({ downloadFilename: 'fixture-download.txt' });

    try {
      expect(server.baseUrl).toMatch(/^http:\/\/127\.0\.0\.1:\d+$/);

      const login = await fetch(`${server.baseUrl}/login?user=admin_user`);
      expect(login.status).toBe(200);
      expect(login.headers.get('set-cookie')).toContain('mb_user=admin_user');
      expect(login.headers.get('set-cookie')).toContain('Max-Age=31536000');
      await expect(login.text()).resolves.toContain('admin_user');

      const autofillHtml = await fetchText(`${server.baseUrl}/autofill-login`);
      expect(autofillHtml).toContain('Fixture Autofill Login');
      expect(autofillHtml).toContain('autocomplete="username"');
      expect(autofillHtml).toContain('autocomplete="current-password"');
      expect(autofillHtml).toContain('data-testid="autofill-submitted"');

      const whoami = await fetch(`${server.baseUrl}/whoami`, {
        headers: { cookie: 'mb_user=admin_user' }
      });
      expect(whoami.status).toBe(200);
      const whoamiHtml = await whoami.text();
      expect(whoamiHtml).toContain('Fixture Whoami');
      expect(whoamiHtml).toContain('mb_user');
      expect(whoamiHtml).toContain('indexedDB');

      await expect(fetchText(`${server.baseUrl}/storage?user=admin_user`)).resolves.toContain('Cache Storage');

      const consoleHtml = await fetchText(`${server.baseUrl}/console`);
      expect(consoleHtml).toContain('console.log');
      expect(consoleHtml).toContain('console.warn');
      expect(consoleHtml).toContain('console.error');

      const networkHtml = await fetchText(`${server.baseUrl}/network`);
      expect(networkHtml).toContain('/network/success');
      expect(networkHtml).toContain('/network/not-found');
      expect(networkHtml).toContain('/network/post');
      await expect(fetchJson(`${server.baseUrl}/network/success`)).resolves.toEqual({ ok: true });
      expect((await fetch(`${server.baseUrl}/network/not-found`)).status).toBe(404);
      await expect(
        fetchJson(`${server.baseUrl}/network/post`, {
          method: 'POST',
          body: JSON.stringify({ ok: true })
        })
      ).resolves.toEqual({ method: 'POST', received: true });

      const download = await fetch(`${server.baseUrl}/download/file.txt`);
      expect(download.status).toBe(200);
      expect(download.headers.get('content-disposition')).toContain('fixture-download.txt');
      await expect(download.text()).resolves.toContain('multi-browser download fixture');

      const slowDownload = await fetch(`${server.baseUrl}/download/slow.txt`);
      expect(slowDownload.status).toBe(200);
      expect(slowDownload.headers.get('content-disposition')).toContain('slow-fixture-download.txt');
      await slowDownload.body?.cancel();

      const responsiveHtml = await fetchText(`${server.baseUrl}/responsive`);
      expect(responsiveHtml).toContain('Fixture Responsive');
      expect(responsiveHtml).toContain('window.innerWidth');
      expect(responsiveHtml).toContain('matchMedia');

      const permissionHtml = await fetchText(`${server.baseUrl}/permission`);
      expect(permissionHtml).toContain('Fixture Permission');
      expect(permissionHtml).toContain('Notification.requestPermission');
      expect(permissionHtml).toContain('navigator.geolocation');

      const historySuccess = await fetch(`${server.baseUrl}/history-success?name=admin`);
      expect(historySuccess.status).toBe(200);
      await expect(historySuccess.text()).resolves.toContain('<title>History admin</title>');

      const historyFail = await fetch(`${server.baseUrl}/history-fail?code=503`);
      expect(historyFail.status).toBe(503);
      await expect(historyFail.text()).resolves.toContain('history failed');

      const searchHtml = await fetchText(`${server.baseUrl}/search?q=electron%20browser%20test`);
      expect(searchHtml).toContain('Fixture Search');
      expect(searchHtml).toContain('electron browser test');

      const slowHtml = await fetchText(`${server.baseUrl}/slow?ms=1`);
      expect(slowHtml).toContain('Fixture Slow');
      expect(slowHtml).toContain('1ms');

      const targetBlankHtml = await fetchText(`${server.baseUrl}/target-blank`);
      expect(targetBlankHtml).toContain('target="_blank"');
      expect(targetBlankHtml).toContain('/opened?source=target-blank');

      const newWindowHtml = await fetchText(`${server.baseUrl}/new-window`);
      expect(newWindowHtml).toContain('window.open');
      expect(newWindowHtml).toContain('/opened?source=window-open');

      const openedHtml = await fetchText(`${server.baseUrl}/opened?source=target-blank`);
      expect(openedHtml).toContain('Opened target-blank');
    } finally {
      await server.close();
    }
  });
});

async function fetchText(url: string): Promise<string> {
  const response = await fetch(url);
  expect(response.status).toBe(200);
  return response.text();
}

async function fetchJson(url: string, init?: RequestInit): Promise<unknown> {
  const response = await fetch(url, init);
  expect(response.status).toBe(200);
  return response.json();
}
