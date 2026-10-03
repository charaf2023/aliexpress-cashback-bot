import { readFileSync } from 'node:fs'
import { describe, expect, it } from 'vitest'

describe('Telegram command-menu bootstrap', () => {
  const script = readFileSync('scripts/telegram-command-menu.mjs', 'utf8')

  it('registers only the four customer commands behind an explicit apply gate', () => {
    expect(script).toContain("process.argv.includes('--apply')")
    expect(script.match(/command: '[a-z]+'/g)).toEqual([
      "command: 'start'",
      "command: 'menu'",
      "command: 'help'",
      "command: 'language'",
    ])
    expect(script).toContain('/setMyCommands')
    expect(script).not.toMatch(/console\.log\([^)]*token/i)
  })
})
