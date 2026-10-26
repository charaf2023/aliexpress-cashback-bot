import { useEffect, useState } from 'react'
import { Link } from 'react-router-dom'
import { adminGet } from './api'

type TelegramMetrics = { linkedCustomers: number; activeLinkedCustomers: number; closedLinkedCustomers: number }

export function TelegramUserMetrics() {
  const [metrics, setMetrics] = useState<TelegramMetrics | null>(null)
  useEffect(() => {
    let active = true
    adminGet<TelegramMetrics>('/api/admin/users/telegram-metrics')
      .then(value => { if (active) setMetrics(value) })
      .catch(() => { if (active) setMetrics(null) })
    return () => { active = false }
  }, [])
  if (!metrics) return null
  return <section className="status-panel block" aria-label="Telegram users">
    <h2>Telegram users</h2>
    <p>{metrics.linkedCustomers} linked customers · {metrics.activeLinkedCustomers} active · {metrics.closedLinkedCustomers} blocked</p>
    <Link to="/users">View customers</Link>
  </section>
}
