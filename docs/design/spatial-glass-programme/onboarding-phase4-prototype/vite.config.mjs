import { resolve } from 'node:path'
import { fileURLToPath } from 'node:url'
import { defineConfig } from 'vite'
import react from '@vitejs/plugin-react'

const root = fileURLToPath(new URL('.', import.meta.url))
const repoRoot = resolve(root, '../../../../')

export default defineConfig({
  root,
  plugins: [react()],
  resolve: { alias: { '@kinora': resolve(repoRoot, 'src') }, dedupe: ['react', 'react-dom'] },
  optimizeDeps: { include: ['react', 'react-dom/client', '@tabler/icons-react'] },
  server: { host: '0.0.0.0', port: 4182, strictPort: true, fs: { allow: [repoRoot] } },
  build: { outDir: 'dist/client', emptyOutDir: true },
})
