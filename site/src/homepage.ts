import { publicSiteConfig } from './config'
import { localeDirection, publicText, type PublicLocale, type TranslationKey } from './i18n'
import { escapeHtml, external, icon, renderAuthToast, renderFooter, renderHeader } from './shared'
import { renderPublicShop } from './public-shop'

const homepageExperience: Record<PublicLocale, {
  steps: Array<{ title: string; body: string }>
  lifecycle: {
    title: string; lead: string
    stages: Array<{ title: string; body: string; tone: string }>
    notEligible: string; reversed: string
  }
  withdrawals: Array<{ title: string; body: string; icon: 'wallet' | 'cashback' | 'sparkle' }>
  platform: { kicker: string; title: string; body: string; web: string; telegram: string }
}> = {
  ar: {
    steps: [
      { title: 'ابدأ مع Cashly', body: 'اختر منتجك وأنشئ رابط الكاش باك من Cashly.' },
      { title: 'افتح AliExpress عبر Cashly', body: 'استخدم رابط الكاش باك للانتقال إلى المنتج.' },
      { title: 'أكمل الشراء كالمعتاد', body: 'أتمم طلبك على AliExpress بصورة طبيعية.' },
      { title: 'أضف رقم المرجع إلى Cashly', body: 'افتح AliExpress ← طلباتي. ابحث عن طلبك وانسخ رقم المرجع، ثم ارجع إلى حسابك في Cashly والصقه في إضافة رقم المرجع.' },
      { title: 'انتظر تحديث المنصة', body: 'بعد الشراء، ننتظر تحديث المنصة من دون خطوات إضافية منك.' },
      { title: 'تابع تقدّم الكاش باك', body: 'إذا كان الطلب مؤهلاً، فسيستمر الكاش باك في التقدّم عبر مراحله.' },
      { title: 'تااادا! الكاش باك جاهز', body: 'عندما يصبح الكاش باك متاحاً ويبلغ الحد الأدنى، يمكنك طلب سحب رصيدك المتاح.' },
    ],
    lifecycle: {
      title: 'رحلة الطلب والكاش باك', lead: 'شرح مبسّط لما تراه في حسابك، من إضافة الطلب إلى السحب.',
      stages: [
        { title: 'تمت إضافة الطلب', body: 'أدخلت رقم المرجع وأصبح الطلب قيد المتابعة.', tone: 'cyan' },
        { title: 'بانتظار تحديث المنصة', body: 'لا يلزمك إجراء الآن.', tone: 'blue' },
        { title: 'الكاش باك قيد المتابعة', body: 'تظهر قيمة تقديرية فقط، وليست متاحة للسحب بعد.', tone: 'violet' },
        { title: 'تم تأكيد الكاش باك', body: 'تم التأكيد، لكنه غير متاح للسحب بعد.', tone: 'amber' },
        { title: 'الكاش باك متاح', body: 'أصبح المبلغ متاحاً للسحب.', tone: 'green' },
        { title: 'السحب', body: 'اختر طريقة السحب المتاحة وأكمل طلبك.', tone: 'cyan' },
      ],
      notEligible: 'غير مؤهل أو ملغى — لا يوجد كاش باك مستحق',
      reversed: 'تم عكس الكاش باك قبل إتاحته — راجع تفاصيل الطلب',
    },
    withdrawals: [
      { title: 'USDT', body: 'اسحب إلى محفظة USDT عبر الطريقة المتاحة داخل Cashly.', icon: 'wallet' },
      { title: 'تعبئة الهاتف', body: 'اختر تعبئة الهاتف عندما تكون متاحة لحسابك.', icon: 'cashback' },
      { title: 'الحد الأدنى $5.00', body: 'ابدأ السحب عند وصول رصيدك المتاح إلى الحد الأدنى الحالي.', icon: 'sparkle' },
    ],
    platform: { kicker: 'منصة واحدة، واجهتان', title: 'Telegram + Web', body: 'Cashly متاح عبر الموقع وTelegram — واجهتان لنفس منصة Cashly.', web: 'فتح حسابي على الموقع', telegram: 'فتح Cashly على Telegram' },
  },
  en: {
    steps: [
      { title: 'Start with Cashly', body: 'Choose your product and create a cashback link in Cashly.' },
      { title: 'Open AliExpress through Cashly', body: 'Use your cashback link to open the product.' },
      { title: 'Complete your purchase normally', body: 'Finish your order normally on AliExpress.' },
      { title: 'Add your Ref. Number to Cashly', body: 'Open AliExpress → My Orders. Find your order and copy its Ref. Number. Then return to your Cashly account and paste it into Add Ref. Number.' },
      { title: 'Wait for the platform update', body: 'After your purchase, wait for the platform update—nothing else is needed from you.' },
      { title: 'Follow cashback progress', body: 'If eligible, your cashback continues through its stages.' },
      { title: 'TADAAA — cashback is ready', body: 'Once cashback is available and reaches the minimum, you can request withdrawal of your available balance.' },
    ],
    lifecycle: {
      title: 'Your order and cashback journey', lead: 'A customer-safe view of what happens from adding an order to withdrawing cashback.',
      stages: [
        { title: 'Order added', body: 'Your Ref. Number is saved and the order is being followed.', tone: 'cyan' },
        { title: 'Waiting for platform update', body: 'No action is needed from you right now.', tone: 'blue' },
        { title: 'Cashback tracking', body: 'Any amount shown is estimated and not yet withdrawable.', tone: 'violet' },
        { title: 'Cashback confirmed', body: 'Confirmed, but not yet available to withdraw.', tone: 'amber' },
        { title: 'Cashback available', body: 'The amount is now available to withdraw.', tone: 'green' },
        { title: 'Withdraw', body: 'Choose an available withdrawal method and continue.', tone: 'cyan' },
      ],
      notEligible: 'Not eligible or cancelled — no cashback is owed',
      reversed: 'Cashback reversed before availability — review the order details',
    },
    withdrawals: [
      { title: 'USDT', body: 'Withdraw to a USDT wallet using the method shown in Cashly.', icon: 'wallet' },
      { title: 'Mobile top-up', body: 'Choose mobile top-up when it is available for your account.', icon: 'cashback' },
      { title: '$5.00 minimum', body: 'Start a withdrawal when your available balance reaches the current minimum.', icon: 'sparkle' },
    ],
    platform: { kicker: 'One platform, two interfaces', title: 'Telegram + Web', body: 'Cashly is available on Web and Telegram — two ways to access the same Cashly platform.', web: 'Open my Web account', telegram: 'Open Cashly on Telegram' },
  },
  fr: {
    steps: [
      { title: 'Commencez avec Cashly', body: 'Choisissez votre produit et créez un lien cashback dans Cashly.' },
      { title: 'Ouvrez AliExpress via Cashly', body: 'Utilisez votre lien cashback pour ouvrir le produit.' },
      { title: 'Finalisez votre achat normalement', body: 'Terminez votre commande normalement sur AliExpress.' },
      { title: 'Ajoutez votre numéro de référence à Cashly', body: 'Ouvrez AliExpress → Mes commandes. Trouvez votre commande et copiez son numéro de référence, puis revenez sur votre compte Cashly et collez-le dans Ajouter un numéro de référence.' },
      { title: 'Attendez la mise à jour de la plateforme', body: 'Après l’achat, aucune autre action n’est nécessaire de votre part.' },
      { title: 'Suivez la progression du cashback', body: 'Si la commande est éligible, le cashback poursuit ses étapes.' },
      { title: 'TADAAA — le cashback est prêt', body: 'Une fois disponible et le minimum atteint, vous pouvez demander le retrait de votre solde disponible.' },
    ],
    lifecycle: {
      title: 'Le parcours de votre commande et du cashback', lead: 'Une vue simple, de l’ajout de la commande jusqu’au retrait.',
      stages: [
        { title: 'Commande ajoutée', body: 'Le numéro de référence est enregistré et la commande est suivie.', tone: 'cyan' },
        { title: 'En attente de la plateforme', body: 'Aucune action n’est requise pour le moment.', tone: 'blue' },
        { title: 'Suivi du cashback', body: 'Tout montant affiché est estimé et non retirable.', tone: 'violet' },
        { title: 'Cashback confirmé', body: 'Confirmé, mais pas encore disponible au retrait.', tone: 'amber' },
        { title: 'Cashback disponible', body: 'Le montant est maintenant disponible au retrait.', tone: 'green' },
        { title: 'Retrait', body: 'Choisissez une méthode de retrait disponible.', tone: 'cyan' },
      ],
      notEligible: 'Non éligible ou annulée — aucun cashback n’est dû',
      reversed: 'Cashback annulé avant disponibilité — consultez la commande',
    },
    withdrawals: [
      { title: 'USDT', body: 'Retirez vers un portefeuille USDT avec la méthode proposée dans Cashly.', icon: 'wallet' },
      { title: 'Recharge mobile', body: 'Choisissez la recharge mobile lorsqu’elle est disponible pour votre compte.', icon: 'cashback' },
      { title: 'Minimum de 5,00 $', body: 'Demandez un retrait lorsque le solde disponible atteint le minimum actuel.', icon: 'sparkle' },
    ],
    platform: { kicker: 'Une plateforme, deux interfaces', title: 'Telegram + Web', body: 'Cashly est disponible sur le Web et Telegram — deux façons d’accéder à la même plateforme Cashly.', web: 'Ouvrir mon compte Web', telegram: 'Ouvrir Cashly sur Telegram' },
  },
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
  const experience = homepageExperience[locale]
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
            ${locale === 'ar'
              ? `<h1 class="hero-title-ar" dir="rtl" aria-label="${t('heroTitle')}"><strong aria-hidden="true">${t('heroTitleLead')}</strong><span aria-hidden="true">${t('heroTitleAccent')} <span class="hero-title-brand-group">من <bdi class="hero-title-brand" dir="ltr">AliExpress</bdi></span></span></h1>`
              : `<h1 aria-label="${t('heroTitle')}"><span aria-hidden="true">${t('heroTitleLead')}</span><strong aria-hidden="true"><span class="hero-title-accent-text">${t('heroTitleAccent')}</span></strong></h1>`}
            <p class="hero-lead">${t('heroLead')}</p>
            <div class="hero-actions">
              <a class="button button-primary" href="#generate-link" data-hero-start>${icon('sparkle')}<span>${t('start')}</span>${icon('arrow')}</a>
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

      ${renderPublicShop(locale)}

      <section class="section" id="how">
        <div class="container">${sectionHeading(locale, 'howKicker', 'howTitle', 'howLead')}
          <div class="cashly-flow" aria-label="${t('howTitle')}">
            ${experience.steps.map((step, index) => `<div class="cashly-flow-node${index === experience.steps.length - 1 ? ' cashly-flow-node--celebration' : ''}"><article class="glass-card step-card reveal"><div class="card-top"><span class="icon-box">${icon((['sparkle','bag','cashback','history','history','cashback','wallet'] as const)[index])}</span><span class="step-number">${String(index + 1).padStart(2, '0')}</span></div><h3>${escapeHtml(step.title)}</h3><p>${escapeHtml(step.body)}</p></article>${index < experience.steps.length - 1 ? '<span class="cashly-flow-arrow" aria-hidden="true">↓</span>' : ''}</div>`).join('')}
          </div>
        </div>
      </section>

      <section class="section section-soft" id="journey">
        <div class="container">
          <div class="section-heading reveal"><span class="eyebrow">Cashly</span><h2>${escapeHtml(experience.lifecycle.title)}</h2><p>${escapeHtml(experience.lifecycle.lead)}</p></div>
          <div class="lifecycle-tree" aria-label="${escapeHtml(experience.lifecycle.title)}">
            ${experience.lifecycle.stages.map((stage, index) => `<div class="lifecycle-stage lifecycle-stage--${stage.tone} reveal"><span class="lifecycle-stage-number">${index + 1}</span><div><h3>${escapeHtml(stage.title)}</h3><p>${escapeHtml(stage.body)}</p></div></div>${index < experience.lifecycle.stages.length - 1 ? '<span class="lifecycle-arrow" aria-hidden="true">↓</span>' : ''}`).join('')}
            <div class="lifecycle-branches" aria-label="${locale === 'ar' ? 'نتائج أخرى محتملة' : locale === 'fr' ? 'Autres résultats possibles' : 'Other possible outcomes'}">
              <div class="lifecycle-end lifecycle-end--neutral">${escapeHtml(experience.lifecycle.notEligible)}</div>
              <div class="lifecycle-end lifecycle-end--warning">${escapeHtml(experience.lifecycle.reversed)}</div>
            </div>
          </div>
        </div>
      </section>

      <section class="section" id="why">
        <div class="container">${sectionHeading(locale, 'whyKicker', 'whyTitle', 'whyLead')}
          <div class="benefit-grid benefit-grid--premium">
            ${[['history','whyTrackingTitle','whyTrackingBody'],['bag','whyHistoryTitle','whyHistoryBody'],['wallet','whyWithdrawTitle','whyWithdrawBody']].map(([glyph,title,body], index) => `<article class="glass-card benefit-card benefit-card--${index + 1} reveal"><span class="icon-box">${icon(glyph as 'history')}</span><div><h3>${t(title as TranslationKey)}</h3><p>${t(body as TranslationKey)}</p></div></article>`).join('')}
          </div>
        </div>
      </section>

      <section class="section section-soft" id="cashback">
        <div class="container split-section">
          <div>${sectionHeading(locale, 'cashbackKicker', 'cashbackTitle', 'cashbackLead')}<div class="info-note reveal">${icon('history')}<p>${t('processingNote')}</p></div></div>
          <ol class="journey-card reveal">
            ${(['cashbackStepOne','cashbackStepTwo','cashbackStepThree','cashbackStepFour'] as TranslationKey[]).map((key,index) => `<li><span>${index + 1}</span><p>${t(key)}</p></li>`).join('')}
          </ol>
        </div>
      </section>

      <section class="section section-soft" id="withdrawals">
        <div class="container">
          ${sectionHeading(locale, 'withdrawalsKicker', 'withdrawalsTitle', 'withdrawalsLead')}
          <div class="withdrawal-features">
            ${experience.withdrawals.map((feature, index) => `<article class="glass-card withdrawal-feature withdrawal-feature--${index + 1} reveal"><span class="icon-box">${icon(feature.icon)}</span><h3>${escapeHtml(feature.title)}</h3><p>${escapeHtml(feature.body)}</p></article>`).join('')}
          </div>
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
        <div class="container platform-panel reveal">
          <div class="platform-icons" aria-hidden="true"><span>${icon('globe')}</span><b>+</b><span>${icon('telegram')}</span></div>
          <div><span class="eyebrow">${escapeHtml(experience.platform.kicker)}</span><h2>${escapeHtml(experience.platform.title)}</h2><p>${escapeHtml(experience.platform.body)}</p></div>
          <div class="platform-actions"><a class="button button-secondary" href="/app/">${icon('globe')}<span>${escapeHtml(experience.platform.web)}</span></a><a class="button button-primary" href="${publicSiteConfig.links.bot}" ${external}>${icon('telegram')}<span>${escapeHtml(experience.platform.telegram)}</span>${icon('arrow')}</a></div>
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
