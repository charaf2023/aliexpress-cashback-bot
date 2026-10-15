import { sql } from 'drizzle-orm'
import { createDatabase, type DatabaseEnv } from '../../src/db/client'
import { createActionDatabase, type AdminActionDatabaseEnv } from './action-db'
import { parsePromotionCampaignInput, parsePromotionContent, type PromotionCampaignInput } from '../../src/promotions/model'

type PromotionRow = Record<string, unknown>
const iso = (value: unknown): string | null => value == null ? null : new Date(String(value)).toISOString()

export function safePromotionRow(row: PromotionRow) {
  const content = parsePromotionContent(row.content)
  if (!content) throw new Error('Stored promotion content is invalid.')
  return {
    id: Number(row.id), campaignName: String(row.campaign_name), priority: Number(row.priority),
    enabled: row.enabled === true, published: row.published === true,
    startsAt: iso(row.starts_at), endsAt: iso(row.ends_at), content,
    version: Number(row.version), updatedAt: iso(row.updated_at),
  }
}

export async function listHomePromotions(env: DatabaseEnv) {
  const result = await createDatabase(env).execute<PromotionRow>(sql`select * from admin_actions_api.list_home_promotion_campaigns()`)
  return { campaigns: result.rows.map(safePromotionRow) }
}

export async function saveHomePromotion(input: PromotionCampaignInput, actorSubject: string, env: AdminActionDatabaseEnv) {
  const result = await createActionDatabase(env).execute<{ id: string; version: number }>(sql`
    select * from admin_actions_api.save_home_promotion_campaign(
      ${input.id}::bigint, ${input.expectedVersion}::integer, ${input.campaignName}::text,
      ${input.priority}::integer, ${input.enabled}::boolean, ${input.published}::boolean,
      ${input.startsAt}::timestamptz, ${input.endsAt}::timestamptz,
      ${JSON.stringify(input.content)}::jsonb, ${actorSubject}::text)
  `)
  const row = result.rows[0]
  return row ? { id: Number(row.id), version: Number(row.version) } : null
}

export { parsePromotionCampaignInput }
