import {
  callAliExpress,
  type AliExpressApiResult,
  type AliExpressBusinessParameters,
  type AliExpressEnv,
} from './client'

const AFFILIATE_ORDER_LIST_METHOD = 'aliexpress.affiliate.order.list'
const AFFILIATE_ORDER_GET_METHOD = 'aliexpress.affiliate.order.get'

export type AffiliateOrderStatus =
  | 'Payment Completed'
  | 'Buyer Confirmed Receipt'
  | 'Completed Settlement'
  | 'Invalid'

export type AffiliateOrderTimeType =
  | 'Payment Completed Time'
  | 'Buyer Confirmed Receipt Time'
  | 'Completed Settlement Time'

export interface ListAffiliateOrdersRequest {
  startTime: string
  endTime: string
  status: AffiliateOrderStatus
  timeType?: AffiliateOrderTimeType
  pageNo?: number
  pageSize?: number
}

export interface AffiliateOrder extends Record<string, unknown> {
  order_number?: string | number
  order_id?: string | number
  parent_order_number?: string | number
  sub_order_id?: string | number
  tracking_id?: string
  order_platform?: string
  ship_to_country?: string
  order_status?: string
  product_id?: string | number
  product_title?: string
  product_count?: string | number
  paid_amount?: string | number
  commission_rate?: string
  estimated_paid_commission?: string | number
  estimated_finished_commission?: string | number
  finished_amount?: string | number
  effect_detail_status?: string
  settled_currency?: string
  paid_time?: string
  finished_time?: string
  completed_settlement_time?: string
  created_time?: string
}

export interface AffiliateOrderListResponse {
  code?: number | string
  message?: string
  error_response?: {
    code?: number | string
    msg?: string
    sub_code?: string
    sub_msg?: string
  }
  aliexpress_affiliate_order_list_response?: {
    resp_result?: {
      resp_code?: number | string
      resp_msg?: string
      result?: {
        current_page_no?: number
        current_record_count?: number
        orders?: {
          order?: AffiliateOrder[] | AffiliateOrder
        }
        total_page_no?: number
        total_record_count?: number
      }
    }
  }
}

export interface AffiliateOrderGetResponse {
  code?: number | string
  message?: string
  error_response?: {
    code?: number | string
    msg?: string
    sub_code?: string
    sub_msg?: string
  }
  aliexpress_affiliate_order_get_response?: {
    resp_result?: {
      resp_code?: number | string
      resp_msg?: string
      result?: {
        current_record_count?: number
        orders?: {
          order?: AffiliateOrder[] | AffiliateOrder
        }
      }
    }
  }
}

export function listAffiliateOrders(
  env: AliExpressEnv,
  request: ListAffiliateOrdersRequest,
): Promise<AliExpressApiResult<AffiliateOrderListResponse>> {
  const businessParameters: AliExpressBusinessParameters = {
    start_time: request.startTime,
    end_time: request.endTime,
    status: request.status,
    page_no: request.pageNo ?? 1,
    page_size: request.pageSize ?? 50,
  }

  if (request.timeType) {
    businessParameters.time_type = request.timeType
  }

  return callAliExpress<AffiliateOrderListResponse>(
    AFFILIATE_ORDER_LIST_METHOD,
    businessParameters,
    env,
    { retryTransientRead: true, priority: 'normal' },
  )
}

export function getAffiliateOrdersByIds(
  env: AliExpressEnv,
  orderIds: string | readonly string[],
): Promise<AliExpressApiResult<AffiliateOrderGetResponse>> {
  const serializedOrderIds =
    typeof orderIds === 'string' ? orderIds : orderIds.join(',')

  return callAliExpress<AffiliateOrderGetResponse>(
    AFFILIATE_ORDER_GET_METHOD,
    { order_ids: serializedOrderIds },
    env,
    { retryTransientRead: true, priority: 'normal' },
  )
}

export function getAffiliateOrders(
  response: AffiliateOrderListResponse,
): AffiliateOrder[] {
  const orders =
    response.aliexpress_affiliate_order_list_response?.resp_result?.result
      ?.orders?.order

  if (!orders) {
    return []
  }

  return Array.isArray(orders) ? orders : [orders]
}

export function getAffiliateOrderDetails(
  response: AffiliateOrderGetResponse,
): AffiliateOrder[] {
  const orders =
    response.aliexpress_affiliate_order_get_response?.resp_result?.result
      ?.orders?.order

  if (!orders) {
    return []
  }

  return Array.isArray(orders) ? orders : [orders]
}
