import { readFileSync } from 'node:fs';
import { resolve } from 'node:path';
import { describe, expect, it } from 'vitest';

interface PackageJson {
  dependencies?: Record<string, string>;
  devDependencies?: Record<string, string>;
  build?: {
    files?: Array<string | { filter?: string[] }>;
  };
}

describe('package configuration', () => {
  const packageJson = JSON.parse(readFileSync(resolve(process.cwd(), 'package.json'), 'utf8')) as PackageJson;

  it('ships network transports while keeping renderer and test tools outside runtime dependencies', () => {
    expect(Object.keys(packageJson.dependencies ?? {}).sort()).toEqual(['electron-updater', 'socks', 'ssh2']);
    expect(packageJson.devDependencies).toMatchObject({
      '@vitejs/plugin-react': expect.any(String),
      'lucide-react': expect.any(String),
      react: expect.any(String),
      'react-dom': expect.any(String)
    });
    expect(packageJson.build?.files).toEqual(['out/**', 'package.json']);
  });
});
