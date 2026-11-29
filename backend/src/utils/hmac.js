const crypto = require("crypto");

/**
 * Resolves a dedicated HMAC secret separate from JWT signing keys.
 * Fails closed in production if HMAC_SECRET is not configured.
 */
function getHmacSecret() {
    if (process.env.HMAC_SECRET && process.env.HMAC_SECRET.trim().length > 0) {
        return process.env.HMAC_SECRET.trim();
    }
    if (process.env.NODE_ENV === "production") {
        throw new Error("HMAC_SECRET environment variable must be configured in production.");
    }
    if (!process.env.JWT_SECRET) {
        throw new Error("HMAC_SECRET or JWT_SECRET must be configured.");
    }
    // Domain-separated derived key for local development convenience only
    return crypto
        .createHmac("sha256", process.env.JWT_SECRET)
        .update("kubepay-hitl-hmac-domain-v1")
        .digest("hex");
}

function signPayload(payload) {
    const payloadStr = JSON.stringify(payload);
    return crypto
        .createHmac("sha256", getHmacSecret())
        .update(payloadStr)
        .digest("hex");
}

function verifyPayloadSignature(payload, providedSignature) {
    if (typeof providedSignature !== "string" || !/^[0-9a-f]{64}$/i.test(providedSignature)) {
        return false;
    }
    const expected = signPayload(payload);
    const providedBuf = Buffer.from(providedSignature, "hex");
    const expectedBuf = Buffer.from(expected, "hex");
    if (providedBuf.length !== expectedBuf.length) {
        return false;
    }
    return crypto.timingSafeEqual(providedBuf, expectedBuf);
}

module.exports = {
    signPayload,
    verifyPayloadSignature
};
