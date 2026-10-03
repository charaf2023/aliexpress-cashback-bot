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
if (!token) throw new Error('TELEGRAM_BOT_TOKEN is unavailable.')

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
const commands = await call('getMyCommands')
const aliases = ['@CashlyOfficialDZ', '@CashlyActivity', '@CashlyDeals']
const channels = []

for (const alias of aliases) {
  const chat = await call('getChat', { chat_id: alias })
  const membership = await call('getChatMember', {
    chat_id: chat.id,
    user_id: bot.id,
  })
  channels.push({
    alias,
    chatId: String(chat.id),
    type: chat.type,
    botStatus: membership.status,
    canPostMessages: membership.can_post_messages === true,
    canInviteUsers: membership.can_invite_users === true,
    canManageChat: membership.can_manage_chat === true,
  })
}

console.log(JSON.stringify({
  botUsername: bot.username,
  commands: commands.map((command) => command.command),
  channels,
}, null, 2))
