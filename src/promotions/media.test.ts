import { describe, expect, it, vi } from 'vitest'
import { getPromoMedia, promoMediaContentType, promoMediaObjectKey, uploadPromoMedia } from './media'
import { firstPartyPromoImage } from './model'

const png = new Uint8Array([0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a, 0, 0, 0, 0])
const imageRequest = (type = 'image/png', kind = 'product', body: BodyInit = png, length?: string) => new Request('https://admin.test/api/admin/actions/promotion-media', {
  method: 'POST', headers: { 'content-type': type, 'x-promo-media-kind': kind, ...(length ? { 'content-length': length } : {}) }, body,
})

describe('promotion media boundary', () => {
  it('uploads a sniffed first-party PNG with a generated immutable key', async () => {
    const put = vi.fn(async () => ({}))
    const result = await uploadPromoMedia(imageRequest(), { put } as unknown as R2Bucket)
    expect(result.status).toBe(201)
    const json = await result.json() as { path: string; contentType: string; bytes: number }
    expect(json.path).toMatch(/^\/media\/promotions\/[0-9a-f-]{36}\.png$/)
    expect(firstPartyPromoImage(json.path)).toBe(json.path)
    expect(json.contentType).toBe('image/png')
    expect(json.bytes).toBe(png.length)
    expect(put).toHaveBeenCalledWith(json.path.slice('/media/'.length), png, { httpMetadata: { contentType: 'image/png' } })
  })

  it('rejects SVG, mismatched signatures, oversized files and missing storage', async () => {
    const put = vi.fn()
    const bucket = { put } as unknown as R2Bucket
    expect((await uploadPromoMedia(imageRequest('image/svg+xml'), bucket)).status).toBe(415)
    expect((await uploadPromoMedia(imageRequest('image/jpeg'), bucket)).status).toBe(415)
    expect((await uploadPromoMedia(imageRequest('image/png', 'product', png, String(4 * 1024 * 1024 + 1)), bucket)).status).toBe(413)
    expect((await uploadPromoMedia(imageRequest('image/png', 'hero', png, String(8 * 1024 * 1024 + 1)), bucket)).status).toBe(413)
    expect((await uploadPromoMedia(imageRequest('image/png', 'unknown'), bucket)).status).toBe(400)
    expect((await uploadPromoMedia(imageRequest(), undefined)).status).toBe(503)
    expect(put).not.toHaveBeenCalled()
  })

  it('serves only generated paths with safe headers and no traversal', async () => {
    const path = '/media/promotions/123e4567-e89b-42d3-a456-426614174000.png'
    const get = vi.fn(async () => ({ body: new Blob([png]).stream(), size: png.length, httpMetadata: { contentType: 'image/png' } }))
    const bucket = { get } as unknown as R2Bucket
    expect((await getPromoMedia('/media/promotions/../secret.png', bucket)).status).toBe(404)
    expect(get).not.toHaveBeenCalled()
    const response = await getPromoMedia(path, bucket)
    expect(response.status).toBe(200)
    expect(response.headers.get('content-type')).toBe('image/png')
    expect(response.headers.get('content-length')).toBe(String(png.length))
    expect(response.headers.get('cache-control')).toContain('immutable')
    expect(get).toHaveBeenCalledWith(path.slice('/media/'.length))
    expect((await getPromoMedia(path, { get: async () => null } as unknown as R2Bucket)).status).toBe(404)
  })

  it('uses the same prefixed canonical R2 key for media readiness and delivery', async () => {
    const path = '/media/promotions/123e4567-e89b-42d3-a456-426614174000.jpg'
    expect(promoMediaObjectKey(path)).toBe('promotions/123e4567-e89b-42d3-a456-426614174000.jpg')
    expect(promoMediaContentType(path)).toBe('image/jpeg')
    expect(promoMediaObjectKey('/media/promotions/../secret.jpg')).toBeNull()
    expect(promoMediaContentType('/media/promotions/../secret.jpg')).toBeNull()
    const get = vi.fn(async () => ({ body: new Blob([png]).stream(), size: png.length, httpMetadata: { contentType: 'image/jpeg' } }))
    expect((await getPromoMedia(path, { get } as unknown as R2Bucket)).status).toBe(200)
    expect(get).toHaveBeenCalledWith(promoMediaObjectKey(path))
  })
})
