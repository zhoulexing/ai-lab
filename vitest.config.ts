import { defineConfig } from 'vitest/config'

export default defineConfig({
  resolve: { conditions: ['@ai-lab/source', 'node', 'development'] },
  ssr: { resolve: { conditions: ['@ai-lab/source', 'node', 'development'] } },
  test: { include: ['{apps,packages,plugins,sdk}/*/test/**/*.test.{ts,tsx}'], environment: 'node' },
})
