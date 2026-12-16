import { execFileSync } from 'node:child_process';
import { join } from 'node:path';
import { safeStorage } from 'electron';

function windowsProtect(value: string, decrypt: boolean): string {
  const powershell = join(process.env.SystemRoot ?? 'C:\\Windows', 'System32', 'WindowsPowerShell', 'v1.0', 'powershell.exe');
  const script = [
    "$ErrorActionPreference='Stop'",
    'Add-Type -AssemblyName System.Security',
    '$scope=[System.Security.Cryptography.DataProtectionScope]::CurrentUser',
    '$bytes=[Convert]::FromBase64String([Console]::In.ReadToEnd())',
    `$result=[System.Security.Cryptography.ProtectedData]::${decrypt ? 'Unprotect' : 'Protect'}($bytes,$null,$scope)`,
    '[Console]::Write([Convert]::ToBase64String($result))'
  ].join(';');
  const result = execFileSync(powershell, ['-NoProfile', '-NonInteractive', '-Command', script], {
    input: decrypt ? value : Buffer.from(value).toString('base64'), encoding: 'utf8', windowsHide: true, stdio: 'pipe'
  });
  return decrypt ? Buffer.from(result, 'base64').toString('utf8') : result;
}

export function encryptSecret(plainText: string): Buffer {
  if (process.platform === 'win32') return Buffer.from(windowsProtect(plainText, false), 'utf8');
  if (!safeStorage.isEncryptionAvailable()) throw new Error('系统凭据加密暂不可用');
  return safeStorage.encryptString(plainText);
}

export function decryptSecret(encrypted: Buffer): string {
  if (process.platform === 'win32') return windowsProtect(encrypted.toString('utf8'), true);
  return safeStorage.decryptString(encrypted);
}
