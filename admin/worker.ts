import { Hono } from 'hono'
import { parseAliExpressOrderId } from '../src/aliexpress/order-id'
import { verifyAccessJwt, type AccessConfig, type AccessIdentity } from './server/auth'
import {
  getAnalytics, getDashboardMetrics, getOrderDetail, getReadOnlySettings,
  getUserDetail, getWithdrawalDetail, listFunding, listNotifications,
  listOrders, listUsers, listWithdrawals,
  type AdminReadEnv, type PageInput,
} from './server/read-service'

interface AdminBindings extends AdminReadEnv, AccessConfig { ASSETS: Fetcher }
interface AdminVariables { accessIdentity: AccessIdentity }
type AdminApp = Hono<{ Bindings: AdminBindings; Variables: AdminVariables }>

function pagination(url: URL): PageInput | null {
  const pageText = url.searchParams.get('page') ?? '1'
  const limitText = url.searchParams.get('limit') ?? '25'
  if (!/^\d+$/.test(pageText) || !/^\d+$/.test(limitText)) return null
  const page = Number(pageText)
  const limit = Number(limitText)
  if (!Number.isSafeInteger(page) || page < 1 || !Number.isSafeInteger(limit) || limit < 1 || limit > 100) return null
  const search = url.searchParams.get('search')?.trim()
  if (search && search.length > 64) return null
  return { page, limit, ...(search ? { search } : {}) }
}

function positiveId(value: string): number | null {
  if (!/^[1-9]\d*$/.test(value)) return null
  const id = Number(value)
  return Number.isSafeInteger(id) ? id : null
}

export function createAdminApp(accessVerifier: typeof verifyAccessJwt = verifyAccessJwt): AdminApp {
  const app: AdminApp = new Hono()
  app.get('/api/health', (c) => c.json({ status: 'ok', service: 'aliexpress-cashback-admin' }))

  app.use('/api/admin/*', async (c, next) => {
    const token = c.req.header('Cf-Access-Jwt-Assertion')
    if (!token) return c.json({ error: 'forbidden' }, 403)
    try {
      c.set('accessIdentity', await accessVerifier(token, c.env))
      await next()
    } catch {
      return c.json({ error: 'forbidden' }, 403)
    }
  })

  app.get('/api/admin/me', (c) => c.json({ identity: c.get('accessIdentity') }))
  app.get('/api/admin/dashboard', async (c) => {
    try { return c.json(await getDashboardMetrics(c.env)) }
    catch { console.error('Admin dashboard read failed.'); return c.json({ error: 'unavailable' }, 503) }
  })
  app.get('/api/admin/orders', async (c) => {
    const input = pagination(new URL(c.req.url))
    if (!input) return c.json({ error: 'invalid_request' }, 400)
    try { return c.json(await listOrders(input, c.env)) }
    catch { console.error('Admin orders read failed.'); return c.json({ error: 'unavailable' }, 503) }
  })
  app.get('/api/admin/orders/:orderId', async (c) => {
    const orderId = parseAliExpressOrderId(c.req.param('orderId'))
    if (!orderId) return c.json({ error: 'invalid_request' }, 400)
    try { const detail = await getOrderDetail(orderId, c.env); return detail ? c.json(detail) : c.json({ error: 'not_found' }, 404) }
    catch { console.error('Admin order detail read failed.'); return c.json({ error: 'unavailable' }, 503) }
  })
  app.get('/api/admin/withdrawals', async (c) => {
    const input = pagination(new URL(c.req.url))
    if (!input) return c.json({ error: 'invalid_request' }, 400)
    try { return c.json(await listWithdrawals(input, c.env)) }
    catch { console.error('Admin withdrawals read failed.'); return c.json({ error: 'unavailable' }, 503) }
  })
  app.get('/api/admin/withdrawals/:id', async (c) => {
    const id = positiveId(c.req.param('id'))
    if (!id) return c.json({ error: 'invalid_request' }, 400)
    try { const detail = await getWithdrawalDetail(id, c.env); return detail ? c.json(detail) : c.json({ error: 'not_found' }, 404) }
    catch { console.error('Admin withdrawal detail read failed.'); return c.json({ error: 'unavailable' }, 503) }
  })
  app.get('/api/admin/funding', async (c) => {
    const input = pagination(new URL(c.req.url))
    if (!input) return c.json({ error: 'invalid_request' }, 400)
    try { return c.json(await listFunding(input, c.env)) }
    catch { console.error('Admin funding read failed.'); return c.json({ error: 'unavailable' }, 503) }
  })
  app.get('/api/admin/users', async (c) => {
    const input = pagination(new URL(c.req.url))
    if (!input) return c.json({ error: 'invalid_request' }, 400)
    try { return c.json(await listUsers(input, c.env)) }
    catch { console.error('Admin users read failed.'); return c.json({ error: 'unavailable' }, 503) }
  })
  app.get('/api/admin/users/:id', async (c) => {
    const id = positiveId(c.req.param('id'))
    if (!id) return c.json({ error: 'invalid_request' }, 400)
    try { const detail = await getUserDetail(id, c.env); return detail ? c.json(detail) : c.json({ error: 'not_found' }, 404) }
    catch { console.error('Admin user detail read failed.'); return c.json({ error: 'unavailable' }, 503) }
  })
  app.get('/api/admin/notifications', async (c) => {
    const input = pagination(new URL(c.req.url))
    if (!input) return c.json({ error: 'invalid_request' }, 400)
    try { return c.json(await listNotifications(input, c.env)) }
    catch { console.error('Admin notifications read failed.'); return c.json({ error: 'unavailable' }, 503) }
  })
  app.get('/api/admin/analytics', async (c) => {
    try { return c.json(await getAnalytics(c.env)) }
    catch { console.error('Admin analytics read failed.'); return c.json({ error: 'unavailable' }, 503) }
  })
  app.get('/api/admin/settings', (c) => c.json(getReadOnlySettings(c.env)))
  app.all('/api/admin/*', (c) => c.json({ error: 'not_found' }, 404))
  app.all('*', (c) => c.env.ASSETS.fetch(c.req.raw))
  return app
}

export default createAdminApp()
