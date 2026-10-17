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

  it('keeps DEMO products out of ready-public states and supports product filtering', () => {
    expect(page).toContain('product.demo===true')
    expect(page).toContain('!product.demo&&product.aliExpressProductUrl')
    expect(page).toContain('Search products')
    expect(page).toContain('<option value="demo">Demo</option>')
    expect(page).toContain('<option value="real">Real</option>')
    expect(page).toContain('Publish all ready content')
    expect(page).toContain('Unpublish all content')
  })
})
