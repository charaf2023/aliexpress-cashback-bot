import type { CustomerLocale } from '../i18n/customer'

export const CUSTOMER_NOTIFICATION_EVENT_TYPES = [
  'order_detected',
  'order_verification_expired',
  'cashback_settled',
  'cashback_available',
  'cashback_cancelled',
  'cashback_reversed',
  'withdrawal_processing',
  'withdrawal_paid',
  'withdrawal_failed',
  'withdrawal_rejected',
  'payout_destination_replacement_required',
  'support_reply_received',
  'support_ticket_resolved',
] as const

export type CustomerNotificationEventType = typeof CUSTOMER_NOTIFICATION_EVENT_TYPES[number]
export type HistoricalNotificationEventType =
  | 'order_settled'
  | 'order_expired'
  | 'order_invalid'
  | 'withdrawal_replacement_requested'

export type NotificationCtaDestination = 'orders' | 'cashback' | 'withdrawals' | 'replacement' | 'support_ticket' | 'support'
export interface CustomerNotificationDefinition {
  requiredPayloadFields: readonly string[]
  optionalPayloadFields: readonly string[]
  amount: 'prohibited' | 'optional' | 'required'
  currency: 'prohibited' | 'required_with_amount' | 'required'
  ctaDestination: NotificationCtaDestination
  telegramEligible: boolean
  compatibilityAliases: readonly HistoricalNotificationEventType[]
}

export const CUSTOMER_NOTIFICATION_CATALOG = {
  order_detected: { requiredPayloadFields: ['orderSuffix'], optionalPayloadFields: ['amount','currency'], amount: 'optional', currency: 'required_with_amount', ctaDestination: 'orders', telegramEligible: true, compatibilityAliases: [] },
  order_verification_expired: { requiredPayloadFields: ['orderSuffix'], optionalPayloadFields: [], amount: 'prohibited', currency: 'prohibited', ctaDestination: 'orders', telegramEligible: true, compatibilityAliases: ['order_expired'] },
  cashback_settled: { requiredPayloadFields: ['orderSuffix','amount','currency'], optionalPayloadFields: [], amount: 'required', currency: 'required', ctaDestination: 'cashback', telegramEligible: true, compatibilityAliases: ['order_settled'] },
  cashback_available: { requiredPayloadFields: ['orderSuffix','amount','currency'], optionalPayloadFields: ['partial'], amount: 'required', currency: 'required', ctaDestination: 'cashback', telegramEligible: true, compatibilityAliases: [] },
  cashback_cancelled: { requiredPayloadFields: ['orderSuffix'], optionalPayloadFields: [], amount: 'prohibited', currency: 'prohibited', ctaDestination: 'cashback', telegramEligible: true, compatibilityAliases: ['order_invalid'] },
  cashback_reversed: { requiredPayloadFields: ['orderSuffix'], optionalPayloadFields: ['currency'], amount: 'prohibited', currency: 'prohibited', ctaDestination: 'cashback', telegramEligible: true, compatibilityAliases: [] },
  withdrawal_processing: { requiredPayloadFields: ['amount','currency'], optionalPayloadFields: ['method'], amount: 'required', currency: 'required', ctaDestination: 'withdrawals', telegramEligible: true, compatibilityAliases: [] },
  withdrawal_paid: { requiredPayloadFields: ['amount','currency'], optionalPayloadFields: ['method'], amount: 'required', currency: 'required', ctaDestination: 'withdrawals', telegramEligible: true, compatibilityAliases: [] },
  withdrawal_failed: { requiredPayloadFields: ['amount','currency'], optionalPayloadFields: ['method'], amount: 'required', currency: 'required', ctaDestination: 'withdrawals', telegramEligible: true, compatibilityAliases: [] },
  withdrawal_rejected: { requiredPayloadFields: ['amount','currency'], optionalPayloadFields: ['method'], amount: 'required', currency: 'required', ctaDestination: 'withdrawals', telegramEligible: true, compatibilityAliases: [] },
  payout_destination_replacement_required: { requiredPayloadFields: ['amount','currency','replacementRequestId'], optionalPayloadFields: [], amount: 'required', currency: 'required', ctaDestination: 'replacement', telegramEligible: true, compatibilityAliases: ['withdrawal_replacement_requested'] },
  support_reply_received: { requiredPayloadFields: ['ticketReference'], optionalPayloadFields: [], amount: 'prohibited', currency: 'prohibited', ctaDestination: 'support_ticket', telegramEligible: false, compatibilityAliases: [] },
  support_ticket_resolved: { requiredPayloadFields: ['ticketReference'], optionalPayloadFields: [], amount: 'prohibited', currency: 'prohibited', ctaDestination: 'support', telegramEligible: true, compatibilityAliases: [] },
} as const satisfies Record<CustomerNotificationEventType, CustomerNotificationDefinition>

type OrderPayload = { orderSuffix: string; amount?: string; currency?: string; partial?: boolean }
type WithdrawalPayload = { amount: string; currency: string; method?: string }

export type CustomerNotificationPayload =
  | ({ kind: 'order_detected' } & OrderPayload)
  | ({ kind: 'order_verification_expired' } & Pick<OrderPayload, 'orderSuffix'>)
  | ({ kind: 'cashback_settled' | 'cashback_available' | 'cashback_cancelled' | 'cashback_reversed' } & OrderPayload)
  | ({ kind: 'withdrawal_processing' | 'withdrawal_paid' | 'withdrawal_failed' | 'withdrawal_rejected' } & WithdrawalPayload)
  | { kind: 'payout_destination_replacement_required'; amount: string; currency: string; replacementRequestId: number }
  | { kind: 'support_reply_received'; ticketReference: string }
  | { kind: 'support_ticket_resolved'; ticketReference: string }

export interface ParsedCustomerNotification {
  eventType: CustomerNotificationEventType
  payload: CustomerNotificationPayload
}

export interface RenderedCustomerNotification {
  title: string
  body: string
  ctaPath: string
  amount: string | null
  currency: string | null
}

const exactDecimal = /^\d+(?:\.\d+)?$/
const currencyCode = /^[A-Z]{3,12}$/
const orderSuffix = /^[A-Za-z0-9]{1,12}$/
const safeTicketReference = /^[0-9a-f-]{8,64}$/i

function record(value: unknown): Record<string, unknown> | null {
  if (typeof value === 'string') {
    try { return record(JSON.parse(value)) } catch { return null }
  }
  return typeof value === 'object' && value !== null && !Array.isArray(value)
    ? value as Record<string, unknown>
    : null
}

function decimal(value: unknown): string | null {
  return typeof value === 'string' && exactDecimal.test(value) ? value : null
}

function currency(value: unknown, fallback = 'USD'): string | null {
  const candidate = typeof value === 'string' ? value.trim().toUpperCase() : fallback
  return currencyCode.test(candidate) ? candidate : null
}

function suffix(value: unknown): string | null {
  return typeof value === 'string' && orderSuffix.test(value) ? value : null
}

function canonicalEventType(eventType: string, kind: unknown): CustomerNotificationEventType | null {
  if ((CUSTOMER_NOTIFICATION_EVENT_TYPES as readonly string[]).includes(eventType)) {
    return eventType as CustomerNotificationEventType
  }
  if (eventType === 'order_settled' || kind === 'settled') return 'cashback_settled'
  if (eventType === 'order_expired' || kind === 'expired') return 'order_verification_expired'
  if (eventType === 'order_invalid' || kind === 'invalid') return 'cashback_cancelled'
  if (eventType === 'withdrawal_replacement_requested' || kind === 'withdrawal_replacement_requested') {
    return 'payout_destination_replacement_required'
  }
  return null
}

export function parseCustomerNotification(eventType: string, value: unknown): ParsedCustomerNotification | null {
  const source = record(value)
  if (!source) return null
  const canonical = canonicalEventType(eventType, source.kind)
  if (!canonical) return null

  if (canonical.startsWith('order_') || canonical.startsWith('cashback_')) {
    const parsedSuffix = suffix(source.orderSuffix)
    if (!parsedSuffix) return null
    if (canonical === 'order_verification_expired') {
      return { eventType: canonical, payload: { kind: canonical, orderSuffix: parsedSuffix } }
    }
    const parsedAmount = source.amount === undefined ? null : decimal(source.amount)
    // Historical USD payloads predate the currency field. New producers always
    // persist currency; the fallback exists only so old rows remain renderable.
    const parsedCurrency = source.currency !== undefined
      ? currency(source.currency)
      : source.amount !== undefined ? currency(undefined) : null
    if (source.amount !== undefined && (!parsedAmount || !parsedCurrency)) return null
    if (source.currency !== undefined && !parsedCurrency) return null
    return {
      eventType: canonical,
      payload: {
        kind: canonical,
        orderSuffix: parsedSuffix,
        ...(parsedAmount && parsedCurrency ? { amount: parsedAmount, currency: parsedCurrency } : {}),
        ...(!parsedAmount && parsedCurrency ? { currency: parsedCurrency } : {}),
        ...(source.partial === true ? { partial: true } : {}),
      } as CustomerNotificationPayload,
    }
  }

  if (canonical.startsWith('withdrawal_')) {
    const amount = decimal(source.amount)
    const parsedCurrency = currency(source.currency)
    if (!amount || !parsedCurrency) return null
    return {
      eventType: canonical,
      payload: {
        kind: canonical,
        amount,
        currency: parsedCurrency,
        ...(typeof source.method === 'string' && source.method.length <= 80 ? { method: source.method } : {}),
      } as CustomerNotificationPayload,
    }
  }

  if (canonical === 'payout_destination_replacement_required') {
    const amount = decimal(source.amount)
    const parsedCurrency = currency(source.currency)
    const replacementRequestId = source.replacementRequestId
    if (!amount || !parsedCurrency || !Number.isSafeInteger(replacementRequestId) || Number(replacementRequestId) < 1) return null
    return { eventType: canonical, payload: { kind: canonical, amount, currency: parsedCurrency, replacementRequestId: Number(replacementRequestId) } }
  }

  const ticketReference = source.ticketReference
  if (typeof ticketReference !== 'string' || !safeTicketReference.test(ticketReference)) return null
  return { eventType: canonical, payload: { kind: canonical, ticketReference } as CustomerNotificationPayload }
}

type Template = { title: string; body: string }
type TemplateMap = Record<CustomerNotificationEventType, Template>

const templates: Record<CustomerLocale, TemplateMap> = {
  en: {
    order_detected: { title: 'Order detected', body: 'We found your AliExpress order and started tracking its estimated cashback.' },
    order_verification_expired: { title: 'Order verification expired', body: 'AliExpress did not report this order within the verification period. You can review it in My Orders.' },
    cashback_settled: { title: 'Cashback confirmed', body: 'Your cashback is confirmed, but it is not yet available for withdrawal.' },
    cashback_available: { title: 'Cashback available', body: 'Your cashback is now available to withdraw.' },
    cashback_cancelled: { title: 'Cashback cancelled', body: 'This cashback is no longer eligible. Review the order for its current status.' },
    cashback_reversed: { title: 'Cashback reversed', body: 'Previously confirmed cashback was reversed. Review the order for its current status.' },
    withdrawal_processing: { title: 'Withdrawal processing', body: 'Your withdrawal is being processed.' },
    withdrawal_paid: { title: 'Withdrawal paid', body: 'Your complete withdrawal has been marked as paid.' },
    withdrawal_failed: { title: 'Withdrawal unsuccessful', body: 'Your withdrawal could not be completed. Review it for the latest status.' },
    withdrawal_rejected: { title: 'Withdrawal rejected', body: 'Your withdrawal was rejected and the related cashback was released according to its current state.' },
    payout_destination_replacement_required: { title: 'Payout action required', body: 'Choose a new payout destination for the affected amount. Your cashback remains reserved.' },
    support_reply_received: { title: 'New support reply', body: 'Cashly support replied to your ticket.' },
    support_ticket_resolved: { title: 'Support ticket resolved', body: 'Your support ticket was marked as resolved.' },
  },
  fr: {
    order_detected: { title: 'Commande détectée', body: 'Nous avons trouvé votre commande AliExpress et avons commencé à suivre son cashback estimé.' },
    order_verification_expired: { title: 'Vérification de la commande expirée', body: 'AliExpress n’a pas signalé cette commande pendant la période de vérification. Consultez Mes commandes.' },
    cashback_settled: { title: 'Cashback confirmé', body: 'Votre cashback est confirmé, mais il n’est pas encore disponible au retrait.' },
    cashback_available: { title: 'Cashback disponible', body: 'Votre cashback est maintenant disponible au retrait.' },
    cashback_cancelled: { title: 'Cashback annulé', body: 'Ce cashback n’est plus éligible. Consultez la commande pour son statut actuel.' },
    cashback_reversed: { title: 'Cashback extourné', body: 'Un cashback précédemment confirmé a été extourné. Consultez la commande.' },
    withdrawal_processing: { title: 'Retrait en cours', body: 'Votre retrait est en cours de traitement.' },
    withdrawal_paid: { title: 'Retrait payé', body: 'Votre retrait complet a été marqué comme payé.' },
    withdrawal_failed: { title: 'Retrait non abouti', body: 'Votre retrait n’a pas pu être effectué. Consultez son statut actuel.' },
    withdrawal_rejected: { title: 'Retrait rejeté', body: 'Votre retrait a été rejeté et le cashback associé a été libéré selon son état actuel.' },
    payout_destination_replacement_required: { title: 'Action de paiement requise', body: 'Choisissez une nouvelle destination pour le montant concerné. Votre cashback reste réservé.' },
    support_reply_received: { title: 'Nouvelle réponse du support', body: 'Le support Cashly a répondu à votre ticket.' },
    support_ticket_resolved: { title: 'Ticket résolu', body: 'Votre ticket de support a été marqué comme résolu.' },
  },
  ar: {
    order_detected: { title: 'تم اكتشاف الطلب', body: 'عثرنا على طلبك في AliExpress وبدأنا تتبّع الكاش باك التقديري.' },
    order_verification_expired: { title: 'انتهت مهلة التحقق من الطلب', body: 'لم يبلّغ AliExpress عن هذا الطلب خلال مهلة التحقق. يمكنك مراجعته في طلباتي.' },
    cashback_settled: { title: 'تم تأكيد الكاش باك', body: 'تم تأكيد الكاش باك، لكنه غير متاح للسحب بعد.' },
    cashback_available: { title: 'الكاش باك متاح', body: 'أصبح الكاش باك متاحًا للسحب الآن.' },
    cashback_cancelled: { title: 'تم إلغاء الكاش باك', body: 'لم يعد هذا الكاش باك مؤهلًا. راجع الطلب لمعرفة حالته الحالية.' },
    cashback_reversed: { title: 'تم عكس الكاش باك', body: 'تم عكس كاش باك كان مؤكدًا سابقًا. راجع الطلب لمعرفة حالته الحالية.' },
    withdrawal_processing: { title: 'السحب قيد المعالجة', body: 'يجري الآن معالجة طلب السحب الخاص بك.' },
    withdrawal_paid: { title: 'تم دفع السحب', body: 'تم تسجيل طلب السحب كاملًا على أنه مدفوع.' },
    withdrawal_failed: { title: 'لم يكتمل السحب', body: 'تعذّر إكمال السحب. راجع حالته الحالية.' },
    withdrawal_rejected: { title: 'تم رفض السحب', body: 'تم رفض السحب وتحرير الكاش باك المرتبط به وفق حالته الحالية.' },
    payout_destination_replacement_required: { title: 'يلزم إجراء لاستلام الدفعة', body: 'اختر وجهة دفع جديدة للمبلغ المتأثر. سيبقى الكاش باك محجوزًا.' },
    support_reply_received: { title: 'رد جديد من الدعم', body: 'رد فريق دعم Cashly على تذكرتك.' },
    support_ticket_resolved: { title: 'تم حل تذكرة الدعم', body: 'تم تسجيل تذكرة الدعم على أنها محلولة.' },
  },
}

function displayAmount(payload: CustomerNotificationPayload): string | null {
  return 'amount' in payload && typeof payload.amount === 'string'
    ? `${payload.amount} ${payload.currency ?? 'USD'}`
    : null
}

export function renderCustomerNotification(notification: ParsedCustomerNotification, locale: CustomerLocale): RenderedCustomerNotification {
  const template = templates[locale][notification.eventType]
  const payload = notification.payload
  const amount = 'amount' in payload && typeof payload.amount === 'string' ? payload.amount : null
  const parsedCurrency = 'currency' in payload && typeof payload.currency === 'string' ? payload.currency : null
  const order = 'orderSuffix' in payload ? ` ••••${payload.orderSuffix}` : ''
  const money = displayAmount(payload)
  const body = `${template.body}${order}${money ? `\n${money}` : ''}`
  const ctaPath = notification.eventType.startsWith('order_') ? '/app/orders'
    : notification.eventType.startsWith('cashback_') ? '/app/cashback'
      : notification.eventType === 'support_reply_received'
        ? `/app/support/${encodeURIComponent((payload as { ticketReference: string }).ticketReference)}`
        : notification.eventType === 'support_ticket_resolved' ? '/app/support'
          : notification.eventType === 'payout_destination_replacement_required'
            ? `/app/withdrawals?replacement=${(payload as { replacementRequestId: number }).replacementRequestId}`
            : '/app/withdrawals'
  return { title: template.title, body, ctaPath, amount, currency: parsedCurrency }
}

export function assertCompleteNotificationCatalog(): true {
  for (const locale of ['ar', 'en', 'fr'] as const) {
    for (const eventType of CUSTOMER_NOTIFICATION_EVENT_TYPES) {
      if (!templates[locale][eventType]?.title || !templates[locale][eventType]?.body) {
        throw new Error('notification_translation_missing')
      }
    }
  }
  for (const eventType of CUSTOMER_NOTIFICATION_EVENT_TYPES) {
    if (!CUSTOMER_NOTIFICATION_CATALOG[eventType]) throw new Error('notification_definition_missing')
  }
  return true
}
