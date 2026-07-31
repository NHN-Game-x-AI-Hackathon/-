import { fileURLToPath } from 'node:url';
import { defineConfig } from 'vite';

const root = fileURLToPath(new URL('.', import.meta.url));

export default defineConfig({
  root,
  resolve: {
    // 저장소 루트 tsconfig.json의 paths(@shared/*)를 해석한다.
    // Vite 8부터 네이티브 지원 — vite-tsconfig-paths 플러그인이 필요 없다.
    tsconfigPaths: true,
  },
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
