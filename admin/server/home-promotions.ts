import { sql } from 'drizzle-orm'
import { createDatabase, type DatabaseEnv } from '../../src/db/client'
import { createActionDatabase, type AdminActionDatabaseEnv } from './action-db'
import { firstPartyPromoImage, isValidPublishedPromotionProduct, parsePromotionCampaignInput, parsePromotionContent, previewPromotionContent, promotionCampaignReadinessIssues, publishedPromotionProductCount, type PromotionCampaignInput, type PromotionContent, type PromotionReadinessIssue } from '../../src/promotions/model'

type PromotionRow = Record<string, unknown>
const iso = (value: unknown): string | null => value == null ? null : new Date(String(value)).toISOString()

export function safePromotionRow(row: PromotionRow) {
  const content = parsePromotionContent(row.content)
  if (!content) throw new Error('Stored promotion content is invalid.')
  const campaign = {
    id: Number(row.id), campaignName: String(row.campaign_name), priority: Number(row.priority),
    enabled: row.enabled === true, published: row.published === true,
    startsAt: iso(row.starts_at), endsAt: iso(row.ends_at), content,
    version: Number(row.version), updatedAt: iso(row.updated_at),
  }
  const parsed = parsePromotionCampaignInput({ ...campaign, expectedVersion: campaign.version })
  const blockers: PromotionReadinessIssue[] = parsed
    ? promotionCampaignReadinessIssues(parsed)
    : [{ code: 'invalid_campaign_content', path: 'content', message: 'Campaign content has a malformed field; review the saved content before publishing.' }]
  blockers.push(...invalidImageReferenceIssues(row.content))
  return { ...campaign, readiness: { ready: blockers.length === 0, blockers } }
}

function invalidImageReferenceIssues(value: unknown): PromotionReadinessIssue[] {
  if (!value || typeof value !== 'object' || Array.isArray(value)) return []
  const content = value as Record<string, unknown>
  const hero = content.hero && typeof content.hero === 'object' ? content.hero as Record<string, unknown> : {}
  const refs: Array<[string, unknown]> = [['hero.backgroundImage', hero.backgroundImage], ['hero.foregroundImage', hero.foregroundImage]]
  for (const [section, keyName] of [['products', 'id'], ['categories', 'key'], ['tiles', 'id']] as const) {
    const enabledKey = section === 'products' ? 'published' : 'enabled'
    const entries = Array.isArray(content[section]) ? content[section] as unknown[] : []
    for (const entry of entries) {
      if (!entry || typeof entry !== 'object' || Array.isArray(entry)) continue
      const item = entry as Record<string, unknown>
      if (item[enabledKey] !== true) continue
      refs.push([`${section}.${String(item[keyName] ?? 'unknown')}.image`, item.image])
    }
  }
  return refs.flatMap(([path, ref]) => ref !== null && ref !== undefined && firstPartyPromoImage(ref) === undefined
    ? [{ code: 'invalid_media_reference', path, message: `${path}: image must be a valid built-in Cashly asset or uploaded promotion image.` }]
    : [])
}

export async function listHomePromotions(env: DatabaseEnv, mediaBucket?: R2Bucket) {
  const result = await createDatabase(env).execute<PromotionRow>(sql`select * from admin_actions_api.list_home_promotion_campaigns()`)
  const campaigns = result.rows.map(safePromotionRow)
  if (!mediaBucket) return { campaigns }
  const withMedia = await Promise.all(campaigns.map(async (campaign) => {
    const blockers = [...campaign.readiness.blockers, ...await missingMediaIssues(campaign, mediaBucket)]
    return { ...campaign, readiness: { ready: blockers.length === 0, blockers } }
  }))
  return { campaigns: withMedia }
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
  | { ok: false; reason: 'not_found' | 'stale_version' | 'publication_blocked'; blockers?: PromotionReadinessIssue[] }
  | { ok: true; id: number; version: number; published: boolean; summary: {
      campaignName: string; startsAt: string | null; endsAt: string | null; publishedProducts: number; customerReadyProducts: number
      categories: number; tiles: number; heroImageConfigured: boolean
    } }

function publicationSummary(campaign: ReturnType<typeof safePromotionRow>) {
  return {
    campaignName: campaign.campaignName,
    startsAt: campaign.startsAt,
    endsAt: campaign.endsAt,
    publishedProducts: publishedPromotionProductCount(campaign.content.products),
    customerReadyProducts: campaign.content.products.filter((product) => product.published && isValidPublishedPromotionProduct(product)).length,
    categories: campaign.content.categories.filter((category) => category.enabled).length,
    tiles: campaign.content.tiles.filter((tile) => tile.enabled).length,
    heroImageConfigured: campaign.content.hero.backgroundImage !== null,
  }
}

async function missingMediaIssues(campaign: ReturnType<typeof safePromotionRow>, bucket?: R2Bucket): Promise<PromotionReadinessIssue[]> {
  const { content } = campaign
  const refs = [
    ['hero.backgroundImage', content.hero.backgroundImage], ['hero.foregroundImage', content.hero.foregroundImage],
    ...content.products.filter(item => item.published).map(item => [`products.${item.id}.image`, item.image] as const),
    ...content.categories.filter(item => item.enabled).map(item => [`categories.${item.key}.image`, item.image] as const),
    ...content.tiles.filter(item => item.enabled).map(item => [`tiles.${item.id}.image`, item.image] as const),
  ] as Array<[string, string | null]>
  const results: PromotionReadinessIssue[] = []
  for (const [path, ref] of refs) {
    if (!ref?.startsWith('/media/promotions/')) continue
    const key = ref.slice('/media/promotions/'.length)
    const extension = key.slice(key.lastIndexOf('.') + 1)
    const expectedType = extension === 'jpg' ? 'image/jpeg' : extension === 'png' ? 'image/png' : 'image/webp'
    const object = bucket ? await bucket.head(key) : null
    if (!object || object.httpMetadata?.contentType?.split(';', 1)[0].trim().toLowerCase() !== expectedType) {
      results.push({ code: 'promotion_media_unavailable', path, message: `${path}: uploaded image is missing or has an unexpected image type.` })
    }
  }
  return results
}

export async function setHomePromotionPublished(
  id: number,
  published: boolean,
  actorSubject: string,
  env: AdminActionDatabaseEnv & DatabaseEnv,
  mediaBucket?: R2Bucket,
  at = new Date(),
): Promise<PromotionPublicationResult> {
  const current = (await listHomePromotions(env, mediaBucket)).campaigns.find((campaign) => campaign.id === id)
  if (!current) return { ok: false, reason: 'not_found' }
  const input = parsePromotionCampaignInput({ ...current, expectedVersion: current.version, published })
  if (!input) return { ok: false, reason: 'publication_blocked', blockers: [{ code: 'invalid_campaign_content', path: 'content', message: 'Campaign content is structurally invalid. Save a corrected campaign before publishing.' }] }
  if (published && !current.readiness.ready) return { ok: false, reason: 'publication_blocked', blockers: current.readiness.blockers }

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
