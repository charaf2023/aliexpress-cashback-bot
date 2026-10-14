import{readFileSync}from'node:fs'
import{describe,expect,it}from'vitest'
describe('Phase 23 Admin UI',()=>{
 const source=readFileSync('admin/app/ChannelFunnelPanel.tsx','utf8'),analytics=readFileSync('admin/app/AnalyticsPage.tsx','utf8'),css=readFileSync('admin/app/styles.css','utf8')
 it('shows disabled coverage as unavailable rather than zero',()=>{expect(source).toContain('Acquisition collection disabled');expect(source).toContain("?'Unavailable'");expect(source).toContain('No zero or inferred auth-provider results')})
  it('keeps cohort and event-date semantics distinct',()=>{expect(source).toContain('Signup cohort');expect(source).toContain('Event activity');expect(source).toContain('not a funnel')})
 it('supports first and conversion-time attribution without inferring identities',()=>{expect(source).toContain('First touch');expect(source).toContain('Latest meaningful at conversion');expect(source).not.toContain('Google login');expect(source).not.toContain('Telegram identity')})
 it('extends the existing Analytics page and updates stale marketing coverage copy',()=>{expect(analytics).toContain("'Acquisition & Funnel'");expect(analytics).toContain('<ChannelFunnelPanel');expect(analytics).toContain('Phase 22 attribution infrastructure exists')})
 it('has responsive accessible layouts',()=>{expect(source).toContain('role="status"');expect(css).toContain('.customer-funnel');expect(css).toContain('@media(max-width:560px)')})
})
