export type TelegramId = string | number

export interface TelegramUser {
  id: TelegramId
  is_bot?: boolean
  first_name?: string
  username?: string
}

export interface TelegramChat {
  id: TelegramId
  type: 'private' | 'group' | 'supergroup' | 'channel' | string
}

export interface TelegramMessage {
  message_id: number
  from?: TelegramUser
  chat: TelegramChat
  text?: string
}

export interface TelegramInlineKeyboardButton {
  text: string
  callback_data?: string
  url?: string
}

export interface TelegramInlineKeyboardMarkup {
  inline_keyboard: TelegramInlineKeyboardButton[][]
}

export interface TelegramCallbackQuery {
  id: string
  from: TelegramUser
  message?: TelegramMessage
  data?: string
}

export interface TelegramUpdate {
  update_id: number
  message?: TelegramMessage
  callback_query?: TelegramCallbackQuery
}
