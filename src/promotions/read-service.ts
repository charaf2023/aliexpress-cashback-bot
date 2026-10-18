import { sql } from 'drizzle-orm'
import { createDatabase, type DatabaseEnv } from '../db/client'
import { activePromotionContent, parsePromotionContent, parsePromotionHero, type PromotionHero } from './model'

export type PromotionCacheState = 'CACHE_HIT' | 'CACHE_MISS' | 'CACHE_BYPASS'
export type HomePromotionHeroResponse = { generatedAt: string; cacheState?: PromotionCacheState; campaign: null | { content: { hero: PromotionHero } } }
export type CustomerDealsResponse = { generatedAt: string; cacheState?: PromotionCacheState; campaign: null | { content: ReturnType<typeof activePromotionContent> } }

type CacheOptions = { cache?: Cache | null; requestUrl?: string; onCacheEvent?: (kind: string, state: PromotionCacheState) => void }
const HOME_HERO_TTL = 600
const DEALS_TTL = 300

function localEdgeCache(options: CacheOptions): Cache | undefined {
  if (options.cache !== undefined) return options.cache ?? undefined
  return typeof caches === 'undefined' ? undefined : caches.default
}

function cacheRequest(options: CacheOptions, kind: string): Request {
  const origin = options.requestUrl ? new URL(options.requestUrl).origin : 'https://cashly-cache.invalid'
  return new Request(`${origin}/__cashly_shared_promotion_cache/${kind}?format=1`)
}

async function sharedRead<T>(options: CacheOptions, kind: string, ttl: number, load: () => Promise<T>): Promise<{ value: T; state: PromotionCacheState }> {
  const cache = localEdgeCache(options)
  if (!cache) {
    options.onCacheEvent?.(kind, 'CACHE_BYPASS')
    return { value: await load(), state: 'CACHE_BYPASS' }
  }
  const key = cacheRequest(options, kind)
  let hit: Response | undefined
  try { hit = await cache.match(key) } catch { /* a cache outage must not block the Neon source of truth */ }
  if (hit) {
    try {
      options.onCacheEvent?.(kind, 'CACHE_HIT')
      return { value: await hit.json() as T, state: 'CACHE_HIT' }
    } catch { /* invalid cached JSON falls through to the canonical reader */ }
  }
  const value = await load()
  // Never retain an empty result. A first campaign can become LIVE at any
  // moment, and there is no durable negative-cache version to invalidate it.
  if (value !== null) {
    try { await cache.put(key, Response.json(value, { headers: { 'Cache-Control': `public, max-age=${ttl}` } })) }
    catch { /* a cache write failure must not turn a valid catalog read into a 503 */ }
  }
  options.onCacheEvent?.(kind, 'CACHE_MISS')
  return { value, state: 'CACHE_MISS' }
}

/** Best-effort invalidation for public shared campaign responses only. This never touches personal API caches. */
export async function invalidateCustomerPromotionCaches(options: CacheOptions = {}): Promise<{ home: boolean; deals: boolean }> {
  const cache = localEdgeCache(options)
  if (!cache) return { home: false, deals: false }
  const outcomes = await Promise.all(['home', 'deals'].map(async kind => {
    try { return await cache.delete(cacheRequest(options, kind)) } catch { return false }
  }))
  return { home: outcomes[0] === true, deals: outcomes[1] === true }
}

export async function readCustomerHomePromotion(env: DatabaseEnv, at = new Date(), options: CacheOptions = {}): Promise<HomePromotionHeroResponse> {
  const generatedAt = at.toISOString()
  const cached = await sharedRead(options, 'home', HOME_HERO_TTL, async () => {
    const result = await createDatabase(env).execute<{ content: unknown }>(sql`
      select content from cashly_runtime_api.read_active_home_promotion(${generatedAt}::timestamptz)
    `)
    const row = result.rows[0]
    if (!row) return null
    const content = parsePromotionContent(row.content)
    return content ? { hero: content.hero } : null
  })
  if (!cached.value) return { generatedAt, cacheState: cached.state, campaign: null }
  const hero = parsePromotionHero(cached.value.hero)
  if (!hero) throw new Error('Active promotion hero is invalid.')
  return { generatedAt, cacheState: cached.state, campaign: { content: { hero } } }
}

export async function readCustomerDealsCatalog(env: DatabaseEnv, at = new Date(), options: CacheOptions = {}): Promise<CustomerDealsResponse> {
  const generatedAt = at.toISOString()
  const cached = await sharedRead(options, 'deals', DEALS_TTL, async () => {
    const result = await createDatabase(env).execute<{ content: unknown }>(sql`
      select content from cashly_runtime_api.read_active_home_promotion(${generatedAt}::timestamptz)
    `)
    const row = result.rows[0]
    if (!row) return null
    const content = parsePromotionContent(row.content)
    if (!content) throw new Error('Active promotion content is invalid.')
    return activePromotionContent(content, generatedAt)
  })
  return { generatedAt, cacheState: cached.state, campaign: cached.value ? { content: cached.value } : null }
}
