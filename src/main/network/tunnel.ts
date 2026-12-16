import { randomBytes, createHash } from 'node:crypto';
import { createServer, request, type IncomingHttpHeaders } from 'node:http';
import type { Socket } from 'node:net';
import type { Duplex } from 'node:stream';
import { Client } from 'ssh2';
import { SocksClient } from 'socks';
import type { NetworkProfile } from '../../shared/network';

type RemoteProfile = Extract<NetworkProfile, { host: string }>;

function endToEndHeaders(headers: IncomingHttpHeaders): IncomingHttpHeaders {
  const clean = { ...headers };
  for (const name of ['connection', 'proxy-connection', 'keep-alive', 'proxy-authenticate', 'proxy-authorization', 'te', 'trailer', 'transfer-encoding', 'upgrade', ...(headers.connection ?? '').split(',')]) {
    delete clean[name.trim().toLowerCase()];
  }
  return clean;
}

function fingerprint(key: Buffer): string {
  return 'SHA256:' + createHash('sha256').update(key).digest('base64').replace(/=+$/, '');
}

export function readFingerprint(endpoint: { host: string; port: number }): Promise<string> {
  return new Promise((resolve, reject) => {
    const client = new Client();
    client.on('error', reject);
    client.once('close', () => reject(new Error('未能读取服务器指纹')));
    client.connect({
      ...endpoint, username: 'probe', readyTimeout: 12000,
      hostVerifier: (key: Buffer) => {
        resolve(fingerprint(key));
        // End the handshake before user authentication.
        return false;
      }
    });
  });
}

export async function createTunnel(profile: RemoteProfile, secret: string, verifySsh: boolean, importedKey: string | undefined, report: (message?: string) => void) {
  const username = 'browser';
  const password = randomBytes(24).toString('hex');
  const authorization = 'Basic ' + Buffer.from(username + ':' + password).toString('base64');
  const sockets = new Set<Socket>();
  let ssh: Client | undefined;
  let connecting: Promise<Client> | undefined;
  let closed = false;

  async function connectSsh(): Promise<Client> {
    if (profile.mode !== 'ssh' || closed) throw new Error('SSH 隧道已关闭');
    const privateKey = profile.auth === 'key' ? importedKey : undefined;
    const client = new Client();
    ssh = client;
    client.on('close', () => {
      if (ssh === client) { ssh = undefined; connecting = undefined; }
    });
    return new Promise((resolve, reject) => {
      client.once('ready', () => resolve(client));
      client.on('error', reject);
      client.once('close', () => reject(new Error('SSH 连接已关闭')));
      client.connect({
        host: profile.host, port: profile.port, username: profile.username, readyTimeout: 12_000,
        keepaliveInterval: 15_000, keepaliveCountMax: 3,
        password: profile.auth === 'password' ? secret : undefined,
        privateKey, passphrase: profile.auth === 'key' ? secret || undefined : undefined,
        agent: profile.auth === 'agent' ? process.env.SSH_AUTH_SOCK || (process.platform === 'win32' ? '\\\\.\\pipe\\openssh-ssh-agent' : undefined) : undefined,
        hostVerifier: (key: Buffer) => fingerprint(key) === profile.fingerprint
      });
    });
  }

  function getClient(): Promise<Client> {
    connecting ??= connectSsh().catch((error) => { connecting = undefined; throw error; });
    return connecting;
  }

  async function open(host: string, port: number): Promise<Duplex> {
    if (closed) throw new Error('隧道已关闭');
    if (profile.mode === 'ssh') {
      const client = await getClient().catch((error) => {
        if (!closed) report('SSH 连接失败，请检查服务器、指纹和认证信息');
        throw error;
      });
      return new Promise((resolve, reject) => client.forwardOut('127.0.0.1', 0, host, port,
        (error, stream) => error ? reject(error) : resolve(stream)));
    }
    const result = await SocksClient.createConnection({
      command: 'connect', timeout: 12_000, destination: { host, port },
      proxy: { host: profile.host, port: profile.port, type: 5, userId: profile.username, password: secret }
    }).catch((error) => {
      if (!closed) report('SOCKS5 连接失败，请检查代理和认证信息');
      throw error;
    });
    return result.socket;
  }

  const server = createServer(async (req, res) => {
    if (req.headers['proxy-authorization'] !== authorization) {
      res.writeHead(407, { 'Proxy-Authenticate': 'Basic realm="Multi Browser"' }).end();
      return;
    }
    try {
      const url = new URL(req.url ?? '');
      if (url.protocol !== 'http:') { res.writeHead(400).end(); return; }
      const host = url.hostname.replace(/^\[|\]$/g, '');
      const stream = await open(host, Number(url.port || 80));
      if (res.destroyed) { stream.destroy(); return; }
      const upstream = request({
        method: req.method, hostname: host, port: Number(url.port || 80), path: url.pathname + url.search,
        headers: { ...endToEndHeaders(req.headers), host: url.host }, createConnection: () => stream
      }, (response) => {
        res.writeHead(response.statusCode ?? 502, endToEndHeaders(response.headers));
        response.on('error', () => res.destroy());
        response.pipe(res);
      });
      res.once('close', () => upstream.destroy());
      upstream.on('error', () => res.headersSent ? res.destroy() : res.writeHead(502).end());
      req.pipe(upstream);
    } catch { if (!res.destroyed) res.writeHead(502).end(); }
  });
  server.on('connect', async (req, socket, head) => {
    if (req.headers['proxy-authorization'] !== authorization) {
      socket.end('HTTP/1.1 407 Proxy Authentication Required\r\nProxy-Authenticate: Basic realm="Multi Browser"\r\nContent-Length: 0\r\n\r\n');
      return;
    }
    try {
      const target = new URL('http://' + req.url);
      const host = target.hostname.replace(/^\[|\]$/g, '');
      const stream = await open(host, Number(target.port || 80));
      if (socket.destroyed) { stream.destroy(); return; }
      stream.on('error', () => socket.destroy());
      socket.once('close', () => stream.destroy());
      stream.once('close', () => socket.destroy());
      socket.write('HTTP/1.1 200 Connection Established\r\n\r\n');
      if (head.length) stream.write(head);
      socket.pipe(stream).pipe(socket);
    } catch { socket.end('HTTP/1.1 502 Bad Gateway\r\nContent-Length: 0\r\n\r\n'); }
  });
  server.on('connection', (socket) => {
    sockets.add(socket);
    socket.on('error', () => socket.destroy());
    socket.once('close', () => sockets.delete(socket));
  });
  function close(): void {
    closed = true;
    server.close();
    for (const socket of sockets) socket.destroy();
    ssh?.destroy();
  }
  try {
    if (verifySsh && profile.mode === 'ssh') await getClient();
    await new Promise<void>((resolve, reject) => {
      server.once('error', reject);
      server.listen(0, '127.0.0.1', resolve);
    });
    const address = server.address();
    if (!address || typeof address === 'string') throw new Error('无法创建本地隧道');
    return { host: '127.0.0.1', port: address.port, username, password, close };
  } catch (error) {
    close();
    throw error;
  }
}
