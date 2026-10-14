import { parseAnalyticsPeriod, type AnalyticsPeriod } from './analytics-query'

export const FUNNEL_VIEWS=['cohort','events'] as const
export const ATTRIBUTION_MODELS=['first','latest_meaningful'] as const
const CHANNELS=['web','telegram'] as const
const SOURCES=['google','tiktok','facebook','instagram','telegram','direct','other'] as const
const MEDIUMS=['organic','social','paid_social','cpc','telegram','referral','direct','other'] as const
const ADVANCED=['content','term','landing_path','referrer_hostname'] as const
const SLUG=/^[a-z0-9](?:[a-z0-9._-]{0,62}[a-z0-9])?$/

export interface ChannelFunnelInput {
  period: AnalyticsPeriod
  view: typeof FUNNEL_VIEWS[number]
  attribution: typeof ATTRIBUTION_MODELS[number]
  entryChannel: string | null
  source: string | null
  medium: string | null
  campaign: string | null
  advancedDimension: typeof ADVANCED[number] | null
  page: number
  limit: number
}

function oneOf<T extends readonly string[]>(value:string|null,values:T):T[number]|null|undefined {
  return value===null?null:values.includes(value)?value as T[number]:undefined
}

export function parseChannelFunnelInput(url:URL,now=new Date()):ChannelFunnelInput|null {
  const period=parseAnalyticsPeriod(url,now)
  if(!period)return null
  const view=oneOf(url.searchParams.get('view')??'cohort',FUNNEL_VIEWS)
  const attribution=oneOf(url.searchParams.get('attribution')??'first',ATTRIBUTION_MODELS)
  const entryChannel=oneOf(url.searchParams.get('entry_channel'),CHANNELS)
  const source=oneOf(url.searchParams.get('source'),SOURCES)
  const medium=oneOf(url.searchParams.get('medium'),MEDIUMS)
  const advancedDimension=oneOf(url.searchParams.get('advanced_dimension'),ADVANCED)
  const campaign=url.searchParams.get('campaign')
  const page=Number(url.searchParams.get('page')??'1'),limit=Number(url.searchParams.get('limit')??'25')
  if(view==null||attribution==null||entryChannel===undefined||source===undefined||medium===undefined||advancedDimension===undefined)return null
  if(campaign!==null&&(!SLUG.test(campaign)||campaign.length>64))return null
  if(!Number.isSafeInteger(page)||page<1||!Number.isSafeInteger(limit)||limit<1||limit>50)return null
  return {period,view,attribution,entryChannel,source,medium,campaign,advancedDimension,page,limit}
}
