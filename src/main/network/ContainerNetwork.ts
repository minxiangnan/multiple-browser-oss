import { createHash, randomUUID } from 'node:crypto';
import { mkdirSync, readFileSync, rmSync, statSync, writeFileSync } from 'node:fs';
import { isIP } from 'node:net';
import { isAbsolute, join } from 'node:path';
import { net, session, type AuthInfo, type Session } from 'electron';
import { decryptSecret, encryptSecret } from './secretStorage';
import type { NetworkProfile, NetworkSettingsInput, NetworkSelection, NetworkChange, SavedNetwork, NetworkTestResult, ExitInfo } from '../../shared/network';
import { getContainerPartition, type Container, type WorkspaceState } from '../domain/workspace';
import { DEFAULT_HOME_URL } from '../../shared/home';
import { SshKeyStore } from './SshKeyStore';
import { createTunnel, readFingerprint } from './tunnel';

const countryNames = new Intl.DisplayNames(['zh-CN'], { type: 'region', fallback: 'none' });

function parseExit(body: string): ExitInfo | undefined {
  const ip = /^ip=(\S+)$/m.exec(body)?.[1] ?? body.trim();
  if (!isIP(ip)) return;
  const code = /^loc=([A-Z]{2})$/m.exec(body)?.[1];
  const country = code && code !== 'XX' ? countryNames.of(code) : undefined;
  return { ip, country: country ?? '地区未知' };
}

interface Route {
  signature?: string;
  profileId?: string;
  exitIp?: Promise<string | undefined>;
  proxy: Electron.ProxyConfig;
  auth?: { host: string; port: number; username: string; password: string };
  close?: () => void;
}

function routeSignature(profile: NetworkProfile) {
  const credential = 'credentialId' in profile ? profile.credentialId : undefined;
  return createHash('sha256').update(JSON.stringify([normalize(profile), credential])).digest('hex');
}

function normalizeEndpoint(input: { host: string; port: number }) {
  const host = input.host.trim().replace(/^\[|\]$/g, '').toLowerCase();
  if (!isIP(host) && !/^(?=.{1,253}$)(?:[a-z0-9](?:[a-z0-9-]{0,61}[a-z0-9])?\.)*[a-z0-9](?:[a-z0-9-]{0,61}[a-z0-9])?$/.test(host)) throw new Error('请输入有效的服务器域名或 IP');
  if (!Number.isInteger(input.port) || input.port < 1 || input.port > 65535) throw new Error('端口范围为 1 至 65535');
  return { host, port: input.port };
}

function normalize(input: NetworkProfile): NetworkProfile {
  if (input.mode === 'system' || input.mode === 'direct') return { mode: input.mode };
  if (input.mode !== 'proxy' && input.mode !== 'ssh') throw new Error('请选择有效的网络模式');
  const { host } = normalizeEndpoint(input);
  const common = { host, port: input.port, username: input.username.trim() };
  if (input.mode === 'proxy') {
    if (!['http', 'https', 'socks5'].includes(input.protocol)) throw new Error('不支持的代理协议');
    return { mode: 'proxy', protocol: input.protocol, ...common };
  }
  if (!common.username) throw new Error('请输入 SSH 用户名');
  if (!['agent', 'key', 'password'].includes(input.auth)) throw new Error('请选择 SSH 认证方式');
  const fingerprint = input.fingerprint.trim();
  if (!/^SHA256:[A-Za-z0-9+/]{43}$/.test(fingerprint)) throw new Error('请输入服务器提供的 SHA256 主机密钥指纹');
  const keyId = input.auth === 'key' ? input.keyId : undefined;
  if (input.auth === 'key' && !keyId) throw new Error('请导入或选择已保存的 SSH 私钥');
  return { mode: 'ssh', ...common, auth: input.auth, fingerprint, keyId };
}

function sameCredentialOwner(first: NetworkProfile, second: NetworkProfile): boolean {
  if (first.mode === 'ssh' && first.auth === 'key') return false;
  return JSON.stringify(normalize(first)) === JSON.stringify(normalize(second));
}

export class ContainerNetwork {
  private readonly routes = new Map<Session, Route>();
  private readonly blocked = new Set<Session>();
  private readonly watched = new Set<Session>();
  private changing?: Promise<WorkspaceState | null>;
  private restoring = 0;
  private readonly failures = new Map<string, string>();

  readonly keys: SshKeyStore;

  constructor(private readonly secretDir: string, private readonly notify: (issues: Record<string, string>) => void) {
    this.keys = new SshKeyStore(join(secretDir, 'ssh-keys.json'));
  }

  migrateKeys(workspace: WorkspaceState, save: (state: WorkspaceState) => void) {
    const profiles = [...workspace.networkProfiles.map((item) => item.profile), ...workspace.containers.map((item) => item.network)];
    const migratedCredentials = new Set<string>();
    let changed = false;
    for (const profile of profiles) {
      if (profile?.mode !== 'ssh' || !('keyPath' in profile)) continue;
      if (profile.auth === 'key' && !profile.keyId) {
        try {
          const path = profile.keyPath;
          if (typeof path === 'string' && isAbsolute(path)) {
            const file = statSync(path);
            if (file.isFile() && file.size <= 256 * 1024) {
              profile.keyId = this.keys.importKey(readFileSync(path), this.secret(profile), '', true);
              if (profile.credentialId) migratedCredentials.add(profile.credentialId);
              delete profile.credentialId;
            }
          }
        } catch {
          // A missing key ID blocks the route until the user selects a replacement.
          profile.keyId = undefined;
        }
      }
      delete profile.keyPath;
      changed = true;
    }
    if (!changed) return;
    save(workspace);
    for (const id of migratedCredentials) {
      if (!profiles.some((item) => item && 'credentialId' in item && item.credentialId === id)) this.removeSecret(id);
    }
  }

  issues() { return Object.fromEntries(this.failures); }

  private report(id: string, message?: string) {
    if (this.failures.get(id) === message) return;
    if (message) this.failures.set(id, message);
    else this.failures.delete(id);
    this.notify(this.issues());
  }

  fingerprint(host: string, port: number) {
    return readFingerprint(normalizeEndpoint({ host, port }));
  }

  status(id: string): string | undefined { return this.failures.get(id); }

  private ipPath(id: string) {
    return join(this.secretDir, `exit-${createHash('sha256').update(id).digest('hex')}.json`);
  }

  private readExit(id: string, signature?: string): ExitInfo | undefined {
    try {
      const cached = JSON.parse(readFileSync(this.ipPath(id), 'utf8'));
      if (cached.signature !== signature || typeof cached.country !== 'string') return;
      const family = isIP(cached.ip);
      if (!family || (family === 6 && cached.ipv4Checked !== true)) return;
      return { ip: cached.ip, country: cached.country };
    } catch { /* No usable cache for this route. */ }
  }

  private writeExit(id: string, signature: string | undefined, exit: ExitInfo) {
    try {
      mkdirSync(this.secretDir, { recursive: true, mode: 0o700 });
      writeFileSync(this.ipPath(id), JSON.stringify({ signature, ...exit, ipv4Checked: true }), { mode: 0o600 });
    } catch { /* Keep the live result when disk storage is unavailable. */ }
  }

  profileExits(profiles: SavedNetwork[]) {
    const results: Record<string, ExitInfo> = {};
    for (const { id, profile } of profiles) {
      const cached = this.readExit('profile-' + id, routeSignature(profile));
      if (cached) results[id] = cached;
    }
    return results;
  }

  async exitIp({ id, network, networkProfileId }: Container, refresh: boolean): Promise<string | undefined> {
    const ses = session.fromPartition(getContainerPartition(id));
    if (this.blocked.has(ses)) return '线路已暂停';
    let route = this.routes.get(ses);
    if (!route) {
      if (networkProfileId || (network && network.mode !== 'system')) return '线路未就绪';
      route = { proxy: { mode: 'system' }, signature: routeSignature({ mode: 'system' }) };
      this.routes.set(ses, route);
    }
    if (!refresh && !route.exitIp) {
      const cached = this.readExit(id, route.signature);
      if (cached && isIP(cached.ip) === 4) {
        route.exitIp = Promise.resolve(cached.ip + ' · ' + cached.country);
      }
    }
    if (refresh || !route.exitIp) route.exitIp = this.detectIp(id, ses, route);
    return route.exitIp;
  }

  private async detectIp(id: string, ses: Session, route: Route) {
    const exit = await this.queryIp(ses, route);
    if (this.routes.get(ses) !== route || this.blocked.has(ses)) return;
    if (!exit) {
      route.exitIp = undefined;
      return '获取失败';
    }
    this.report(id);
    this.writeExit(id, route.signature, exit);
    if (route.profileId) this.writeExit('profile-' + route.profileId, route.signature, exit);
    return exit.ip + ' · ' + exit.country;
  }

  private async queryIp(ses: Session, route: Route): Promise<ExitInfo | undefined> {
    const fixture = process.env.MB_E2E === '1' && process.env.MB_FIXTURE_BASE_URL;
    const urls = fixture
      ? [new URL('/exit-ip-v4', fixture).href, new URL('/exit-ip', fixture).href]
      : ['https://api.ipify.org/cdn-cgi/trace', 'https://www.cloudflare.com/cdn-cgi/trace', 'https://api64.ipify.org/'];
    let fallback: ExitInfo | undefined;
    for (const url of urls) {
      if (this.routes.get(ses) !== route || this.blocked.has(ses)) return;
      const exit = await this.requestExit(ses, route, url).catch(() => undefined);
      if (!exit) continue;
      if (isIP(exit.ip) === 4) return exit;
      fallback ??= exit;
    }
    return fallback;
  }

  private requestExit(ses: Session, route: Route, url: string) {
    return new Promise<ExitInfo | undefined>((resolve) => {
      const request = net.request({ session: ses, url, redirect: 'error', cache: 'no-store' });
      const timer = setTimeout(() => finish(), 5000);
      const finish = (ip?: ExitInfo) => {
        clearTimeout(timer);
        resolve(this.routes.get(ses) === route && !this.blocked.has(ses) ? ip : undefined);
        request.abort();
      };
      let authenticated = false;
      request.on('login', (challenge, callback) => {
        const auth = this.credentials(ses, challenge);
        if (!auth || authenticated || this.routes.get(ses) !== route) return callback();
        authenticated = true;
        callback(auth.username, auth.password);
      });
      request.on('error', () => finish());
      request.once('response', (response) => {
        if (response.statusCode !== 200) return finish();
        let body = '';
        response.on('error', () => finish());
        response.on('data', (chunk) => {
          body += chunk;
          if (body.length > 4096) finish();
        });
        response.once('end', () => finish(parseExit(body)));
      });
      request.end();
    });
  }

  private readonly requests = new Map<string, Set<number>>();
  private readonly protectedPages = new Map<number, string>();

  // A completed WebSocket handshake does not mean the stream has ended.
  // Keep live connections and capture permissions protected for the document lifetime.
  protectDocument(page: Electron.WebContents, reason: string) {
    if (page.isDestroyed() || this.protectedPages.has(page.id)) return;
    const id = page.id;
    this.protectedPages.set(id, reason);
    const release = () => {
      this.protectedPages.delete(id);
      page.off('did-navigate', release);
      page.off('destroyed', release);
    };
    page.once('did-navigate', release);
    page.once('destroyed', release);
  }

  protectionReason(page: Electron.WebContents) {
    return this.protectedPages.get(page.id);
  }

  hasRequests(id: string): boolean {
    return !!this.requests.get(id)?.size;
  }

  watch(id: string): Session {
    const ses = session.fromPartition(getContainerPartition(id));
    if (!this.watched.has(ses)) {
      const requests = new Set<number>();
      this.requests.set(id, requests);
      ses.webRequest.onBeforeRequest((details, callback) => {
        const cancel = this.blocked.has(ses);
        if (!cancel && /^(https?|wss?):/.test(details.url)) requests.add(details.id);
        callback({ cancel });
      });
      ses.webRequest.onBeforeRedirect(({ id }) => requests.delete(id));
      const proxied = () => !this.blocked.has(ses) && this.routes.get(ses)?.proxy.mode === 'fixed_servers';
      ses.webRequest.onErrorOccurred(({ id: requestId, error, resourceType }) => {
        requests.delete(requestId);
        if (!proxied() || resourceType !== 'mainFrame') return;
        // Local tunnels report connection failures directly. A rejected CONNECT can be specific to one destination.
        if (error === 'net::ERR_TUNNEL_CONNECTION_FAILED' && this.routes.get(ses)?.close) return;
        if (/PROXY|SOCKS|TUNNEL_CONNECTION_FAILED/.test(error)) {
          this.report(id, '代理连接失败，请检查服务器、端口和认证信息');
        }
      });
      ses.webRequest.onCompleted(({ id: requestId, statusCode, resourceType, webContents, method }) => {
        requests.delete(requestId);
        if (webContents && (resourceType === 'webSocket' || (resourceType === 'mainFrame' && method !== 'GET'))) {
          this.protectDocument(webContents, resourceType === 'webSocket' ? '页面使用过 WebSocket，保留至下次导航' : '表单提交页面，避免重复提交');
        }
        if (!proxied() || resourceType !== 'mainFrame') return;
        if (statusCode === 407) this.report(id, '代理认证失败，请检查用户名和密码');
        else if (statusCode < 500) this.report(id);
      });
      this.watched.add(ses);
    }
    return ses;
  }

  // Report broken references without opening a partition or decrypting credentials.
  checkReferences({ containers, networkProfiles }: WorkspaceState): void {
    const profiles = new Map(networkProfiles.map(item => [item.id, item.profile]));
    for (const { id, network, networkProfileId } of containers) {
      const profile = networkProfileId ? profiles.get(networkProfileId) : network;
      if (networkProfileId && !profile) this.failures.set(id, '线路恢复失败，已暂停联网。配置缺失');
      if (profile?.mode === 'ssh' && profile.auth === 'key' && !profile.keyId) {
        this.failures.set(id, '线路恢复失败，已暂停联网。私钥不可用，请重新导入或选择密钥');
      }
    }
  }

  async restore(ses: Session, container: Container, profiles: SavedNetwork[]): Promise<void> {
    const { id } = container;
    this.blocked.add(ses);
    this.restoring++;
    let network: NetworkProfile | undefined;
    try {
      // A first visit may coincide with saving a shared profile. Use the committed route.
      const updated = this.changing && await this.changing;
      const current = updated?.containers.find(item => item.id === id) ?? container;
      const profileId = current.networkProfileId;
      network = profileId ? (updated?.networkProfiles ?? profiles).find(item => item.id === profileId)?.profile : current.network;
      if (profileId && !network) throw new Error('找不到网络配置');
      if (network && network.mode !== 'system') {
        const route = await this.prepare(normalize(network), this.secret(network), false, id);
        route.signature = routeSignature(network);
        route.profileId = profileId;
        try { await ses.setProxy(route.proxy); } catch (error) { route.close?.(); throw error; }
        this.routes.set(ses, route);
      }
      this.blocked.delete(ses);
    } catch {
      const reason = !network ? '配置缺失' : network.mode === 'ssh' && network.auth === 'key' ? '私钥不可用，请重新导入或选择密钥' : '请检查配置及凭据';
      this.report(id, `线路恢复失败，已暂停联网。${reason}`);
    } finally {
      this.restoring--;
    }
  }

  assertIdle(): void {
    if (this.changing || this.restoring) throw new Error('正在应用网络设置，请稍后重试');
  }

  update(container: Container, input: NetworkSelection, profiles: SavedNetwork[], persist: (profile?: NetworkProfile) => WorkspaceState | null) {
    if ('profileId' in input) {
      const saved = profiles.find((item) => item.id === input.profileId);
      if (!saved) throw new Error('找不到网络配置');
      return this.apply([container], saved.profile, this.secret(saved.profile), () => persist(), container.network);
    }
    return this.saveSettings([container], input, container.network, persist);
  }

  changeProfile(workspace: WorkspaceState, change: NetworkChange, persist: (profiles: SavedNetwork[]) => WorkspaceState | null) {
    this.assertIdle();
    const profiles = workspace.networkProfiles;
    const id = 'deleteId' in change ? change.deleteId : change.id ?? randomUUID();
    const existing = profiles.find((item) => item.id === id);
    const linked = workspace.containers.filter((item) => item.networkProfileId === id);
    if ('deleteId' in change) {
      if (!existing) throw new Error('找不到网络配置');
      if (linked.length) throw new Error('请先切换正在使用此配置的容器');
      const saved = persist(profiles.filter((item) => item.id !== id));
      if (saved) this.clearIp('profile-' + id);
      if (saved && existing.profile.credentialId) this.removeSecret(existing.profile.credentialId);
      return saved;
    }
    if (change.id !== undefined && !existing) throw new Error('找不到网络配置');
    const name = change.name.trim();
    if (!name || name.length > 60) throw new Error('请输入 1 至 60 个字符的配置名称');
    if (profiles.some((item) => item.id !== id && item.name === name)) throw new Error('配置名称已存在');
    return this.saveSettings(linked, change.settings, existing?.profile, (profile) => {
      if (!('host' in profile)) throw new Error('请选择代理服务器或 SSH 隧道');
      const entry = { id, name, profile };
      const saved = persist(existing ? profiles.map((item) => item.id === id ? entry : item) : [...profiles, entry]);
      const exit = change.testedExit;
      if (saved && exit && isIP(exit.ip) && typeof exit.country === 'string') {
        this.writeExit('profile-' + id, routeSignature(profile), { ip: exit.ip, country: exit.country });
      }
      return saved;
    });
  }

  async test(input: NetworkSettingsInput, old?: NetworkProfile, profileId?: string): Promise<NetworkTestResult> {
    const profile = normalize(input.profile);
    if (profile.mode !== 'proxy' && profile.mode !== 'ssh') throw new Error('请选择代理服务器或 SSH 隧道');
    const secret = input.secret ?? (old && sameCredentialOwner(old, profile) ? this.secret(old) : '');
    if (profile.mode === 'ssh' && profile.auth === 'password' && !secret) throw new Error('请输入 SSH 密码');
    const target = process.env.MB_E2E === '1' && process.env.MB_FIXTURE_BASE_URL || DEFAULT_HOME_URL;
    const started = Date.now();
    const probe = session.fromPartition('network-test-' + randomUUID(), { cache: false });
    const route = await this.prepare(profile, secret, true);
    try {
      await probe.setProxy(route.proxy);
      await new Promise<void>((resolve, reject) => {
        const request = net.request({ url: target, session: probe, redirect: 'manual' });
        let sentCredentials = false;
        const timeout = setTimeout(() => finish('连接超时'), 12000);
        function finish(message?: string) {
          clearTimeout(timeout);
          if (message) reject(new Error(message));
          else resolve();
          request.abort();
        }
        request.on('login', (challenge, callback) => {
          const auth = route.auth;
          if (!auth || sentCredentials || !challenge.isProxy || challenge.port !== auth.port ||
              challenge.host.toLowerCase().replace(/^\[|\]$/g, '') !== auth.host) {
            callback();
            finish('代理认证失败，请检查用户名和密码');
            return;
          }
          sentCredentials = true;
          callback(auth.username, auth.password);
        });
        request.once('redirect', () => finish());
        request.once('response', (response) => {
          const status = response.statusCode;
          finish(status >= 200 && status < 400 ? undefined : `测试请求返回 HTTP ${status}`);
        });
        request.on('error', (error) => finish(error.message));
        request.end();
      });
      const elapsed = Date.now() - started;
      this.routes.set(probe, route);
      const exit = await this.queryIp(probe, route);
      if (exit && profileId && old && input.secret === undefined && JSON.stringify(normalize(old)) === JSON.stringify(profile)) {
        this.writeExit('profile-' + profileId, routeSignature(old), exit);
      }
      return { elapsed, exit };
    } finally {
      this.routes.delete(probe);
      route.close?.();
      await probe.closeAllConnections();
      await probe.clearAuthCache();
    }
  }

  private async saveSettings(containers: Container[], input: NetworkSettingsInput, old: NetworkProfile | undefined,
    persist: (profile: NetworkProfile) => WorkspaceState | null) {
    this.assertIdle();
    let createdSecret: string | undefined;
    try {
      const profile = normalize(input.profile);
      if (profile.mode === 'ssh' && profile.keyId) this.keys.require(profile.keyId);
      let secret = '';
      if ((profile.mode === 'proxy' && profile.username) || (profile.mode === 'ssh' && profile.auth !== 'agent' && !profile.keyId)) {
        if (input.secret === undefined && old && 'credentialId' in old && sameCredentialOwner(old, profile)) {
          secret = this.secret(old);
          profile.credentialId = old.credentialId;
        } else if (input.secret) {
          secret = input.secret;
          createdSecret = randomUUID();
          mkdirSync(this.secretDir, { recursive: true, mode: 0o700 });
          writeFileSync(this.secretPath(createdSecret), encryptSecret(secret), { mode: 0o600, flag: 'wx' });
          profile.credentialId = createdSecret;
        }
        if (profile.mode === 'ssh' && profile.auth === 'password' && !secret) throw new Error('请输入 SSH 密码');
      }
      return await this.apply(containers, profile, secret, () => persist(profile), old);
    } catch (error) {
      if (createdSecret) this.removeSecret(createdSecret);
      throw error;
    }
  }

  private async apply(containers: Container[], profile: NetworkProfile, secret: string,
    persist: () => WorkspaceState | null, old?: NetworkProfile) {
    this.assertIdle();
    let finish!: (workspace: WorkspaceState | null) => void;
    this.changing = new Promise(resolve => { finish = resolve; });
    let saved: WorkspaceState | null = null;
    const opened = new Set(containers.filter(({ id }) => this.requests.has(id)));
    const pending: { id: string; ses: Session; route: Route; wasBlocked: boolean }[] = [];
    try {
      for (const { id } of opened) {
        const ses = this.watch(id);
        const signature = routeSignature(profile);
        if (this.routes.get(ses)?.signature === signature && !this.blocked.has(ses) && !this.failures.has(id)) continue;
        const route = await this.prepare(normalize(profile), secret, true, id);
        route.signature = signature;
        pending.push({ id, ses, route, wasBlocked: this.blocked.has(ses) });
      }
      for (const { ses, route } of pending) {
        this.blocked.add(ses);
        await ses.setProxy(route.proxy);
        await ses.closeAllConnections();
        await ses.clearAuthCache();
      }
      saved = persist();
      if (!saved) throw new Error('无法保存网络设置');
      for (const container of containers) {
        if (!opened.has(container)) this.report(container.id);
      }
      for (const { id, ses, route } of pending) {
        const previous = this.routes.get(ses);
        previous?.close?.();
        route.profileId = saved.containers.find((item) => item.id === id)?.networkProfileId;
        this.routes.set(ses, route);
        this.blocked.delete(ses);
        if (previous?.signature === route.signature) {
          route.exitIp = previous?.exitIp;
        } else {
          this.clearIp(id);
          route.exitIp = this.detectIp(id, ses, route);
        }
        this.report(id);
      }
      if (old && 'credentialId' in old && old.credentialId &&
          (!('credentialId' in profile) || old.credentialId !== profile.credentialId)) this.removeSecret(old.credentialId);
      return saved;
    } catch (error) {
      for (const { id, ses, route, wasBlocked } of pending) {
        route.close?.();
        if (!wasBlocked && this.blocked.has(ses)) {
          try {
            await ses.setProxy(this.routes.get(ses)?.proxy ?? { mode: 'system' });
            this.blocked.delete(ses);
          } catch {
            this.report(id, '线路回滚失败，已暂停联网，请重新应用网络设置。');
          }
        }
      }
      throw error;
    } finally {
      this.changing = undefined;
      finish(saved);
    }
  }

  credentials(ses: Session | undefined, challenge: AuthInfo) {
    const auth = ses && this.routes.get(ses)?.auth;
    return challenge.isProxy && auth && challenge.host.toLowerCase().replace(/^\[|\]$/g, '') === auth.host && challenge.port === auth.port ? auth : undefined;
  }

  private clearIp(id: string) {
    try { rmSync(this.ipPath(id), { force: true }); } catch { /* Optional cache. */ }
  }

  remove(container: Container): void {
    this.clearIp(container.id);
    const ses = this.watch(container.id);
    this.blocked.add(ses);
    this.routes.get(ses)?.close?.();
    this.routes.delete(ses);
    this.report(container.id);
    const profile = container.network;
    if (profile && 'credentialId' in profile && profile.credentialId) this.removeSecret(profile.credentialId);
  }

  close(): void { for (const route of this.routes.values()) route.close?.(); }

  private async prepare(profile: NetworkProfile, password: string, verifySsh: boolean, id?: string): Promise<Route> {
    if (profile.mode !== 'proxy' && profile.mode !== 'ssh') return { proxy: { mode: profile.mode } };
    if (profile.mode === 'ssh' || (profile.protocol === 'socks5' && profile.username)) {
      const key = profile.mode === 'ssh' && profile.keyId ? this.keys.unlock(profile.keyId) : undefined;
      const tunnel = await createTunnel(profile, key?.passphrase ?? password, verifySsh, key?.privateKey, (message) => {
        if (!id) return;
        const ses = session.fromPartition(getContainerPartition(id));
        if (this.routes.get(ses)?.auth === tunnel && !this.blocked.has(ses)) this.report(id, message);
      });
      return { proxy: { mode: 'fixed_servers', proxyRules: 'http://127.0.0.1:' + tunnel.port, proxyBypassRules: '<-loopback>' }, auth: tunnel, close: tunnel.close };
    }
    const host = isIP(profile.host) === 6 ? '[' + profile.host + ']' : profile.host;
    return {
      proxy: { mode: 'fixed_servers', proxyRules: profile.protocol + '://' + host + ':' + profile.port, proxyBypassRules: '<-loopback>' },
      auth: profile.username ? { host: profile.host, port: profile.port, username: profile.username, password } : undefined
    };
  }

  private secretPath(id: string): string {
    if (!/^[0-9a-f-]{36}$/.test(id)) throw new Error('凭据引用无效');
    return join(this.secretDir, id);
  }

  private secret(profile: NetworkProfile): string {
    return 'credentialId' in profile && profile.credentialId ? decryptSecret(readFileSync(this.secretPath(profile.credentialId))) : '';
  }

  private removeSecret(id: string): void {
    try { rmSync(this.secretPath(id), { force: true }); }
    catch { console.warn('无法清理旧网络凭据'); }
  }
}
