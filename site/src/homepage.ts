import { publicSiteConfig, telegramAuthHref } from './config'
import { localeDirection, publicText, type PublicLocale, type TranslationKey } from './i18n'

const external = 'target="_blank" rel="noopener noreferrer"'

function escapeHtml(value: string): string {
  return value.replace(/[&<>'"]/g, (character) => ({
    '&': '&amp;', '<': '&lt;', '>': '&gt;', "'": '&#39;', '"': '&quot;',
  })[character]!)
}

function icon(name: 'arrow' | 'bag' | 'cashback' | 'wallet' | 'history' | 'globe' | 'telegram' | 'shield' | 'sparkle' | 'menu' | 'play'): string {
  const paths = {
    arrow: '<path d="M5 12h14m-5-5 5 5-5 5"/>',
    bag: '<path d="M6 8h12l-1 11H7L6 8Z"/><path d="M9 9V6a3 3 0 0 1 6 0v3"/>',
    cashback: '<path d="M6.5 8A6 6 0 1 1 6 15"/><path d="M6.5 4v4h4"/><path d="M12 8v8m2-6.5c-.6-1-4-1-4 .7s4 1.1 4 2.8-3.4 1.7-4 .5"/>',
    wallet: '<path d="M4 7.5h15v11H4a2 2 0 0 1-2-2v-11a2 2 0 0 1 2-2h12v4"/><path d="M14 11h7v4h-7a2 2 0 0 1 0-4Z"/>',
    history: '<path d="M4 12a8 8 0 1 0 2.3-5.7L4 8.6"/><path d="M4 4v4.6h4.6M12 8v5l3 2"/>',
    globe: '<circle cx="12" cy="12" r="9"/><path d="M3 12h18M12 3c3 3 3 15 0 18M12 3c-3 3-3 15 0 18"/>',
    telegram: '<path d="m21 3-4 18-6-5-4 3 1-6 9-7-11 5-5-2 20-6Z"/>',
    shield: '<path d="M12 3 4.5 6v5.5c0 4.5 3 7.8 7.5 9.5 4.5-1.7 7.5-5 7.5-9.5V6L12 3Z"/><path d="m9 12 2 2 4-4"/>',
    sparkle: '<path d="m12 2 1.5 5.5L19 9l-5.5 1.5L12 16l-1.5-5.5L5 9l5.5-1.5L12 2ZM19 16l.6 2.4L22 19l-2.4.6L19 22l-.6-2.4L16 19l2.4-.6L19 16Z"/>',
    menu: '<path d="M4 7h16M4 12h16M4 17h16"/>',
    play: '<circle cx="12" cy="12" r="9"/><path d="m10 8 6 4-6 4V8Z"/>',
  }
  return `<svg aria-hidden="true" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="1.8" stroke-linecap="round" stroke-linejoin="round">${paths[name]}</svg>`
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
  const authHref = telegramAuthHref(currentPath)
  const authDisabled = !publicSiteConfig.telegramLoginEnabled
  const faqKeys: Array<[TranslationKey, TranslationKey]> = [
    ['faqOneQ', 'faqOneA'], ['faqTwoQ', 'faqTwoA'], ['faqThreeQ', 'faqThreeA'],
    ['faqFourQ', 'faqFourA'], ['faqFiveQ', 'faqFiveA'], ['faqSixQ', 'faqSixA'],
  ]
  return `<div class="site-shell" lang="${locale}" dir="${direction}" data-locale="${locale}">
    <a class="skip-link" href="#main">${t('skip')}</a>
    <header class="site-header" data-header>
      <nav class="nav container" aria-label="${t('navHow')}">
        <a class="brand" href="#top" aria-label="Cashly home">
          <img src="/assets/cashly_neon_cashback_logo.png" width="181" height="60" alt="Cashly" fetchpriority="high" />
        </a>
        <div class="nav-links" data-desktop-nav>
          <a href="#how">${t('navHow')}</a><a href="#cashback">${t('navCashback')}</a>
          <a href="#withdrawals">${t('navWithdrawals')}</a><a href="#faq">${t('navFaq')}</a>
        </div>
        <div class="nav-actions">
          <label class="language-control">
            <span class="sr-only">${t('language')}</span>
            ${icon('globe')}
            <select data-language aria-label="${t('language')}">
              <option value="ar"${locale === 'ar' ? ' selected' : ''}>&#1575;&#1604;&#1593;&#1585;&#1576;&#1610;&#1577;</option>
              <option value="en"${locale === 'en' ? ' selected' : ''}>English</option>
              <option value="fr"${locale === 'fr' ? ' selected' : ''}>Fran&ccedil;ais</option>
            </select>
          </label>
          <a class="button button-small button-auth${authDisabled ? ' is-disabled' : ''}" data-auth-cta href="${authHref}" aria-disabled="${authDisabled}"${authDisabled ? ` title="${t('loginUnavailable')}"` : ''}>${icon('telegram')}<span>${t('login')}</span></a>
          <button class="menu-button" type="button" data-menu-button aria-expanded="false" aria-controls="mobile-navigation" aria-label="${t('menuOpen')}">${icon('menu')}</button>
        </div>
      </nav>
      <div class="mobile-nav" id="mobile-navigation" data-mobile-nav hidden>
        <a href="#how">${t('navHow')}</a><a href="#cashback">${t('navCashback')}</a>
        <a href="#withdrawals">${t('navWithdrawals')}</a><a href="#faq">${t('navFaq')}</a>
        <a class="button button-auth${authDisabled ? ' is-disabled' : ''}" data-auth-cta href="${authHref}" aria-disabled="${authDisabled}">${icon('telegram')}<span>${t('login')}</span></a>
      </div>
    </header>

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
              <a class="button button-primary" href="${publicSiteConfig.links.bot}" ${external}>${icon('telegram')}<span>${t('start')}</span>${icon('arrow')}</a>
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
                <img class="mascot-art" src="/assets/cheerful_winking_robot_coin_mascot.png" width="1122" height="1402" alt="${t('mascotAlt')}" fetchpriority="high" decoding="async" />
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
          <div class="steps-grid">
            ${[['01','bag','howOneTitle','howOneBody'],['02','cashback','howTwoTitle','howTwoBody'],['03','wallet','howThreeTitle','howThreeBody']].map(([number, glyph, title, body]) => `<article class="glass-card step-card reveal"><div class="card-top"><span class="icon-box">${icon(glyph as 'bag')}</span><span class="step-number">${number}</span></div><h3>${t(title as TranslationKey)}</h3><p>${t(body as TranslationKey)}</p></article>`).join('')}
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
          <img class="final-logo" src="/assets/cashly_neon_cashback_logo.png" width="181" height="60" alt="Cashly" loading="lazy" decoding="async" />
          <div><h2>${t('finalTitle')}</h2><p>${t('finalLead')}</p></div>
          <a class="button button-primary" href="${publicSiteConfig.links.bot}" ${external}>${icon('telegram')}<span>${t('start')}</span>${icon('arrow')}</a>
        </div>
      </section>
    </main>

    <footer class="site-footer">
      <div class="container footer-grid">
        <div class="footer-brand"><a class="brand" href="#top" aria-label="Cashly home"><img src="/assets/cashly_neon_cashback_logo.png" width="181" height="60" alt="Cashly" loading="lazy" decoding="async" /></a><p>${t('footerTagline')}</p></div>
        <div><h2>${t('footerNavigate')}</h2><a href="#how">${t('navHow')}</a><a href="#cashback">${t('navCashback')}</a><a href="#withdrawals">${t('navWithdrawals')}</a><a href="#faq">${t('navFaq')}</a></div>
        <div><h2>${t('footerCommunity')}</h2><a href="${publicSiteConfig.links.bot}" ${external}>${t('bot')}</a><a href="${publicSiteConfig.links.official}" ${external}>${t('official')}</a><a href="${publicSiteConfig.links.activity}" ${external}>${t('activity')}</a><a href="${publicSiteConfig.links.deals}" ${external}>${t('deals')}</a></div>
      </div>
      <div class="container footer-bottom"><span>&copy; ${new Date().getUTCFullYear()} Cashly</span><span>${t('footerNote')}</span></div>
    </footer>
    <div class="toast" data-auth-toast role="status" aria-live="polite" hidden>${t('loginUnavailable')}</div>
  </div>`
}
