"use strict";
Object.defineProperty(exports, "__esModule", { value: true });
exports.AliExpressProductLinkError = void 0;
exports.isAliExpressHostname = isAliExpressHostname;
exports.canonicalAliExpressProductUrl = canonicalAliExpressProductUrl;
exports.extractAliExpressProduct = extractAliExpressProduct;
exports.parseAliExpressProductUrl = parseAliExpressProductUrl;
exports.isAliExpressProductUrl = isAliExpressProductUrl;
exports.resolveAliExpressProductLink = resolveAliExpressProductLink;
class AliExpressProductLinkError extends Error {
    reason;
    constructor(reason) {
        super(reason === 'invalid' ? 'AliExpress product link is invalid.' : 'AliExpress product link could not be resolved.');
        this.name = 'AliExpressProductLinkError';
        this.reason = reason;
    }
}
exports.AliExpressProductLinkError = AliExpressProductLinkError;
const MAX_REDIRECTS = 5;
function isAliExpressHostname(hostname) {
    const host = hostname.toLowerCase();
    return host === 'aliexpress.com' || host.endsWith('.aliexpress.com');
}
function parseSafeUrl(value) {
    try {
        const url = new URL(value.trim());
        if (url.protocol !== 'https:' || !isAliExpressHostname(url.hostname) || url.username || url.password) {
            return null;
        }
        return url;
    }
    catch {
        return null;
    }
}
function canonicalAliExpressProductUrl(productId) {
    return `https://www.aliexpress.com/item/${productId}.html`;
}
function extractAliExpressProduct(value) {
    const url = parseSafeUrl(value);
    if (!url)
        return null;
    const match = url.pathname.match(/^\/item\/([0-9]{10,30})\.html(?:\/)?$/i);
    if (!match)
        return null;
    return { productId: match[1], canonicalUrl: canonicalAliExpressProductUrl(match[1]) };
}
function parseAliExpressProductUrl(value) {
    const resolved = extractAliExpressProduct(value);
    if (!resolved)
        return null;
    return new URL(resolved.canonicalUrl);
}
function isAliExpressProductUrl(value) {
    return extractAliExpressProduct(value) !== null;
}
async function resolveAliExpressProductLink(value) {
    const direct = extractAliExpressProduct(value);
    if (direct)
        return direct;
    const initial = parseSafeUrl(value);
    if (!initial || !initial.hostname.startsWith('a.')) {
        throw new AliExpressProductLinkError('invalid');
    }
    let current = initial;
    for (let redirect = 0; redirect <= MAX_REDIRECTS; redirect += 1) {
        const resolved = extractAliExpressProduct(current.href);
        if (resolved)
            return resolved;
        let response;
        try {
            response = await fetch(current.href, { method: 'GET', redirect: 'manual' });
        }
        catch {
            throw new AliExpressProductLinkError('temporary');
        }
        if (response.status >= 300 && response.status < 400) {
            const location = response.headers.get('location');
            if (!location)
                throw new AliExpressProductLinkError('invalid');
            const next = parseSafeUrl(new URL(location, current).href);
            if (!next)
                throw new AliExpressProductLinkError('invalid');
            current = next;
            continue;
        }
        throw new AliExpressProductLinkError('invalid');
    }
    throw new AliExpressProductLinkError('invalid');
}
