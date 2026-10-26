import { defineConfig } from 'vite'
import { mkdir, readFile, writeFile } from 'node:fs/promises'
import { join } from 'node:path'
import { publicContent, publicRoutes } from './src/public-pages-content.ts'
import { canonicalUrl } from './src/production-origin.ts'

const outputDirectory = `${import.meta.dirname}/dist`
const customerAppRoutes = ['/app', '/app/deals', '/app/balance', '/app/shop', '/app/orders/add', '/app/orders', '/app/cashback', '/app/withdrawals', '/app/notifications', '/app/support', '/app/account', '/auth/identity/decision', '/auth/identity/telegram-decision', '/auth/identity/conflict', '/auth/identity/blocked'] as const

function escapeAttribute(value: string): string {
  return value.replace(/&/g, '&amp;').replace(/"/g, '&quot;').replace(/</g, '&lt;').replace(/>/g, '&gt;')
}

function withCanonicalUrl(html: string, route: string): string {
  const canonical = escapeAttribute(canonicalUrl(route))
  return html
    .replace(/<link rel="canonical" href="[^"]*"\s*\/>/, `<link rel="canonical" href="${canonical}" />`)
    .replace(/<meta property="og:url" content="[^"]*"\s*\/>/, `<meta property="og:url" content="${canonical}" />`)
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
        const html = withCanonicalUrl(template, route)
          .replace(/<title>.*?<\/title>/, `<title>${escapeAttribute(page.metaTitle)}</title>`)
          .replace(/<meta name="description" content="[^"]*"\s*\/>/, `<meta name="description" content="${escapeAttribute(page.metaDescription)}" />`)
          .replace(/<meta property="og:title" content="[^"]*"\s*\/>/, `<meta property="og:title" content="${escapeAttribute(page.metaTitle)}" />`)
          .replace(/<meta property="og:description" content="[^"]*"\s*\/>/, `<meta property="og:description" content="${escapeAttribute(page.metaDescription)}" />`)
          .replace('data-canonical-pending="true"', `data-canonical-pending="true" data-canonical-path="${route}"`)
        const directory = join(outputDirectory, route.slice(1))
        await mkdir(directory, { recursive: true })
        await writeFile(join(directory, 'index.html'), html, 'utf8')
      }
      for (const route of customerAppRoutes) {
        const title = 'Cashly · Customer account'
        const description = 'Secure access to your Cashly account.'
        const html = withCanonicalUrl(template, route)
          .replace(/<title>.*?<\/title>/, `<title>${title}</title>`)
          .replace(/<meta name="description" content="[^"]*"\s*\/>/, `<meta name="description" content="${description}" />`)
          .replace(/<meta name="robots" content="[^"]*"\s*\/>/, '<meta name="robots" content="noindex,nofollow" />')
          .replace(/<meta property="og:title" content="[^"]*"\s*\/>/, `<meta property="og:title" content="${title}" />`)
          .replace(/<meta property="og:description" content="[^"]*"\s*\/>/, `<meta property="og:description" content="${description}" />`)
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
