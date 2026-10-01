import { renderToStaticMarkup } from 'react-dom/server'
import { describe, expect, it } from 'vitest'
import { PageSetting } from './BusinessSettingsPanel'

const setting = {
  versionId: 7,
  code: 'customer_share_bps',
  value: '30',
  rawValue: 3000,
  effectiveFrom: '2026-09-01T00:00:00.000Z',
  effectiveTo: null,
  changedBy: 'finance',
  reason: 'Current launch policy',
}

describe('business settings role-aware UI', () => {
  it('shows the exact percentage/basis-point value and change control to finance', () => {
    const html = renderToStaticMarkup(<PageSetting
      title="Customer cashback share"
      description="Future settlements only."
      setting={setting}
      editable
      displayValue={(value) => `${value}%`}
      endpoint="customer-share"
      onSaved={() => {}}
    />)
    expect(html).toContain('30%')
    expect(html).toContain('3000 bps')
    expect(html).toContain('Change')
  })

  it('keeps the same safe current value read-only for non-finance staff', () => {
    const html = renderToStaticMarkup(<PageSetting
      title="Customer cashback share"
      description="Future settlements only."
      setting={setting}
      editable={false}
      displayValue={(value) => `${value}%`}
      endpoint="customer-share"
      onSaved={() => {}}
    />)
    expect(html).toContain('30%')
    expect(html).toContain('3000 bps')
    expect(html).not.toContain('>Change<')
  })
})
