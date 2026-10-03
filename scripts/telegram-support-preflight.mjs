import { existsSync, readFileSync } from 'node:fs'

function loadLocalEnvironment(path) {
  if (!existsSync(path)) return {}
  return Object.fromEntries(readFileSync(path, 'utf8')
    .split(/\r?\n/)
    .map((line) => /^\s*([A-Z][A-Z0-9_]*)\s*=\s*(.*)\s*$/.exec(line))
    .filter(Boolean)
    .map((match) => {
      const value = match[2].trim()
      const unquoted = value.length >= 2 && (
        value.startsWith('"') && value.endsWith('"')
        || value.startsWith("'") && value.endsWith("'")
      ) ? value.slice(1, -1) : value
      return [match[1], unquoted]
    }))
}

const local = loadLocalEnvironment('.dev.vars')
const token = process.env.TELEGRAM_BOT_TOKEN ?? local.TELEGRAM_BOT_TOKEN
const supportChatId = process.env.TELEGRAM_SUPPORT_CHAT_ID ?? local.TELEGRAM_SUPPORT_CHAT_ID
if (!token) throw new Error('TELEGRAM_BOT_TOKEN is unavailable.')
if (!supportChatId || !/^-?\d+$/.test(supportChatId.trim())) {
  throw new Error('TELEGRAM_SUPPORT_CHAT_ID is unavailable or invalid.')
}

async function call(method, payload = {}) {
  const response = await fetch(`https://api.telegram.org/bot${token}/${method}`, {
    method: 'POST',
    headers: { 'content-type': 'application/json' },
    body: JSON.stringify(payload),
  })
  const body = await response.json()
  if (!response.ok || !body.ok) {
    throw new Error(`${method} failed with safe category telegram_api_${body.error_code ?? response.status}.`)
  }
  return body.result
}

const bot = await call('getMe')
const chat = await call('getChat', { chat_id: supportChatId.trim() })
const membership = await call('getChatMember', { chat_id: supportChatId.trim(), user_id: bot.id })
const normalizedTitle = String(chat.title ?? '').normalize('NFKC').replace(/\s+/g, ' ').trim()
const isAdministrator = membership.status === 'administrator' || membership.status === 'creator'

console.log(JSON.stringify({
  expectedTitle: normalizedTitle === 'Cashly | Support Team',
  titleIdentifiesCashly: /\bcashly\b/i.test(normalizedTitle),
  titleIdentifiesSupportTeam: /\bsupport\s+team\b/i.test(normalizedTitle),
  type: chat.type,
  privateChat: typeof chat.username !== 'string' || chat.username.trim().length === 0,
  topicsEnabled: chat.is_forum === true,
  botStatus: membership.status,
  canManageTopics: membership.status === 'creator' || membership.can_manage_topics === true,
  canUseSupportTopics: chat.type === 'supergroup'
    && chat.is_forum === true
    && isAdministrator
    && (membership.status === 'creator' || membership.can_manage_topics === true),
  messageSendProbePerformed: false,
}, null, 2))
