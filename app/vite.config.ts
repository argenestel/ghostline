import react from '@vitejs/plugin-react'
import { defineConfig, type Plugin } from 'vite'
import { nodePolyfills } from 'vite-plugin-node-polyfills'
import { fileURLToPath } from 'node:url'

const shim = fileURLToPath(new URL('./src/shims/anchor-default.ts', import.meta.url))

/** Route only @arcium-hq/client's import of @anchor-lang/core through the default-export shim. */
function anchorDefaultForArcium(): Plugin {
  return {
    name: 'anchor-default-for-arcium',
    enforce: 'pre',
    resolveId(id, importer) {
      if (id === '@anchor-lang/core' && importer && importer.includes('@arcium-hq')) return shim
      return null
    },
  }
}

export default defineConfig({
  resolve: {
    alias: {
      '@': fileURLToPath(new URL('./src', import.meta.url)),
      // Keep the engine's notification calls intact without shipping Mantine.
      '@mantine/notifications': fileURLToPath(new URL('./src/notifications.tsx', import.meta.url)),
    },
  },
  plugins: [anchorDefaultForArcium(), react(), nodePolyfills({ include: ['buffer', 'crypto', 'stream', 'util', 'events', 'vm'], globals: { Buffer: true, process: true } })],
  optimizeDeps: { exclude: ['@arcium-hq/client'] },
  // Same-origin /api in dev, like the Vercel rewrite in production. SHROUD_API overrides the devnet operator host.
  server: { proxy: { '/api': { target: process.env.SHROUD_API ?? 'http://129.225.107.145:8787', changeOrigin: true } } },
})
