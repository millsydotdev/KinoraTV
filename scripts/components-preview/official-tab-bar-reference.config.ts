// Use only the pinned reference's Vite, React and Tailwind configuration
// dependencies. No docs/SSR plugin and no upstream source modifications.
import tailwindcss from '@tailwindcss/vite'
import viteReact from '@vitejs/plugin-react'
import { defineConfig } from 'vite'
export default defineConfig({
  resolve: { tsconfigPaths: true },
  plugins: [tailwindcss(), viteReact()],
  server: { host: '127.0.0.1', strictPort: true },
})
