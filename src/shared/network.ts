export interface ExitInfo {
  ip: string;
  country: string;
}

export interface NetworkTestResult {
  elapsed: number;
  exit?: ExitInfo;
}

export type NetworkProfile =
  | { mode: 'system' | 'direct' }
  | { mode: 'proxy'; protocol: 'http' | 'https' | 'socks5'; host: string; port: number; username: string; credentialId?: string }
  | { mode: 'ssh'; host: string; port: number; username: string; auth: 'password' | 'key' | 'agent'; keyId?: string; fingerprint: string; credentialId?: string };

export interface SshKey {
  id: string;
  name: string;
  type: string;
}

export type KeyOperation = { action: 'rename'; id: string; name: string } | { action: 'list' } | { action: 'remove'; id: string }
  | { action: 'import'; name: string; bytes: Uint8Array; passphrase: string };

export interface NetworkSettingsInput {
  profile: NetworkProfile;
  secret?: string;
}

export interface SavedNetwork {
  id: string;
  name: string;
  profile: Extract<NetworkProfile, { host: string }>;
}

export type NetworkSelection = NetworkSettingsInput | { profileId: string };
export type NetworkChange = { id?: string; name: string; settings: NetworkSettingsInput; testedExit?: ExitInfo } | { deleteId: string };

export function networkLabel(profile?: NetworkProfile): string {
  if (profile?.mode === 'direct') return '直连';
  if (profile?.mode === 'ssh') return 'SSH 隧道';
  if (profile?.mode === 'proxy') return profile.protocol.toUpperCase() + ' 代理';
  return '跟随系统/TUN';
}
