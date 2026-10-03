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
  message_thread_id?: number
  is_topic_message?: boolean
}

export interface TelegramForumTopic {
  message_thread_id: number
  name: string
}

export interface TelegramInlineKeyboardButton {
  text: string
  callback_data?: string
  url?: string
}

export interface TelegramInlineKeyboardMarkup {
  inline_keyboard: TelegramInlineKeyboardButton[][]
}

export interface TelegramKeyboardButton {
  text: string
}

export interface TelegramReplyKeyboardMarkup {
  keyboard: TelegramKeyboardButton[][]
  is_persistent?: boolean
  resize_keyboard?: boolean
  one_time_keyboard?: boolean
  input_field_placeholder?: string
}

export type TelegramReplyMarkup =
  | TelegramInlineKeyboardMarkup
  | TelegramReplyKeyboardMarkup

export interface TelegramChatMember {
  status:
    | 'creator'
    | 'administrator'
    | 'member'
    | 'restricted'
    | 'left'
    | 'kicked'
    | string
  is_member?: boolean
  user?: TelegramUser
  can_manage_topics?: boolean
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
