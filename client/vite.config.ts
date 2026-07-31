import { fileURLToPath } from 'node:url';
import { defineConfig } from 'vite';
import tsconfigPaths from 'vite-tsconfig-paths';

const root = fileURLToPath(new URL('.', import.meta.url));

export default defineConfig({
  root,
  // 저장소 루트의 tsconfig.json paths(@shared/*)를 해석한다
  plugins: [tsconfigPaths({ root: fileURLToPath(new URL('..', import.meta.url)) })],
  server: {
    port: 5173,
    open: true,
    proxy: {
      // 개발 중에는 API를 서버(3000)로 넘긴다 → CORS 불필요
      '/api': { target: 'http://localhost:3000', changeOrigin: true },
    },
  },
  build: {
    outDir: fileURLToPath(new URL('../dist', import.meta.url)),
    emptyOutDir: true,
    sourcemap: true,
  },
});
