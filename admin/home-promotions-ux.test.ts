import { readFileSync } from 'node:fs'
import { describe, expect, it } from 'vitest'

const page = readFileSync('admin/app/HomePromotionsPage.tsx', 'utf8')

describe('Homepage Promotions Owner workflow', () => {
  it('keeps campaign state to DRAFT/LIVE and exposes direct Preview and explicit publish actions', () => {
    expect(page).toContain("campaign.published?'LIVE':'DRAFT'")
    expect(page).toContain('>Preview</button>')
    expect(page).toContain('Publish campaign')
    expect(page).toContain('Unpublish campaign')
    expect(page).toContain('only LIVE campaign')
    expect(page).toContain('Discard unsaved changes')
    expect(page).toContain("window.addEventListener('beforeunload',warn)")
  })

  it('provides section-wide and selected publish/unpublish/delete plus expansion controls', () => {
    for (const label of ['Publish all','Unpublish all','Delete all','Expand all','Collapse all','Select all','Clear selection','Publish selected','Unpublish selected','Delete selected']) {
      expect(page).toContain(label)
    }
    expect(page).toContain('This cannot be undone.')
    expect(page).toContain('Expand all')
    expect(page).toContain('Collapse all')
    expect(page).toContain('Editing: Product')
    expect(page).toContain('Editing: Category')
    expect(page).toContain('Editing: Tile')
  })

  it('uses only Draft/Published product states and supports product filtering', () => {
    expect(page).not.toMatch(/demo/i)
    expect(page).toContain("productFilter==='published'")
    expect(page).toContain('Search products')
    expect(page).toContain('Publish all ready content')
    expect(page).toContain('Unpublish all content')
  })

  it('persists product state through the same campaign save path and refreshes authoritative state', () => {
    expect(page).toContain('setPromotionProductsPublished(values as PromotionProduct[],ids,action===\'publish\')')
    expect(page).toContain("adminPost<{id:number;version:number}>('/api/admin/actions/home-promotions'")
    expect(page).toContain('await refresh(true)')
    expect(page).toContain('await refresh(true,saved.id)')
    expect(page).toContain("disabled={busy} onClick={event=>{event.preventDefault();event.stopPropagation();onPublish()}}")
  })

  it('discovers provider Featured Promotions before fetching and keeps product import explicit', () => {
    expect(page).toContain("/api/admin/actions/home-promotions/featured-promo/discover")
    expect(page).toContain('Refresh promotions')
    expect(page).toContain('No active Featured Promotions were returned by AliExpress.')
    expect(page).toContain('Featured promotion')
    expect(page).toContain('promoName===promoFetch.promotionName')
    expect(page).toContain('Select a Featured Promotion first.')
    expect(page).toContain('productCount===0')
    expect(page).toContain('Import selected')
    expect(page).toContain('Import all')
    expect(page).toContain('Nothing has been imported yet')
  })
})
