import { useEffect, useState } from 'react'
import { adminGet, adminPost } from './api'
import { PromoImageField, imagePreview } from './PromoImageField'
import { promotionDemoProducts } from './promotion-demo-products'
import { firstPartyPromoImage, parsePromotionContent } from '../../src/promotions/model'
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
const blankCategory = (): PromotionCategory => ({ key: crypto.randomUUID().slice(0, 8), enabled: true, sortOrder: 0, name: localized(), image: null })
const blankTile = (): PromotionTile => ({ id: crypto.randomUUID().slice(0, 8), enabled: true, sortOrder: 0,
  title: localized(), subtitle: localized(), image: null, ctaText: localized(), ctaPath: '/app/shop' })
const nullable = (value: string) => value.trim() || null
const nullableLocalized = (value: LocalizedPromoText) => Object.values(value).every(part => !part.trim()) ? null : value
const dateInput = (value: string | null) => value ? value.slice(0, 16) : ''
const dateValue = (value: string) => value ? `${value}:00.000Z` : null
const isProductReady = (product: PromotionProduct) => product.enabled && product.published
function LocalizedFields({ value, onChange, label }: { value: LocalizedPromoText; onChange(value: LocalizedPromoText): void; label: string }) {
  return <div className="promo-admin-locales"><strong>{label}</strong>{(['en','ar','fr'] as const).map(locale=><label key={locale}>{locale.toUpperCase()}<input lang={locale} dir={locale==='ar'?'rtl':'ltr'} value={value[locale]} onChange={event=>onChange({...value,[locale]:event.target.value})}/></label>)}</div>
}
function EditProduct({ product, change, remove, open, onOpen, number, selected, onSelect, onPublish }: { product: PromotionProduct; change(value: PromotionProduct): void; remove(): void; open: boolean; onOpen(open: boolean): void; number: number; selected: boolean; onSelect(): void; onPublish(): void }) {
  const set = <K extends keyof PromotionProduct>(key: K, value: PromotionProduct[K]) => change({ ...product, [key]: value })
  return <details className={`promo-admin-item promo-admin-editing${open?' is-open':''}`} open={open} onToggle={event=>onOpen(event.currentTarget.open)}><summary><input aria-label={`Select product ${product.title.en||number}`} type="checkbox" checked={selected} onClick={event=>event.stopPropagation()} onChange={onSelect}/><b className="promo-item-number">{number}</b>{product.image&&<img className="promo-item-thumb" src={imagePreview(product.image)} alt=""/>}<strong>{product.title.en || 'New product'}</strong><small className={`promo-admin-status ${product.published?'promo-status-live':'promo-status-draft'}`}>{product.published?'PUBLISHED':'DRAFT'}</small><small className="promo-admin-status">{product.demo?'DEMO':'REAL'}</small><small>{product.categoryKeys.join(', ')||'No category'}</small><button type="button" disabled={product.demo===true} onClick={event=>{event.preventDefault();event.stopPropagation();onPublish()}}>{product.published?'Unpublish':'Publish'}</button></summary><div className="promo-admin-fields">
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
    <label><input type="checkbox" checked={product.demo===true} onChange={event=>change({...product,demo:event.target.checked,published:false,aliExpressProductUrl:event.target.checked?null:''})}/> Demo only (never public or shoppable)</label>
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
  const [selected,setSelected]=useState<{products:string[];categories:string[];tiles:string[]}>({products:[],categories:[],tiles:[]})
  const [expanded,setExpanded]=useState<{products:string[];categories:string[];tiles:string[]}>({products:[],categories:[],tiles:[]})
  const [activeContext,setActiveContext]=useState('Campaign details')
  const [productSearch,setProductSearch]=useState(''),[productFilter,setProductFilter]=useState('all'),[categoryFilter,setCategoryFilter]=useState('all')
  const refresh=async()=>{setLoading(true);try{const result=await adminGet<{campaigns:StoredCampaign[]}>('/api/admin/home-promotions');setCampaigns(result.campaigns)}catch{setMessage('Promotions are temporarily unavailable.')}finally{setLoading(false)}}
  useEffect(()=>{void refresh()},[])
  useEffect(()=>{setDirty(false);setPublishIntent(null);setSelected({products:[],categories:[],tiles:[]});setExpanded({products:[],categories:[],tiles:[]})},[draft.id])
  useEffect(()=>{if(!dirty)return;const warn=(event:BeforeUnloadEvent)=>{event.preventDefault();event.returnValue=''};window.addEventListener('beforeunload',warn);return()=>window.removeEventListener('beforeunload',warn)},[dirty])
  useEffect(()=>{const update=()=>{const visible=[...document.querySelectorAll<HTMLElement>('.promo-admin form > section')].filter(element=>element.getBoundingClientRect().top<190).at(-1);const heading=visible?.querySelector('h2')?.textContent?.trim();if(heading)setActiveContext(heading)};window.addEventListener('scroll',update,{passive:true});update();return()=>window.removeEventListener('scroll',update)},[draft.id])
  const set = <K extends keyof PromotionCampaignInput>(key: K, value: PromotionCampaignInput[K]) => { setDirty(true);setDraft(current=>({...current,[key]:value})) }
  const setContent = <K extends keyof PromotionContent>(key: K, value: PromotionContent[K]) => { setDirty(true);setDraft(current=>({...current,content:{...current.content,[key]:value}})) }
  const save=async(event:React.FormEvent)=>{event.preventDefault();setBusy(true);setMessage('');try{
    const csrf=await adminGet<{csrfToken:string}>('/api/admin/csrf')
    const saved=await adminPost<{id:number;version:number}>('/api/admin/actions/home-promotions',draft,csrf.csrfToken)
    setDraft(current=>({...current,id:saved.id,expectedVersion:saved.version}))
    setDirty(false);setMessage('Campaign saved.');await refresh()
  }catch(error){setMessage(error instanceof Error?error.message:'Unable to save campaign.')}finally{setBusy(false)}}
  const persistContent=async(content:PromotionContent,successMessage='Content state saved.')=>{
    if(!draft.id){setContent('products',content.products);setContent('categories',content.categories);setContent('tiles',content.tiles);return}
    if(dirty){setMessage('Save your other edits before changing publication or deleting items.');return}
    setBusy(true);setMessage('')
    try{
      const csrf=await adminGet<{csrfToken:string}>('/api/admin/csrf')
      const saved=await adminPost<{id:number;version:number}>('/api/admin/actions/home-promotions',{...draft,content},csrf.csrfToken)
      setDraft(current=>({...current,content,expectedVersion:saved.version}));setDirty(false);setMessage(successMessage);await refresh()
    }catch(error){setMessage(error instanceof Error?error.message:'Unable to save content state.')}
    finally{setBusy(false)}
  }
  const preview=async(campaignId=draft.id)=>{
    if (!campaignId) return
    if (dirty) { setMessage('Save changes before previewing.');return }
    setBusy(true);setMessage('')
    try {
      const csrf=await adminGet<{csrfToken:string}>('/api/admin/csrf')
      const grant=await adminPost<{token:string}>(`/api/admin/actions/home-promotions/${campaignId}/preview`,{},csrf.csrfToken)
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
      setDraft(current=>({...current,published:result.published,enabled:result.published||current.enabled,expectedVersion:result.version}))
      setDirty(false);setPublishIntent(null)
      setMessage(result.published?'Campaign published. Demo products remain excluded from customers.':'Campaign unpublished. Customers will see the safe fallback; campaign content was retained.')
      await refresh()
    } catch(error) { setMessage(error instanceof Error?error.message:'Unable to change campaign publication.');setPublishIntent(null) }
    finally { setBusy(false) }
  }
  const sectionItems=(section:'products'|'categories'|'tiles')=>draft.content[section]
  const toggleSelected=(section:'products'|'categories'|'tiles',id:string)=>setSelected(value=>({...value,[section]:value[section].includes(id)?value[section].filter(item=>item!==id):[...value[section],id]}))
  const setExpandedItems=(section:'products'|'categories'|'tiles',ids:string[])=>setExpanded(value=>({...value,[section]:ids}))
  const updateItems=(section:'products'|'categories'|'tiles',action:'publish'|'unpublish'|'delete',ids:string[])=>{
    if(!ids.length)return
    if(action==='delete'&&!window.confirm(`Delete ${ids.length} ${section==='products'?'products':section==='categories'?'categories':'promotional tiles'}?\n\nThis cannot be undone.`))return
    const keep=(entry:{id?:string;key?:string})=>!ids.includes(section==='categories'?entry.key??'':entry.id??'')
    const values=draft.content[section]
    if(draft.id&&dirty){setMessage('Save your other edits before changing publication or deleting items.');return}
    let skippedInvalid=0
    const next=action==='delete'?values.filter(keep):values.map(item=>{
      const id=section==='categories'?(item as PromotionCategory).key:(item as PromotionProduct|PromotionTile).id
      if(!ids.includes(id))return item
      if(section==='products'){
        const product=item as PromotionProduct
        if(action==='unpublish')return {...product,published:false}
        const candidate={...product,enabled:true,published:true}
        if(product.demo||!parsePromotionContent({...draft.content,products:[candidate]})){skippedInvalid++;return product}
        return candidate
      }
      return {...item,enabled:action==='publish'}
    })
    const content={...draft.content,[section]:next} as PromotionContent
    const message=skippedInvalid?`Valid items updated. ${skippedInvalid} invalid or DEMO product(s) stayed Draft.`:'Content state saved.'
    if(draft.id)void persistContent(content,message);else setContent(section,next as PromotionContent[typeof section])
    setSelected(value=>({...value,[section]:value[section].filter(id=>!ids.includes(id))}))
  }
  const itemToolbar=(section:'products'|'categories'|'tiles',label:string,add:()=>void)=>{
    const ids=sectionItems(section).map(item=>section==='categories'?(item as PromotionCategory).key:(item as PromotionProduct|PromotionTile).id)
    const picked=selected[section].filter(id=>ids.includes(id))
    return <div className="promo-bulk-toolbar" aria-label={`${label} actions`}>
      <button type="button" disabled={sectionItems(section).length>=(section==='products'?30:section==='categories'?20:6)} onClick={add}>Add {section==='products'?'product':section==='categories'?'category':'tile'}</button>
      <button type="button" disabled={!ids.length||busy||dirty} onClick={()=>updateItems(section,'publish',ids)}>Publish all</button>
      <button type="button" disabled={!ids.length||busy||dirty} onClick={()=>updateItems(section,'unpublish',ids)}>Unpublish all</button>
      <button type="button" className="promo-admin-remove" disabled={!ids.length||busy||dirty} onClick={()=>updateItems(section,'delete',ids)}>Delete all</button>
      <button type="button" disabled={!ids.length} onClick={()=>setExpandedItems(section,ids)}>Expand all</button>
      <button type="button" disabled={!ids.length} onClick={()=>setExpandedItems(section,[])}>Collapse all</button>
      <button type="button" disabled={!ids.length} onClick={()=>setSelected(value=>({...value,[section]:ids}))}>Select all</button>
      <button type="button" disabled={!picked.length} onClick={()=>setSelected(value=>({...value,[section]:[]}))}>Clear selection</button>
      <button type="button" disabled={!picked.length||busy||dirty} onClick={()=>updateItems(section,'publish',picked)}>Publish selected ({picked.length})</button>
      <button type="button" disabled={!picked.length||busy||dirty} onClick={()=>updateItems(section,'unpublish',picked)}>Unpublish selected</button>
      <button type="button" className="promo-admin-remove" disabled={!picked.length||busy||dirty} onClick={()=>updateItems(section,'delete',picked)}>Delete selected</button>
    </div>
  }
  const changeItemPublication=(section:'products'|'categories'|'tiles',id:string)=>{
    const product=section==='products'?draft.content.products.find(item=>item.id===id):undefined
    const published=section==='products'?Boolean(product&&isProductReady(product)):section==='categories'?draft.content.categories.find(item=>item.key===id)?.enabled===true:draft.content.tiles.find(item=>item.id===id)?.enabled===true
    updateItems(section,published?'unpublish':'publish',[id])
  }
  const publishReadyContent=()=>{
    if(draft.id&&dirty){setMessage('Save your other edits before publishing ready content.');return}
    const products=draft.content.products.map(product=>{
      const candidate={...product,enabled:true,published:true}
      return !product.demo&&product.aliExpressProductUrl&&parsePromotionContent({...draft.content,products:[candidate]})?candidate:{...product,published:false}
    })
    const content={...draft.content,products,categories:draft.content.categories.map(item=>({...item,enabled:true})),tiles:draft.content.tiles.map(item=>({...item,enabled:true}))}
    if(draft.id)void persistContent(content);else{setContent('products',products);setContent('categories',content.categories);setContent('tiles',content.tiles)}
    setMessage('Valid non-demo products and all categories/tiles are marked Published. Draft products and DEMO items remain private.')
  }
  const unpublishAllContent=()=>{
    if(draft.id&&dirty){setMessage('Save your other edits before unpublishing content.');return}
    const content={...draft.content,products:draft.content.products.map(item=>({...item,published:false})),categories:draft.content.categories.map(item=>({...item,enabled:false})),tiles:draft.content.tiles.map(item=>({...item,enabled:false}))}
    if(draft.id)void persistContent(content);else{setContent('products',content.products);setContent('categories',content.categories);setContent('tiles',content.tiles)}
    setMessage('All child content is marked Draft. The campaign publication state is unchanged.')
  }
  const hero=draft.content.hero
  return <div className="promo-admin"><div className="promo-sticky-context" role="status"><span><b>{draft.campaignName||'New campaign'}</b> · {draft.published?'LIVE':'DRAFT'} · {activeContext}{selected.products.length+selected.categories.length+selected.tiles.length?` · ${selected.products.length+selected.categories.length+selected.tiles.length} selected`:''}</span><span>{dirty?'Unsaved changes':'All changes saved'}</span><button type="button" disabled={!dirty||busy} onClick={event=>{const form=event.currentTarget.closest('.promo-admin')?.querySelector('form');if(form)void save({preventDefault:()=>{}} as React.FormEvent)}}>Save changes</button></div><header><h1>Homepage Promotions</h1><p>Curate the signed-in customer Home. Draft items stay private until Published and their campaign is LIVE. DEMO products are always private.</p></header>
    {message&&<p role="status">{message}</p>}
    <section aria-labelledby="promo-campaign-list"><h2 id="promo-campaign-list">Campaigns</h2>{loading?<p>Loading campaigns…</p>:<div className="promo-admin-list">{campaigns.map(campaign=><article className="promo-campaign-card" key={campaign.id}><button className="promo-campaign-select" type="button" onClick={()=>{if(dirty&&!window.confirm('Discard unsaved changes and switch campaigns?'))return;setDraft({...campaign,expectedVersion:campaign.version});setMessage('')}}><strong>{campaign.campaignName}</strong><span className={`promo-admin-status ${campaign.published?'promo-status-live':'promo-status-draft'}`}>{campaign.published?'LIVE':'DRAFT'}</span><small>Priority {campaign.priority}</small></button><button type="button" disabled={busy||dirty} onClick={()=>void preview(campaign.id)}>Preview</button></article>)}</div>}
      <button type="button" onClick={()=>{if(dirty&&!window.confirm('Discard unsaved changes and create a campaign?'))return;setDraft(blankCampaign());setMessage('')}}>Create campaign</button></section>
    <form onSubmit={event=>void save(event)}><datalist id="promo-assets">{['/assets/cashly-1111-hero.webp','/assets/cashly-promo-coupons.webp','/assets/cashly-promo-cashback.webp','/assets/cashly-promo-shopping.webp','/assets/cashly-mascot-medium.webp','/assets/cashly-mark.svg'].map(path=><option key={path} value={path}/>)}</datalist><section><h2>{draft.id?'Edit campaign':'New campaign'}</h2><div className="promo-admin-fields">
      <label>Internal campaign name<input required maxLength={120} value={draft.campaignName} onChange={event=>set('campaignName',event.target.value)}/></label>
      <label>Priority<input type="number" min="0" max="1000" value={draft.priority} onChange={event=>set('priority',Number(event.target.value))}/></label>
      <label>Start UTC<input type="datetime-local" value={dateInput(draft.startsAt)} onChange={event=>set('startsAt',dateValue(event.target.value))}/></label>
      <label>End UTC<input type="datetime-local" value={dateInput(draft.endsAt)} onChange={event=>set('endsAt',dateValue(event.target.value))}/></label>
      <div className={`promo-campaign-current-status ${draft.published?'promo-status-live':'promo-status-draft'}`} role="status">Status: {draft.published?'LIVE':'DRAFT'}</div>
    </div></section>
    <section><h2>Hero</h2><LocalizedFields label="Title" value={hero.title} onChange={value=>setContent('hero',{...hero,title:value})}/><LocalizedFields label="Subtitle" value={hero.subtitle} onChange={value=>setContent('hero',{...hero,subtitle:value})}/><LocalizedFields label="Eyebrow" value={hero.eyebrow} onChange={value=>setContent('hero',{...hero,eyebrow:value})}/><LocalizedFields label="CTA text" value={hero.ctaText} onChange={value=>setContent('hero',{...hero,ctaText:value})}/><LocalizedFields label="Coupon count label (optional; count is always derived)" value={hero.couponSummaryLabel??localized()} onChange={value=>setContent('hero',{...hero,couponSummaryLabel:nullableLocalized(value)})}/><div className="promo-admin-fields">
      <label>CTA destination<select value={hero.ctaPath} onChange={event=>setContent('hero',{...hero,ctaPath:event.target.value})}>{['/app','/app/deals','/app/shop','/app/orders','/app/balance','/app/cashback','/app/withdrawals','/how-it-works'].map(path=><option key={path}>{path}</option>)}</select></label>
      <PromoImageField label="Hero background" kind="hero" value={hero.backgroundImage} onChange={value=>setContent('hero',{...hero,backgroundImage:value})}/>
      <PromoImageField label="Hero foreground" kind="hero" value={hero.foregroundImage} onChange={value=>setContent('hero',{...hero,foregroundImage:value})}/>
      <label>Autoplay interval (seconds)<input type="number" min="3" max="30" value={hero.autoplayIntervalSeconds} onChange={event=>setContent('hero',{...hero,autoplayIntervalSeconds:Number(event.target.value)})}/></label>
      <label><input type="checkbox" checked={hero.couponSummary} onChange={event=>setContent('hero',{...hero,couponSummary:event.target.checked})}/> Show real active coupon count</label>
      <label><input type="checkbox" checked={hero.artworkOnly===true} onChange={event=>setContent('hero',{...hero,artworkOnly:event.target.checked})}/> Banner image already contains headline and CTA artwork</label>
      <div className="promo-bulk-toolbar" aria-label="Campaign content actions"><button type="button" onClick={publishReadyContent}>Publish all ready content</button><button type="button" onClick={unpublishAllContent}>Unpublish all content</button></div>
      <label><input type="checkbox" checked={hero.autoplay} onChange={event=>setContent('hero',{...hero,autoplay:event.target.checked})}/> Carousel autoplay</label>
    </div></section>
    <section onFocusCapture={()=>setActiveContext('Products')}><h2>Featured products</h2>{itemToolbar('products','Products',()=>setContent('products',[...draft.content.products,blankProduct()]))}<div className="promo-product-filters"><label>Search products<input value={productSearch} onChange={event=>setProductSearch(event.target.value)}/></label><label>State<select value={productFilter} onChange={event=>setProductFilter(event.target.value)}><option value="all">All</option><option value="draft">Draft</option><option value="published">Published</option><option value="demo">Demo</option><option value="real">Real</option></select></label><label>Category<select value={categoryFilter} onChange={event=>setCategoryFilter(event.target.value)}><option value="all">All categories</option>{draft.content.categories.map(category=><option key={category.key} value={category.key}>{category.name.en||category.key}</option>)}</select></label></div>{draft.content.products.map((product,index)=>({product:{...product,published:isProductReady(product)},index})).filter(({product})=>product.title.en.toLowerCase().includes(productSearch.toLowerCase())&&(productFilter==='all'||productFilter==='draft'&&!product.published||productFilter==='published'&&product.published||productFilter==='demo'&&product.demo===true||productFilter==='real'&&product.demo!==true)&&(categoryFilter==='all'||product.categoryKeys.includes(categoryFilter))).map(({product,index})=><EditProduct key={product.id} product={product} number={index+1} open={expanded.products.includes(product.id)} onOpen={open=>{setExpandedItems('products',open?[...expanded.products,product.id]:expanded.products.filter(id=>id!==product.id));if(open)setActiveContext(`Editing: Product ${index+1} · ${product.title.en||'Untitled'}`)}} selected={selected.products.includes(product.id)} onSelect={()=>toggleSelected('products',product.id)} onPublish={()=>changeItemPublication('products',product.id)} change={value=>setContent('products',draft.content.products.map((item,i)=>i===index?value:item))} remove={()=>setContent('products',draft.content.products.filter((_,i)=>i!==index))}/>)}
      <button type="button" disabled={draft.content.products.length!==0} onClick={()=>{setContent('products',promotionDemoProducts(draft.content.categories));setMessage('12 demo products added to this editor. Save to persist; they remain unpublished and cannot create shopping links. Replace sample artwork as needed.')}}>Add 12 unpublished demo products</button></section>
    <section onFocusCapture={()=>setActiveContext('Categories')}><h2>Categories</h2>{itemToolbar('categories','Categories',()=>setContent('categories',[...draft.content.categories,blankCategory()]))}{draft.content.categories.map((category,index)=><details className={`promo-admin-item promo-admin-editing${expanded.categories.includes(category.key)?' is-open':''}`} key={category.key||index} open={expanded.categories.includes(category.key)} onToggle={event=>{const isOpen=event.currentTarget.open;setExpandedItems('categories',isOpen?[...expanded.categories,category.key]:expanded.categories.filter(id=>id!==category.key));if(isOpen)setActiveContext(`Editing: Category ${index+1} · ${category.name.en||'Untitled'}`)}}><summary><input aria-label={`Select category ${category.name.en||index+1}`} type="checkbox" checked={selected.categories.includes(category.key)} onClick={event=>event.stopPropagation()} onChange={()=>toggleSelected('categories',category.key)}/><b className="promo-item-number">{index+1}</b>{category.image&&<img className="promo-item-thumb" src={imagePreview(category.image)} alt=""/>}<strong>{category.name.en||'New category'}</strong><small className={`promo-admin-status ${category.enabled?'promo-status-live':'promo-status-draft'}`}>{category.enabled?'PUBLISHED':'DRAFT'}</small><small>Order {category.sortOrder}</small><button type="button" onClick={event=>{event.preventDefault();event.stopPropagation();changeItemPublication('categories',category.key)}}>{category.enabled?'Unpublish':'Publish'}</button></summary><div className="promo-admin-fields"><label>Key<input value={category.key} onChange={event=>setContent('categories',draft.content.categories.map((item,i)=>i===index?{...item,key:event.target.value}:item))}/></label><PromoImageField label="Category image" kind="category" value={category.image} onChange={value=>setContent('categories',draft.content.categories.map((item,i)=>i===index?{...item,image:value}:item))}/><label>Order<input type="number" min="0" max="1000" value={category.sortOrder} onChange={event=>setContent('categories',draft.content.categories.map((item,i)=>i===index?{...item,sortOrder:Number(event.target.value)}:item))}/></label><LocalizedFields label="Name" value={category.name} onChange={value=>setContent('categories',draft.content.categories.map((item,i)=>i===index?{...item,name:value}:item))}/><button type="button" onClick={()=>updateItems('categories','delete',[category.key])}>Delete category</button></div></details>)}</section>
    <section onFocusCapture={()=>setActiveContext('Lower promotional tiles')}><h2>Lower promotional tiles</h2>{itemToolbar('tiles','Tiles',()=>setContent('tiles',[...draft.content.tiles,blankTile()]))}{draft.content.tiles.map((tile,index)=><details className={`promo-admin-item promo-admin-editing${expanded.tiles.includes(tile.id)?' is-open':''}`} key={tile.id} open={expanded.tiles.includes(tile.id)} onToggle={event=>{const isOpen=event.currentTarget.open;setExpandedItems('tiles',isOpen?[...expanded.tiles,tile.id]:expanded.tiles.filter(id=>id!==tile.id));if(isOpen)setActiveContext(`Editing: Tile ${index+1} · ${tile.title.en||'Untitled'}`)}}><summary><input aria-label={`Select tile ${tile.title.en||index+1}`} type="checkbox" checked={selected.tiles.includes(tile.id)} onClick={event=>event.stopPropagation()} onChange={()=>toggleSelected('tiles',tile.id)}/><b className="promo-item-number">{index+1}</b>{tile.image&&<img className="promo-item-thumb" src={imagePreview(tile.image)} alt=""/>}<strong>{tile.title.en||'New tile'}</strong><small className={`promo-admin-status ${tile.enabled?'promo-status-live':'promo-status-draft'}`}>{tile.enabled?'PUBLISHED':'DRAFT'}</small><small>{tile.ctaPath}</small><button type="button" onClick={event=>{event.preventDefault();event.stopPropagation();changeItemPublication('tiles',tile.id)}}>{tile.enabled?'Unpublish':'Publish'}</button></summary><div className="promo-admin-fields"><LocalizedFields label="Title" value={tile.title} onChange={value=>setContent('tiles',draft.content.tiles.map((item,i)=>i===index?{...item,title:value}:item))}/><LocalizedFields label="Subtitle" value={tile.subtitle} onChange={value=>setContent('tiles',draft.content.tiles.map((item,i)=>i===index?{...item,subtitle:value}:item))}/><LocalizedFields label="CTA text" value={tile.ctaText} onChange={value=>setContent('tiles',draft.content.tiles.map((item,i)=>i===index?{...item,ctaText:value}:item))}/><label>Destination<select value={tile.ctaPath} onChange={event=>setContent('tiles',draft.content.tiles.map((item,i)=>i===index?{...item,ctaPath:event.target.value}:item))}>{['/app','/app/deals','/app/shop','/app/orders','/app/balance','/app/cashback','/app/withdrawals','/how-it-works'].map(path=><option key={path}>{path}</option>)}</select></label><PromoImageField label="Tile image" kind="tile" value={tile.image} onChange={value=>setContent('tiles',draft.content.tiles.map((item,i)=>i===index?{...item,image:value}:item))}/><label>Order<input type="number" min="0" max="1000" value={tile.sortOrder} onChange={event=>setContent('tiles',draft.content.tiles.map((item,i)=>i===index?{...item,sortOrder:Number(event.target.value)}:item))}/></label><button type="button" onClick={()=>updateItems('tiles','delete',[tile.id])}>Delete tile</button></div></details>)}</section>
    <section aria-label="Campaign preview"><h2>Preview · English</h2><div className="promo-admin-preview">
      {hero.backgroundImage&&firstPartyPromoImage(hero.backgroundImage)&&<img src={imagePreview(hero.backgroundImage)} alt="Campaign banner" width="320"/>}
      {!hero.artworkOnly&&<div><small>{hero.eyebrow.en}</small><h3>{hero.title.en||'Hero title'}</h3><p>{hero.subtitle.en}</p><span>{hero.ctaText.en}</span></div>}
      {hero.foregroundImage&&firstPartyPromoImage(hero.foregroundImage)&&<img src={imagePreview(hero.foregroundImage)} alt="" width="110" height="110"/>}
      </div><p>{draft.content.products.filter(product=>product.enabled&&product.published).length} published products · {draft.content.categories.filter(category=>category.enabled).length} visible categories · {draft.content.tiles.filter(tile=>tile.enabled).length} visible tiles</p></section>
    <button type="submit" disabled={busy}>{busy?'Saving…':dirty?'Save changes':'Save campaign'}</button></form>
    <div className="promo-campaign-actions"><button type="button" disabled={!draft.id||busy||dirty} onClick={()=>void preview()}>Preview</button>{draft.id&&<button type="button" className={draft.published?'promo-unpublish-button':'promo-publish-button'} disabled={busy||dirty} onClick={()=>setPublishIntent(!draft.published)}>{draft.published?'Unpublish campaign':'Publish campaign'}</button>}{dirty&&<span role="status">Unsaved changes · Save before Preview or campaign publication.</span>}</div>
    {publishIntent!==null&&<div className="promo-confirm-backdrop"><section className="promo-confirm-dialog" role="alertdialog" aria-modal="true" aria-labelledby="promo-confirm-title" aria-describedby="promo-confirm-description"><h2 id="promo-confirm-title">{publishIntent?'Publish this campaign?':'Unpublish this campaign?'}</h2><p id="promo-confirm-description">{publishIntent?`This will make ${draft.campaignName} the only LIVE campaign and move any current LIVE campaign to DRAFT. Published/Ready child items become visible when their schedules allow; DEMO products remain Owner Preview only.`:'Customers will fall back to the safe Home experience. Campaign content and each child Published/Draft state remain stored.'}</p><dl><div><dt>Campaign</dt><dd>{draft.campaignName}</dd></div><div><dt>Active dates (UTC)</dt><dd>{draft.startsAt??'No start'} – {draft.endsAt??'No end'}</dd></div><div><dt>Published products</dt><dd>{draft.content.products.filter(product=>product.enabled&&product.published&&!product.demo).length}</dd></div><div><dt>Published categories</dt><dd>{draft.content.categories.filter(item=>item.enabled).length}</dd></div><div><dt>Published promotional tiles</dt><dd>{draft.content.tiles.filter(item=>item.enabled).length}</dd></div><div><dt>DEMO products excluded</dt><dd>{draft.content.products.filter(product=>product.demo).length}</dd></div><div><dt>Hero banner</dt><dd>{draft.content.hero.backgroundImage?'Configured':'Not configured'}</dd></div></dl><div><button type="button" disabled={busy} onClick={()=>setPublishIntent(null)}>Cancel</button><button type="button" disabled={busy} onClick={()=>void publish()}>{busy?'Working...':publishIntent?'Publish':'Unpublish'}</button></div></section></div>}
  </div>
}
