import { defineConfig } from 'vite'

export default defineConfig({
  root: import.meta.dirname,
  publicDir: `${import.meta.dirname}/public`,
  build: {
    outDir: `${import.meta.dirname}/dist`,
    emptyOutDir: true,
    sourcemap: false,
    target: 'es2022',
  },
})
