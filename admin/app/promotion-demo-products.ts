import type { PromotionCategory, PromotionProduct } from '../../src/promotions/model'

// Explicit Owner action only. Never seed these into a public customer response.
export function promotionDemoProducts(categories: PromotionCategory[]): PromotionProduct[] {
  const examples = [
    ['watch', 'Smart watch', 'ساعة ذكية', 'Montre connectée', '79.00', '34.90'],
    ['earbuds', 'Wireless earbuds', 'سماعات لاسلكية', 'Écouteurs sans fil', '59.00', '24.90'],
    ['controller', 'Gaming controller', 'يد تحكم للألعاب', 'Manette de jeu', '49.00', '29.90'],
    ['sneakers', 'Sneakers', 'حذاء رياضي', 'Baskets', '89.00', '44.90'],
    ['phone', 'Smartphone', 'هاتف ذكي', 'Smartphone', '299.00', '179.90'],
    ['projector', 'Mini projector', 'جهاز عرض صغير', 'Mini-projecteur', '159.00', '89.90'],
    ['power-bank', 'Power bank', 'شاحن محمول', 'Batterie externe', '39.00', '19.90'],
    ['keyboard', 'Mechanical keyboard', 'لوحة مفاتيح ميكانيكية', 'Clavier mécanique', '99.00', '54.90'],
    ['car-holder', 'Car phone holder', 'حامل هاتف للسيارة', 'Support téléphone voiture', '25.00', '12.90'],
    ['backpack', 'Backpack', 'حقيبة ظهر', 'Sac à dos', '69.00', '34.90'],
    ['beauty', 'Skincare device', 'جهاز للعناية بالبشرة', 'Appareil de soin', '79.00', '39.90'],
    ['camera', 'Smart home camera', 'كاميرا منزلية ذكية', 'Caméra connectée', '89.00', '49.90'],
  ]
  return examples.map(([key, en, ar, fr, oldPriceUsd, newPriceUsd], index) => ({
    id: `demo-${key}`, demo: true, published: false, enabled: true, sortOrder: index,
    title: { en: `DEMO — ${en}`, ar: `تجريبي — ${ar}`, fr: `DÉMO — ${fr}` },
    description: { en: 'Visual test only. Not a commercial offer.', ar: 'اختبار بصري فقط. ليس عرضاً تجارياً.', fr: 'Test visuel uniquement. Pas une offre commerciale.' },
    image: '/assets/cashly-mascot-medium.webp', oldPriceUsd, newPriceUsd,
    aliExpressProductUrl: null, startsAt: null, endsAt: null,
    categoryKeys: categories.length ? [categories[index % categories.length].key] : [],
    badge: 'DEMO', merchantTag: 'DEMO', featured: true, visibleInDeals: true,
    benefitLabel: { en: 'Demo preview only', ar: 'معاينة تجريبية فقط', fr: 'Aperçu démo uniquement' },
    coupons: Array.from({ length: 1 + index % 3 }, (_, coupon) => ({
      code: `DEMO_${index + 1}_${coupon + 1}`, label: ['DEMO 11.11', 'DEMO $5 OFF', 'DEMO $10 OFF'][coupon],
      minimumSpendUsd: null, expiresAt: null, enabled: true, sortOrder: coupon,
    })),
  }))
}
