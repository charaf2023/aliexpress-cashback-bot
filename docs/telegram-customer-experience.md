# Cashly Telegram customer experience

Cashly's bot is the customer home. Arabic is the default locale; English and French are stored per user. The Official channel is the only membership gate. Activity and Deals are optional.

## Production configuration

The Worker keeps public channel usernames and numeric IDs as non-secret configuration. The private support supergroup ID is deliberately configured through the `TELEGRAM_SUPPORT_CHAT_ID` Worker secret. Its value must be resolved from the actual private forum using an authenticated, read-only Telegram view or API result; it must never be guessed or committed.

Before deploying the combined Phase 3J.1 changes:

1. Confirm Phase 3I is production-complete.
2. Apply additive migrations 0047 and 0048.
3. Store the verified private forum ID with `wrangler secret put TELEGRAM_SUPPORT_CHAT_ID`.
4. Run `npm run telegram:support-preflight`. A valid result identifies the expected private supergroup, forum topics enabled, and bot topic-management authority. The command does not print the chat ID or token.
5. Run `npm run telegram:commands` to register `/start`, `/menu`, `/help`, and `/language`. This is an explicit control-plane change and must be done only during the approved deployment step.
6. Deploy bot/main only after the production preflight passes.

## Support delivery model

Customer messages, topic mappings, and relay deliveries are durable database records. A ticket carries no financial authority. Staff messages are accepted only from the configured supergroup topic and only after Telegram reports the sender as the group's creator or an administrator.

Topic creation is idempotent up to the provider boundary. Any ambiguous Telegram send outcome moves the delivery to manual review instead of automatically creating another topic or message. Only explicit Telegram rejections are retried with bounded exponential backoff. Message deliveries use unique source-message identities and durable dedupe keys, so webhook or scheduled retries do not cross users or tickets. A stale `sending` record is never automatically replayed because Telegram Bot API message sends do not accept an application idempotency key.

`/close` closes only the ticket mapped to the current topic and queues a localized customer notice. It does not modify orders, cashback, funding, withdrawals, payouts, or reconciliation state.

## Public Activity delivery model

Activity is event-driven and uses no additional cron or polling loop:

- A cashback post is queued only when a provider-backed cashback item first reaches `settled_waiting_withdrawal` with a positive immutable cashback snapshot.
- A withdrawal post is queued only when the authoritative withdrawal request first reaches `paid`.
- Delivery is drained during the existing scheduled Worker invocations.

Public templates contain only a generic event label, exact display amount, and Algeria when the stored provider context authoritatively supports it. For withdrawal activity, the country is shown only when every linked provider order has the same valid country. Templates never include customer identity, internal references, payout destinations, payment methods, provider payloads, or internal lifecycle wording.

Telegram delivery failure never changes an already committed financial state. Explicit provider rejections remain retryable with bounded backoff on the existing delivery cadence. Network, invalid-response, and post-send database ambiguity move to manual review. A Worker interruption leaves a non-replayable `sending` record that requires manual review. This favors no duplicate social proof over availability. Do not create fake Activity events or production support tickets for smoke testing.
