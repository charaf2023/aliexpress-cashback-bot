import { telegramAuthHref } from './config'
import { publicText, type PublicLocale, type TranslationKey } from './i18n'
import { escapeHtml } from './shared'

type Step = { title: TranslationKey; body: TranslationKey; art: string; accent: string }

const steps: Step[] = [
  { title: 'journeyAccountTitle', body: 'journeyAccountBody', art: 'account', accent: 'cyan' },
  { title: 'journeyStepTwoTitle', body: 'journeyStepTwoBody', art: 'discover', accent: 'violet' },
  { title: 'journeyStepThreeTitle', body: 'journeyStepThreeBody', art: 'purchase', accent: 'amber' },
  { title: 'journeyStepFourTitle', body: 'journeyStepFourBody', art: 'track', accent: 'green' },
  { title: 'journeyStepFiveTitle', body: 'journeyStepFiveBody', art: 'withdraw', accent: 'cyan' },
]

function illustration(kind: string): string {
  const content: Record<string, string> = {
    account: '<rect x="25" y="9" width="50" height="82" rx="12"/><circle cx="50" cy="37" r="11"/><path d="M33 69c2-10 9-15 17-15s15 5 17 15"/><path d="m64 75 6 6 12-14"/>',
    discover: '<path d="M12 28h76l-5 52H17z"/><path d="M32 28a18 18 0 0 1 36 0"/><circle cx="35" cy="50" r="9"/><path d="M54 46h20M54 54h15"/><path d="m26 69 6 6 11-12"/>',
    purchase: '<path d="M17 23h9l9 43h40l10-31H32"/><circle cx="43" cy="78" r="5"/><circle cx="69" cy="78" r="5"/><path d="m52 45 7 7 14-16"/>',
    track: '<rect x="20" y="15" width="60" height="70" rx="12"/><path d="M35 34h30M35 48h18"/><path d="M30 67h8l6-9 8 16 7-12h11"/><circle cx="68" cy="69" r="13"/><path d="M68 61v9l6 3"/>',
    withdraw: '<path d="M50 12v43m0 0 15-15M50 55 35 40"/><rect x="18" y="58" width="64" height="32" rx="10"/><path d="M29 74h18"/><circle cx="66" cy="74" r="5"/>',
  }
  return `<svg class="how-cashly-art-icon" viewBox="0 0 100 100" fill="none" stroke="currentColor" stroke-width="3.2" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true">${content[kind]}</svg>`
}

export function renderHowToCashly(locale: PublicLocale, signedIn: boolean): string {
  const t = (key: TranslationKey) => escapeHtml(publicText(locale, key))
  const ctaHref = signedIn ? '/app/deals' : telegramAuthHref('/app')
  const cards = steps.map((step, index) => `<article class="how-cashly-card how-cashly-card--${step.accent} how-cashly-card--${index % 2 ? 'right' : 'left'}">
    <span class="how-cashly-number" aria-hidden="true">${index + 1}</span>
    <div class="how-cashly-illustration how-cashly-illustration--${step.accent}"><span class="how-cashly-orbit" aria-hidden="true"></span>${illustration(step.art)}<span class="how-cashly-coin" aria-hidden="true">✦</span>${index === 3 ? `<div class="how-cashly-lifecycle"><span>${t('journeyEstimated')}</span><i></i><span>${t('journeyConfirmed')}</span><i></i><span>${t('journeyAvailable')}</span></div>` : ''}</div>
    <div class="how-cashly-copy"><span class="how-cashly-step-label">${String(index + 1).padStart(2, '0')} <span aria-hidden="true">/</span> 05</span><h3>${t(step.title === 'journeyAccountTitle' && signedIn ? 'journeyAccountReadyTitle' : step.title)}</h3><p>${t(step.body === 'journeyAccountBody' && signedIn ? 'journeyAccountReadyBody' : step.body)}</p></div>
  </article>`).join('')

  return `<section class="how-cashly" id="how" aria-labelledby="how-cashly-title" lang="${locale}" dir="${locale === 'ar' ? 'rtl' : 'ltr'}">
    <div class="how-cashly-heading"><span class="how-cashly-kicker"><i aria-hidden="true"></i>${t('journeyKicker')}</span><h2 id="how-cashly-title">${t('journeyTitle')}</h2><p class="how-cashly-subtitle">${t('journeySubtitle')}</p><p class="how-cashly-lead">${t('journeyLead')}</p></div>
    <div class="how-cashly-track"><svg class="how-cashly-connector" viewBox="0 0 100 1000" preserveAspectRatio="none" aria-hidden="true"><defs><linearGradient id="how-cashly-gradient" x1="0" x2="1" y1="0" y2="1"><stop stop-color="#45f5ef"/><stop offset=".52" stop-color="#a05dff"/><stop offset="1" stop-color="#78ffbd"/></linearGradient><filter id="how-cashly-glow" x="-60%" y="-10%" width="220%" height="120%"><feGaussianBlur stdDeviation="3.5" result="blur"/><feMerge><feMergeNode in="blur"/><feMergeNode in="SourceGraphic"/></feMerge></filter></defs><path class="how-cashly-connector-halo" d="M50 0 C20 45 20 55 50 100 S80 155 50 200 S20 255 50 300 S80 355 50 400 S20 455 50 500 S80 555 50 600 S20 655 50 700 S80 755 50 800 S20 855 50 900 S80 955 50 1000"/><path class="how-cashly-connector-line" d="M50 0 C20 45 20 55 50 100 S80 155 50 200 S20 255 50 300 S80 355 50 400 S20 455 50 500 S80 555 50 600 S20 655 50 700 S80 755 50 800 S20 855 50 900 S80 955 50 1000"/></svg>${cards}</div>
    <div class="how-cashly-cta"><img class="how-cashly-mascot" src="/assets/cashly-promo-cashback.webp" alt="" width="180" height="150" loading="lazy"><div class="how-cashly-cta-copy"><span class="how-cashly-kicker">${t('journeyCtaKicker')}</span><h3>${t('journeyCtaTitle')}</h3><p>${t('journeyCtaBody')}</p></div><a class="how-cashly-button" href="${escapeHtml(ctaHref)}">${t('journeyCtaButton')} <span aria-hidden="true">${locale === 'ar' ? '←' : '→'}</span></a><span class="how-cashly-cta-coin how-cashly-cta-coin--one" aria-hidden="true">✦</span><span class="how-cashly-cta-coin how-cashly-cta-coin--two" aria-hidden="true">$</span></div>
  </section>`
}
