import { useEffect, useState } from 'react'
import { adminGet, adminPost } from './api'
import { PromoImageField, imagePreview } from './PromoImageField'
import { promotionDemoProducts } from './promotion-demo-products'
import { firstPartyPromoImage } from '../../src/promotions/model'
import type { LocalizedPromoText, PromotionCampaignInput, PromotionCategory, PromotionCoupon, PromotionContent, PromotionProduct, PromotionTile } from '../../src/promotions/model'

type StoredCampaign = PromotionCampaignInput & { id: number; version: number; updatedAt: string }
const localized = (en = '', ar = '', fr = ''): LocalizedPromoText => ({ en, ar, fr })
const blankContent = (): PromotionContent => ({ hero: {
  title: localized('11.11 Deals', 'عروض 11.11', 'Offres 11.11'),
  subtitle: localized('Discover selected AliExpress deals and earn cashback with Cashly.', 'اكتشف أفضل عروض AliExpress واسترجع جزءًا من قيمة مشترياتك مع Cashly.', 'Découvrez une sélection d’offres AliExpress et récupérez du cashback avec Cashly.'),
  eyebrow: localized('AliExpress through Cashly', 'AliExpress عبر Cashly', 'AliExpress avec Cashly'),
  ctaText: localized('Explore deals', 'استكشف العروض', 'Découvrir les offres'), ctaPath: '/app/deals',
  backgroundImage: '/assets/cashly-1111-hero.webp', foregroundImage: null, couponSummary: true,
  autoplay: true, autoplayIntervalSeconds: 5,
}, products: [], categories: [
  { key:'phones', enabled:true, sortOrder:1, name:localized('Phones & accessories','الهواتف والملحقات','Téléphones et accessoires'), image:null },
  { key:'audio', enabled:true, sortOrder:2, name:localized('Electronics','الإلكترونيات','Électronique'), image:null },
  { key:'gaming', enabled:true, sortOrder:3, name:localized('Gaming','الألعاب','Jeux vidéo'), image:null },
  { key:'home', enabled:true, sortOrder:4, name:localized('Home','المنزل','Maison'), image:null },
  { key:'bags', enabled:true, sortOrder:5, name:localized('Bags & travel','الحقائب والسفر','Sacs et voyage'), image:null },
  { key:'beauty', enabled:true, sortOrder:6, name:localized('Beauty','الجمال والعناية','Beauté'), image:null },
  { key:'tools', enabled:true, sortOrder:7, name:localized('Tools','الأدوات','Outils'), image:null },
  { key:'clothing', enabled:true, sortOrder:8, name:localized('Clothing','الملابس','Vêtements'), image:null },
], tiles: [
  { id:'coupons', enabled:true, sortOrder:1, title:localized('Exclusive coupons','كوبونات حصرية','Coupons exclusifs'), subtitle:localized('Find coupons on selected products.','اكتشف كوبونات المنتجات المختارة.','Découvrez les coupons des produits sélectionnés.'), image:'/assets/cashly-promo-coupons.webp', ctaText:localized('Explore deals','استكشف العروض','Découvrir les offres'), ctaPath:'/app/deals' },
  { id:'cashback', enabled:true, sortOrder:2, title:localized('Get cashback','استرجع جزءًا من مشترياتك','Recevez du cashback'), subtitle:localized('Shop through Cashly for cashback on eligible orders.','تسوق عبر Cashly لتحصل على كاش باك للطلبات المؤهلة.','Achetez avec Cashly pour obtenir du cashback sur les commandes éligibles.'), image:'/assets/cashly-promo-cashback.webp', ctaText:localized('How it works','كيف يعمل','Comment ça marche'), ctaPath:'/how-it-works' },
  { id:'shop', enabled:true, sortOrder:3, title:localized('Shop through Cashly','تسوّق عبر Cashly','Achetez avec Cashly'), subtitle:localized('Discover selected AliExpress deals.','اكتشف عروض AliExpress المختارة.','Découvrez les offres AliExpress sélectionnées.'), image:'/assets/cashly-promo-shopping.webp', ctaText:localized('Start shopping','ابدأ التسوق','Commencer mes achats'), ctaPath:'/app/deals' },
] })
const blankCampaign = (): PromotionCampaignInput => ({ id: null, expectedVersion: null, campaignName: '11.11', priority: 100,
  enabled: true, published: false, startsAt: null, endsAt: null, content: blankContent() })
const blankProduct = (): PromotionProduct => ({ id: crypto.randomUUID().slice(0, 8), enabled: true, published: false, demo: false, sortOrder: 0,
  image: null, title: localized(), description: localized(), oldPriceUsd: null, newPriceUsd: '0.00', aliExpressProductUrl: '',
  startsAt: null, endsAt: null, categoryKeys: [], badge: null, featured: true, visibleInDeals: true,
  benefitLabel: null, ctaText: null, merchantTag: null, coupons: [] })
const blankCoupon = (): PromotionCoupon => ({ code: '', label: '', minimumSpendUsd: null, expiresAt: null, enabled: true, sortOrder: 0 })
const blankCategory = (): PromotionCategory => ({ key: '', enabled: true, sortOrder: 0, name: localized(), image: null })
const blankTile = (): PromotionTile => ({ id: crypto.randomUUID().slice(0, 8), enabled: true, sortOrder: 0,
  title: localized(), subtitle: localized(), image: null, ctaText: localized(), ctaPath: '/app/shop' })
const nullable = (value: string) => value.trim() || null
const nullableLocalized = (value: LocalizedPromoText) => Object.values(value).every(part => !part.trim()) ? null : value
const dateInput = (value: string | null) => value ? value.slice(0, 16) : ''
const dateValue = (value: string) => value ? `${value}:00.000Z` : null
function status(campaign: StoredCampaign, at: number) {
  if (!campaign.enabled) return 'Disabled'
  if (!campaign.published) return 'Draft'
  if (campaign.startsAt && Date.parse(campaign.startsAt) > at) return 'Scheduled'
  if (campaign.endsAt && Date.parse(campaign.endsAt) <= at) return 'Expired'
  return 'Live'
}
function LocalizedFields({ value, onChange, label }: { value: LocalizedPromoText; onChange(value: LocalizedPromoText): void; label: string }) {
  return <div className="promo-admin-locales"><strong>{label}</strong>{(['en','ar','fr'] as const).map(locale=><label key={locale}>{locale.toUpperCase()}<input lang={locale} dir={locale==='ar'?'rtl':'ltr'} value={value[locale]} onChange={event=>onChange({...value,[locale]:event.target.value})}/></label>)}</div>
}
function EditProduct({ product, change, remove }: { product: PromotionProduct; change(value: PromotionProduct): void; remove(): void }) {
  const set = <K extends keyof PromotionProduct>(key: K, value: PromotionProduct[K]) => change({ ...product, [key]: value })
  return <details className="promo-admin-item"><summary>{product.title.en || 'New product'} <small>{product.published?'Published':'Draft'}</small></summary><div className="promo-admin-fields">
    <LocalizedFields label="Title" value={product.title} onChange={value=>set('title',value)}/><LocalizedFields label="Short description" value={product.description} onChange={value=>set('description',value)}/>
    <label>Normal AliExpress product URL (real products only)<input type="url" value={product.aliExpressProductUrl??''} disabled={product.demo===true} onChange={event=>set('aliExpressProductUrl',event.target.value)}/></label>
    <PromoImageField label="Product image" kind="product" value={product.image} onChange={value=>set('image',value)}/>
    <label>Old price USD (optional)<input inputMode="decimal" value={product.oldPriceUsd??''} onChange={event=>set('oldPriceUsd',nullable(event.target.value))}/></label>
    <label>New price USD<input required inputMode="decimal" value={product.newPriceUsd} onChange={event=>set('newPriceUsd',event.target.value)}/></label>
    <label>Badge (optional; discount percent is calculated from USD prices)<input value={product.badge??''} onChange={event=>set('badge',nullable(event.target.value))}/></label>
    <label>Merchant / promo tag (optional)<input value={product.merchantTag??''} onChange={event=>set('merchantTag',nullable(event.target.value))}/></label>
    <LocalizedFields label="Benefit label (optional; no invented cashback rate)" value={product.benefitLabel??localized()} onChange={value=>set('benefitLabel',nullableLocalized(value))}/>
    <LocalizedFields label="Product CTA (optional)" value={product.ctaText??localized()} onChange={value=>set('ctaText',nullableLocalized(value))}/>
    <label>Category keys, comma-separated<input value={product.categoryKeys.join(', ')} onChange={event=>set('categoryKeys',event.target.value.split(',').map(v=>v.trim()).filter(Boolean))}/></label>
    <label>Sort order<input type="number" min="0" max="1000" value={product.sortOrder} onChange={event=>set('sortOrder',Number(event.target.value))}/></label>
    <label>Start UTC<input type="datetime-local" value={dateInput(product.startsAt)} onChange={event=>set('startsAt',dateValue(event.target.value))}/></label>
    <label>End UTC<input type="datetime-local" value={dateInput(product.endsAt)} onChange={event=>set('endsAt',dateValue(event.target.value))}/></label>
    <label><input type="checkbox" checked={product.enabled} onChange={event=>set('enabled',event.target.checked)}/> Enabled</label>
    <label><input type="checkbox" checked={product.demo===true} onChange={event=>change({...product,demo:event.target.checked,published:false,aliExpressProductUrl:event.target.checked?null:''})}/> Demo only (never public or shoppable)</label>
    <label><input type="checkbox" checked={product.published} disabled={product.demo===true} onChange={event=>set('published',event.target.checked)}/> Published</label>
    <label><input type="checkbox" checked={product.featured!==false} onChange={event=>set('featured',event.target.checked)}/> Show in Home carousel</label>
    <label><input type="checkbox" checked={product.visibleInDeals!==false} onChange={event=>set('visibleInDeals',event.target.checked)}/> Show on all deals page</label>
    <fieldset><legend>Coupons (maximum 3)</legend>{product.coupons.map((coupon,index)=><div className="promo-admin-coupon" key={index}>
      <label>Code<input value={coupon.code} onChange={event=>set('coupons',product.coupons.map((item,i)=>i===index?{...item,code:event.target.value}:item))}/></label>
      <label>Label<input value={coupon.label} onChange={event=>set('coupons',product.coupons.map((item,i)=>i===index?{...item,label:event.target.value}:item))}/></label>
      <label>Minimum spend USD<input inputMode="decimal" value={coupon.minimumSpendUsd??''} onChange={event=>set('coupons',product.coupons.map((item,i)=>i===index?{...item,minimumSpendUsd:nullable(event.target.value)}:item))}/></label>
      <label>Expiry UTC<input type="datetime-local" value={dateInput(coupon.expiresAt)} onChange={event=>set('coupons',product.coupons.map((item,i)=>i===index?{...item,expiresAt:dateValue(event.target.value)}:item))}/></label>
      <label>Order<input type="number" min="0" max="1000" value={coupon.sortOrder} onChange={event=>set('coupons',product.coupons.map((item,i)=>i===index?{...item,sortOrder:Number(event.target.value)}:item))}/></label>
      <label><input type="checkbox" checked={coupon.enabled} onChange={event=>set('coupons',product.coupons.map((item,i)=>i===index?{...item,enabled:event.target.checked}:item))}/> Enabled</label>
      <button type="button" onClick={()=>set('coupons',product.coupons.filter((_,i)=>i!==index))}>Remove coupon</button>
    </div>)}{product.coupons.length<3&&<button type="button" onClick={()=>set('coupons',[...product.coupons,blankCoupon()])}>Add coupon</button>}</fieldset>
    <button type="button" className="promo-admin-remove" onClick={remove}>Remove product</button>
  </div></details>
}
export function HomePromotionsPage() {
  const [campaigns,setCampaigns]=useState<StoredCampaign[]>([])
  const [draft,setDraft]=useState<PromotionCampaignInput>(blankCampaign)
  const [loading,setLoading]=useState(true),[busy,setBusy]=useState(false),[dirty,setDirty]=useState(false),[publishIntent,setPublishIntent]=useState<boolean|null>(null),[message,setMessage]=useState('')
  const refresh=async()=>{setLoading(true);try{const result=await adminGet<{campaigns:StoredCampaign[]}>('/api/admin/home-promotions');setCampaigns(result.campaigns)}catch{setMessage('Promotions are temporarily unavailable.')}finally{setLoading(false)}}
  useEffect(()=>{void refresh()},[])
  useEffect(()=>{setDirty(false);setPublishIntent(null)},[draft.id])
  const set = <K extends keyof PromotionCampaignInput>(key: K, value: PromotionCampaignInput[K]) => { setDirty(true);setDraft(current=>({...current,[key]:value})) }
  const setContent = <K extends keyof PromotionContent>(key: K, value: PromotionContent[K]) => { setDirty(true);setDraft(current=>({...current,content:{...current.content,[key]:value}})) }
  const save=async(event:React.FormEvent)=>{event.preventDefault();setBusy(true);setMessage('');try{
    const csrf=await adminGet<{csrfToken:string}>('/api/admin/csrf')
    const saved=await adminPost<{id:number;version:number}>('/api/admin/actions/home-promotions',draft,csrf.csrfToken)
    setDraft(current=>({...current,id:saved.id,expectedVersion:saved.version}))
    setDirty(false);setMessage('Campaign saved.');await refresh()
  }catch(error){setMessage(error instanceof Error?error.message:'Unable to save campaign.')}finally{setBusy(false)}}
  const preview=async()=>{
    if (!draft.id) return
    if (dirty) { setMessage('Save changes before previewing.');return }
    setBusy(true);setMessage('')
    try {
      const csrf=await adminGet<{csrfToken:string}>('/api/admin/csrf')
      const grant=await adminPost<{token:string}>(`/api/admin/actions/home-promotions/${draft.id}/preview`,{},csrf.csrfToken)
      const form=document.createElement('form')
      form.method='POST'
      form.action=`${['localhost','127.0.0.1'].includes(location.hostname)?'http://localhost:8787':'https://cash-ly.com'}/api/customer/promotions-preview`
      const token=document.createElement('input');token.type='hidden';token.name='token';token.value=grant.token
      form.appendChild(token);document.body.appendChild(form);form.submit()
    } catch(error) { setMessage(error instanceof Error?error.message:'Unable to start preview.');setBusy(false) }
  }
  const publish=async()=>{
    if (!draft.id || dirty || publishIntent===null) return
    setBusy(true);setMessage('')
    try {
      const csrf=await adminGet<{csrfToken:string}>('/api/admin/csrf')
      const result=await adminPost<{id:number;version:number;published:boolean}>(`/api/admin/actions/home-promotions/${draft.id}/publication`,{published:publishIntent},csrf.csrfToken)
      setDraft(current=>({...current,published:result.published,expectedVersion:result.version}))
      setDirty(false);setPublishIntent(null)
      setMessage(result.published?'Campaign published. Demo products remain excluded from customers.':'Campaign unpublished. Customers will see the safe fallback; campaign content was retained.')
      await refresh()
    } catch(error) { setMessage(error instanceof Error?error.message:'Unable to change campaign publication.');setPublishIntent(null) }
    finally { setBusy(false) }
  }
  const hero=draft.content.hero
  return <div className="promo-admin"><header><h1>Homepage Promotions</h1><p>Curate the signed-in customer Home. Drafts and unpublished products are never shown to customers. Upload PNG, JPEG or WebP images, or choose an existing /assets/ image.</p></header>
    {message&&<p role="status">{message}</p>}
    <section aria-labelledby="promo-campaign-list"><h2 id="promo-campaign-list">Campaigns</h2>{loading?<p>Loading campaigns…</p>:<div className="promo-admin-list">{campaigns.map(campaign=><button key={campaign.id} type="button" onClick={()=>{setDraft({...campaign,expectedVersion:campaign.version});setMessage('')}}><strong>{campaign.campaignName}</strong><span className="promo-admin-status">{status(campaign,Date.now())}</span><small>Priority {campaign.priority}</small></button>)}</div>}
      <button type="button" onClick={()=>{setDraft(blankCampaign());setMessage('')}}>Create campaign</button></section>
    <form onSubmit={event=>void save(event)}><datalist id="promo-assets">{['/assets/cashly-1111-hero.webp','/assets/cashly-promo-coupons.webp','/assets/cashly-promo-cashback.webp','/assets/cashly-promo-shopping.webp','/assets/cashly-mascot-medium.webp','/assets/cashly-mark.svg'].map(path=><option key={path} value={path}/>)}</datalist><section><h2>{draft.id?'Edit campaign':'New campaign'}</h2><div className="promo-admin-fields">
      <label>Internal campaign name<input required maxLength={120} value={draft.campaignName} onChange={event=>set('campaignName',event.target.value)}/></label>
      <label>Priority<input type="number" min="0" max="1000" value={draft.priority} onChange={event=>set('priority',Number(event.target.value))}/></label>
      <label>Start UTC<input type="datetime-local" value={dateInput(draft.startsAt)} onChange={event=>set('startsAt',dateValue(event.target.value))}/></label>
      <label>End UTC<input type="datetime-local" value={dateInput(draft.endsAt)} onChange={event=>set('endsAt',dateValue(event.target.value))}/></label>
      <label><input type="checkbox" checked={draft.enabled} onChange={event=>set('enabled',event.target.checked)}/> Enabled</label>
      <div className={`promo-campaign-current-status promo-status-${status({...draft,id:draft.id??0,version:draft.expectedVersion??1,updatedAt:''},Date.now()).toLowerCase()}`} role="status">Status: {status({...draft,id:draft.id??0,version:draft.expectedVersion??1,updatedAt:''},Date.now())}</div>
    </div></section>
    <section><h2>Hero</h2><LocalizedFields label="Title" value={hero.title} onChange={value=>setContent('hero',{...hero,title:value})}/><LocalizedFields label="Subtitle" value={hero.subtitle} onChange={value=>setContent('hero',{...hero,subtitle:value})}/><LocalizedFields label="Eyebrow" value={hero.eyebrow} onChange={value=>setContent('hero',{...hero,eyebrow:value})}/><LocalizedFields label="CTA text" value={hero.ctaText} onChange={value=>setContent('hero',{...hero,ctaText:value})}/><LocalizedFields label="Coupon count label (optional; count is always derived)" value={hero.couponSummaryLabel??localized()} onChange={value=>setContent('hero',{...hero,couponSummaryLabel:nullableLocalized(value)})}/><div className="promo-admin-fields">
      <label>CTA destination<select value={hero.ctaPath} onChange={event=>setContent('hero',{...hero,ctaPath:event.target.value})}>{['/app','/app/deals','/app/shop','/app/orders','/app/balance','/app/cashback','/app/withdrawals','/how-it-works'].map(path=><option key={path}>{path}</option>)}</select></label>
      <PromoImageField label="Hero background" kind="hero" value={hero.backgroundImage} onChange={value=>setContent('hero',{...hero,backgroundImage:value})}/>
      <PromoImageField label="Hero foreground" kind="hero" value={hero.foregroundImage} onChange={value=>setContent('hero',{...hero,foregroundImage:value})}/>
      <label>Autoplay interval (seconds)<input type="number" min="3" max="30" value={hero.autoplayIntervalSeconds} onChange={event=>setContent('hero',{...hero,autoplayIntervalSeconds:Number(event.target.value)})}/></label>
      <label><input type="checkbox" checked={hero.couponSummary} onChange={event=>setContent('hero',{...hero,couponSummary:event.target.checked})}/> Show real active coupon count</label>
      <label><input type="checkbox" checked={hero.artworkOnly===true} onChange={event=>setContent('hero',{...hero,artworkOnly:event.target.checked})}/> Banner image already contains headline and CTA artwork</label>
      <label><input type="checkbox" checked={hero.autoplay} onChange={event=>setContent('hero',{...hero,autoplay:event.target.checked})}/> Carousel autoplay</label>
    </div></section>
    <section><h2>Featured products</h2>{draft.content.products.map((product,index)=><EditProduct key={product.id} product={product} change={value=>setContent('products',draft.content.products.map((item,i)=>i===index?value:item))} remove={()=>setContent('products',draft.content.products.filter((_,i)=>i!==index))}/>)}<button type="button" disabled={draft.content.products.length>=30} onClick={()=>setContent('products',[...draft.content.products,blankProduct()])}>Add product</button>
      <button type="button" disabled={draft.content.products.length!==0} onClick={()=>{setContent('products',promotionDemoProducts(draft.content.categories));setMessage('12 demo products added to this editor. Save to persist; they remain unpublished and cannot create shopping links. Replace sample artwork as needed.')}}>Add 12 unpublished demo products</button></section>
    <section><h2>Categories</h2>{draft.content.categories.map((category,index)=><details className="promo-admin-item" key={index}><summary>{category.name.en||'New category'}</summary><div className="promo-admin-fields"><label>Key<input value={category.key} onChange={event=>setContent('categories',draft.content.categories.map((item,i)=>i===index?{...item,key:event.target.value}:item))}/></label><PromoImageField label="Category image" kind="category" value={category.image} onChange={value=>setContent('categories',draft.content.categories.map((item,i)=>i===index?{...item,image:value}:item))}/><label>Order<input type="number" min="0" max="1000" value={category.sortOrder} onChange={event=>setContent('categories',draft.content.categories.map((item,i)=>i===index?{...item,sortOrder:Number(event.target.value)}:item))}/></label><label><input type="checkbox" checked={category.enabled} onChange={event=>setContent('categories',draft.content.categories.map((item,i)=>i===index?{...item,enabled:event.target.checked}:item))}/> Enabled</label><LocalizedFields label="Name" value={category.name} onChange={value=>setContent('categories',draft.content.categories.map((item,i)=>i===index?{...item,name:value}:item))}/><button type="button" onClick={()=>setContent('categories',draft.content.categories.filter((_,i)=>i!==index))}>Remove category</button></div></details>)}<button type="button" disabled={draft.content.categories.length>=20} onClick={()=>setContent('categories',[...draft.content.categories,blankCategory()])}>Add category</button></section>
    <section><h2>Lower promotional tiles</h2>{draft.content.tiles.map((tile,index)=><details className="promo-admin-item" key={tile.id}><summary>{tile.title.en||'New tile'}</summary><div className="promo-admin-fields"><LocalizedFields label="Title" value={tile.title} onChange={value=>setContent('tiles',draft.content.tiles.map((item,i)=>i===index?{...item,title:value}:item))}/><LocalizedFields label="Subtitle" value={tile.subtitle} onChange={value=>setContent('tiles',draft.content.tiles.map((item,i)=>i===index?{...item,subtitle:value}:item))}/><LocalizedFields label="CTA text" value={tile.ctaText} onChange={value=>setContent('tiles',draft.content.tiles.map((item,i)=>i===index?{...item,ctaText:value}:item))}/><label>Destination<select value={tile.ctaPath} onChange={event=>setContent('tiles',draft.content.tiles.map((item,i)=>i===index?{...item,ctaPath:event.target.value}:item))}>{['/app','/app/deals','/app/shop','/app/orders','/app/balance','/app/cashback','/app/withdrawals','/how-it-works'].map(path=><option key={path}>{path}</option>)}</select></label><PromoImageField label="Tile image" kind="tile" value={tile.image} onChange={value=>setContent('tiles',draft.content.tiles.map((item,i)=>i===index?{...item,image:value}:item))}/><label>Order<input type="number" min="0" max="1000" value={tile.sortOrder} onChange={event=>setContent('tiles',draft.content.tiles.map((item,i)=>i===index?{...item,sortOrder:Number(event.target.value)}:item))}/></label><label><input type="checkbox" checked={tile.enabled} onChange={event=>setContent('tiles',draft.content.tiles.map((item,i)=>i===index?{...item,enabled:event.target.checked}:item))}/> Enabled</label><button type="button" onClick={()=>setContent('tiles',draft.content.tiles.filter((_,i)=>i!==index))}>Remove tile</button></div></details>)}<button type="button" disabled={draft.content.tiles.length>=6} onClick={()=>setContent('tiles',[...draft.content.tiles,blankTile()])}>Add tile</button></section>
    <section aria-label="Campaign preview"><h2>Preview · English</h2><div className="promo-admin-preview">
      {hero.backgroundImage&&firstPartyPromoImage(hero.backgroundImage)&&<img src={imagePreview(hero.backgroundImage)} alt="Campaign banner" width="320"/>}
      {!hero.artworkOnly&&<div><small>{hero.eyebrow.en}</small><h3>{hero.title.en||'Hero title'}</h3><p>{hero.subtitle.en}</p><span>{hero.ctaText.en}</span></div>}
      {hero.foregroundImage&&firstPartyPromoImage(hero.foregroundImage)&&<img src={imagePreview(hero.foregroundImage)} alt="" width="110" height="110"/>}
      </div><p>{draft.content.products.filter(product=>product.enabled&&product.published).length} published products · {draft.content.categories.filter(category=>category.enabled).length} visible categories · {draft.content.tiles.filter(tile=>tile.enabled).length} visible tiles</p></section>
    <button type="submit" disabled={busy}>{busy?'Saving…':'Save campaign'}</button>{draft.id&&<button type="button" disabled={busy} onClick={()=>void preview()}>Preview customer Home (Owner only)</button>}</form>
    <div className="promo-campaign-actions"><button type="button" disabled={!draft.id||busy||dirty} onClick={()=>void preview()}>Preview customer Home</button>{draft.id&&<button type="button" className={draft.published?'promo-unpublish-button':'promo-publish-button'} disabled={busy||dirty} onClick={()=>setPublishIntent(!draft.published)}>{draft.published?'Unpublish':'Publish'}</button>}{dirty&&<span role="status">Save changes before previewing or changing publication.</span>}</div>
    {publishIntent!==null&&<div className="promo-confirm-backdrop"><section className="promo-confirm-dialog" role="alertdialog" aria-modal="true" aria-labelledby="promo-confirm-title" aria-describedby="promo-confirm-description"><h2 id="promo-confirm-title">{publishIntent?'Publish this campaign?':'Unpublish this campaign?'}</h2><p id="promo-confirm-description">{publishIntent?'Customers can see this campaign when its schedule is active. Demo products are always excluded.':'Customers will fall back to the safe Home experience. Campaign content and media remain stored.'}</p><dl><div><dt>Campaign</dt><dd>{draft.campaignName}</dd></div><div><dt>Active dates (UTC)</dt><dd>{draft.startsAt??'No start'} – {draft.endsAt??'No end'}</dd></div><div><dt>Real published products</dt><dd>{draft.content.products.filter(product=>product.enabled&&product.published&&!product.demo).length}</dd></div><div><dt>Enabled categories</dt><dd>{draft.content.categories.filter(item=>item.enabled).length}</dd></div><div><dt>Enabled lower tiles</dt><dd>{draft.content.tiles.filter(item=>item.enabled).length}</dd></div><div><dt>Demo products excluded</dt><dd>{draft.content.products.filter(product=>product.enabled&&product.demo).length}</dd></div><div><dt>Hero banner</dt><dd>{draft.content.hero.backgroundImage?'Configured':'Not configured'}</dd></div></dl><div><button type="button" disabled={busy} onClick={()=>setPublishIntent(null)}>Cancel</button><button type="button" disabled={busy} onClick={()=>void publish()}>{busy?'Working...':publishIntent?'Confirm Publish':'Confirm Unpublish'}</button></div></section></div>}
  </div>
}
