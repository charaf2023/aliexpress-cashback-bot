import type { FeatureControlSnapshot } from './store'

export function nextFeatureControlAlarmAt(snapshot: FeatureControlSnapshot | null, now = Date.now()): number | null {
  const expiries = snapshot ? Object.values(snapshot.controls)
    .filter((control) => !control.enabled && control.disabledUntil !== null)
    .map((control) => Date.parse(control.disabledUntil!))
    .filter(Number.isFinite) : []
  return expiries.length === 0 ? null : Math.max(now + 1, Math.min(...expiries))
}
