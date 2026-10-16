import { expect, it } from 'vitest'
import { promotionDemoProducts } from './app/promotion-demo-products'
import { activePromotionContent, parsePromotionContent } from '../src/promotions/model'

it('creates 12 explicitly non-public, non-shoppable demo products without duplicating categories', () => {
  const localized = { en: 'Demo', ar: 'تجريبي', fr: 'Démo' }
  const categories = [{ key: 'test', enabled: true, sortOrder: 0, name: localized, image: null }]
  const products = promotionDemoProducts(categories)
  const content = parsePromotionContent({
    hero: { title: localized, subtitle: localized, eyebrow: localized, ctaText: localized, ctaPath: '/app/deals',
      backgroundImage: null, foregroundImage: null, couponSummary: true, autoplay: true, autoplayIntervalSeconds: 5 },
    products, categories, tiles: [],
  })!
  expect(content).not.toBeNull()
  expect(products).toHaveLength(12)
  expect(products.every(product => product.demo && !product.published && product.aliExpressProductUrl === null)).toBe(true)
  expect(activePromotionContent(content, new Date().toISOString()).products).toEqual([])
  expect(activePromotionContent(content, new Date().toISOString(), true).products).toHaveLength(12)
  expect(content.categories).toHaveLength(1)
})
