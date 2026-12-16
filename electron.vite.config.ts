import { defineConfig } from 'electron-vite';
import react from '@vitejs/plugin-react';
import { dirname, resolve } from 'node:path';
import { fileURLToPath } from 'node:url';

const rootDir = dirname(fileURLToPath(import.meta.url));

export default defineConfig({
  main: {
    build: {
      outDir: resolve(rootDir, 'out/main')
    }
  },
  preload: {
    build: {
      outDir: resolve(rootDir, 'out/preload'),
      rollupOptions: {
        input: {
          index: resolve(rootDir, 'src/preload/index.ts'),
          content: resolve(rootDir, 'src/preload/content.ts')
        },
        output: {
          format: 'cjs',
          entryFileNames: '[name].cjs',
          chunkFileNames: 'chunks/[name]-[hash].cjs'
        }
      }
    }
  },
  renderer: {
    root: 'src/renderer',
    plugins: [react()],
    build: {
      outDir: resolve(rootDir, 'out/renderer')
    }
  }
});
