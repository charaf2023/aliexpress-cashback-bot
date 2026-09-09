"use strict";
Object.defineProperty(exports, "__esModule", { value: true });
exports.checkAffiliateEligibility = checkAffiliateEligibility;
const client_1 = require("./client");
const PRODUCT_DETAIL_METHOD = 'aliexpress.affiliate.productdetail.get';
async function checkAffiliateEligibility(productId, env) {
    const parameters = {
        product_ids: productId,
        target_currency: 'USD',
        target_language: 'EN',
        tracking_id: env.ALIEXPRESS_TRACKING_ID?.trim() || 'bot',
        country: 'DZ',
        fields: 'product_id,product_title,promotion_link,commission_rate,hot_product_commission_rate,target_sale_price,target_sale_price_currency',
    };
    let result;
    try {
        result = await (0, client_1.callAliExpress)(PRODUCT_DETAIL_METHOD, parameters, env);
    }
    catch {
        return { kind: 'temporary_failure' };
    }
    if (result.httpStatus < 200 || result.httpStatus >= 300) {
        return { kind: 'temporary_failure' };
    }
    const response = result.data.aliexpress_affiliate_productdetail_get_response?.resp_result;
    if (!response || String(response.resp_code ?? '') !== '200') {
        return { kind: 'temporary_failure' };
    }
    const raw = response.result?.products?.product;
    const products = Array.isArray(raw) ? raw : raw ? [raw] : [];
    if (products.some((product) => String(product.product_id ?? '') === productId)) {
        return { kind: 'eligible', productId };
    }
    return { kind: 'non_affiliate' };
}
