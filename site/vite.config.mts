import { defineConfig } from 'vite'
import { mkdir, readFile, writeFile } from 'node:fs/promises'
import { join } from 'node:path'
import { publicContent, publicRoutes } from './src/public-pages-content.ts'

const outputDirectory = `${import.meta.dirname}/dist`

function escapeAttribute(value: string): string {
  return value.replace(/&/g, '&amp;').replace(/"/g, '&quot;').replace(/</g, '&lt;').replace(/>/g, '&gt;')
}

function localizedRouteShells() {
  return {
    name: 'cashly-localized-route-shells',
    apply: 'build' as const,
    async closeBundle(): Promise<void> {
      const template = await readFile(join(outputDirectory, 'index.html'), 'utf8')
      const pages = publicContent('ar').pages
      for (const route of publicRoutes) {
        if (route === '/') continue
        const page = pages[route]
        const html = template
          .replace(/<title>.*?<\/title>/, `<title>${escapeAttribute(page.metaTitle)}</title>`)
          .replace(/<meta name="description" content="[^"]*"\s*\/>/, `<meta name="description" content="${escapeAttribute(page.metaDescription)}" />`)
          .replace(/<meta property="og:title" content="[^"]*"\s*\/>/, `<meta property="og:title" content="${escapeAttribute(page.metaTitle)}" />`)
          .replace(/<meta property="og:description" content="[^"]*"\s*\/>/, `<meta property="og:description" content="${escapeAttribute(page.metaDescription)}" />`)
          .replace('data-canonical-pending="true"', `data-canonical-pending="true" data-canonical-path="${route}"`)
        const directory = join(outputDirectory, route.slice(1))
        await mkdir(directory, { recursive: true })
        await writeFile(join(directory, 'index.html'), html, 'utf8')
      }
    },
  }
}

export default defineConfig({
  root: import.meta.dirname,
  publicDir: `${import.meta.dirname}/public`,
  plugins: [localizedRouteShells()],
  build: {
    outDir: outputDirectory,
    emptyOutDir: true,
    sourcemap: false,
    target: 'es2022',
  },
})
