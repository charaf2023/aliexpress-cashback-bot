// Local visual-review data only. This module is loaded exclusively by Vite's DEV preview mode.
import type { HomePromotionsResponse } from './customer-promotions'
import type { CustomerOrdersResponse } from './customer-app-types'
import { promotionPreviewProducts } from '../../admin/app/promotion-preview-products'
import { previewPromotionContent } from '../../src/promotions/model'

const localized = (ar: string, en: string, fr: string) => ({ ar, en, fr })
const mascot = '/assets/cashly-mascot-medium.webp'

const home: HomePromotionsResponse = {
  generatedAt: '2026-10-15T12:00:00.000Z',
  campaign: { content: {
    hero: {
      title: localized('عروض 11.11', '11.11 Deals', 'Offres 11.11'),
      subtitle: localized('اكتشف أفضل عروض AliExpress واسترجع جزءًا من قيمة مشترياتك مع Cashly.', 'Discover selected AliExpress deals and earn cashback with Cashly.', 'Découvrez une sélection d’offres AliExpress et récupérez du cashback avec Cashly.'),
      eyebrow: localized('عروض AliExpress عبر Cashly', 'AliExpress deals through Cashly', 'Offres AliExpress via Cashly'),
      ctaText: localized('استكشف العروض', 'Explore deals', 'Découvrir les offres'),
      ctaPath: '/app/deals', backgroundImage: '/assets/cashly-1111-hero.webp', foregroundImage: null,
      couponSummary: true, autoplay: true, autoplayIntervalSeconds: 5,
    },
    products: [
      ['audio', 'سماعات لاسلكية — نموذج للمعاينة', 'Wireless earbuds — preview sample', 'Écouteurs sans fil — aperçu', '79.00', '34.90'],
      ['phones', 'هاتف ذكي — نموذج للمعاينة', 'Smartphone — preview sample', 'Smartphone — aperçu', '289.00', '179.90'],
      ['gaming', 'وحدة تحكم ألعاب — نموذج للمعاينة', 'Game controller — preview sample', 'Manette de jeu — aperçu', '49.00', '31.90'],
      ['home', 'أداة منزلية — نموذج للمعاينة', 'Home accessory — preview sample', 'Accessoire maison — aperçu', '59.00', '34.50'],
      ['audio', 'ساعة ذكية — نموذج للمعاينة', 'Smart watch — preview sample', 'Montre connectée — aperçu', '99.00', '54.90'],
    ].map(([category, ar, en, fr, oldPriceUsd, newPriceUsd], index) => ({
      title: localized(ar, en, fr),
      description: localized('بيانات محلية للمعاينة فقط', 'Local visual sample only', 'Exemple visuel local uniquement'),
      image: mascot, oldPriceUsd, newPriceUsd,
      aliExpressProductUrl: 'https://www.aliexpress.com/item/1005000000000000.html',
      badge: null, featured: true, visibleInDeals: true, merchantTag: 'AliExpress', categoryKeys: [category],
      coupons: [{ code: `PREVIEW${index + 1}`, label: 'Visual sample only', minimumSpendUsd: null, expiresAt: null }],
    })),
    categories: [
      { key: 'phones', name: localized('الهواتف', 'Phones', 'Téléphones'), image: null },
      { key: 'audio', name: localized('الإلكترونيات', 'Electronics', 'Électronique'), image: null },
      { key: 'gaming', name: localized('الألعاب', 'Gaming', 'Jeux'), image: null },
      { key: 'home', name: localized('المنزل', 'Home', 'Maison'), image: null },
    ],
    tiles: [
      { title: localized('كوبونات حصرية', 'Exclusive coupons', 'Coupons exclusifs'), subtitle: localized('نموذج بصري محلي فقط', 'Local visual sample only', 'Exemple visuel local uniquement'), image: '/assets/cashly-promo-coupons.webp', ctaText: localized('استكشف', 'Explore', 'Découvrir'), ctaPath: '/app/deals' },
      { title: localized('استرجع جزءًا من مشترياتك', 'Get cashback', 'Récupérez du cashback'), subtitle: localized('تسوّق عبر Cashly', 'Shop through Cashly', 'Achetez via Cashly'), image: '/assets/cashly-promo-cashback.webp', ctaText: localized('اعرف المزيد', 'Learn more', 'En savoir plus'), ctaPath: '/how-it-works' },
      { title: localized('تسوّق عبر Cashly', 'Shop through Cashly', 'Achetez via Cashly'), subtitle: localized('عروض AliExpress عبر Cashly', 'AliExpress deals through Cashly', 'Offres AliExpress via Cashly'), image: '/assets/cashly-promo-shopping.webp', ctaText: localized('ابدأ الآن', 'Start now', 'Commencer'), ctaPath: '/app/deals' },
    ],
    activeCouponCount: 5,
  } },
}

// Vite loads this fixture only for local development; it is not bundled as a production preview path.
if (home.campaign) {
  const categories = home.campaign.content.categories.map((category, sortOrder) => ({ ...category, enabled: true, sortOrder }))
  const sample = previewPromotionContent({
    hero: home.campaign.content.hero,
    products: promotionPreviewProducts(categories), categories, tiles: [],
  }, home.generatedAt)
  home.developmentFixture = true
  home.campaign.content.products = sample.products
  home.campaign.content.activeCouponCount = sample.activeCouponCount
}

const orders: CustomerOrdersResponse = {
  items: [
    { merchant: 'AliExpress', reference: 'PREVIEW-ORDER-20261015-123456789012345', date: '2026-10-15', status: 'tracking', milestone: { type: 'step', step: 2 }, items: [{ status: 'tracking', milestone: { type: 'step', step: 2 }, estimatedAmountUsd: '12.40' }], summary: { estimatedUsd: '12.40' } },
    { merchant: 'AliExpress', reference: 'PREVIEW-ORDER-20261001-987654321098765', date: '2026-10-01', status: 'available', milestone: { type: 'step', step: 5 }, items: [{ status: 'available', milestone: { type: 'step', step: 5 }, amountUsd: '7.80' }], summary: { availableUsd: '7.80' } },
  ],
  page: 1, totalPages: 1, total: 2,
}

export function promotionPreviewData(route: '/app' | '/app/deals' | '/app/orders'): HomePromotionsResponse | CustomerOrdersResponse {
  return route === '/app/orders' ? orders : home
}
