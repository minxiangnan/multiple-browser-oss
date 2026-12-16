import { mkdirSync, readFileSync, readdirSync, rmSync, statSync, writeFileSync, existsSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join, relative } from 'node:path';
import { afterEach, describe, expect, it } from 'vitest';
import { prepareZipExtensionInstall, readManagedExtensionInstall } from '../../src/main/extensions/ExtensionInstaller';

const tempRoots: string[] = [];

describe('extension installer', () => {
  afterEach(() => {
    for (const root of tempRoots.splice(0)) {
      rmSync(root, { recursive: true, force: true });
    }
  });

  it('extracts a zip extension into a managed unpacked directory and returns install metadata', () => {
    const sourceDir = createTempDir('multi-browser-unit-extension-source');
    const managedRoot = createTempDir('multi-browser-unit-extension-managed');
    const zipPath = join(createTempDir('multi-browser-unit-extension-zip'), 'fixture-extension.zip');

    mkdirSync(join(sourceDir, 'assets'), { recursive: true });
    writeFileSync(
      join(sourceDir, 'manifest.json'),
      JSON.stringify(
        {
          manifest_version: 3,
          name: 'Fixture Zip Helper',
          version: '1.2.3',
          description: 'Zip fixture extension.',
          permissions: ['storage'],
          host_permissions: ['<all_urls>'],
          action: {
            default_title: 'Fixture Zip Helper',
            default_popup: 'popup.html'
          }
        },
        null,
        2
      )
    );
    writeFileSync(join(sourceDir, 'popup.html'), '<!doctype html><html><body>Zip popup</body></html>');
    writeFileSync(join(sourceDir, 'assets', 'icon.txt'), 'icon');
    writeZipFromDirectory(sourceDir, zipPath);

    const prepared = prepareZipExtensionInstall(zipPath, managedRoot, 'e_zip');

    expect(prepared).toMatchObject({
      id: 'e_zip',
      name: 'Fixture Zip Helper',
      version: '1.2.3',
      description: 'Zip fixture extension.',
      manifestVersion: 3,
      sourceType: 'zip',
      managedPath: join(managedRoot, 'e_zip'),
      action: {
        defaultTitle: 'Fixture Zip Helper',
        defaultPopup: 'popup.html'
      },
      permissions: ['storage'],
      hostPermissions: ['<all_urls>']
    });
    expect(existsSync(join(managedRoot, 'e_zip', 'manifest.json'))).toBe(true);
    expect(readFileSync(join(managedRoot, 'e_zip', 'assets', 'icon.txt'), 'utf8')).toBe('icon');
    const polyfill = readFileSync(join(managedRoot, 'e_zip', '_mb_extension_polyfill.js'), 'utf8');
    expect(polyfill).toContain('chromeApi.tabs.getCurrent');
    expect(polyfill).not.toContain('stateVersion: 79');
    expect(polyfill).not.toContain("portName !== 'session'");
    expect(readFileSync(join(managedRoot, 'e_zip', 'popup.html'), 'utf8')).toContain('/_mb_extension_polyfill.js');
  });

  it('resolves localized Chrome manifest messages from default_locale', () => {
    const sourceDir = createTempDir('multi-browser-unit-extension-localized-source');
    const managedRoot = createTempDir('multi-browser-unit-extension-localized-managed');
    const zipPath = join(createTempDir('multi-browser-unit-extension-localized-zip'), 'localized-extension.zip');

    mkdirSync(join(sourceDir, '_locales', 'en'), { recursive: true });
    writeFileSync(
      join(sourceDir, 'manifest.json'),
      JSON.stringify(
        {
          manifest_version: 3,
          name: '__MSG_extName__',
          default_locale: 'en',
          version: '2026.6.1',
          description: '__MSG_extDesc__',
          action: {
            default_title: '__MSG_actionTitle__',
            default_popup: 'popup.html'
          }
        },
        null,
        2
      )
    );
    writeFileSync(
      join(sourceDir, '_locales', 'en', 'messages.json'),
      JSON.stringify(
        {
          extName: { message: 'Bitwarden Password Manager' },
          extDesc: { message: 'Secure password manager extension.' },
          actionTitle: { message: 'Bitwarden' }
        },
        null,
        2
      )
    );
    writeFileSync(join(sourceDir, 'popup.html'), '<!doctype html><html><body>Localized popup</body></html>');
    writeZipFromDirectory(sourceDir, zipPath);

    const prepared = prepareZipExtensionInstall(zipPath, managedRoot, 'e_localized');

    expect(prepared).toMatchObject({
      id: 'e_localized',
      name: 'Bitwarden Password Manager',
      version: '2026.6.1',
      description: 'Secure password manager extension.',
      action: {
        defaultTitle: 'Bitwarden',
        defaultPopup: 'popup.html'
      }
    });
    const polyfill = readFileSync(join(managedRoot, 'e_localized', '_mb_extension_polyfill.js'), 'utf8');
    expect(polyfill).toContain('stateVersion: 79');
    expect(polyfill).toContain("portName !== 'session'");
    expect(polyfill).toContain("action: 'initialization'");
  });

  it('rereads a managed extension manifest for in-place permission updates', () => {
    const managedRoot = createTempDir('multi-browser-unit-extension-reread');
    const managedPath = join(managedRoot, 'e_fixture');
    mkdirSync(managedPath, { recursive: true });
    writeFileSync(
      join(managedPath, 'manifest.json'),
      JSON.stringify(
        {
          manifest_version: 3,
          name: 'Fixture Password Helper',
          version: '1.1.0',
          permissions: ['storage', 'tabs'],
          host_permissions: ['<all_urls>', 'https://example.com/*'],
          action: {
            default_title: 'Fixture Password Helper',
            default_popup: 'popup.html'
          }
        },
        null,
        2
      )
    );
    writeFileSync(join(managedPath, 'popup.html'), '<!doctype html><html><body>Popup</body></html>');

    const prepared = readManagedExtensionInstall('e_fixture', managedPath, 'unpacked');

    expect(prepared).toMatchObject({
      id: 'e_fixture',
      name: 'Fixture Password Helper',
      version: '1.1.0',
      managedPath,
      permissions: ['storage', 'tabs'],
      hostPermissions: ['<all_urls>', 'https://example.com/*']
    });
  });
});

function createTempDir(prefix: string): string {
  const root = join(tmpdir(), `${prefix}-${Date.now()}-${Math.random().toString(16).slice(2)}`);
  mkdirSync(root, { recursive: true });
  tempRoots.push(root);
  return root;
}

function writeZipFromDirectory(sourceDir: string, zipPath: string): void {
  const entries = collectFiles(sourceDir).map((absolutePath) => {
    const name = relative(sourceDir, absolutePath).replace(/\\/g, '/');
    const data = readFileSync(absolutePath);
    return { name, data, crc: crc32(data) };
  });
  const localParts: Buffer[] = [];
  const centralParts: Buffer[] = [];
  let offset = 0;

  for (const entry of entries) {
    const nameBuffer = Buffer.from(entry.name);
    const localHeader = Buffer.alloc(30);
    localHeader.writeUInt32LE(0x04034b50, 0);
    localHeader.writeUInt16LE(20, 4);
    localHeader.writeUInt16LE(0, 6);
    localHeader.writeUInt16LE(0, 8);
    localHeader.writeUInt16LE(0, 10);
    localHeader.writeUInt16LE(0, 12);
    localHeader.writeUInt32LE(entry.crc, 14);
    localHeader.writeUInt32LE(entry.data.length, 18);
    localHeader.writeUInt32LE(entry.data.length, 22);
    localHeader.writeUInt16LE(nameBuffer.length, 26);
    localHeader.writeUInt16LE(0, 28);
    localParts.push(localHeader, nameBuffer, entry.data);

    const centralHeader = Buffer.alloc(46);
    centralHeader.writeUInt32LE(0x02014b50, 0);
    centralHeader.writeUInt16LE(20, 4);
    centralHeader.writeUInt16LE(20, 6);
    centralHeader.writeUInt16LE(0, 8);
    centralHeader.writeUInt16LE(0, 10);
    centralHeader.writeUInt16LE(0, 12);
    centralHeader.writeUInt16LE(0, 14);
    centralHeader.writeUInt32LE(entry.crc, 16);
    centralHeader.writeUInt32LE(entry.data.length, 20);
    centralHeader.writeUInt32LE(entry.data.length, 24);
    centralHeader.writeUInt16LE(nameBuffer.length, 28);
    centralHeader.writeUInt16LE(0, 30);
    centralHeader.writeUInt16LE(0, 32);
    centralHeader.writeUInt16LE(0, 34);
    centralHeader.writeUInt16LE(0, 36);
    centralHeader.writeUInt32LE(0, 38);
    centralHeader.writeUInt32LE(offset, 42);
    centralParts.push(centralHeader, nameBuffer);

    offset += localHeader.length + nameBuffer.length + entry.data.length;
  }

  const centralDirectory = Buffer.concat(centralParts);
  const end = Buffer.alloc(22);
  end.writeUInt32LE(0x06054b50, 0);
  end.writeUInt16LE(0, 4);
  end.writeUInt16LE(0, 6);
  end.writeUInt16LE(entries.length, 8);
  end.writeUInt16LE(entries.length, 10);
  end.writeUInt32LE(centralDirectory.length, 12);
  end.writeUInt32LE(offset, 16);
  end.writeUInt16LE(0, 20);

  writeFileSync(zipPath, Buffer.concat([...localParts, centralDirectory, end]));
}

function collectFiles(root: string): string[] {
  return readdirSync(root).flatMap((name) => {
    const absolutePath = join(root, name);
    const stat = statSync(absolutePath);
    if (stat.isDirectory()) {
      return collectFiles(absolutePath);
    }
    return [absolutePath];
  });
}

function crc32(buffer: Buffer): number {
  let crc = 0xffffffff;
  for (const byte of buffer) {
    crc ^= byte;
    for (let bit = 0; bit < 8; bit += 1) {
      crc = (crc >>> 1) ^ (0xedb88320 & -(crc & 1));
    }
  }
  return (crc ^ 0xffffffff) >>> 0;
}
