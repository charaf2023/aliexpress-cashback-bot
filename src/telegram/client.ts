import type {
  TelegramChatMember,
  TelegramForumTopic,
  TelegramMessage,
  TelegramReplyMarkup,
  TelegramUser,
} from './types'

const TELEGRAM_API_BASE_URL = 'https://api.telegram.org'

export interface TelegramEnv {
  TELEGRAM_BOT_TOKEN?: string
}

export type TelegramClientErrorKind =
  | 'configuration'
  | 'network'
  | 'http'
  | 'api'
  | 'invalid_response'

export class TelegramClientError extends Error {
  readonly kind: TelegramClientErrorKind
  readonly httpStatus: number | null
  readonly apiErrorCode: number | null

  constructor(
    kind: TelegramClientErrorKind,
    message: string,
    options: {
      httpStatus?: number
      apiErrorCode?: number
    } = {},
  ) {
    super(message)
    this.name = 'TelegramClientError'
    this.kind = kind
    this.httpStatus = options.httpStatus ?? null
    this.apiErrorCode = options.apiErrorCode ?? null
  }
}

interface TelegramApiResponse<T> {
  ok: boolean
  result?: T
  error_code?: number
}


export interface TelegramClient {
  getMe(): Promise<TelegramUser>
  getChatMember(
    chatId: string | number | bigint,
    userId: string | number | bigint,
  ): Promise<TelegramChatMember>
  createForumTopic(
    chatId: string | number | bigint,
    name: string,
  ): Promise<TelegramForumTopic>
  sendMessage(
    chatId: string | number | bigint,
    text: string,
    options?: TelegramSendMessageOptions,
  ): Promise<TelegramMessage>
  answerCallbackQuery(callbackQueryId: string): Promise<boolean>
}

export interface TelegramSendMessageOptions {
  replyMarkup?: TelegramReplyMarkup
  messageThreadId?: number
}

function requireTelegramBotToken(value: string | undefined): string {
  if (typeof value !== 'string' || value.trim().length === 0) {
    throw new TelegramClientError(
      'configuration',
      'TELEGRAM_BOT_TOKEN is missing from the Worker environment.',
    )
  }

  return value.trim()
}

function isTelegramApiResponse<T>(
  value: unknown,
): value is TelegramApiResponse<T> {
  return (
    typeof value === 'object' &&
    value !== null &&
    'ok' in value &&
    typeof value.ok === 'boolean'
  )
}

async function callTelegram<T>(
  token: string,
  method: 'getMe' | 'getChatMember' | 'createForumTopic' | 'sendMessage' | 'answerCallbackQuery',
  payload?: Record<string, unknown>,
): Promise<T> {
  let response: Response

  try {
    response = await fetch(
      `${TELEGRAM_API_BASE_URL}/bot${token}/${method}`,
      {
        method: 'POST',
        headers: payload
          ? { 'Content-Type': 'application/json;charset=UTF-8' }
          : undefined,
        body: payload ? JSON.stringify(payload) : undefined,
      },
    )
  } catch {
    throw new TelegramClientError(
      'network',
      'Telegram Bot API could not be reached.',
    )
  }

  let body: unknown
  try {
    body = await response.json()
  } catch {
    throw new TelegramClientError(
      'invalid_response',
      'Telegram Bot API returned an invalid response.',
      { httpStatus: response.status },
    )
  }

  if (!isTelegramApiResponse<T>(body)) {
    throw new TelegramClientError(
      'invalid_response',
      'Telegram Bot API returned an invalid response.',
      { httpStatus: response.status },
    )
  }

  if (!response.ok) {
    throw new TelegramClientError(
      'http',
      'Telegram Bot API returned an HTTP error.',
      {
        httpStatus: response.status,
        apiErrorCode: body.error_code,
      },
    )
  }

  if (!body.ok || body.result === undefined) {
    throw new TelegramClientError(
      'api',
      'Telegram Bot API rejected the request.',
      {
        httpStatus: response.status,
        apiErrorCode: body.error_code,
      },
    )
  }

  return body.result
}

export function createTelegramClient(env: TelegramEnv): TelegramClient {
  const token = requireTelegramBotToken(env.TELEGRAM_BOT_TOKEN)

  return {
    getMe: () => callTelegram<TelegramUser>(token, 'getMe'),
    getChatMember: (chatId, userId) => {
      const normalizedChatId = String(chatId).trim()
      const normalizedUserId = String(userId).trim()
      if (normalizedChatId.length === 0 || normalizedUserId.length === 0) {
        throw new TelegramClientError(
          'configuration',
          'A Telegram chat ID and user ID are required.',
        )
      }
      return callTelegram<TelegramChatMember>(token, 'getChatMember', {
        chat_id: normalizedChatId,
        user_id: normalizedUserId,
      })
    },
    createForumTopic: (chatId, name) => {
      const normalizedChatId = String(chatId).trim()
      const normalizedName = name.trim()
      if (normalizedChatId.length === 0 || normalizedName.length < 1 || normalizedName.length > 128) {
        throw new TelegramClientError(
          'configuration',
          'A Telegram support chat ID and valid topic name are required.',
        )
      }
      return callTelegram<TelegramForumTopic>(token, 'createForumTopic', {
        chat_id: normalizedChatId,
        name: normalizedName,
      })
    },
    sendMessage: (chatId, text, options) => {
      const normalizedChatId = String(chatId).trim()
      if (normalizedChatId.length === 0) {
        throw new TelegramClientError(
          'configuration',
          'A Telegram chat ID is required.',
        )
      }

      if (text.length === 0) {
        throw new TelegramClientError(
          'configuration',
          'A Telegram message is required.',
        )
      }

      return callTelegram<TelegramMessage>(token, 'sendMessage', {
        chat_id: normalizedChatId,
        text,
        ...(options?.replyMarkup
          ? { reply_markup: options.replyMarkup }
          : {}),
        ...(options?.messageThreadId
          ? { message_thread_id: options.messageThreadId }
          : {}),
      })
    },
    answerCallbackQuery: (callbackQueryId) => {
      const normalizedCallbackQueryId = callbackQueryId.trim()
      if (normalizedCallbackQueryId.length === 0) {
        throw new TelegramClientError(
          'configuration',
          'A Telegram callback query ID is required.',
        )
      }

      return callTelegram<boolean>(token, 'answerCallbackQuery', {
        callback_query_id: normalizedCallbackQueryId,
      })
    },
  }
}
