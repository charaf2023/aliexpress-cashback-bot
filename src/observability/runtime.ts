export function safeRouteCategory(pathname:string):string {
  if(pathname.startsWith('/auth/google/'))return 'auth_google'
  if(pathname.startsWith('/auth/telegram/'))return 'auth_telegram'
  if(pathname==='/telegram/webhook')return 'telegram_webhook'
  if(pathname.startsWith('/api/customer/shop'))return 'customer_shop'
  if(pathname.startsWith('/api/customer/orders'))return 'customer_orders'
  if(pathname.startsWith('/api/customer/withdraw'))return 'customer_withdrawals'
  if(pathname.startsWith('/api/customer/support'))return 'customer_support'
  if(pathname.startsWith('/api/customer/'))return 'customer_api'
  return pathname==='/health'?'health':'public_or_asset'
}

export async function isUnexpectedServerError(response:Response):Promise<boolean>{
  if(response.status<500)return false
  if(response.status!==503||!response.headers.get('content-type')?.includes('application/json'))return true
  try{return (await response.clone().json() as {error?:unknown}).error!=='feature_temporarily_unavailable'}catch{return true}
}
