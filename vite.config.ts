/// <reference types="vitest/config" />
import { defineConfig } from 'vite'
import react from '@vitejs/plugin-react'
import packageJson from './package.json' with { type: 'json' }
import { configDefaults } from 'vitest/config'

export default defineConfig(({ mode }) => ({
  plugins: [
    react(),
    mode === 'staging' && {
      name: 'kinora-staging-title',
      transformIndexHtml(html: string) {
        return html.replace('<title>Kinora</title>', '<title>Kinora [Staging]</title>')
      },
    },
  ],
  define: {
    __APP_VERSION__: JSON.stringify(packageJson.version),
    __APP_NAME__: JSON.stringify(packageJson.name),
    __APP_ENV__: JSON.stringify(mode),
  },
  // Tauri's devUrl points at localhost:5199. Bind to '::' (dual-stack) so both IPv6 localhost (::1) and IPv4 (127.0.0.1) connect reliably in WebKitGTK.
  server: { host: '::', port: 5199, strictPort: true, watch: { ignored: ['**/src-tauri/**'] } },
  test: { setupFiles: ['src/state/profilePreferenceAuthority.fixture.ts'], exclude: [...configDefaults.exclude, '**/.local/**', 'scripts/native-smoke/**/*.test.mjs', 'scripts/e2e/**/*.test.mjs', 'src-tauri/target/**', 'docs/design/spatial-glass-programme/onboarding-phase4-prototype/**'] },
  // Keep Rust compiler output visible when running under `tauri dev`.
  clearScreen: false,
  // Small font subsets would otherwise be inlined as data: URLs, which the Tauri CSP (font-src 'self') blocks.
  // Keep both standard and WebKit backdrop-filter declarations for Chromium and Tauri WebKit.
  build: { assetsInlineLimit: (file) => (file.endsWith('.woff2') ? false : undefined), cssMinify: false },
}))
