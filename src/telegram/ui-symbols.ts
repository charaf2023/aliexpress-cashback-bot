/** ASCII-source-safe Telegram symbols shared by diagnostics and customer UI. */
export const TELEGRAM_UI_SYMBOLS = {
  hourglass: '\u{23F3}',
  check: '\u{2705}',
  warning: '\u{26A0}\u{FE0F}',
  cross: '\u{274C}',
  middleDot: '\u{00B7}',
  boxBranch: '\u{251C}\u{2500}\u{2500}',
  boxLast: '\u{2514}\u{2500}\u{2500}',
  heavyLine: '\u{2501}'.repeat(16),
  bullets: '\u{2022}\u{2022}\u{2022}\u{2022}',
  reversed: '\u{21A9}\u{FE0F}',
} as const
