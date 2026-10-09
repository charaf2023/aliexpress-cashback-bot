import { publicSiteConfig } from './config'
import { localeDirection, publicText, type PublicLocale, type TranslationKey } from './i18n'
import { escapeHtml, external, icon, renderAuthToast, renderFooter, renderHeader } from './shared'

const homepageOrderFlow: Record<PublicLocale, {
  steps: Array<{ title: string; body: string }>
}> = {
  ar: {
    steps: [
      { title: '1️⃣ اختر المنتج وانسخ الرابط', body: 'تسوّق في AliExpress كالمعتاد، وعندما تجد المنتج الذي تريد شراءه، انسخ رابطه.' },
      { title: '2️⃣ ألصق الرابط في Cashly', body: 'ألصق رابط AliExpress في Cashly ليُنشئ لك رابط الكاش باك.' },
      { title: '3️⃣ اشترِ من خلال رابط Cashly', body: 'افتح رابط الكاش باك وأكمل الشراء على AliExpress من خلاله.' },
      { title: '4️⃣ أضف رقم الطلب', body: 'بعد إتمام الشراء، عُد إلى Cashly وأدخل رقم الطلب من AliExpress.' },
      { title: '5️⃣ تابع الكاش باك', body: 'يبحث Cashly عن الطلب في تقارير AliExpress. إذا نسب AliExpress الطلب إلى Cashly وكان الطلب مؤهلاً، فسيتابع Cashly حالته حتى يصبح الكاش باك متاحاً وفق دورة الطلب الحالية.' },
    ],
  },
  en: {
    steps: [
      { title: '1️⃣ Find your product and copy the link', body: 'Shop on AliExpress as usual and copy the link of the product you want.' },
      { title: '2️⃣ Paste it into Cashly', body: 'Paste the AliExpress link into Cashly and generate your cashback link.' },
      { title: '3️⃣ Buy through the Cashly link', body: 'Open the cashback link and complete your purchase on AliExpress through it.' },
      { title: '4️⃣ Add your Order ID', body: 'After purchasing, return to Cashly and submit your AliExpress Order ID.' },
      { title: '5️⃣ Track your cashback', body: 'Cashly looks for the order in AliExpress affiliate reporting. If AliExpress attributes the order to Cashly and the order is eligible, Cashly follows the existing order lifecycle until the cashback becomes available.' },
    ],
  },
  fr: {
    steps: [
      { title: '1️⃣ Choisissez votre produit et copiez le lien', body: 'Achetez sur AliExpress normalement et copiez le lien du produit souhaité.' },
      { title: '2️⃣ Collez le lien dans Cashly', body: 'Collez le lien AliExpress dans Cashly et générez votre lien cashback.' },
      { title: '3️⃣ Achetez via le lien Cashly', body: 'Ouvrez le lien cashback et finalisez votre achat sur AliExpress via ce lien.' },
      { title: '4️⃣ Ajoutez votre numéro de commande', body: 'Après l’achat, revenez sur Cashly et ajoutez votre numéro de commande AliExpress.' },
      { title: '5️⃣ Suivez votre cashback', body: 'Cashly recherche la commande dans les rapports d’affiliation AliExpress. Si AliExpress attribue la commande à Cashly et qu’elle est éligible, Cashly suit son cycle jusqu’à ce que le cashback devienne disponible.' },
    ],
  },
}

type CollisionRect = Pick<DOMRect, 'top' | 'right' | 'bottom' | 'left'>

export function moneyGraphicViolatesHeadingGap(
  heading: CollisionRect,
  graphic: CollisionRect,
  safetyGap = 10,
): boolean {
  return !(
    heading.right + safetyGap <= graphic.left
    || graphic.right + safetyGap <= heading.left
    || heading.bottom + safetyGap <= graphic.top
    || graphic.bottom + safetyGap <= heading.top
  )
}

export function updateMoneyGraphicCollision(
  heading: Pick<HTMLElement, 'getBoundingClientRect'>,
  graphic: Pick<HTMLElement, 'getBoundingClientRect' | 'classList'>,
  safetyGap = 10,
): boolean {
  const shouldHide = moneyGraphicViolatesHeadingGap(
    heading.getBoundingClientRect(),
    graphic.getBoundingClientRect(),
    safetyGap,
  )
  graphic.classList.toggle('is-collision-hidden', shouldHide)
  return shouldHide
}

export function installMoneyGraphicCollisionGuard(root: HTMLElement): () => void {
  const heading = root.querySelector<HTMLElement>('.hero h1')
  const graphic = root.querySelector<HTMLElement>('.money-bag-accent')
  if (!heading || !graphic) return () => undefined

  let frame = 0
  const update = () => {
    frame = 0
    updateMoneyGraphicCollision(heading, graphic)
  }
  const schedule = () => {
    if (frame) cancelAnimationFrame(frame)
    frame = requestAnimationFrame(update)
  }
  const observer = typeof ResizeObserver === 'undefined' ? null : new ResizeObserver(schedule)
  observer?.observe(heading)
  observer?.observe(graphic)
  const heroCopy = heading.closest<HTMLElement>('.hero-copy')
  if (heroCopy) observer?.observe(heroCopy)
  window.addEventListener('resize', schedule, { passive: true })
  window.addEventListener('orientationchange', schedule)
  void document.fonts?.ready.then(schedule)
  schedule()

  return () => {
    if (frame) cancelAnimationFrame(frame)
    observer?.disconnect()
    window.removeEventListener('resize', schedule)
    window.removeEventListener('orientationchange', schedule)
  }
}

function moneyBagAccent(): string {
  return `<span class="money-bag-accent" aria-hidden="true">
    <svg viewBox="0 0 120 142" fill="none">
      <defs>
        <linearGradient id="bag-body" x1="22" y1="30" x2="99" y2="127" gradientUnits="userSpaceOnUse">
          <stop stop-color="#FFF1A6"/><stop offset=".38" stop-color="#FFB52E"/><stop offset=".72" stop-color="#F06A12"/><stop offset="1" stop-color="#A93A08"/>
        </linearGradient>
        <linearGradient id="bag-rim" x1="31" y1="44" x2="89" y2="55" gradientUnits="userSpaceOnUse">
          <stop stop-color="#35A7FF"/><stop offset=".5" stop-color="#4DE7FF"/><stop offset="1" stop-color="#33F59A"/>
        </linearGradient>
        <linearGradient id="bag-coin" x1="43" y1="70" x2="82" y2="111" gradientUnits="userSpaceOnUse">
          <stop stop-color="#E9FFFF"/><stop offset=".44" stop-color="#4DE7FF"/><stop offset="1" stop-color="#33F59A"/>
        </linearGradient>
      </defs>
      <path d="M43 13c7 6 27 6 34 0l-6 24H49L43 13Z" fill="url(#bag-body)" stroke="#FFE38A" stroke-width="2"/>
      <path d="M35 38c12 6 38 6 50 0l-3 17H38l-3-17Z" fill="#0D2641" stroke="url(#bag-rim)" stroke-width="3"/>
      <path d="M39 51c-17 13-27 32-25 51 3 25 24 35 46 35s43-10 46-35c2-19-8-38-25-51H39Z" fill="url(#bag-body)" stroke="#FFD46A" stroke-width="2.5"/>
      <path d="M27 96c3 19 17 28 34 28 18 0 31-8 35-26" stroke="#FFF3B4" stroke-opacity=".42" stroke-width="3" stroke-linecap="round"/>
      <circle cx="60" cy="92" r="23" fill="#071B31" stroke="url(#bag-coin)" stroke-width="3"/>
      <path d="M69 79c-3-4-17-3-17 4 0 8 17 4 17 13 0 8-15 9-19 3M60 73v38" stroke="url(#bag-coin)" stroke-width="4" stroke-linecap="round"/>
      <path d="m100 38 2.5 8.5L111 49l-8.5 2.5L100 60l-2.5-8.5L89 49l8.5-2.5L100 38Z" fill="#FFF0A5" stroke="#FFB42A"/>
      <circle cx="20" cy="54" r="4" fill="#4DE7FF"/><circle cx="105" cy="80" r="3" fill="#33F59A"/>
    </svg>
  </span>`
}

function sectionHeading(locale: PublicLocale, kicker: TranslationKey, title: TranslationKey, lead?: TranslationKey): string {
  return `<div class="section-heading reveal">
    <span class="eyebrow">${escapeHtml(publicText(locale, kicker))}</span>
    <h2>${escapeHtml(publicText(locale, title))}</h2>
    ${lead ? `<p>${escapeHtml(publicText(locale, lead))}</p>` : ''}
  </div>`
}

function channelLink(href: string, label: string, type: string): string {
  return `<a class="channel-link" href="${href}" ${external}>
    <span class="channel-icon">${icon(type === 'activity' ? 'cashback' : type === 'official' ? 'shield' : 'sparkle')}</span>
    <span>${escapeHtml(label)}</span><span class="link-arrow">&#8599;</span>
  </a>`
}

export function renderHomepage(locale: PublicLocale, currentPath = '/'): string {
  const t = (key: TranslationKey) => escapeHtml(publicText(locale, key))
  const direction = localeDirection(locale)
  const orderFlow = homepageOrderFlow[locale]
  const faqKeys: Array<[TranslationKey, TranslationKey]> = [
    ['faqOneQ', 'faqOneA'], ['faqTwoQ', 'faqTwoA'], ['faqThreeQ', 'faqThreeA'],
    ['faqFourQ', 'faqFourA'], ['faqFiveQ', 'faqFiveA'], ['faqSixQ', 'faqSixA'],
  ]
  return `<div class="site-shell" lang="${locale}" dir="${direction}" data-locale="${locale}">
    <a class="skip-link" href="#main">${t('skip')}</a>
    ${renderHeader(locale, '/', currentPath)}

    <main id="main">
      <section class="hero section" id="top">
        <div class="hero-aurora" aria-hidden="true"></div>
        <div class="container hero-grid">
          <div class="hero-copy reveal is-visible">
            <span class="eyebrow"><span class="status-dot"></span>${t('eyebrow')}</span>
            <h1 aria-label="${t('heroTitle')}"><span aria-hidden="true">${t('heroTitleLead')}</span><strong aria-hidden="true">${t('heroTitleAccent')}</strong></h1>
            ${locale === 'ar' ? moneyBagAccent() : ''}
            <p class="hero-lead">${t('heroLead')}</p>
            <div class="hero-actions">
              <a class="button button-primary" href="/app/">${icon('sparkle')}<span>${t('start')}</span>${icon('arrow')}</a>
              <a class="button button-secondary" href="#how">${icon('play')}<span>${t('learn')}</span></a>
            </div>
            <div class="hero-flow" aria-label="${t('howTitle')}">
              <span class="hero-flow-item">${icon('bag')}<b>${t('howOneTitle')}</b></span>
              <span class="hero-flow-arrow" aria-hidden="true">&#10230;</span>
              <span class="hero-flow-item">${icon('cashback')}<b>${t('howTwoTitle')}</b></span>
              <span class="hero-flow-arrow" aria-hidden="true">&#10230;</span>
              <span class="hero-flow-item">${icon('wallet')}<b>${t('howThreeTitle')}</b></span>
            </div>
            <p class="hero-trust">${icon('shield')}<span>${t('trustLine')}</span></p>
          </div>
          <div class="hero-visual reveal is-visible" aria-label="${t('demo')}">
            <div class="orbit orbit-one" aria-hidden="true"></div><div class="orbit orbit-two" aria-hidden="true"></div>
            <div class="mascot-stage">
              <span class="visual-sparkles" aria-hidden="true"><i></i><i></i><i></i></span>
              <div class="mascot-slot" data-production-asset="/assets/cheerful_winking_robot_coin_mascot.png">
                <span class="mascot-halo"></span>
                <picture class="mascot-picture"><source srcset="/assets/cashly-mascot-medium.webp" type="image/webp" /><img class="mascot-art" src="/assets/cheerful_winking_robot_coin_mascot.png" width="1122" height="1402" alt="${t('mascotAlt')}" fetchpriority="high" decoding="async" /></picture>
              </div>
              <div class="floating-card card-shop" data-demo-card><span class="floating-icon">${icon('bag')}</span><div><small>${t('previewShop')}</small><strong>AliExpress</strong></div></div>
              <div class="floating-card card-cashback" data-demo-card><span class="floating-icon">${icon('cashback')}</span><div><small>${t('previewEarn')}</small><strong>$24.50</strong><i class="mini-trend" aria-hidden="true"></i></div></div>
              <div class="floating-card card-withdraw" data-demo-card><span class="floating-icon">${icon('wallet')}</span><div><small>${t('previewWithdraw')}</small><strong>$86.00</strong></div></div>
              <div class="floating-card card-added" data-demo-card><span class="floating-icon">${icon('sparkle')}</span><div><small>${t('previewAdded')}</small><strong>+$12.00</strong></div></div>
            </div>
          </div>
        </div>
      </section>

      <section class="section" id="how">
        <div class="container">${sectionHeading(locale, 'howKicker', 'howTitle', 'howLead')}
          <div class="steps-grid steps-grid--five">
            ${orderFlow.steps.map((step, index) => `<article class="glass-card step-card reveal"><div class="card-top"><span class="icon-box">${icon((['bag','cashback','bag','history','wallet'] as const)[index])}</span><span class="step-number">0${index + 1}</span></div><h3>${escapeHtml(step.title)}</h3><p>${escapeHtml(step.body)}</p></article>`).join('')}
          </div>
        </div>
      </section>

      <section class="section section-soft" id="why">
        <div class="container">${sectionHeading(locale, 'whyKicker', 'whyTitle', 'whyLead')}
          <div class="benefit-grid">
            ${[['history','whyTrackingTitle','whyTrackingBody'],['bag','whyHistoryTitle','whyHistoryBody'],['wallet','whyWithdrawTitle','whyWithdrawBody'],['globe','whyLanguageTitle','whyLanguageBody'],['sparkle','whyEcosystemTitle','whyEcosystemBody']].map(([glyph,title,body], index) => `<article class="glass-card benefit-card reveal${index === 4 ? ' benefit-wide' : ''}"><span class="icon-box">${icon(glyph as 'history')}</span><div><h3>${t(title as TranslationKey)}</h3><p>${t(body as TranslationKey)}</p></div></article>`).join('')}
          </div>
        </div>
      </section>

      <section class="section" id="cashback">
        <div class="container split-section">
          <div>${sectionHeading(locale, 'cashbackKicker', 'cashbackTitle', 'cashbackLead')}<div class="info-note reveal">${icon('history')}<p>${t('processingNote')}</p></div></div>
          <ol class="journey-card reveal">
            ${(['cashbackStepOne','cashbackStepTwo','cashbackStepThree','cashbackStepFour'] as TranslationKey[]).map((key,index) => `<li><span>${index + 1}</span><p>${t(key)}</p></li>`).join('')}
          </ol>
        </div>
      </section>

      <section class="section section-soft" id="withdrawals">
        <div class="container withdrawal-panel reveal">
          <div class="withdrawal-copy"><span class="eyebrow">${t('withdrawalsKicker')}</span><h2>${t('withdrawalsTitle')}</h2><p>${t('withdrawalsLead')}</p></div>
          <ul class="check-list"><li>${icon('shield')}<span>${t('withdrawalsPointOne')}</span></li><li>${icon('shield')}<span>${t('withdrawalsPointTwo')}</span></li><li>${icon('shield')}<span>${t('withdrawalsPointThree')}</span></li></ul>
        </div>
      </section>

      <section class="section" id="activity">
        <div class="container trust-layout">
          <div>${sectionHeading(locale, 'trustKicker', 'trustTitle', 'trustLead')}</div>
          <div class="channel-stack reveal">
            ${channelLink(publicSiteConfig.links.activity, publicText(locale, 'activity'), 'activity')}
            ${channelLink(publicSiteConfig.links.official, publicText(locale, 'official'), 'official')}
            ${channelLink(publicSiteConfig.links.deals, publicText(locale, 'deals'), 'deals')}
          </div>
        </div>
      </section>

      <section class="section telegram-section">
        <div class="container telegram-panel reveal">
          <div class="telegram-orb">${icon('telegram')}</div>
          <div><span class="eyebrow">${t('ecosystemKicker')}</span><h2>${t('ecosystemTitle')}</h2><p>${t('ecosystemLead')}</p></div>
          <a class="button button-primary" href="${publicSiteConfig.links.bot}" ${external}>${icon('telegram')}<span>${t('bot')}</span>${icon('arrow')}</a>
        </div>
      </section>

      <section class="section" id="faq">
        <div class="container faq-layout">${sectionHeading(locale, 'faqKicker', 'faqTitle')}
          <div class="faq-list">${faqKeys.map(([question, answer]) => `<details class="faq-item reveal"><summary>${t(question)}<span aria-hidden="true">+</span></summary><p>${t(answer)}</p></details>`).join('')}</div>
        </div>
      </section>

      <section class="section final-section">
        <div class="container final-card reveal">
          <picture><source srcset="/assets/cashly-neon-logo.webp" type="image/webp" /><img class="final-logo" src="/assets/cashly_neon_cashback_logo.png" width="181" height="60" alt="Cashly" loading="lazy" decoding="async" /></picture>
          <div><h2>${t('finalTitle')}</h2><p>${t('finalLead')}</p></div>
          <a class="button button-primary" href="/app/">${icon('sparkle')}<span>${t('start')}</span>${icon('arrow')}</a>
        </div>
      </section>
    </main>

    ${renderFooter(locale, '/')}${renderAuthToast(locale)}
  </div>`
}
