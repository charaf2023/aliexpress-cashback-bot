import { readFileSync } from 'node:fs'
import { describe, expect, it } from 'vitest'

const source = readFileSync('admin/app/SupportPage.tsx', 'utf8')
const styles = readFileSync('admin/app/styles.css', 'utf8')

describe('Admin unified Support live UX', () => {
  it('offers bounded workflow inbox filters and no assignment model', () => {
    for (const label of ['Open / All active', 'Waiting for admin', 'Waiting for customer', 'Closed']) {
      expect(source).toContain(label)
    }
    expect(source).toContain('&limit=25')
    expect(source).toContain('Page {page} of {data.totalPages}')
    expect(source).not.toContain('Assign ticket')
  })

  it('polls only while the Support UI is mounted and visible', () => {
    expect(source).toContain("document.visibilityState==='hidden'")
    expect(source).toContain('setInterval(()=>safeLoad(false),3000)')
    expect(source).toContain('clearInterval(timer)')
    expect(source).toContain("removeEventListener('visibilitychange',visible)")
  })

  it('recovers by canonical sequence, suppresses duplicates, and rejects stale responses', () => {
    expect(source).toContain('?after=${initial?0:last.current}')
    expect(source).toContain('existing.sequence===item.sequence')
    expect(source).toContain('.sort((a,b)=>a.sequence-b.sequence)')
    expect(source).toContain('if(serial<appliedSerial.current)return')
  })

  it('keeps source labels internal and protects reading position', () => {
    for (const label of ['Customer · Website', 'Customer · Telegram', 'Admin · Admin', 'Admin · Telegram']) {
      expect(source).toContain(label)
    }
    expect(source).toContain('scrollHeight-el.scrollTop-el.clientHeight<80')
    expect(source).toContain('New messages')
  })

  it('uses native dark Admin surfaces and distinct semantic message treatments', () => {
    expect(styles).toMatch(/\.support-inbox-card[^}]*background:linear-gradient\([^}]*var\(--admin-card\)/s)
    expect(styles).toMatch(/\.support-conversation-panel[^}]*background:var\(--admin-card\)/s)
    expect(styles).toMatch(/\.support-message\{[^}]*background:#12233a/s)
    expect(styles).toMatch(/\.support-message\.staff[^}]*background:/s)
    expect(styles).toMatch(/\.support-reply-form textarea[^}]*background:var\(--admin-raised\)/s)
    expect(styles.lastIndexOf('.support-inbox-card{')).toBeGreaterThan(styles.indexOf('background:#fff'))
  })

  it('keeps workflow badges readable and mobile conversations bounded', () => {
    expect(styles).toContain('.state-waiting_staff')
    expect(styles).toContain('.state-waiting_customer')
    expect(styles).toContain('.state-closed')
    expect(styles).toMatch(/@media\(max-width:720px\)[\s\S]*\.support-message\{max-width:92%/)
    expect(styles).toMatch(/\.support-message[^}]*overflow-wrap:\s*anywhere/s)
  })
})
