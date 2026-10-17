import { useEffect, useMemo, useRef, useState } from 'react'
import { Link, useNavigate, useParams, useSearchParams } from 'react-router-dom'
import { renderDealsPage, renderPromotionsHome, type HomePromotionsResponse } from '../../site/src/customer-promotions'
import type { PublicLocale } from '../../site/src/i18n'
import customerStyles from '../../site/src/styles.css?inline'
import { adminGet, AdminApiError } from './api'

type PreviewResponse = HomePromotionsResponse & {
  adminPreview: { campaignId: number; campaignName: string; state: 'LIVE' | 'DRAFT' }
}

function previewDocument(locale: PublicLocale, data: PreviewResponse, deals: boolean, category: string | null) {
  const html = deals ? renderDealsPage(locale, data) : renderPromotionsHome(locale, data)
  const safeStyles = customerStyles.replace(/<\/style/gi, '<\\/style')
  const id = data.adminPreview.campaignId
  const behavior = `<script>
    (() => {
      const id=${id};
      const frameNavigation = (path) => parent.postMessage({type:'cashly-promotion-preview-navigation',path}, '*');
      document.addEventListener('click', event => {
        const link=event.target instanceof Element ? event.target.closest('a') : null;
        if (!link) return;
        const url=new URL(link.href, location.href);
        if (url.pathname.startsWith('/home-promotions/'+id+'/preview')) { event.preventDefault(); frameNavigation(url.pathname+url.search); }
      });
      const carousel=document.querySelector('[data-promo-carousel]');
      document.querySelector('[data-promo-prev]')?.addEventListener('click',()=>carousel?.scrollBy({left:-carousel.clientWidth,behavior:'smooth'}));
      document.querySelector('[data-promo-next]')?.addEventListener('click',()=>carousel?.scrollBy({left:carousel.clientWidth,behavior:'smooth'}));
      document.querySelectorAll('[data-promo-dot]').forEach((dot,index)=>dot.addEventListener('click',()=>carousel?.scrollTo({left:index*(carousel.clientWidth+(parseFloat(getComputedStyle(carousel).columnGap)||0)),behavior:'smooth'})));
      const items=[...document.querySelectorAll('[data-deal-item]')];
      const search=document.querySelector('[data-deals-search]'), category=document.querySelector('[data-deals-category]'), sort=document.querySelector('[data-deals-sort]'), grid=document.querySelector('[data-deals-grid]'), empty=document.querySelector('[data-deals-empty]');
      const filter=()=>{ const query=(search?.value||'').toLocaleLowerCase(); items.forEach(item=>item.hidden=!(item.dataset.dealTitle||'').includes(query)||Boolean(category?.value)&&!(item.dataset.promoCategory||'').split(' ').includes(category.value)); if(grid&&sort?.value!=='curated'){items.sort((a,b)=>(Number(a.dataset.dealPrice)-Number(b.dataset.dealPrice))*(sort.value==='high'?-1:1));items.forEach(item=>grid.append(item));} if(empty)empty.hidden=items.some(item=>!item.hidden); };
      search?.addEventListener('input',filter); category?.addEventListener('change',filter); sort?.addEventListener('change',filter); filter();
      if (${JSON.stringify(category)} && category) { category.value=${JSON.stringify(category)}; filter(); }
    })();
  </script>`
  return `<!doctype html><html lang="${locale}" dir="${locale === 'ar' ? 'rtl' : 'ltr'}"><head><meta charset="utf-8"><meta name="viewport" content="width=device-width,initial-scale=1"><base href="https://cash-ly.com/"><style>${safeStyles}</style><style>html,body{margin:0;min-height:100%;background:#050b14;color:#eef8ff}body{padding:clamp(12px,2.5vw,36px)}.promo-home{max-width:none;margin:auto}.promo-admin-preview-draft{outline:2px dashed #ffbe5c!important;outline-offset:2px}.promo-preview-draft-label{display:inline-block;margin-inline-start:.4em;padding:.18em .45em;border-radius:5px;background:#57360d;color:#ffd58a;font-size:.65rem;font-weight:900;letter-spacing:.04em}</style></head><body>${html}${behavior}</body></html>`
}

export function HomePromotionPreviewPage({ deals = false }: { deals?: boolean }) {
  const { campaignId = '' } = useParams()
  const navigate = useNavigate()
  const [searchParams, setSearchParams] = useSearchParams()
  const [locale, setLocale] = useState<PublicLocale>(() => {
    const value = searchParams.get('locale')
    return value === 'en' || value === 'fr' ? value : 'ar'
  })
  const [state, setState] = useState<{ data?: PreviewResponse; error?: string; loading: boolean }>({ loading: true })
  const frame = useRef<HTMLIFrameElement>(null)
  const category = searchParams.get('category')

  useEffect(() => {
    let active = true
    setState({ loading: true })
    adminGet<PreviewResponse>(`/api/admin/home-promotions/${encodeURIComponent(campaignId)}/preview`)
      .then(data => active && setState({ data, loading: false }))
      .catch(error => active && setState({ error: error instanceof AdminApiError && error.status === 404 ? 'Campaign not found.' : 'Owner preview is temporarily unavailable.', loading: false }))
    return () => { active = false }
  }, [campaignId])

  useEffect(() => {
    const onMessage = (event: MessageEvent) => {
      if (event.source !== frame.current?.contentWindow || event.data?.type !== 'cashly-promotion-preview-navigation' || typeof event.data.path !== 'string') return
      const target = new URL(event.data.path, location.origin)
      if (target.pathname === `/home-promotions/${campaignId}/preview` || target.pathname === `/home-promotions/${campaignId}/preview/deals`) {
        setSearchParams(new URLSearchParams(target.search))
        navigate(`${target.pathname}${target.search}`)
      }
    }
    window.addEventListener('message', onMessage)
    return () => window.removeEventListener('message', onMessage)
  }, [campaignId, navigate, setSearchParams])

  const document = useMemo(() => state.data ? previewDocument(locale, state.data, deals, category) : '', [category, deals, locale, state.data])
  const changeLocale = (value: string) => {
    const next: PublicLocale = value === 'en' || value === 'fr' ? value : 'ar'
    setLocale(next)
    const params = new URLSearchParams(searchParams)
    params.set('locale', next)
    setSearchParams(params)
  }

  return <section className="home-promotion-preview-page">
    <header className="home-promotion-preview-bar">
      <div><strong>Owner Preview</strong>{state.data && <span> · {state.data.adminPreview.campaignName} · {state.data.adminPreview.state}</span>}</div>
      <div className="home-promotion-preview-actions">
        <label>Language<select aria-label="Preview language" value={locale} onChange={event => changeLocale(event.target.value)}><option value="ar">العربية</option><option value="en">English</option><option value="fr">Français</option></select></label>
        <Link to={`/home-promotions?campaign=${encodeURIComponent(campaignId)}`}>Back to Promotions</Link>
        <a href="https://cash-ly.com/app/" target="_blank" rel="noreferrer">Open live website</a>
      </div>
    </header>
    {state.loading ? <p role="status">Loading saved campaign preview…</p> : state.error ? <p role="alert">{state.error}</p> : <iframe ref={frame} title={`${state.data?.adminPreview.campaignName ?? 'Campaign'} ${deals ? 'deals' : 'home'} preview`} sandbox="allow-scripts" srcDoc={document} />}
  </section>
}
