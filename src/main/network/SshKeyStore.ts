import { createHash, randomUUID } from 'node:crypto';
import ssh2 from 'ssh2';
import type { KeyOperation, SshKey } from '../../shared/network';
import type { WorkspaceState } from '../../shared/types';
import { JsonFileStore } from '../stores/JsonFileStore';
import { decryptSecret, encryptSecret } from './secretStorage';

interface StoredKey extends SshKey {
  encrypted: string;
  hash?: string;
}

export class SshKeyStore {
  private readonly store: JsonFileStore<StoredKey[]>;

  constructor(path: string) {
    this.store = new JsonFileStore<StoredKey[]>(path, []);
  }

  require(id: string): StoredKey {
    const key = this.store.read().find((item) => item.id === id);
    if (!key) throw new Error('找不到已导入的私钥，请重新选择');
    return key;
  }

  unlock(id: string): { privateKey: string; passphrase: string } {
    return JSON.parse(decryptSecret(Buffer.from(this.require(id).encrypted, 'base64')));
  }

  private alias(keys: StoredKey[], input: string, except?: string) {
    const name = input.trim();
    if (!name || name.length > 60) throw new Error('密钥别名需为 1 至 60 个字符');
    if (keys.some((key) => key.id !== except && key.name === name)) throw new Error('密钥别名已存在');
    return name;
  }

  importKey(bytes: Uint8Array, passphrase: string, alias: string, migrating = false): string {
    if (bytes.byteLength > 256 * 1024) throw new Error('请选择 256 KB 以内的 SSH 私钥文件');
    const keys = this.store.read();
    const hash = createHash('sha256').update(bytes).digest('hex');
    for (const key of keys) {
      key.hash ??= createHash('sha256').update(this.unlock(key.id).privateKey).digest('hex');
      if (key.hash === hash) {
        this.store.write(keys);
        if (migrating) return key.id;
        throw new Error(`该文件已导入为「${key.name}」，请直接使用已有密钥`);
      }
    }
    const id = randomUUID();
    const name = this.alias(keys, alias.trim() || `SSH-${hash.slice(0, 10)}`);
    const privateKey = Buffer.from(bytes).toString('utf8');
    const parsed = ssh2.utils.parseKey(privateKey, passphrase || undefined);
    if (parsed instanceof Error || !parsed.isPrivateKey()) throw new Error('私钥格式或口令错误，请检查后重试');
    const encrypted = encryptSecret(JSON.stringify({ privateKey, passphrase })).toString('base64');
    keys.push({ id, name, type: parsed.type, encrypted, hash });
    this.store.write(keys);
    return id;
  }

  manage(operation: KeyOperation, workspace: WorkspaceState): SshKey[] {
    if (operation.action === 'import') this.importKey(operation.bytes, operation.passphrase, operation.name);
    let keys = this.store.read();
    if (operation.action === 'rename') {
      const key = keys.find((item) => item.id === operation.id);
      if (!key) throw new Error('密钥已删除，请重新选择');
      key.name = this.alias(keys, operation.name, key.id);
      this.store.write(keys);
    } else if (operation.action === 'remove') {
      const profiles = [...workspace.networkProfiles.map((item) => item.profile), ...workspace.containers.map((item) => item.network)];
      if (profiles.some((item) => item?.mode === 'ssh' && item.keyId === operation.id)) {
        throw new Error('请先更换使用此密钥的网络配置');
      }
      keys = keys.filter((item) => item.id !== operation.id);
      this.store.write(keys);
    }
    return keys.map(({ id, name, type }) => ({ id, name, type }));
  }
}
