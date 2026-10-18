import { useRef, useState } from 'react'
import { adminGet } from './api'
import { firstPartyPromoImage } from '../../src/promotions/model'
import type { PromoMediaKind } from '../../src/promotions/media'

export function imagePreview(path: string): string {
  return path.startsWith('https://') ? path : path.startsWith('/media/promotions/')
    ? path.replace('/media/promotions/', '/api/admin/promotion-media/')
    : `https://cash-ly.com${path}`
}

export function PromoImageField({ label, kind, value, onChange }: {
  label: string
  kind: PromoMediaKind
  value: string | null
  onChange(value: string | null): void
}) {
  const input = useRef<HTMLInputElement>(null)
  const [busy, setBusy] = useState(false)
  const [message, setMessage] = useState('')
  const valid = value && firstPartyPromoImage(value) === value
  const upload = async (file: File | undefined) => {
    if (!file) return
    setBusy(true)
    setMessage('Uploading…')
    try {
      const { csrfToken } = await adminGet<{ csrfToken: string }>('/api/admin/csrf')
      const response = await fetch('/api/admin/actions/promotion-media', {
        method: 'POST', credentials: 'same-origin', body: file,
        headers: { 'Content-Type': file.type, 'X-Promo-Media-Kind': kind, 'X-CSRF-Token': csrfToken },
      })
      if (!response.ok) throw new Error(response.status === 413 ? 'Image is too large.' : 'Upload failed. Check the file type and try again.')
      const result = await response.json() as { path: string }
      if (firstPartyPromoImage(result.path) !== result.path) throw new Error('Upload returned an invalid asset path.')
      onChange(result.path)
      setMessage('Image uploaded. Save the campaign to use it.')
    } catch (error) {
      setMessage(error instanceof Error ? error.message : 'Upload failed.')
    } finally {
      setBusy(false)
      if (input.current) input.current.value = ''
    }
  }
  return <div className="promo-admin-image-field">
    <label>{label}<input list="promo-assets" value={value ?? ''} placeholder="/assets/image.webp or uploaded media" onChange={event => onChange(event.target.value.trim() || null)}/></label>
    {valid && <img src={imagePreview(value)} alt={`${label} preview`} loading="lazy" width="180" height="110"/>}
    <div className="promo-admin-image-actions">
      <input ref={input} hidden aria-label={`Choose ${label.toLowerCase()} image`} type="file" accept="image/jpeg,image/png,image/webp" disabled={busy} onChange={event => void upload(event.target.files?.[0])}/>
      <button type="button" disabled={busy} onClick={() => input.current?.click()}>{busy ? 'Uploading image...' : value ? 'Replace image' : 'Upload image'}</button>
      {value && <button type="button" onClick={() => { onChange(null); setMessage('Image removed from this draft. Save to apply.')}}>Remove image</button>}
    </div>
    {message && <span role="status">{message}</span>}
  </div>
}
