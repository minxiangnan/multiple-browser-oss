import { execFileSync } from 'node:child_process';
import { createHash } from 'node:crypto';
import { createReadStream } from 'node:fs';
import { cp, mkdtemp, readdir, readFile, stat, writeFile } from 'node:fs/promises';
import { join, resolve } from 'node:path';

const { version, build } = JSON.parse(await readFile('package.json', 'utf8'));
const release = resolve('release');
const root = await mkdtemp(join(release, 'portable-'));
const resources = join(root, 'resources');
await cp(join(release, 'win-unpacked'), root, { recursive: true });
await stat(join(root, 'Multi Browser.exe'));
await stat(join(resources, 'app.asar'));
execFileSync(join(process.env.SystemRoot, 'Microsoft.NET/Framework64/v4.0.30319/csc.exe'), [
  '/nologo', '/optimize+', '/r:System.IO.Compression.dll', '/r:System.IO.Compression.FileSystem.dll',
  '/out:' + join(resources, 'PortableUpdate.exe'), resolve('scripts/PortableUpdate.cs')
], { stdio: 'inherit' });
await writeFile(join(resources, 'portable.version'), version);
await writeFile(join(resources, 'app-update.yml'), JSON.stringify({
  ...build.publish, channel: 'portable', updaterCacheDirName: 'multiple-browser-portable-updater'
}));
const url = 'Multi-Browser-Portable-' + version + '-x64.zip';
const zip = join(release, url);
execFileSync('tar.exe', ['-a', '-cf', zip, ...await readdir(root)], { cwd: root });
const hash = createHash('sha512');
for await (const chunk of createReadStream(zip)) hash.update(chunk);
const sha512 = hash.digest('base64');
const file = { url, sha512, size: (await stat(zip)).size };
await writeFile(join(release, 'portable.yml'), JSON.stringify({
  version, files: [file], path: url, sha512, releaseDate: new Date().toISOString()
}, null, 2));
console.log('Portable directory:', root);
console.log('ZIP:', zip);
