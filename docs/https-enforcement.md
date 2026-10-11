# HTTPS enforcement for cash-ly.com

This is a manual Cloudflare dashboard procedure. Repository tooling must not
change these zone settings.

## Enable the redirect

1. Sign in to Cloudflare, select the `cash-ly.com` zone, and open **SSL/TLS →
   Overview**. Confirm the encryption mode is not **Off** and the edge
   certificate is active.
2. Open **SSL/TLS → Edge Certificates**.
3. Turn **Always Use HTTPS** on. This setting applies at the edge to the zone's
   proxied hostnames.
4. Do not add a second origin redirect unless a separately reviewed hostname
   needs one; overlapping redirects can create loops.

Reference: <https://developers.cloudflare.com/ssl/edge-certificates/additional-options/always-use-https/>

## Verify before considering HSTS

From a network outside the Cloudflare dashboard session, verify all required
hostnames and paths:

```text
http://cash-ly.com/       -> one or more 301/302/307/308 responses ending at https://cash-ly.com/
https://cash-ly.com/      -> 200
http://www.cash-ly.com/   -> HTTPS canonical destination (normally https://cash-ly.com/)
https://www.cash-ly.com/  -> HTTPS canonical destination
```

Also verify representative application and static-asset paths, no redirect
loops, no mixed HTTP content, and valid certificates for apex and `www`.

## Staged HSTS recommendation

Only after the redirect and HTTPS behavior are proven across every required
hostname should HSTS be enabled at **SSL/TLS → Edge Certificates → HTTP Strict
Transport Security (HSTS)**.

Start conservatively:

- first stage: the shortest dashboard-supported max-age, `includeSubDomains`
  off, preload off;
- observe certificate renewal, redirects, and every in-scope hostname through
  at least one operational review window;
- increase max-age gradually (for example one month, then six months);
- enable `includeSubDomains` only after every current and future subdomain is
  guaranteed HTTPS;
- do not request preload until a long-lived policy is stable and the operational
  team accepts the difficult rollback characteristics.

HSTS can make a hostname unreachable for the advertised max-age if HTTPS later
breaks. Reference:
<https://developers.cloudflare.com/ssl/edge-certificates/additional-options/http-strict-transport-security/>
