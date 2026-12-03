import react from '@vitejs/plugin-react'
import tailwindcss from '@tailwindcss/vite'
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
  resolve: { alias: { '@': fileURLToPath(new URL('./src', import.meta.url)) } },
  plugins: [anchorDefaultForArcium(), react(), tailwindcss(), nodePolyfills({ include: ['buffer', 'crypto', 'stream', 'util', 'events', 'vm'], globals: { Buffer: true, process: true } })],
  optimizeDeps: { exclude: ['@arcium-hq/client'] },
})
