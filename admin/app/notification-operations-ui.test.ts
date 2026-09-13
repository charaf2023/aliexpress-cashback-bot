import { readFileSync } from 'node:fs'
import { fileURLToPath } from 'node:url'
import { describe, expect, it } from 'vitest'

describe('notification operations UI', () => {
  const source = readFileSync(fileURLToPath(new URL('./AdminApp.tsx', import.meta.url)), 'utf8')

  it('shows operational metrics and accurate delivery-attempt terminology', () => {
    for (const label of ['Pending','Sending','Sent','Failed','Retryable failed','Manual retry used','Stale locks','Sent in last 24h','Delivery attempts']) {
      expect(source).toContain(label)
    }
  })

  it('preserves only safe filters in URL state', () => {
    for (const filter of ['status','retry','manualRetry','failureCategory','stale','from','to']) {
      expect(source).toContain(`'${filter}'`)
    }
    expect(source).toContain('Search notification ID')
    expect(source).not.toContain('Search payload')
    expect(source).not.toContain('Search destination')
  })

  it('links list rows to the authoritative notification detail page', () => {
    expect(source).toContain("to={'/notifications/'+row.id}")
    expect(source).toContain('state={{from:location.pathname+location.search}}')
  })
})
