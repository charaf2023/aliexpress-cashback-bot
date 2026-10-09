import {
  handleTelegramUpdate,
  type TelegramHandlerEnv,
} from './handler'
import type { TelegramUpdate } from './types'
import { parseJsonObject, payloadTooLargeResponse, readBoundedBody } from '../http/bounded-body'

const TELEGRAM_WEBHOOK_SECRET_HEADER =
  'X-Telegram-Bot-Api-Secret-Token'
export const TELEGRAM_WEBHOOK_BODY_BYTE_CAP = 256 * 1024

export interface TelegramWebhookEnv extends TelegramHandlerEnv {
  TELEGRAM_WEBHOOK_SECRET?: string
}

async function secretsMatch(
  suppliedSecret: string,
  expectedSecret: string,
): Promise<boolean> {
  const encoder = new TextEncoder()
  const [suppliedDigest, expectedDigest] = await Promise.all([
    crypto.subtle.digest('SHA-256', encoder.encode(suppliedSecret)),
    crypto.subtle.digest('SHA-256', encoder.encode(expectedSecret)),
  ])
  const suppliedBytes = new Uint8Array(suppliedDigest)
  const expectedBytes = new Uint8Array(expectedDigest)
  let difference = 0

  for (let index = 0; index < expectedBytes.length; index += 1) {
    difference |= suppliedBytes[index] ^ expectedBytes[index]
  }

  return difference === 0
}

function isTelegramUpdate(value: unknown): value is TelegramUpdate {
  return (
    typeof value === 'object' &&
    value !== null &&
    'update_id' in value &&
    typeof value.update_id === 'number' &&
    Number.isSafeInteger(value.update_id)
  )
}

export async function handleTelegramWebhook(
  request: Request,
  env: TelegramWebhookEnv,
): Promise<Response> {
  const expectedSecret = env.TELEGRAM_WEBHOOK_SECRET

  if (typeof expectedSecret !== 'string' || expectedSecret.length === 0) {
    return Response.json({ ok: false }, { status: 503 })
  }

  const suppliedSecret = request.headers.get(
    TELEGRAM_WEBHOOK_SECRET_HEADER,
  )

  if (
    suppliedSecret === null ||
    !(await secretsMatch(suppliedSecret, expectedSecret))
  ) {
    return Response.json({ ok: false }, { status: 401 })
  }

  let bounded
  try { bounded = await readBoundedBody(request, TELEGRAM_WEBHOOK_BODY_BYTE_CAP) }
  catch {
    return Response.json({ ok: false }, { status: 400 })
  }
  if (!bounded.ok) return payloadTooLargeResponse()
  const body: unknown = parseJsonObject(bounded.bytes)

  if (!isTelegramUpdate(body)) {
    return Response.json({ ok: false }, { status: 400 })
  }

  await handleTelegramUpdate(body, env)

  return Response.json({ ok: true })
}
