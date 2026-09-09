"use strict";
Object.defineProperty(exports, "__esModule", { value: true });
exports.AffiliateLinkGenerationError = exports.SmartAffiliateLinkError = exports.AFFILIATE_OFFER_VARIANTS = exports.AFFILIATE_PROMOTION_LINK_TYPE = exports.DEFAULT_ALIEXPRESS_SHIP_TO_COUNTRY = exports.DEFAULT_ALIEXPRESS_TRACKING_ID = void 0;
exports.generateAffiliateLinks = generateAffiliateLinks;
exports.generateAffiliateLink = generateAffiliateLink;
exports.generateSmartAffiliateOffers = generateSmartAffiliateOffers;
const client_1 = require("./client");
const url_1 = require("./url");
const affiliate_products_1 = require("./affiliate-products");
const url_2 = require("./url");
const AFFILIATE_LINK_GENERATE_METHOD = 'aliexpress.affiliate.link.generate';
exports.DEFAULT_ALIEXPRESS_TRACKING_ID = 'bot';
exports.DEFAULT_ALIEXPRESS_SHIP_TO_COUNTRY = 'DZ';
exports.AFFILIATE_PROMOTION_LINK_TYPE = 0;
exports.AFFILIATE_OFFER_VARIANTS = [
    { key: 'standard', label: '⭐ Standard Offer', sourceType: null },
    { key: 'source_561', label: '⚡ Super Deals', sourceType: '561' },
    { key: 'source_620', label: 'Alternative Offer', sourceType: '620' },
];
class SmartAffiliateLinkError extends Error {
    reason;
    constructor(reason) {
        super('AliExpress cashback offer could not be generated.');
        this.name = 'SmartAffiliateLinkError';
        this.reason = reason;
    }
}
exports.SmartAffiliateLinkError = SmartAffiliateLinkError;
class AffiliateLinkGenerationError extends Error {
    reason;
    constructor(reason) {
        super('AliExpress affiliate link could not be generated.');
        this.name = 'AffiliateLinkGenerationError';
        this.reason = reason;
    }
}
exports.AffiliateLinkGenerationError = AffiliateLinkGenerationError;
function generateAffiliateLinks(env, request) {
    const businessParameters = {
        promotion_link_type: request.promotionLinkType,
        source_values: request.sourceValues,
        tracking_id: request.trackingId,
    };
    if (request.shipToCountry) {
        businessParameters.ship_to_country = request.shipToCountry;
    }
    return (0, client_1.callAliExpress)(AFFILIATE_LINK_GENERATE_METHOD, businessParameters, env);
}
function getAffiliateLinkSettings(env) {
    const trackingId = env.ALIEXPRESS_TRACKING_ID?.trim() ||
        exports.DEFAULT_ALIEXPRESS_TRACKING_ID;
    const shipToCountry = (env.ALIEXPRESS_SHIP_TO_COUNTRY?.trim() ||
        exports.DEFAULT_ALIEXPRESS_SHIP_TO_COUNTRY).toUpperCase();
    if (!/^[A-Za-z0-9_-]{1,100}$/.test(trackingId) ||
        !/^[A-Z]{2}$/.test(shipToCountry)) {
        throw new AffiliateLinkGenerationError('invalid_configuration');
    }
    return { trackingId, shipToCountry };
}
function getPromotionLinks(response) {
    const promotionLinks = response.aliexpress_affiliate_link_generate_response?.resp_result
        ?.result?.promotion_links?.promotion_link;
    if (!promotionLinks) {
        return [];
    }
    return Array.isArray(promotionLinks)
        ? promotionLinks
        : [promotionLinks];
}
async function generateAffiliateLink(sourceUrl, env) {
    const parsedSourceUrl = (0, url_1.parseAliExpressProductUrl)(sourceUrl);
    if (!parsedSourceUrl) {
        throw new AffiliateLinkGenerationError('invalid_source_url');
    }
    const { trackingId, shipToCountry } = getAffiliateLinkSettings(env);
    let apiResult;
    try {
        apiResult = await generateAffiliateLinks(env, {
            promotionLinkType: exports.AFFILIATE_PROMOTION_LINK_TYPE,
            sourceValues: parsedSourceUrl.href,
            trackingId,
            shipToCountry,
        });
    }
    catch {
        throw new AffiliateLinkGenerationError('request_failed');
    }
    const response = apiResult.data.aliexpress_affiliate_link_generate_response
        ?.resp_result;
    const responseCode = String(response?.resp_code ??
        apiResult.data.error_response?.code ??
        apiResult.data.code ??
        '');
    if (apiResult.httpStatus < 200 || apiResult.httpStatus >= 300) {
        throw new AffiliateLinkGenerationError('request_failed');
    }
    if (responseCode !== '200') {
        throw new AffiliateLinkGenerationError('api_rejected');
    }
    const promotionLink = getPromotionLinks(apiResult.data)[0];
    const affiliateUrl = promotionLink?.promotion_link?.trim();
    if (!affiliateUrl) {
        throw new AffiliateLinkGenerationError('missing_promotion_link');
    }
    try {
        const parsedAffiliateUrl = new URL(affiliateUrl);
        if (parsedAffiliateUrl.protocol !== 'https:') {
            throw new Error('Affiliate URL must use HTTPS.');
        }
    }
    catch {
        throw new AffiliateLinkGenerationError('missing_promotion_link');
    }
    return {
        affiliateUrl,
        sourceValue: promotionLink.source_value?.trim() || null,
        trackingId,
        shipToCountry,
        promotionLinkType: exports.AFFILIATE_PROMOTION_LINK_TYPE,
    };
}
function variantSourceUrl(productId, sourceType) {
    const url = new URL(`https://www.aliexpress.com/item/${productId}.html`);
    if (sourceType)
        url.searchParams.set('sourceType', sourceType);
    return url.href;
}
async function generateSmartAffiliateOffers(sourceUrl, env) {
    let resolved;
    try {
        resolved = await (0, url_2.resolveAliExpressProductLink)(sourceUrl);
    }
    catch (error) {
        if (error.reason === 'temporary') {
            throw new SmartAffiliateLinkError('temporary_failure');
        }
        throw new SmartAffiliateLinkError('invalid_link');
    }
    const eligibility = await (0, affiliate_products_1.checkAffiliateEligibility)(resolved.productId, env);
    if (eligibility.kind === 'non_affiliate') {
        throw new SmartAffiliateLinkError('non_affiliate');
    }
    if (eligibility.kind !== 'eligible') {
        throw new SmartAffiliateLinkError('temporary_failure');
    }
    const generated = await Promise.all(exports.AFFILIATE_OFFER_VARIANTS.map(async (variant) => {
        try {
            const link = await generateAffiliateLink(variantSourceUrl(resolved.productId, variant.sourceType), env);
            return { ...link, key: variant.key, label: variant.label };
        }
        catch {
            return null;
        }
    }));
    const offers = generated.filter((value) => value !== null);
    if (offers.length === 0) {
        throw new SmartAffiliateLinkError('temporary_failure');
    }
    return offers;
}
