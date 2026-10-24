import { configuredRequestOrigin, resolveCustomerMutation, resolveCustomerSession } from '../auth/http'
import type { CustomerAuthEnv } from '../auth/config'
import { requireCustomerWebOrigin } from '../auth/config'
import {
  applicationRateLimitResponse,
  applyApplicationRateLimit,
  type PhaseARateLimitEnv,
  type RateLimitCategory,
} from '../abuse/rate-limit'
import { parseJsonObject, payloadTooLargeResponse, readBoundedBody } from '../http/bounded-body'
import {
  checkFeatureControl,
  featureTemporarilyUnavailableResponse,
  type FeatureControlEnv,
} from '../feature-controls/service'
import type { FeatureControlId } from '../feature-controls/registry'
import type { WithdrawalAllocationInput } from '../withdrawals/service'
import { PROCESSOR_FIELDS } from '../withdrawals/method-presentation'
import { deliverSupportOutbox } from '../support/service'
import { countCustomerUnreadNotifications,markCustomerNotificationRead } from '../notifications/read-state'
import {
  createCustomerShoppingOfferResult,
  createCustomerWebSupport,
  getCustomerOrderDetail,
  getCustomerCountry,
  getCustomerReplacementOptions,
  getCustomerWebSupport,
  getCustomerWithdrawalOptions,
  listCustomerWebSupport,
  replyCustomerWebSupport,
  submitCustomerOrderClaim,
  submitCustomerWithdrawal,
  submitCustomerReplacement,
  updateCustomerLocale,
  updateCustomerCountry,
  type CustomerActionEnv,
} from './actions'
import { getCashbackBusinessConfig } from '../cashback/config'
import { estimatedPrepurchaseCashbackUsd } from '../cashback/prepurchase-estimate'

export type CustomerActionHttpEnv = CustomerAuthEnv & CustomerActionEnv & PhaseARateLimitEnv & FeatureControlEnv

export const customerBodyByteCaps = {
  shop: 4 * 1024,
  orderClaim: 512,
  country: 128,
  locale: 64,
  support: 12 * 1024,
  supportReply: 12 * 1024,
  withdrawal: 8 * 1024,
  replacement: 8 * 1024,
  notificationRead: 32,
} as const

function response(body: object, status: number): Response {
  return Response.json(body, { status, headers: {
    'cache-control': 'private, no-store',
    'referrer-policy': 'no-referrer',
    'x-content-type-options': 'nosniff',
  } })
}

export async function postCustomerNotificationRead(request:Request,notificationIdText:string,env:CustomerActionHttpEnv):Promise<Response>{
  const context=await prepareMutation(request,env,customerBodyByteCaps.notificationRead,'customer_read')
  if('response'in context)return context.response
  const notificationId=Number(notificationIdText)
  if(!Number.isSafeInteger(notificationId)||notificationId<1||!context.body||!keysExactly(context.body,[]))return response({error:'invalid_request'},400)
  try{
    const marked=await markCustomerNotificationRead(context.session.userId,notificationId,env)
    if(!marked)return response({error:'not_found'},404)
    return response({...marked,unreadNotificationCount:await countCustomerUnreadNotifications(context.session.userId,env)},200)
  }catch{return response({error:'unavailable'},503)}
}

function keysExactly(value: Record<string, unknown>, allowed: readonly string[]): boolean {
  const keys = Object.keys(value)
  return keys.length === allowed.length && keys.every((key) => allowed.includes(key))
}

function idempotencyKey(value: unknown): string | null {
  return typeof value === 'string' && /^[A-Za-z0-9_-]{16,128}$/.test(value) ? value : null
}

function opaqueReference(value: string): boolean {
  return /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i.test(value)
}

async function mutationContext(request: Request, env: CustomerActionHttpEnv) {
  const resolution = await resolveCustomerMutation(request, env)
  if (resolution.ok) return resolution
  const status = resolution.error === 'unauthenticated' ? 401
    : resolution.error === 'authentication_unavailable' ? 503
      : resolution.error === 'invalid_request' ? 415 : 403
  return { response: response({ error: resolution.error }, status) }
}

export function customerMutationEnvelopeError(request: Request, env: CustomerActionHttpEnv): Response | null {
  let webOrigin: string
  try { webOrigin = requireCustomerWebOrigin(env) } catch {
    return response({ error: 'authentication_unavailable' }, 503)
  }
  if (!configuredRequestOrigin(request, webOrigin) || request.headers.get('origin') !== webOrigin) {
    return response({ error: 'invalid_origin' }, 403)
  }
  if (request.headers.get('content-type')?.split(';', 1)[0].trim().toLowerCase() !== 'application/json') {
    return response({ error: 'invalid_request' }, 415)
  }
  return null
}

function limiterBindings(env: CustomerActionHttpEnv, category: RateLimitCategory): { burst: RateLimit; minute: RateLimit } {
  if (category === 'shop') return { burst: env.SHOP_BURST_LIMITER, minute: env.SHOP_MINUTE_LIMITER }
  if (category === 'order_claim') return { burst: env.ORDER_CLAIM_BURST_LIMITER, minute: env.ORDER_CLAIM_MINUTE_LIMITER }
  if (category === 'support_create') return { burst: env.SUPPORT_CREATE_BURST_LIMITER, minute: env.SUPPORT_CREATE_MINUTE_LIMITER }
  if (category === 'support_reply') return { burst: env.SUPPORT_REPLY_BURST_LIMITER, minute: env.SUPPORT_REPLY_MINUTE_LIMITER }
  if (category === 'account_mutation') return { burst: env.ACCOUNT_MUTATION_BURST_LIMITER, minute: env.ACCOUNT_MUTATION_MINUTE_LIMITER }
  if (category === 'financial_mutation') return { burst: env.FINANCIAL_MUTATION_BURST_LIMITER, minute: env.FINANCIAL_MUTATION_MINUTE_LIMITER }
  return { burst: env.CUSTOMER_READ_BURST_LIMITER, minute: env.CUSTOMER_READ_MINUTE_LIMITER }
}

async function limitCustomer(
  env: CustomerActionHttpEnv,
  category: RateLimitCategory,
  userId: number,
): Promise<Response | null> {
  const bindings = limiterBindings(env, category)
  const decision = await applyApplicationRateLimit({
    category,
    subject: String(userId),
    ...bindings,
  })
  return decision === 'allowed' ? null : applicationRateLimitResponse(decision)
}

async function prepareMutation(
  request: Request,
  env: CustomerActionHttpEnv,
  maximumBytes: number,
  category: RateLimitCategory,
  featureId?: FeatureControlId,
  authorizeBeforeFeatureCheck = false,
): Promise<{ response: Response } | { session: { userId: number; locale: 'ar' | 'en' | 'fr' }; body: Record<string, unknown> | null }> {
  const envelopeError = customerMutationEnvelopeError(request, env)
  if (envelopeError) return { response: envelopeError }
  if (featureId && !authorizeBeforeFeatureCheck) {
    const feature = await checkFeatureControl(featureId, env, category)
    if (!feature.enabled) return { response: featureTemporarilyUnavailableResponse() }
  }
  let bounded
  try { bounded = await readBoundedBody(request, maximumBytes) }
  catch { return { response: response({ error: 'invalid_request' }, 400) } }
  if (!bounded.ok) return { response: payloadTooLargeResponse() }

  const context = await mutationContext(request, env)
  if ('response' in context) return context
  if (featureId && authorizeBeforeFeatureCheck) {
    const feature = await checkFeatureControl(featureId, env, category)
    if (!feature.enabled) return { response: featureTemporarilyUnavailableResponse() }
  }
  const limited = await limitCustomer(env, category, context.session.userId)
  if (limited) return { response: limited }
  return { session: context.session, body: parseJsonObject(bounded.bytes) }
}

async function readContext(request: Request, env: CustomerActionHttpEnv) {
  const resolution = await resolveCustomerSession(request, env)
  if (resolution.ok) {
    const limited = await limitCustomer(env, 'customer_read', resolution.session.userId)
    return limited ? { response: limited } : resolution
  }
  const status = resolution.error === 'unauthenticated' ? 401
    : resolution.error === 'authentication_unavailable' ? 503 : 403
  return { response: response({ error: resolution.error }, status) }
}

export async function postCustomerShop(request: Request, env: CustomerActionHttpEnv): Promise<Response> {
  const context = await prepareMutation(request, env, customerBodyByteCaps.shop, 'shop', 'SHOP_LINK_GENERATION')
  if ('response' in context) return context.response
  const body = context.body
  if (!body || !keysExactly(body, ['productUrl']) || typeof body.productUrl !== 'string') {
    return response({ error: 'invalid_request' }, 400)
  }
  try {
    const result = await createCustomerShoppingOfferResult(context.session.userId, body.productUrl, env)
    let estimatedCashbackUsd: string | null = null
    if (result.indicativePriceUsd && result.ordinaryCommissionRateBps) {
      try {
        const business = await getCashbackBusinessConfig(env)
        estimatedCashbackUsd = estimatedPrepurchaseCashbackUsd({
          indicativePriceUsd: result.indicativePriceUsd,
          ordinaryCommissionRateBps: result.ordinaryCommissionRateBps,
          customerShareBps: business.customerCommissionShareBps,
        })
      } catch { /* A missing estimate must not prevent link generation. */ }
    }
    return response({ offers: result.offers, indicativePriceUsd: result.indicativePriceUsd,
      estimatedCashbackUsd }, 200)
  } catch (error) {
    const category = error instanceof Error ? error.message : 'temporary_failure'
    if (category === 'invalid_link' || category === 'non_affiliate') return response({ error: category }, 422)
    if (category === 'onboarding_required') return response({ error: 'destination_required' }, 409)
    if (category === 'unsupported') return response({ error: 'destination_unavailable' }, 422)
    console.error('Customer shopping-link generation failed.', { error_category: 'affiliate_unavailable' })
    return response({ error: 'unavailable' }, 503)
  }
}

export async function postCustomerOrderClaim(request: Request, env: CustomerActionHttpEnv): Promise<Response> {
  const context = await prepareMutation(request, env, customerBodyByteCaps.orderClaim, 'order_claim', 'ORDER_CLAIM_SUBMISSION')
  if ('response' in context) return context.response
  const body = context.body
  if (!body || !keysExactly(body, ['orderId']) || typeof body.orderId !== 'string') {
    return response({ error: 'invalid_request' }, 400)
  }
  try {
    const result = await submitCustomerOrderClaim(context.session.userId, body.orderId, env)
    if (result.result === 'already_claimed') return response({ error: 'already_claimed' }, 409)
    return response({
      result: result.result,
      claimCreated: result.claimCreated,
      claimStatus: result.claimStatus,
    }, result.claimCreated ? 201 : 200)
  } catch (error) {
    const category = error instanceof Error ? error.message : 'unavailable'
    if (category === 'invalid_order_id') return response({ error: category }, 422)
    console.error('Customer order claim failed.', { error_category: 'customer_order_claim_unavailable' })
    return response({ error: 'unavailable' }, 503)
  }
}

export async function getCustomerCountryHttp(request: Request, env: CustomerActionHttpEnv): Promise<Response> {
  const context = await readContext(request, env)
  if ('response' in context) return context.response
  if (new URL(request.url).searchParams.size > 0) return response({ error: 'invalid_request' }, 400)
  try { return response(await getCustomerCountry(context.session.userId, env), 200) }
  catch { return response({ error: 'unavailable' }, 503) }
}

export async function postCustomerCountry(request: Request, env: CustomerActionHttpEnv): Promise<Response> {
  const context = await prepareMutation(request, env, customerBodyByteCaps.country, 'account_mutation', 'COUNTRY_CHANGES')
  if ('response' in context) return context.response
  const body = context.body
  if (!body || !keysExactly(body, ['countryCode']) || typeof body.countryCode !== 'string' || !/^[A-Z]{2}$/.test(body.countryCode)) {
    return response({ error: 'invalid_request' }, 400)
  }
  try { return response(await updateCustomerCountry(context.session.userId, body.countryCode, env), 200) }
  catch (error) {
    const category = error instanceof Error ? error.message : 'invalid'
    return response({ error: category === 'unsupported' ? 'destination_unavailable' : 'invalid_country' }, category === 'unsupported' ? 422 : 400)
  }
}

export async function getCustomerOrderDetailHttp(
  request: Request, reference: string, env: CustomerActionHttpEnv,
): Promise<Response> {
  const context = await readContext(request, env)
  if ('response' in context) return context.response
  if (new URL(request.url).searchParams.size > 0) return response({ error: 'invalid_request' }, 400)
  try {
    const order = await getCustomerOrderDetail(context.session.userId, context.session.locale, reference, env)
    return order ? response(order, 200) : response({ error: 'not_found' }, 404)
  } catch {
    console.error('Customer order detail failed.', { error_category: 'customer_order_unavailable' })
    return response({ error: 'unavailable' }, 503)
  }
}

export async function getCustomerWithdrawalOptionsHttp(request: Request, env: CustomerActionHttpEnv): Promise<Response> {
  const context = await readContext(request, env)
  if ('response' in context) return context.response
  if (new URL(request.url).searchParams.size > 0) return response({ error: 'invalid_request' }, 400)
  try { return response(await getCustomerWithdrawalOptions(context.session.userId, context.session.locale, env), 200) }
  catch { return response({ error: 'unavailable' }, 503) }
}

function withdrawalAllocations(value: unknown): WithdrawalAllocationInput[] | null {
  if (!Array.isArray(value) || value.length < 1 || value.length > 5) return null
  const result: WithdrawalAllocationInput[] = []
  for (const item of value) {
    if (!item || typeof item !== 'object' || Array.isArray(item)) return null
    const row = item as Record<string, unknown>
    const manual = row.destinationType === 'manual_payout'
    if (!keysExactly(row, manual
      ? ['paymentMethodId', 'amountUsd', 'destinationType', 'destinationData', 'presentationRevision']
      : ['paymentMethodId', 'amountUsd', 'destinationType', 'destinationData'])
      || !Number.isSafeInteger(row.paymentMethodId) || (row.paymentMethodId as number) <= 0
      || typeof row.amountUsd !== 'string'
      || !manual && row.destinationType !== 'usdt_wallet' && row.destinationType !== 'mobile_topup'
      || manual && (!Number.isSafeInteger(row.presentationRevision) || (row.presentationRevision as number) < 1)
      || !row.destinationData || typeof row.destinationData !== 'object' || Array.isArray(row.destinationData)) return null
    const destination = row.destinationData as Record<string, unknown>
    if (manual) {
      if (Object.keys(destination).length > 8
        || Object.entries(destination).some(([key, part]) => !/^[a-z][A-Za-z0-9]{1,31}$/.test(key)
          || typeof part !== 'string' || part.length > 256)) return null
    } else {
      const destinationKeys = PROCESSOR_FIELDS[row.destinationType as 'usdt_wallet' | 'mobile_topup'].map(field => field.key)
      if (!keysExactly(destination, destinationKeys)
        || Object.values(destination).some((part) => typeof part !== 'string')) return null
    }
    result.push({
      paymentMethodId: row.paymentMethodId as number,
      amountUsd: row.amountUsd,
      destinationType: row.destinationType as WithdrawalAllocationInput['destinationType'],
      destinationData: destination as Record<string, string>,
      ...(manual ? { presentationRevision: row.presentationRevision as number } : {}),
    })
  }
  return result
}

export async function postCustomerWithdrawal(request: Request, env: CustomerActionHttpEnv): Promise<Response> {
  const context = await prepareMutation(request, env, customerBodyByteCaps.withdrawal, 'financial_mutation', 'WITHDRAWAL_SUBMISSION', true)
  if ('response' in context) return context.response
  const body = context.body
  if (!body || !keysExactly(body, ['expectedAmountUsd', 'allocations', 'idempotencyKey', 'confirmed'])
    || typeof body.expectedAmountUsd !== 'string' || body.confirmed !== true) {
    return response({ error: 'invalid_request' }, 400)
  }
  const allocations = withdrawalAllocations(body.allocations)
  const key = idempotencyKey(body.idempotencyKey)
  if (!allocations || !key) return response({ error: 'invalid_request' }, 400)
  try {
    const result = await submitCustomerWithdrawal({
      userId: context.session.userId,
      expectedAmountUsd: body.expectedAmountUsd,
      allocations,
      idempotencyKey: key,
    }, env)
    return response(result, result.successful ? 201 : 409)
  } catch {
    console.error('Customer withdrawal request failed.', { error_category: 'withdrawal_validation_or_storage' })
    return response({ error: 'invalid_or_unavailable' }, 422)
  }
}

export async function getCustomerReplacementOptionsHttp(request: Request, env: CustomerActionHttpEnv): Promise<Response> {
  const context = await readContext(request, env)
  if ('response' in context) return context.response
  if (new URL(request.url).searchParams.size > 0) return response({ error: 'invalid_request' }, 400)
  try { return response(await getCustomerReplacementOptions(context.session.userId, context.session.locale, env), 200) }
  catch { return response({ error: 'unavailable' }, 503) }
}

export async function postCustomerReplacement(
  request: Request,
  reference: string,
  env: CustomerActionHttpEnv,
): Promise<Response> {
  const context = await prepareMutation(request, env, customerBodyByteCaps.replacement, 'financial_mutation', 'PAYOUT_DESTINATION_REPLACEMENT', true)
  if ('response' in context) return context.response
  if (!opaqueReference(reference)) return response({ error: 'not_found' }, 404)
  const body = context.body
  if (!body || !keysExactly(body, ['paymentMethodId', 'destinationType', 'destinationData', 'idempotencyKey', 'confirmed'])
    || !Number.isSafeInteger(body.paymentMethodId) || (body.paymentMethodId as number) <= 0
    || (body.destinationType !== 'usdt_wallet' && body.destinationType !== 'mobile_topup')
    || body.confirmed !== true
    || !body.destinationData || typeof body.destinationData !== 'object' || Array.isArray(body.destinationData)) {
    return response({ error: 'invalid_request' }, 400)
  }
  const destinationData = body.destinationData as Record<string, unknown>
  const destinationKeys = PROCESSOR_FIELDS[body.destinationType].map(field => field.key)
  const key = idempotencyKey(body.idempotencyKey)
  if (!key || !keysExactly(destinationData, destinationKeys)
    || Object.values(destinationData).some((part) => typeof part !== 'string')) {
    return response({ error: 'invalid_request' }, 400)
  }
  try {
    const result = await submitCustomerReplacement({
      userId: context.session.userId,
      reference,
      paymentMethodId: body.paymentMethodId as number,
      destinationData: destinationData as Record<string, string>,
      idempotencyKey: key,
    }, env)
    if (result.code === 'not_found' || result.code === 'forbidden') return response({ error: 'not_found' }, 404)
    if (result.code === 'created') return response({ result: 'created', state: result.state }, 201)
    if (result.code === 'duplicate') return response({ result: 'duplicate', state: result.state }, 200)
    return response({ error: 'replacement_not_available' }, 409)
  } catch {
    return response({ error: 'invalid_or_unavailable' }, 422)
  }
}

export async function postCustomerLocale(request: Request, env: CustomerActionHttpEnv): Promise<Response> {
  const context = await prepareMutation(request, env, customerBodyByteCaps.locale, 'account_mutation', 'LOCALE_CHANGES')
  if ('response' in context) return context.response
  const body = context.body
  if (!body || !keysExactly(body, ['locale'])) return response({ error: 'invalid_request' }, 400)
  try { return response(await updateCustomerLocale(context.session.userId, body.locale, env), 200) }
  catch { return response({ error: 'invalid_locale' }, 400) }
}

export async function getCustomerSupportListHttp(request: Request, env: CustomerActionHttpEnv): Promise<Response> {
  const context = await readContext(request, env)
  if ('response' in context) return context.response
  if (new URL(request.url).searchParams.size > 0) return response({ error: 'invalid_request' }, 400)
  try { return response(await listCustomerWebSupport(context.session.userId, env), 200) }
  catch { return response({ error: 'unavailable' }, 503) }
}

export async function getCustomerSupportDetailHttp(
  request: Request, reference: string, env: CustomerActionHttpEnv,
): Promise<Response> {
  const context = await readContext(request, env)
  if ('response' in context) return context.response
  const after = new URL(request.url).searchParams.get('after') ?? '0'
  if (!/^\d{1,15}$/.test(after) || !Number.isSafeInteger(Number(after))) return response({ error: 'invalid_request' }, 400)
  try {
    const ticket = await getCustomerWebSupport(context.session.userId, reference, env, Number(after))
    return ticket ? response(ticket, 200) : response({ error: 'not_found' }, 404)
  } catch { return response({ error: 'not_found' }, 404) }
}

function kickSupportDelivery(env: CustomerActionHttpEnv, executionContext?: Pick<ExecutionContext, 'waitUntil'>): void {
  if (!executionContext) return
  executionContext.waitUntil(deliverSupportOutbox(env, 5).catch(() => {
    console.error('Immediate support delivery deferred.', { error_category: 'support_delivery_deferred' })
  }))
}

export async function postCustomerSupport(request: Request, env: CustomerActionHttpEnv, executionContext?: Pick<ExecutionContext, 'waitUntil'>): Promise<Response> {
  const context = await prepareMutation(request, env, customerBodyByteCaps.support, 'support_create', 'SUPPORT_TICKET_CREATION')
  if ('response' in context) return context.response
  const body = context.body
  if (!body || !keysExactly(body, ['category', 'message', 'idempotencyKey'])
    || typeof body.category !== 'string' || typeof body.message !== 'string') return response({ error: 'invalid_request' }, 400)
  const key = idempotencyKey(body.idempotencyKey)
  if (!key) return response({ error: 'invalid_request' }, 400)
  try {
    const created = await createCustomerWebSupport({
      userId: context.session.userId, locale: context.session.locale,
      category: body.category, body: body.message, idempotencyKey: key,
    }, env)
    kickSupportDelivery(env, executionContext)
    return response(created, 201)
  } catch { return response({ error: 'invalid_or_active_ticket' }, 409) }
}

export async function postCustomerSupportReply(
  request: Request, reference: string, env: CustomerActionHttpEnv,
  executionContext?: Pick<ExecutionContext, 'waitUntil'>,
): Promise<Response> {
  const context = await prepareMutation(request, env, customerBodyByteCaps.supportReply, 'support_reply', 'SUPPORT_REPLIES')
  if ('response' in context) return context.response
  const body = context.body
  if (!body || !keysExactly(body, ['message', 'idempotencyKey']) || typeof body.message !== 'string') {
    return response({ error: 'invalid_request' }, 400)
  }
  const key = idempotencyKey(body.idempotencyKey)
  if (!key) return response({ error: 'invalid_request' }, 400)
  try {
    const recorded = await replyCustomerWebSupport({
      userId: context.session.userId, reference, body: body.message, idempotencyKey: key,
    }, env)
    kickSupportDelivery(env, executionContext)
    return response(recorded, 201)
  } catch { return response({ error: 'not_found_or_closed' }, 409) }
}
