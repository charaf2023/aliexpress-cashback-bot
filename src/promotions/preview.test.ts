import { describe, expect, it } from 'vitest'
import { issuePromotionPreview, readPromotionPreview, redeemPromotionPreview } from './preview'
import { parsePromotionContent } from './model'

const local = { en: 'Demo', ar: 'تجريبي', fr: 'Démo' }
const content = parsePromotionContent({
  hero: { title: local, subtitle: local, eyebrow: local, ctaText: local, ctaPath: '/app/deals', backgroundImage: null, foregroundImage: null, couponSummary: false, autoplay: true, autoplayIntervalSeconds: 5 },
  products: [{ id: 'demo', demo: true, enabled: true, published: false, sortOrder: 1, image: null, title: local, description: local,
    oldPriceUsd: '79.00', newPriceUsd: '34.90', aliExpressProductUrl: null, startsAt: null, endsAt: null, categoryKeys: ['phones'],
    badge: null, coupons: [] }],
  categories: [{ key: 'phones', enabled: true, sortOrder: 1, name: local, image: null }],
  tiles: [],
})!

function fakeBucket(): R2Bucket {
  const objects = new Map<string, { body: string; etag: string }>()
  let version = 0
  return {
    put: async (key: string, body: string, options?: { onlyIf?: { etagMatches: string } }) => {
      if (options?.onlyIf && objects.get(key)?.etag !== options.onlyIf.etagMatches) return null
      const object = { body, etag: String(++version) }
      objects.set(key, object)
      return object
    },
    get: async (key: string) => {
      const object = objects.get(key)
      return object ? { etag: object.etag, text: async () => object.body } : null
    },
    delete: async (key: string) => { objects.delete(key) },
  } as unknown as R2Bucket
}

describe('Owner promotion preview capability', () => {
  it('allows only one concurrent redemption of a grant', async () => {
    const bucket = fakeBucket()
    const grant = await issuePromotionPreview(bucket, content)
    const redeem = () => redeemPromotionPreview(new Request('https://cash-ly.com/api/customer/promotions-preview', {
      method: 'POST', headers: { 'content-type': 'application/x-www-form-urlencoded' },
      body: new URLSearchParams({ token: grant.token }),
    }), bucket)
    const responses = await Promise.all([redeem(), redeem()])
    expect(responses.map((response) => response.status).sort()).toEqual([303, 403])
  })
  it('uses a short-lived one-time POST grant and an HttpOnly preview cookie', async () => {
    const bucket = fakeBucket()
    const at = new Date('2026-11-01T12:00:00.000Z')
    const grant = await issuePromotionPreview(bucket, content, at)
    expect(grant.token).toMatch(/^[0-9a-f]{64}$/)
    const request = new Request('https://cash-ly.com/api/customer/promotions-preview', { method: 'POST',
      headers: { 'content-type': 'application/x-www-form-urlencoded' }, body: new URLSearchParams({ token: grant.token }) })
    const redeemed = await redeemPromotionPreview(request, bucket, at)
    expect(redeemed.status).toBe(303)
    expect(redeemed.headers.get('location')).toBe('/app')
    expect(redeemed.headers.get('set-cookie')).toMatch(/Secure; HttpOnly; SameSite=Lax/)
    expect((await redeemPromotionPreview(new Request('https://cash-ly.com/api/customer/promotions-preview', { method: 'POST',
      headers: { 'content-type': 'application/x-www-form-urlencoded' }, body: new URLSearchParams({ token: grant.token }) }), bucket, at)).status).toBe(403)
    const preview = await readPromotionPreview(new Request('https://cash-ly.com/api/customer/home-promotions', {
      headers: { cookie: redeemed.headers.get('set-cookie')! },
    }), bucket, at)
    expect(preview?.preview).toBe(true)
    expect(preview?.campaign.content.products).toHaveLength(1)
    expect(preview?.campaign.content.products[0].demo).toBe(true)
    expect(await readPromotionPreview(new Request('https://cash-ly.com/api/customer/home-promotions'), bucket, at)).toBeNull()
    expect(await readPromotionPreview(new Request('https://cash-ly.com/api/customer/home-promotions', {
      headers: { cookie: redeemed.headers.get('set-cookie')! },
    }), bucket, new Date('2026-11-01T12:16:00.000Z'))).toBeNull()
  })

  it('rejects guessed, malformed and expired grants without exposing content', async () => {
    const bucket = fakeBucket()
    const invalid = new Request('https://cash-ly.com/api/customer/promotions-preview', { method: 'POST',
      headers: { 'content-type': 'application/x-www-form-urlencoded' }, body: new URLSearchParams({ token: '0'.repeat(64) }) })
    expect((await redeemPromotionPreview(invalid, bucket)).status).toBe(403)
    const grant = await issuePromotionPreview(bucket, content, new Date('2026-11-01T12:00:00.000Z'))
    const expired = new Request('https://cash-ly.com/api/customer/promotions-preview', { method: 'POST',
      headers: { 'content-type': 'application/x-www-form-urlencoded' }, body: new URLSearchParams({ token: grant.token }) })
    expect((await redeemPromotionPreview(expired, bucket, new Date('2026-11-01T12:03:00.000Z'))).status).toBe(403)
  })
})
