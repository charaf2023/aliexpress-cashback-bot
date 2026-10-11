import { resolveLocalDevelopmentEnvironment } from './database-environment.mjs'

if (!process.argv.includes('--apply')) {
  throw new Error('Refusing to change Telegram configuration without --apply.')
}

const local = resolveLocalDevelopmentEnvironment('.dev.vars').parsed
const token = process.env.TELEGRAM_BOT_TOKEN ?? local.TELEGRAM_BOT_TOKEN
if (!token) throw new Error('TELEGRAM_BOT_TOKEN is unavailable.')

const commands = [
  { command: 'start', description: 'Open Cashly' },
  { command: 'menu', description: 'Show the Cashly menu' },
  { command: 'help', description: 'How Cashly works' },
  { command: 'language', description: 'Change language' },
]

const response = await fetch(`https://api.telegram.org/bot${token}/setMyCommands`, {
  method: 'POST',
  headers: { 'content-type': 'application/json' },
  body: JSON.stringify({ commands }),
})
const body = await response.json()
if (!response.ok || body?.ok !== true || body?.result !== true) {
  throw new Error(`setMyCommands failed with safe category telegram_api_${body?.error_code ?? response.status}.`)
}
console.log(JSON.stringify({ configured: true, commandCount: commands.length }))
