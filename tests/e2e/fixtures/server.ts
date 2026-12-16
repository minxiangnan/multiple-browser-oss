import { createServer as createHttpServer, type IncomingMessage, type Server as HttpServer, type ServerResponse } from 'node:http';
import { createServer as createNetServer } from 'node:net';

export type FixtureServerOptions = {
  host?: string;
  port?: number;
  downloadFilename?: string;
};

export type FixtureServer = {
  baseUrl: string;
  host: string;
  port: number;
  downloadFilename: string;
  close: () => Promise<void>;
};

export async function startFixtureServer(options: FixtureServerOptions = {}): Promise<FixtureServer> {
  const host = options.host ?? '127.0.0.1';
  const port = options.port ?? (await getFreePort(host));
  const downloadFilename = options.downloadFilename ?? 'multi-browser-fixture.txt';
  const server = createHttpServer((request, response) => handleRequest(request, response, { downloadFilename, host, port }));

  await new Promise<void>((resolveListen, rejectListen) => {
    server.once('error', rejectListen);
    server.listen(port, host, () => resolveListen());
  });

  return {
    baseUrl: `http://${host}:${port}`,
    host,
    port,
    downloadFilename,
    close: () => closeServer(server)
  };
}

async function getFreePort(host: string): Promise<number> {
  return new Promise((resolvePort, rejectPort) => {
    const server = createNetServer();
    server.once('error', rejectPort);
    server.listen(0, host, () => {
      const address = server.address();
      if (!address || typeof address === 'string') {
        server.close(() => rejectPort(new Error('Unable to allocate a fixture server port')));
        return;
      }
      server.close(() => resolvePort(address.port));
    });
  });
}

function handleRequest(
  request: IncomingMessage,
  response: ServerResponse,
  context: { downloadFilename: string; host: string; port: number }
): void {
  const url = new URL(request.url ?? '/', `http://${context.host}:${context.port}`);

  if (url.pathname === '/partition-cache') {
    response.writeHead(200, { 'Cache-Control': 'private, max-age=3600', 'Content-Type': 'text/plain' });
    response.end(readCookie(request.headers.cookie, 'mb_user'));
    return;
  }

  if (url.pathname === '/login') {
    const user = url.searchParams.get('user') || 'fixture_user';
    respondHtml(response, loginPage(user), {
      'Set-Cookie': `mb_user=${encodeURIComponent(user)}; Max-Age=31536000; Path=/; SameSite=Lax`
    });
    return;
  }

  if (url.pathname === '/autofill-login') {
    respondHtml(response, autofillLoginPage());
    return;
  }

  if (url.pathname === '/whoami') {
    respondHtml(response, whoamiPage(readCookie(request.headers.cookie, 'mb_user')));
    return;
  }

  if (url.pathname === '/storage') {
    respondHtml(response, storagePage(url.searchParams.get('user') || 'fixture_storage_user'));
    return;
  }

  if (url.pathname === '/console') {
    respondHtml(response, consolePage());
    return;
  }

  if (url.pathname === '/network') {
    respondHtml(response, networkPage());
    return;
  }

  if (url.pathname === '/network/success') {
    respondJson(response, { ok: true });
    return;
  }

  if (url.pathname === '/network/not-found') {
    respondText(response, 'fixture network 404', 404);
    return;
  }

  if (url.pathname === '/network/post') {
    if (request.method !== 'POST') {
      respondText(response, 'method not allowed', 405);
      return;
    }
    request.resume();
    respondJson(response, { method: 'POST', received: true });
    return;
  }

  if (url.pathname === '/download/file.txt') {
    const content = 'multi-browser download fixture\n';
    response.writeHead(200, {
      'Content-Type': 'text/plain; charset=utf-8',
      'Content-Disposition': `attachment; filename="${context.downloadFilename}"`,
      'Content-Length': Buffer.byteLength(content)
    });
    response.end(content);
    return;
  }

  if (url.pathname === '/download/slow.txt') {
    respondSlowDownload(response, `slow-${context.downloadFilename}`);
    return;
  }

  if (url.pathname === '/responsive') {
    respondHtml(response, responsivePage());
    return;
  }

  if (url.pathname === '/permission') {
    respondHtml(response, permissionPage());
    return;
  }

  if (url.pathname === '/history-success') {
    const name = url.searchParams.get('name') || 'default';
    respondHtml(response, historySuccessPage(name));
    return;
  }

  if (url.pathname === '/history-fail') {
    const code = Number(url.searchParams.get('code') || '500');
    const statusCode = Number.isInteger(code) && code >= 400 && code <= 599 ? code : 500;
    respondText(response, `history failed with ${statusCode}`, statusCode);
    return;
  }

  if (url.pathname === '/search') {
    respondHtml(response, searchPage(url.searchParams.get('q') || ''));
    return;
  }

  if (url.pathname === '/slow') {
    const ms = Math.min(Math.max(Number.parseInt(url.searchParams.get('ms') || '1000', 10) || 1000, 0), 10_000);
    setTimeout(() => {
      if (!response.writableEnded) {
        respondHtml(response, slowPage(ms));
      }
    }, ms);
    return;
  }

  if (url.pathname === '/target-blank') {
    respondHtml(response, targetBlankPage());
    return;
  }

  if (url.pathname === '/new-window') {
    respondHtml(response, newWindowPage());
    return;
  }

  if (url.pathname === '/opened') {
    respondHtml(response, openedPage(url.searchParams.get('source') || 'unknown'));
    return;
  }

  if (url.pathname === '/redirect-title') {
    const name = url.searchParams.get('name') || 'Default';
    response.writeHead(302, { Location: `/title?name=${encodeURIComponent(name)}` });
    response.end();
    return;
  }

  if (url.pathname === '/title') {
    const name = url.searchParams.get('name') || 'Default';
    respondHtml(response, titlePage(name));
    return;
  }

  respondText(response, 'not found', 404);
}

function respondHtml(response: ServerResponse, html: string, headers: Record<string, string> = {}): void {
  response.writeHead(200, {
    'Content-Type': 'text/html; charset=utf-8',
    'Content-Length': Buffer.byteLength(html),
    ...headers
  });
  response.end(html);
}

function respondJson(response: ServerResponse, body: unknown): void {
  const json = JSON.stringify(body);
  response.writeHead(200, {
    'Content-Type': 'application/json; charset=utf-8',
    'Content-Length': Buffer.byteLength(json)
  });
  response.end(json);
}

function respondText(response: ServerResponse, text: string, statusCode = 200): void {
  response.writeHead(statusCode, {
    'Content-Type': 'text/plain; charset=utf-8',
    'Content-Length': Buffer.byteLength(text)
  });
  response.end(text);
}

function respondSlowDownload(response: ServerResponse, filename: string): void {
  const chunk = Buffer.from('multi-browser slow download fixture\n');
  const totalChunks = 80;
  let writtenChunks = 0;
  response.writeHead(200, {
    'Content-Type': 'text/plain; charset=utf-8',
    'Content-Disposition': `attachment; filename="${filename}"`,
    'Content-Length': chunk.length * totalChunks
  });
  const interval = setInterval(() => {
    if (response.destroyed || response.writableEnded) {
      clearInterval(interval);
      return;
    }
    writtenChunks += 1;
    response.write(chunk);
    if (writtenChunks >= totalChunks) {
      clearInterval(interval);
      response.end();
    }
  }, 50);
  response.on('close', () => clearInterval(interval));
}

function loginPage(user: string): string {
  const safeUser = escapeHtml(user);
  const jsonUser = JSON.stringify(user);
  return html('Fixture Login', `
    <main>
      <h1>Fixture Login</h1>
      <p id="user">${safeUser}</p>
    </main>
    <script>
      localStorage.setItem('mb_user', ${jsonUser});
      sessionStorage.setItem('mb_user', ${jsonUser});
      indexedDB.open('mb-fixture-login', 1);
    </script>
  `);
}

function autofillLoginPage(): string {
  return html('Fixture Autofill Login', `
    <main>
      <h1>Fixture Autofill Login</h1>
      <form id="login-form" autocomplete="on">
        <label for="autofill-username">Email or username</label>
        <input
          id="autofill-username"
          name="username"
          type="text"
          autocomplete="username"
          data-testid="autofill-username"
        />
        <label for="autofill-password">Password</label>
        <input
          id="autofill-password"
          name="password"
          type="password"
          autocomplete="current-password"
          data-testid="autofill-password"
        />
        <button type="submit">Sign in</button>
      </form>
      <output id="autofill-submitted" data-testid="autofill-submitted"></output>
    </main>
    <script>
      const form = document.querySelector('#login-form');
      form.addEventListener('submit', (event) => {
        event.preventDefault();
        const username = document.querySelector('#autofill-username').value;
        const password = document.querySelector('#autofill-password').value;
        document.querySelector('#autofill-submitted').textContent = username + ':' + password;
      });
    </script>
  `);
}

function whoamiPage(cookieUser: string | null): string {
  return html('Fixture Whoami', `
    <main>
      <h1>Fixture Whoami</h1>
      <dl>
        <dt>cookie mb_user</dt><dd id="cookie-user">${escapeHtml(cookieUser ?? '')}</dd>
        <dt>localStorage mb_user</dt><dd id="local-user"></dd>
        <dt>sessionStorage mb_user</dt><dd id="session-user"></dd>
        <dt>indexedDB</dt><dd id="indexed-user">pending</dd>
      </dl>
    </main>
    <script>
      document.querySelector('#local-user').textContent = localStorage.getItem('mb_user') || '';
      document.querySelector('#session-user').textContent = sessionStorage.getItem('mb_user') || '';
      const request = indexedDB.open('mb-fixture-login', 1);
      request.onsuccess = () => {
        document.querySelector('#indexed-user').textContent = request.result.name;
        request.result.close();
      };
    </script>
  `);
}

function storagePage(user: string): string {
  const jsonUser = JSON.stringify(user);
  return html('Fixture Storage', `
    <main>
      <h1>Fixture Storage</h1>
      <p>Writes localStorage, sessionStorage, indexedDB, and Cache Storage.</p>
      <output id="storage-user"></output>
    </main>
    <script>
      const fixtureUser = ${jsonUser};
      localStorage.setItem('mb_storage_user', fixtureUser);
      sessionStorage.setItem('mb_storage_user', fixtureUser);
      const request = indexedDB.open('mb-fixture-storage', 1);
      request.onupgradeneeded = () => request.result.createObjectStore('values');
      request.onsuccess = () => {
        const tx = request.result.transaction('values', 'readwrite');
        tx.objectStore('values').put(fixtureUser, 'mb_storage_user');
        tx.oncomplete = () => request.result.close();
      };
      caches.open('mb-fixture-cache').then((cache) => cache.put('/storage-cache-entry', new Response(fixtureUser)));
      document.querySelector('#storage-user').textContent = fixtureUser;
    </script>
  `);
}

function consolePage(): string {
  return html('Fixture Console', `
    <main><h1>Fixture Console</h1></main>
    <script>
      console.log('multi-browser fixture console log');
      console.warn('multi-browser fixture console warn');
      console.error('multi-browser fixture console error');
    </script>
  `);
}

function networkPage(): string {
  return html('Fixture Network', `
    <main><h1>Fixture Network</h1></main>
    <script>
      fetch('/network/success');
      fetch('/network/not-found');
      fetch('/network/post', { method: 'POST', body: JSON.stringify({ ok: true }) });
    </script>
  `);
}

function responsivePage(): string {
  return html('Fixture Responsive', `
    <main>
      <h1>Fixture Responsive</h1>
      <dl>
        <dt>viewport</dt><dd id="viewport"></dd>
        <dt>devicePixelRatio</dt><dd id="scale"></dd>
        <dt>matchMedia</dt><dd id="media"></dd>
      </dl>
    </main>
    <script>
      function renderResponsiveState() {
        document.querySelector('#viewport').textContent = window.innerWidth + 'x' + window.innerHeight;
        document.querySelector('#scale').textContent = String(window.devicePixelRatio);
        document.querySelector('#media').textContent = matchMedia('(max-width: 600px)').matches ? 'mobile' : 'desktop';
      }
      window.addEventListener('resize', renderResponsiveState);
      renderResponsiveState();
    </script>
  `);
}

function permissionPage(): string {
  return html('Fixture Permission', `
    <main>
      <h1>Fixture Permission</h1>
      <button id="request-permissions">Request permissions</button>
      <dl>
        <dt>notifications</dt><dd id="notification-result">idle</dd>
        <dt>geolocation</dt><dd id="geolocation-result">idle</dd>
      </dl>
    </main>
    <script>
      document.querySelector('#request-permissions').addEventListener('click', async () => {
        const notificationTarget = document.querySelector('#notification-result');
        const geolocationTarget = document.querySelector('#geolocation-result');
        try {
          notificationTarget.textContent =
            typeof Notification === 'undefined' ? 'unsupported' : await Notification.requestPermission();
        } catch (error) {
          notificationTarget.textContent = 'error';
        }

        if (!navigator.geolocation) {
          geolocationTarget.textContent = 'unsupported';
          return;
        }

        await new Promise((resolvePermission) => {
          navigator.geolocation.getCurrentPosition(
            () => {
              geolocationTarget.textContent = 'granted';
              resolvePermission();
            },
            (error) => {
              geolocationTarget.textContent = error.code === error.PERMISSION_DENIED ? 'denied' : 'allowed-error';
              resolvePermission();
            },
            { timeout: 1000, maximumAge: 0 }
          );
        });
      });
    </script>
  `);
}

function historySuccessPage(name: string): string {
  const safeName = escapeHtml(name);
  return html(`History ${safeName}`, `<main><h1>History ${safeName}</h1></main>`);
}

function searchPage(query: string): string {
  const safeQuery = escapeHtml(query);
  return html(
    `Fixture Search ${safeQuery}`,
    `<main>
      <h1>Fixture Search</h1>
      <p data-testid="fixture-search-query">${safeQuery}</p>
    </main>`
  );
}

function slowPage(ms: number): string {
  return html('Fixture Slow', `<main><h1>Fixture Slow</h1><p>Responded after ${ms}ms</p></main>`);
}

function targetBlankPage(): string {
  return html(
    'Fixture Target Blank',
    '<main><h1>Fixture Target Blank</h1><a id="target-blank-link" href="/opened?source=target-blank" target="_blank">Open target blank</a></main>'
  );
}

function newWindowPage(): string {
  return html(
    'Fixture New Window',
    `<main>
      <h1>Fixture New Window</h1>
      <button id="window-open-button">Open window</button>
    </main>
    <script>
      document.querySelector('#window-open-button').addEventListener('click', () => {
        window.open('/opened?source=window-open', '_blank');
      });
    </script>`
  );
}

function openedPage(source: string): string {
  const safeSource = escapeHtml(source);
  return html(`Opened ${safeSource}`, `<main><h1>Opened ${safeSource}</h1></main>`);
}

function titlePage(name: string): string {
  const safeName = escapeHtml(name);
  return html(`${safeName} Workspace`, `<main data-testid="fixture-title">${safeName}</main>`);
}

function html(title: string, body: string): string {
  return `<!doctype html><html><head><meta charset="utf-8"><title>${title}</title></head><body>${body}</body></html>`;
}

function readCookie(cookieHeader: string | undefined, name: string): string | null {
  const prefix = `${name}=`;
  const cookie = cookieHeader
    ?.split(';')
    .map((part) => part.trim())
    .find((part) => part.startsWith(prefix));
  return cookie ? decodeURIComponent(cookie.slice(prefix.length)) : null;
}

function escapeHtml(value: string): string {
  return value
    .replace(/&/g, '&amp;')
    .replace(/</g, '&lt;')
    .replace(/>/g, '&gt;')
    .replace(/"/g, '&quot;')
    .replace(/'/g, '&#39;');
}

async function closeServer(server: HttpServer): Promise<void> {
  await new Promise<void>((resolveClose, rejectClose) => {
    server.close((error) => {
      if (error) {
        rejectClose(error);
        return;
      }
      resolveClose();
    });
  });
}
