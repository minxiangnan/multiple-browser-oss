import { createReadStream, readFileSync, writeFileSync } from 'node:fs';
import { createServer } from 'node:http';
import { execFileSync, spawn, spawnSync } from 'node:child_process';
import { once } from 'node:events';
import { createHash } from 'node:crypto';
import { join, resolve } from 'node:path';
import { getFreePort } from './launchApp';

export async function portableFixture(root: string, baseline: string) {
  const manifest = readFileSync('release/portable.yml', 'utf8');
  const { version, path: filename, files } = JSON.parse(manifest);
  const zip = resolve('release', filename);
  const directory = join(root, '免安装 Browser');
  const copy = spawnSync('robocopy.exe', [baseline, directory, '/E', '/R:1', '/W:1']);
  if (copy.status !== 1) throw new Error('Failed to copy portable fixture: ' + copy.status);
  const exePath = join(directory, 'Multi Browser.exe');
  const manual = process.env.MB_PORTABLE_MODE === 'manual';
  const rollback = process.env.MB_PORTABLE_MODE === 'rollback';
  const live = process.env.MB_PORTABLE_MODE === 'github';
  if (!manual) {
    const resources = ['resources/PortableUpdate.exe', 'resources/portable.version'];
    if (live) resources.push('resources/app-update.yml');
    execFileSync('tar.exe', ['-xf', zip, ...resources], { cwd: directory });
  }
  const lock = rollback ? spawn('powershell.exe', ['-NoProfile', '-Command',
    '$stream = [IO.File]::OpenRead($env:MB_LOCK_FILE)\n[Console]::WriteLine("locked")\n[Console]::ReadLine()\n$stream.Dispose()'
  ], { windowsHide: true, env: { ...process.env, MB_LOCK_FILE: join(directory, 'resources', 'portable.version') } }) : undefined;
  const port = await getFreePort();
  const server = createServer((request, response) => {
    if (request.url?.split('?')[0] === '/portable.yml') response.end(manifest);
    else if (request.url?.split('?')[0] === '/' + filename) {
      response.writeHead(200, { 'Content-Length': files[0].size });
      createReadStream(zip).pipe(response);
    } else response.writeHead(404).end();
  });
  if (!manual && !live) {
    writeFileSync(join(directory, 'resources', 'app-update.yml'), JSON.stringify({
      provider: 'generic', url: 'http://127.0.0.1:' + port, updaterCacheDirName: 'test-updates'
    }));
    if (lock) await once(lock.stdout, 'data');
    await new Promise<void>(resolve => server.listen(port, '127.0.0.1', resolve));
  }
  return {
    version, manual, rollback, exePath,
    async verifyDownload() {
      if (!live) return;
      const download = join(root, 'multiple-browser-portable-updater', 'pending', filename);
      const hash = createHash('sha512');
      for await (const chunk of createReadStream(download)) hash.update(chunk);
      const digest = hash.digest('base64');
      if (digest !== files[0].sha512) throw new Error('GitHub ZIP differs from the release build');
      console.log('Verified GitHub ZIP', filename, digest);
    },
    overwrite: () => execFileSync('tar.exe', ['-xf', zip], { cwd: directory }),
    close: () => {
      lock?.stdin.end();
      server.close();
    }
  };
}
