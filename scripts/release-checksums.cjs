const { createHash } = require('node:crypto');
const { createReadStream } = require('node:fs');
const { rename, writeFile } = require('node:fs/promises');
const { basename, join, relative, sep } = require('node:path');

module.exports = async function writeReleaseChecksums({ artifactPaths, outDir }) {
  const packages = artifactPaths.filter((path) => /\.(exe|zip|dmg)$/i.test(path));
  if (!packages.length) return [];
  if (packages.some((path) => path.endsWith('.exe'))) {
    packages.push(join(outDir, 'win-unpacked', 'Multi Browser.exe'), join(outDir, 'win-unpacked', 'resources', 'app.asar'));
  }
  const lines = [];
  for (const path of packages.sort()) {
    const hash = createHash('sha256');
    for await (const chunk of createReadStream(path)) hash.update(chunk);
    lines.push(hash.digest('hex').toUpperCase() + ' *' + relative(outDir, path).split(sep).join('/'));
  }
  const manifest = join(outDir, 'CHECKSUMS.sha256');
  await writeFile(manifest + '.tmp', lines.join('\n') + '\n');
  await rename(manifest + '.tmp', manifest);
  const notes = join(outDir, 'INTERNAL-RELEASE-NOTES.md');
  const installers = packages.filter((path) => !relative(outDir, path).includes(sep));
  await writeFile(notes, [
    '# Multi Browser 内部构建',
    '',
    ...installers.map((path) => '- ' + basename(path)),
    '',
    '本次构建的 SHA256 见同目录 CHECKSUMS.sha256。运行 npm run release:verify 可复核清单。',
    '双平台的构建、运行和验收步骤见源码根目录 README.md。'
  ].join('\n') + '\n');
  return [manifest, notes];
};
