# AliExpress API resilience

## Audited provider call graph

All signed AliExpress API calls now enter `callAliExpress`, which fails closed unless the
`ALIEXPRESS_PROVIDER_CONTROLLER` Durable Object binding is available. Only the Durable
Object invokes `callAliExpressDirect`.

### Interactive tracked shopping (Web and Telegram)

Both interfaces use `generateSmartAffiliateOffers` through the shared destination-country
service.

1. Normalize the requested AliExpress product URL. A short `a.aliexpress.com` URL may need
   bounded HTTPS redirect resolution; this is not a signed Affiliate API call.
2. `aliexpress.affiliate.productdetail.get`: one mandatory eligibility check for the exact
   product and selected destination country.
3. `aliexpress.affiliate.link.generate`: three existing exact-product offer variants
   (`standard`, source type `561`, and source type `620`).

A cold normal action therefore emits four Affiliate API calls. The detail check is retained:
it is the current authoritative distinction between a genuinely non-affiliate product and a
temporary provider failure. Removing it or inferring eligibility from an arbitrary link error
would weaken tracking safety.

After D1.2, a warm product/country action emits no detail call and retains the three existing
link variants. Concurrent identical actions single-flight the detail lookup and each exact
link-generation request, so a 100-customer identical burst emits four provider calls rather
than 400. No different product is substituted.

### Product query

The current checked-in shopping path does not call
`aliexpress.affiliate.product.query`. The controller nevertheless has a separate conservative
policy, country/input-safe single-flight key, and 30-second positive / 10-second negative
cache policy for this method so any existing or future caller using the authoritative client
cannot bypass burst control. The observed dashboard product-query traffic is not emitted by
the current source call graph.

### Order APIs and scheduled work

- `aliexpress.affiliate.order.list` is used by payment discovery, lifecycle synchronization,
  and invalid-order reconciliation. Each query is sequentially paginated with page size 50.
- `aliexpress.affiliate.order.get` remains supported by the shared client for bounded exact-ID
  reads, although the current scheduled sync uses `order.list`.
- `aliexpress.affiliate.category.get` is an available shared client helper and has no current
  production caller.
- Existing crons remain `*/10 * * * *`, `7 * * * *`, and `23 3 * * *`. No D1.2 cron, poller,
  or background refresh was added.

## Coordination design

One SQLite-backed `AliExpressProviderController` Durable Object is the coordination atom for
the one AliExpress AppKey configured on the Cashly Worker. All Worker isolates reach it through
the same deterministic object name. This is intentionally AppKey-wide because the observed
provider ban is shared capacity; it is not a generic global application object.

The object keeps bounded, non-authoritative operational state:

- priority queues: high customer shopping, normal order synchronization, and reserved low
  urgency. Queue capacity is 512; high/normal/low requests fail safely after 15/30/45 seconds,
  and aging prevents background work from starving indefinitely;
- per-method concurrency and start-spacing policies;
- exact-request in-flight single-flight promises;
- a 256-entry, 64-KiB-per-entry in-memory LRU cache for reusable provider product data;
- per-method transient failure streak/circuit state;
- one durable shared-cooldown timestamp so eviction/restart cannot immediately forget an
  active AppKey ban.

The cache is deliberately in-memory and disappears on eviction. That is safe and avoids
per-product permanent storage, cleanup alarms, database writes, and Neon wake activity. TTL
expiration is checked on access and LRU insertion bounds memory. Only the small shared cooldown
uses Durable Object storage.

## Policies

The defaults are conservative launch controls informed by observed behavior, not claims about
undocumented provider QPS limits:

| API | Concurrency | Minimum start spacing | Positive cache | Negative cache |
| --- | ---: | ---: | ---: | ---: |
| `productdetail.get` | 1 | 350 ms | 60 s | 15 s |
| `product.query` | 1 | 250 ms | 30 s | 10 s |
| `link.generate` | 2 | 150 ms | none | none |
| `order.list` / `order.get` | 1 | 200 ms | none | none |

All transient retries are capped at three total attempts. `ApiCallLimit` applies a shared
provider cooldown using the reported one-second ban (bounded to five seconds) plus 100–350 ms
jitter. Transport/timeouts use bounded exponential delays plus jitter. Repeated method failures
temporarily reduce that method's throughput for at most five seconds. Permanent inputs and
business rejections are not retried.

## Cache and attribution safety

Cache/single-flight keys contain the API method and every sorted provider business parameter,
including destination country, language, currency, source URL, source type, and tracking ID.
DZ, FR, SA, and every other destination remain isolated by default.

Product responses are cached only after HTTP success and an authoritative provider `resp_code`
of 200. An authoritative empty result receives only the short negative TTL. Throttles,
transport failures, rejected/malformed responses, and missing response structures are never
cached as product unavailability.

Final promotion links are **not persistently cached**. Only simultaneous requests with exactly
identical provider inputs may join one in-flight generation. A different tracking ID or source
context creates a different key and provider call, preventing Customer B from receiving
Customer A's attribution. SmartMatch, Hot Product, Featured Promo, and recommendations are not
fallbacks for an exact requested product.

## Failure and observability

If the binding, object, queue, or provider remains unavailable, the request fails closed.
Cashly never bypasses the controller with uncontrolled traffic and never returns an untracked
URL while promising cashback.

Structured Worker logs contain only method, outcome, attempt count, and queue delay. Aggregate
controller metrics distinguish provider calls, success, rate limits, retry success/exhaustion,
cache hit/miss, single-flight joins/calls avoided, overload rejection, method totals, and peak
concurrency. Provider credentials, request parameters, customer identifiers, and raw payloads
are not logged.

This layer has no financial authority and does not cache balances, commissions, lifecycle
truth, withdrawals, payout state, or financial decisions.
