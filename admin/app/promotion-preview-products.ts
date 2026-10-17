import type { PromotionCategory, PromotionProduct } from '../../src/promotions/model'

// Local-only visual samples used by the development-gated customer fixture.
export function promotionPreviewProducts(categories: PromotionCategory[]): PromotionProduct[] {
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
    id: `preview-${key}`, published: false, sortOrder: index,
    title: { en: `Preview sample · ${en}`, ar: `عينة معاينة · ${ar}`, fr: `Exemple d’aperçu · ${fr}` },
    description: { en: 'Local visual sample only. Not a customer offer.', ar: 'عينة بصرية محلية فقط وليست عرضاً للعملاء.', fr: 'Exemple visuel local uniquement, sans offre client.' },
    image: '/assets/cashly-mascot-medium.webp', oldPriceUsd, newPriceUsd,
    aliExpressProductUrl: null,
    categoryKeys: categories.length ? [categories[index % categories.length].key] : [],
    badge: null, merchantTag: null,
    benefitLabel: null, coupons: Array.from({ length: 1 + index % 3 }, (_, coupon) => ({
      code: `SAMPLE_${index + 1}_${coupon + 1}`, label: ['Preview sample', 'Visual example', 'Local fixture'][coupon],
      minimumSpendUsd: null, expiresAt: null, enabled: true, sortOrder: coupon,
    })),
  }))
}
