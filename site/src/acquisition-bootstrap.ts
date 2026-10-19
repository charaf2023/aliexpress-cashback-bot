const acquisitionKeys = ['utm_source', 'utm_medium', 'utm_campaign', 'utm_content', 'utm_term'] as const

export async function captureAcquisitionEntry(navigationReferrer?: string): Promise<void> {
  // The root document is captured by the Worker before the static response.
  if (location.pathname === '/') return
  const parameters = new URLSearchParams(location.search)
  let referrer = ''
  try {
    const source = navigationReferrer ?? document.referrer
    if (source) referrer = new URL(source).origin
  } catch {
    // An invalid referrer is omitted rather than forwarded or persisted.
  }
  const body: Record<string, string> = {
    landingPath: location.pathname,
    referrer,
  }
  for (const key of acquisitionKeys) {
    const value = parameters.get(key)
    if (value !== null) body[key.slice(4)] = value
  }
  try {
    await fetch('/api/acquisition/capture', {
      method: 'POST', credentials: 'same-origin', keepalive: true,
      headers: { 'content-type': 'application/json' }, body: JSON.stringify(body),
    })
  } catch {
    // Acquisition is informational and must never interrupt the customer experience.
  }
}
