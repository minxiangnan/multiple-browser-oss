import { cpSync, existsSync, mkdirSync, readFileSync, rmSync, writeFileSync } from 'node:fs';
import { dirname, isAbsolute, join, resolve, sep } from 'node:path';
import { inflateRawSync } from 'node:zlib';
import type { CreateExtensionInstallInput } from '../domain/workspace';

interface ChromeExtensionManifest {
  manifest_version?: number;
  name?: string;
  default_locale?: string;
  version?: string;
  description?: string;
  action?: {
    default_title?: string;
    default_popup?: string;
  };
  permissions?: string[];
  host_permissions?: string[];
}

export function prepareUnpackedExtensionInstall(
  sourcePath: string,
  managedRoot: string,
  installId: string
): CreateExtensionInstallInput {
  const source = resolve(sourcePath);
  const managedPath = resolve(join(managedRoot, installId));
  if (!existsSync(join(source, 'manifest.json'))) {
    throw new Error('manifest.json not found in extension directory');
  }
  if (source === managedPath) {
    throw new Error('Extension source and managed path must be different');
  }

  rmSync(managedPath, { recursive: true, force: true });
  mkdirSync(managedRoot, { recursive: true });
  cpSync(source, managedPath, { recursive: true });

  return createInstallInputFromManagedPath(installId, managedPath, 'unpacked');
}

export function prepareZipExtensionInstall(
  zipPath: string,
  managedRoot: string,
  installId: string
): CreateExtensionInstallInput {
  const archivePath = resolve(zipPath);
  const managedPath = resolve(join(managedRoot, installId));
  if (!existsSync(archivePath)) {
    throw new Error('Extension zip file not found');
  }

  rmSync(managedPath, { recursive: true, force: true });
  mkdirSync(managedPath, { recursive: true });
  extractZipArchive(archivePath, managedPath);
  if (!existsSync(join(managedPath, 'manifest.json'))) {
    throw new Error('manifest.json not found in extension zip');
  }

  return createInstallInputFromManagedPath(installId, managedPath, 'zip');
}

function createInstallInputFromManagedPath(
  installId: string,
  managedPath: string,
  sourceType: CreateExtensionInstallInput['sourceType']
): CreateExtensionInstallInput {
  const manifest = readManifest(managedPath);
  const localizer = createManifestLocalizer(managedPath, manifest);
  const name = localizer(manifest.name);
  const description = localizer(manifest.description);
  const actionTitle = localizer(manifest.action?.default_title);
  ensureExtensionCompatibilityPolyfill(managedPath, manifest, { seedBitwardenEmptyState: /bitwarden/i.test(name ?? '') });
  return {
    id: installId,
    name: requireManifestString(name, 'Extension manifest name is required'),
    version: requireManifestString(manifest.version, 'Extension manifest version is required'),
    ...(description ? { description } : {}),
    ...(manifest.manifest_version ? { manifestVersion: manifest.manifest_version } : {}),
    ...(manifest.action
      ? {
          action: {
            ...(actionTitle ? { defaultTitle: actionTitle } : {}),
            ...(manifest.action.default_popup ? { defaultPopup: manifest.action.default_popup } : {})
          }
        }
      : {}),
    sourceType,
    managedPath,
    permissions: Array.isArray(manifest.permissions) ? manifest.permissions : [],
    hostPermissions: Array.isArray(manifest.host_permissions) ? manifest.host_permissions : []
  };
}

export function readManagedExtensionInstall(
  installId: string,
  managedPath: string,
  sourceType: CreateExtensionInstallInput['sourceType']
): CreateExtensionInstallInput {
  if (!existsSync(join(managedPath, 'manifest.json'))) {
    throw new Error('manifest.json not found in managed extension directory');
  }
  return createInstallInputFromManagedPath(installId, resolve(managedPath), sourceType);
}

function readManifest(extensionRoot: string): ChromeExtensionManifest {
  const raw = readFileSync(join(extensionRoot, 'manifest.json'), 'utf8');
  return JSON.parse(raw) as ChromeExtensionManifest;
}

const compatibilityPolyfillFileName = '_mb_extension_polyfill.js';
const compatibilityPolyfillTag = `<script src="/${compatibilityPolyfillFileName}"></script>`;
function createCompatibilityPolyfillSource(options: { seedBitwardenEmptyState: boolean }): string {
  const bitwardenEmptyStatePatch = options.seedBitwardenEmptyState
    ? `
  var createEvent = function () {
    var listeners = [];
    return {
      addListener: function (listener) {
        if (listeners.indexOf(listener) < 0) {
          listeners.push(listener);
        }
      },
      removeListener: function (listener) {
        listeners = listeners.filter(function (item) {
          return item !== listener;
        });
      },
      hasListener: function (listener) {
        return listeners.indexOf(listener) >= 0;
      },
      dispatch: function () {
        var args = arguments;
        listeners.slice().forEach(function (listener) {
          listener.apply(null, args);
        });
      }
    };
  };
  var sessionMemoryStore = {};
  if (chromeApi.runtime && typeof chromeApi.runtime.connect === 'function') {
    var originalConnect = chromeApi.runtime.connect.bind(chromeApi.runtime);
    chromeApi.runtime.connect = function () {
      var connectInfo = arguments[0];
      var portName = typeof connectInfo === 'string' ? connectInfo : connectInfo && connectInfo.name;
      if (portName !== 'session' && !(typeof portName === 'string' && portName.indexOf('session_') === 0)) {
        return originalConnect.apply(null, arguments);
      }
      var onMessage = createEvent();
      var onDisconnect = createEvent();
      var port = {
        name: portName,
        sender: { id: chromeApi.runtime.id, url: globalThis.location && globalThis.location.href, frameId: 0 },
        onMessage: onMessage,
        onDisconnect: onDisconnect,
        postMessage: function (message) {
          if (!message || message.originator === 'background') {
            return;
          }
          queueMicrotask(function () {
            var result = null;
            if (message.action === 'get') {
              result = Object.prototype.hasOwnProperty.call(sessionMemoryStore, message.key)
                ? sessionMemoryStore[message.key]
                : null;
            } else if (message.action === 'has') {
              result = Object.prototype.hasOwnProperty.call(sessionMemoryStore, message.key);
            } else if (message.action === 'save') {
              result = null;
              sessionMemoryStore[message.key] = JSON.parse(message.data || 'null');
              onMessage.dispatch({
                originator: 'background',
                action: 'subject_update',
                data: { key: message.key, updateType: 'save' }
              }, port);
            } else if (message.action === 'remove') {
              result = null;
              delete sessionMemoryStore[message.key];
              onMessage.dispatch({
                originator: 'background',
                action: 'subject_update',
                data: { key: message.key, updateType: 'remove' }
              }, port);
            }
            onMessage.dispatch({
              originator: 'background',
              id: message.id,
              key: message.key,
              action: message.action,
              data: JSON.stringify(result)
            }, port);
          });
        },
        disconnect: function () {
          onDisconnect.dispatch(port);
        }
      };
      queueMicrotask(function () {
        onMessage.dispatch({
          originator: 'background',
          action: 'initialization',
          data: Object.keys(sessionMemoryStore)
        }, port);
      });
      return port;
    };
  }
  var storage = chromeApi && chromeApi.storage && chromeApi.storage.local;
  if (storage && typeof storage.get === 'function' && typeof storage.set === 'function') {
    var originalGet = storage.get.bind(storage);
    var originalSet = storage.set.bind(storage);
    var shouldPatchStateVersion = function (keys) {
      return keys == null ||
        keys === 'stateVersion' ||
        (Array.isArray(keys) && (keys.indexOf('stateVersion') >= 0 || keys.indexOf('global') >= 0)) ||
        (typeof keys === 'object' && ('stateVersion' in keys || 'global' in keys));
    };
    var withEmptyStateVersion = function (result, keys) {
      if (!shouldPatchStateVersion(keys)) {
        return result;
      }
      var output = result && typeof result === 'object' ? Object.assign({}, result) : {};
      var globalState = output.global;
      if (output.stateVersion == null && (!globalState || globalState.stateVersion == null)) {
        output.stateVersion = 79;
      }
      return output;
    };
    storage.get = function (keys, callback) {
      if (typeof callback === 'function') {
        return originalGet(keys, function (result) {
          callback(withEmptyStateVersion(result, keys));
        });
      }
      var maybePromise = originalGet(keys);
      if (maybePromise && typeof maybePromise.then === 'function') {
        return maybePromise.then(function (result) {
          return withEmptyStateVersion(result, keys);
        });
      }
      return withEmptyStateVersion(maybePromise, keys);
    };
    originalGet(['stateVersion', 'global'], function (result) {
      var globalState = result && result.global;
      if (!result || (result.stateVersion == null && (!globalState || globalState.stateVersion == null))) {
        originalSet({ stateVersion: 79 });
      }
    });
  }
`
    : '';

  return `
(function () {
  var chromeApi = globalThis.chrome;
  if (!chromeApi) {
    return;
  }
  globalThis.addEventListener && globalThis.addEventListener('error', function (event) {
    if (event && event.error) {
      console.error('[multi-browser extension error]', event.error && event.error.stack ? event.error.stack : event.error);
    }
  });
  globalThis.addEventListener && globalThis.addEventListener('unhandledrejection', function (event) {
    console.error('[multi-browser extension unhandledrejection]', event && event.reason);
  });
  if (chromeApi.tabs && typeof chromeApi.tabs.getCurrent !== 'function') {
    chromeApi.tabs.getCurrent = function (callback) {
      var resolvePromise;
      var promise = new Promise(function (resolve) {
        resolvePromise = resolve;
      });
      var finish = function (tab) {
        if (typeof callback === 'function') {
          callback(tab);
        }
        resolvePromise(tab);
      };
      if (typeof chromeApi.tabs.query === 'function') {
        try {
          chromeApi.tabs.query({ active: true, currentWindow: true }, function (tabs) {
            finish(Array.isArray(tabs) ? tabs[0] : undefined);
          });
          return promise;
        } catch (_error) {
          finish(undefined);
          return promise;
        }
      }
      queueMicrotask(function () {
        finish(undefined);
      });
      return promise;
    };
  }
${bitwardenEmptyStatePatch}
})();
`.trimStart();
}

function ensureExtensionCompatibilityPolyfill(
  extensionRoot: string,
  manifest: ChromeExtensionManifest,
  options: { seedBitwardenEmptyState: boolean }
): void {
  const popupPath = manifest.action?.default_popup?.trim();
  if (!popupPath) {
    return;
  }

  const popupFilePath = resolveZipEntryTarget(extensionRoot, popupPath);
  if (!existsSync(popupFilePath)) {
    return;
  }

  writeFileSync(join(extensionRoot, compatibilityPolyfillFileName), createCompatibilityPolyfillSource(options));
  const html = readFileSync(popupFilePath, 'utf8');
  if (html.includes(compatibilityPolyfillFileName)) {
    return;
  }

  const withPolyfill = /<head[^>]*>/i.test(html)
    ? html.replace(/<head[^>]*>/i, (headTag) => `${headTag}${compatibilityPolyfillTag}`)
    : `${compatibilityPolyfillTag}${html}`;
  writeFileSync(popupFilePath, withPolyfill);
}

interface ChromeLocaleMessage {
  message?: string;
}

function createManifestLocalizer(
  extensionRoot: string,
  manifest: ChromeExtensionManifest
): (value: string | undefined) => string | undefined {
  const locale = manifest.default_locale?.trim();
  if (!locale) {
    return (value) => value;
  }

  const messagesPath = join(extensionRoot, '_locales', locale, 'messages.json');
  if (!existsSync(messagesPath)) {
    return (value) => value;
  }

  let messages: Record<string, ChromeLocaleMessage>;
  try {
    messages = JSON.parse(readFileSync(messagesPath, 'utf8')) as Record<string, ChromeLocaleMessage>;
  } catch {
    return (value) => value;
  }

  return (value) =>
    value?.replace(/__MSG_([A-Za-z0-9_@]+?)__/g, (placeholder, key: string) => {
      const message = messages[key]?.message?.trim();
      return message || placeholder;
    });
}

function requireManifestString(value: string | undefined, message: string): string {
  const normalized = value?.trim();
  if (!normalized) {
    throw new Error(message);
  }
  return normalized;
}

function extractZipArchive(zipPath: string, targetRoot: string): void {
  const archive = readFileSync(zipPath);
  const endOffset = findEndOfCentralDirectory(archive);
  if (endOffset < 0) {
    throw new Error('Invalid zip archive: end of central directory not found');
  }

  const entryCount = archive.readUInt16LE(endOffset + 10);
  const centralDirectorySize = archive.readUInt32LE(endOffset + 12);
  const centralDirectoryOffset = archive.readUInt32LE(endOffset + 16);
  if (entryCount === 0xffff || centralDirectorySize === 0xffffffff || centralDirectoryOffset === 0xffffffff) {
    throw new Error('Zip64 extension archives are not supported');
  }
  ensureArchiveRange(archive, centralDirectoryOffset, centralDirectorySize, 'central directory');

  let offset = centralDirectoryOffset;
  for (let index = 0; index < entryCount; index += 1) {
    ensureArchiveRange(archive, offset, 46, 'central directory entry');
    if (archive.readUInt32LE(offset) !== 0x02014b50) {
      throw new Error('Invalid zip archive: central directory entry signature mismatch');
    }

    const flags = archive.readUInt16LE(offset + 8);
    const method = archive.readUInt16LE(offset + 10);
    const compressedSize = archive.readUInt32LE(offset + 20);
    const uncompressedSize = archive.readUInt32LE(offset + 24);
    const fileNameLength = archive.readUInt16LE(offset + 28);
    const extraLength = archive.readUInt16LE(offset + 30);
    const commentLength = archive.readUInt16LE(offset + 32);
    const localHeaderOffset = archive.readUInt32LE(offset + 42);
    ensureArchiveRange(archive, offset + 46, fileNameLength + extraLength + commentLength, 'central directory entry data');

    const entryName = archive.subarray(offset + 46, offset + 46 + fileNameLength).toString('utf8');
    extractZipEntry(archive, targetRoot, {
      name: entryName,
      flags,
      method,
      compressedSize,
      uncompressedSize,
      localHeaderOffset
    });

    offset += 46 + fileNameLength + extraLength + commentLength;
  }
}

function findEndOfCentralDirectory(archive: Buffer): number {
  const minOffset = Math.max(0, archive.length - 0xffff - 22);
  for (let offset = archive.length - 22; offset >= minOffset; offset -= 1) {
    if (archive.readUInt32LE(offset) === 0x06054b50) {
      return offset;
    }
  }
  return -1;
}

interface ZipEntryDescriptor {
  name: string;
  flags: number;
  method: number;
  compressedSize: number;
  uncompressedSize: number;
  localHeaderOffset: number;
}

function extractZipEntry(archive: Buffer, targetRoot: string, entry: ZipEntryDescriptor): void {
  if (!entry.name || entry.name.endsWith('/')) {
    return;
  }
  if ((entry.flags & 0x1) === 0x1) {
    throw new Error(`Encrypted zip entries are not supported: ${entry.name}`);
  }
  if (entry.compressedSize === 0xffffffff || entry.uncompressedSize === 0xffffffff || entry.localHeaderOffset === 0xffffffff) {
    throw new Error(`Zip64 entry is not supported: ${entry.name}`);
  }
  if (entry.method !== 0 && entry.method !== 8) {
    throw new Error(`Unsupported zip compression method ${entry.method}: ${entry.name}`);
  }

  const targetPath = resolveZipEntryTarget(targetRoot, entry.name);
  ensureArchiveRange(archive, entry.localHeaderOffset, 30, `local header for ${entry.name}`);
  if (archive.readUInt32LE(entry.localHeaderOffset) !== 0x04034b50) {
    throw new Error(`Invalid zip archive: local header signature mismatch for ${entry.name}`);
  }

  const localNameLength = archive.readUInt16LE(entry.localHeaderOffset + 26);
  const localExtraLength = archive.readUInt16LE(entry.localHeaderOffset + 28);
  const dataOffset = entry.localHeaderOffset + 30 + localNameLength + localExtraLength;
  ensureArchiveRange(archive, dataOffset, entry.compressedSize, `compressed data for ${entry.name}`);
  const compressed = archive.subarray(dataOffset, dataOffset + entry.compressedSize);
  const data = entry.method === 0 ? Buffer.from(compressed) : inflateRawSync(compressed);
  if (data.length !== entry.uncompressedSize) {
    throw new Error(`Zip entry size mismatch: ${entry.name}`);
  }

  mkdirSync(dirname(targetPath), { recursive: true });
  writeFileSync(targetPath, data);
}

function resolveZipEntryTarget(targetRoot: string, entryName: string): string {
  const normalizedName = entryName.replace(/\\/g, '/');
  if (normalizedName.includes('\0')) {
    throw new Error('Invalid zip entry path');
  }
  if (isAbsolute(normalizedName) || /^[a-zA-Z]:/.test(normalizedName)) {
    throw new Error(`Unsafe absolute zip entry path: ${entryName}`);
  }
  const segments = normalizedName.split('/').filter(Boolean);
  if (segments.some((segment) => segment === '..')) {
    throw new Error(`Unsafe zip entry path: ${entryName}`);
  }

  const resolvedRoot = resolve(targetRoot);
  const targetPath = resolve(resolvedRoot, ...segments);
  const rootPrefix = resolvedRoot.endsWith(sep) ? resolvedRoot : `${resolvedRoot}${sep}`;
  if (targetPath !== resolvedRoot && !targetPath.startsWith(rootPrefix)) {
    throw new Error(`Unsafe zip entry path: ${entryName}`);
  }
  return targetPath;
}

function ensureArchiveRange(archive: Buffer, offset: number, length: number, label: string): void {
  if (offset < 0 || length < 0 || offset + length > archive.length) {
    throw new Error(`Invalid zip archive range: ${label}`);
  }
}
