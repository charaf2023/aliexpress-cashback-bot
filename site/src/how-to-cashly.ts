import type { PublicLocale } from './i18n'
import { escapeHtml } from './shared'

const artworkAlt: Record<PublicLocale, string> = {
  ar: 'دليل استخدام Cashly من إنشاء الحساب حتى سحب الكاش باك',
  en: 'How to use Cashly from creating an account to withdrawing cashback',
  fr: 'Guide d’utilisation de Cashly, de la création du compte au retrait du cashback',
}

export function renderHowToCashlyArtwork(locale: PublicLocale): string {
  const base = `/assets/how-to-cashly/how-to-${locale}`
  const alt = escapeHtml(artworkAlt[locale])
  const direction = locale === 'ar' ? 'rtl' : 'ltr'

  return `<section class="how-cashly-artwork" id="how" lang="${locale}" dir="${direction}">
    <picture>
      <source media="(max-width: 600px)" srcset="${base}-mobile.webp" type="image/webp">
      <source media="(max-width: 1000px)" srcset="${base}-tablet.webp" type="image/webp">
      <img src="${base}-desktop.webp" alt="${alt}" loading="lazy" decoding="async">
    </picture>
  </section>`
}
