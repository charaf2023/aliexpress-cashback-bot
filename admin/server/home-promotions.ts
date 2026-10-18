import { sql } from 'drizzle-orm'
import { createDatabase, type DatabaseEnv } from '../../src/db/client'
import { createActionDatabase, type AdminActionDatabaseEnv } from './action-db'
import { parsePromotionCampaignInput, parsePromotionContent, previewPromotionContent, publishedPromotionProductCount, validatePublishedPromotionContent, type PromotionCampaignInput, type PromotionContent } from '../../src/promotions/model'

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

export async function readHomePromotionPreview(id: number, env: DatabaseEnv, at = new Date()) {
  const campaign = (await listHomePromotions(env)).campaigns.find((item) => item.id === id)
  if (!campaign) return null
  const generatedAt = at.toISOString()
  return {
    generatedAt,
    adminPreview: { campaignId: campaign.id, campaignName: campaign.campaignName, state: campaign.published ? 'LIVE' as const : 'DRAFT' as const },
    campaign: { content: previewPromotionContent(campaign.content, generatedAt) },
  }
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

export type PromotionPublicationResult =
  | { ok: false; reason: 'not_found' | 'invalid_campaign' | 'invalid_media' | 'stale_version' }
  | { ok: true; id: number; version: number; published: boolean; summary: {
      campaignName: string; startsAt: string | null; endsAt: string | null; publishedProducts: number
      categories: number; tiles: number; heroImageConfigured: boolean
    } }

function publicationSummary(campaign: ReturnType<typeof safePromotionRow>) {
  return {
    campaignName: campaign.campaignName,
    startsAt: campaign.startsAt,
    endsAt: campaign.endsAt,
    publishedProducts: publishedPromotionProductCount(campaign.content.products),
    categories: campaign.content.categories.filter((category) => category.enabled).length,
    tiles: campaign.content.tiles.filter((tile) => tile.enabled).length,
    heroImageConfigured: campaign.content.hero.backgroundImage !== null,
  }
}

async function hasValidUploadedMedia(content: PromotionContent, bucket?: R2Bucket): Promise<boolean> {
  const readyProducts = content.products.filter((product) => product.published)
  const readyCategories = content.categories.filter((category) => category.enabled)
  const readyTiles = content.tiles.filter((tile) => tile.enabled)
  const paths = [content.hero.backgroundImage, content.hero.foregroundImage,
    ...readyProducts.map((product) => product.image),
    ...readyCategories.map((category) => category.image),
    ...readyTiles.map((tile) => tile.image)]
  const uploadedPaths = [...new Set(paths.filter((path): path is string => typeof path === 'string' && path.startsWith('/media/promotions/')))]
  if (!uploadedPaths.length) return true
  if (!bucket) return false
  for (const path of uploadedPaths) {
    const key = path.slice('/media/promotions/'.length)
    const extension = key.slice(key.lastIndexOf('.') + 1)
    const expectedType = extension === 'jpg' ? 'image/jpeg' : extension === 'png' ? 'image/png' : 'image/webp'
    const object = await bucket.head(key)
    if (!object || object.httpMetadata?.contentType?.split(';', 1)[0].trim().toLowerCase() !== expectedType) return false
  }
  return true
}

export async function setHomePromotionPublished(
  id: number,
  published: boolean,
  actorSubject: string,
  env: AdminActionDatabaseEnv & DatabaseEnv,
  mediaBucket?: R2Bucket,
  at = new Date(),
): Promise<PromotionPublicationResult> {
  const current = (await listHomePromotions(env)).campaigns.find((campaign) => campaign.id === id)
  if (!current) return { ok: false, reason: 'not_found' }
  const input = parsePromotionCampaignInput({ ...current, expectedVersion: current.version, published })
  if (!input) return { ok: false, reason: 'invalid_campaign' }
  if (published && !validatePublishedPromotionContent(input.content)) return { ok: false, reason: 'invalid_campaign' }
  if (published && !(await hasValidUploadedMedia(input.content, mediaBucket))) return { ok: false, reason: 'invalid_media' }

  if (current.published === published) {
    return { ok: true, id, version: current.version, published, summary: publicationSummary(current) }
  }
  const result = await createActionDatabase(env).execute<{ id: string; version: number }>(sql`
    select * from admin_actions_api.set_home_promotion_publication(
      ${id}::bigint, ${current.version}::integer, ${published}::boolean, ${actorSubject}::text)
  `)
  const saved = result.rows[0]
  if (!saved) return { ok: false, reason: 'stale_version' }
  return { ok: true, id: Number(saved.id), version: Number(saved.version), published, summary: publicationSummary({ ...current, enabled: published || current.enabled, published }) }
}

export { parsePromotionCampaignInput }
