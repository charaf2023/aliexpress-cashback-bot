import { sql } from 'drizzle-orm'
import { createDatabase, type DatabaseEnv } from '../db/client'
import { activePromotionContent, parsePromotionContent } from './model'

export async function readCustomerHomePromotion(env: DatabaseEnv, at = new Date()) {
  const generatedAt = at.toISOString()
  const result = await createDatabase(env).execute<{ campaign_id: string; content: unknown }>(sql`
    select * from cashly_runtime_api.read_active_home_promotion(${generatedAt}::timestamptz)
  `)
  const row = result.rows[0]
  if (!row) return { generatedAt, campaign: null }
  const content = parsePromotionContent(row.content)
  if (!content) throw new Error('Active promotion content is invalid.')
  // Only presentation fields, active published products, and active coupons leave this boundary.
  return { generatedAt, campaign: { content: activePromotionContent(content, generatedAt) } }
}
