import { sql } from 'drizzle-orm'
import { createOpaqueToken, sha256Base64Url } from '../auth/crypto'
import { createDatabase, type DatabaseEnv } from '../db/client'
import type { NormalizedAcquisitionTouch } from './normalization'

export interface AcquisitionEnv extends DatabaseEnv {
  ACQUISITION_TRACKING_ENABLED?: string
}

export type WebCaptureResult = { resultCode: 'captured' | 'rotate_required'; visitorId: string }

export interface AcquisitionStore {
  captureWeb(tokenHash: string, userId: number | null, touch: NormalizedAcquisitionTouch): Promise<WebCaptureResult>
  bindWeb(tokenHash: string, userId: number): Promise<'bound' | 'not_found' | 'rotate_required'>
  captureTelegram(telegramUserId: string, userId: number | null, touch: NormalizedAcquisitionTouch): Promise<void>
  linkPendingTelegram(telegramUserId: string, pendingIdentityId: string): Promise<void>
  bindPendingTelegram(userId: number, telegramUserId: string, pendingIdentityId?: string | null): Promise<void>
  bindPendingTelegramByIdentity(userId: number, pendingIdentityId: string): Promise<void>
  recordShoppingOffer(userId: number, entryChannel: 'web' | 'telegram', offerCount: number): Promise<void>
}

export function acquisitionTrackingEnabled(env: AcquisitionEnv): boolean {
  return env.ACQUISITION_TRACKING_ENABLED === 'true'
}

export function createAcquisitionStore(env: DatabaseEnv): AcquisitionStore {
  const db = createDatabase(env)
  return {
    async captureWeb(tokenHash, userId, touch) {
      const result = await db.execute<Record<string, unknown>>(sql`
        select * from cashly_runtime_api.capture_web_acquisition(
          ${tokenHash},${userId},${touch.source},${touch.medium},${touch.campaign},${touch.content},
          ${touch.term},${touch.landingPath},${touch.referrerHostname}
        )
      `)
      const row = result.rows[0]
      if (!row || (row.result_code !== 'captured' && row.result_code !== 'rotate_required')) {
        throw new Error('Acquisition capture failed.')
      }
      return { resultCode: row.result_code, visitorId: String(row.visitor_record_id) }
    },
    async bindWeb(tokenHash, userId) {
      const result = await db.execute<Record<string, unknown>>(sql`
        select * from cashly_runtime_api.bind_web_acquisition(${tokenHash},${userId})
      `)
      const code = result.rows[0]?.result_code
      if (code !== 'bound' && code !== 'not_found' && code !== 'rotate_required') {
        throw new Error('Acquisition binding failed.')
      }
      return code
    },
    async captureTelegram(telegramUserId, userId, touch) {
      await db.execute(sql`select * from cashly_runtime_api.capture_telegram_acquisition(
        ${telegramUserId},${userId},${touch.source},${touch.medium},${touch.campaign}
      )`)
    },
    async linkPendingTelegram(telegramUserId, pendingIdentityId) {
      await db.execute(sql`select cashly_runtime_api.link_pending_telegram_acquisition(
        ${telegramUserId},${pendingIdentityId}::bigint
      )`)
    },
    async bindPendingTelegram(userId, telegramUserId, pendingIdentityId = null) {
      await db.execute(sql`select * from cashly_runtime_api.bind_pending_telegram_acquisition(
        ${userId},${telegramUserId},${pendingIdentityId}::bigint
      )`)
    },
    async bindPendingTelegramByIdentity(userId, pendingIdentityId) {
      await db.execute(sql`select * from cashly_runtime_api.bind_pending_telegram_acquisition_by_identity(
        ${userId},${pendingIdentityId}::bigint
      )`)
    },
    async recordShoppingOffer(userId, entryChannel, offerCount) {
      await db.execute(sql`select cashly_runtime_api.record_shopping_offer_generated(
        ${userId},${entryChannel},${offerCount}
      )`)
    },
  }
}

export type AcquisitionDependencies = {
  store: AcquisitionStore
  randomToken(): string
  hashToken(token: string): Promise<string>
}

export function acquisitionDependencies(
  env: DatabaseEnv,
  overrides?: Partial<AcquisitionDependencies>,
): AcquisitionDependencies {
  return {
    store: overrides?.store ?? createAcquisitionStore(env),
    randomToken: overrides?.randomToken ?? createOpaqueToken,
    hashToken: overrides?.hashToken ?? sha256Base64Url,
  }
}

export async function recordShoppingOfferGenerated(
  userId: number,
  entryChannel: 'web' | 'telegram',
  offerCount: number,
  env: AcquisitionEnv,
  store: AcquisitionStore = createAcquisitionStore(env),
): Promise<void> {
  if (!acquisitionTrackingEnabled(env)) return
  if (!Number.isSafeInteger(userId) || userId < 1 || !Number.isSafeInteger(offerCount)
    || offerCount < 1 || offerCount > 20) throw new Error('Invalid shopping activity.')
  await store.recordShoppingOffer(userId, entryChannel, offerCount)
}

export async function captureTelegramAcquisition(
  telegramUserId: string,
  userId: number | null,
  touch: NormalizedAcquisitionTouch,
  env: AcquisitionEnv,
  store: AcquisitionStore = createAcquisitionStore(env),
): Promise<void> {
  if (!acquisitionTrackingEnabled(env)) return
  await store.captureTelegram(telegramUserId, userId, touch)
}

export async function bindPendingTelegramAcquisition(
  userId: number,
  telegramUserId: string,
  env: AcquisitionEnv,
  pendingIdentityId?: string | null,
  store: AcquisitionStore = createAcquisitionStore(env),
): Promise<void> {
  if (!acquisitionTrackingEnabled(env)) return
  await store.bindPendingTelegram(userId, telegramUserId, pendingIdentityId)
}

export async function linkPendingTelegramAcquisition(
  telegramUserId: string,
  pendingIdentityId: string,
  env: AcquisitionEnv,
  store: AcquisitionStore = createAcquisitionStore(env),
): Promise<void> {
  if (!acquisitionTrackingEnabled(env)) return
  await store.linkPendingTelegram(telegramUserId, pendingIdentityId)
}

export async function bindPendingTelegramAcquisitionByIdentity(
  userId: number,
  pendingIdentityId: string,
  env: AcquisitionEnv,
  store: AcquisitionStore = createAcquisitionStore(env),
): Promise<void> {
  if (!acquisitionTrackingEnabled(env)) return
  await store.bindPendingTelegramByIdentity(userId, pendingIdentityId)
}
