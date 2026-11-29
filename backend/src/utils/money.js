const mongoose = require("mongoose");

/**
 * Normalizes a Decimal128, Mongo Extended JSON {$numberDecimal}, string, or number
 * into an exact integer paise count (1 INR = 100 paise) without IEEE-754 drift.
 */
function toPaise(value) {
    if (value === null || value === undefined) return 0;

    let raw;
    if (typeof value === "object" && value.$numberDecimal !== undefined) {
        raw = String(value.$numberDecimal);
    } else if (typeof value === "object" && typeof value.toString === "function") {
        raw = value.toString();
    } else {
        raw = String(value);
    }

    const trimmed = raw.trim();
    if (!trimmed) return 0;

    const num = Number(trimmed);
    if (!Number.isFinite(num)) return NaN;

    // Split string representation to avoid binary floating-point multiplication errors (e.g. 19.99 * 100)
    const sign = trimmed.startsWith("-") ? -1 : 1;
    const unsigned = trimmed.replace(/^[+-]/, "");
    const [wholePart = "0", fracPart = ""] = unsigned.split(".");
    if (!/^\d+$/.test(wholePart) || (fracPart && !/^\d+$/.test(fracPart))) {
        return Math.round(num * 100);
    }

    const paddedFrac = (fracPart + "00").slice(0, 2);
    const extraDigit = fracPart.length > 2 ? Number(fracPart[2]) : 0;
    let paise = Number(wholePart) * 100 + Number(paddedFrac);
    if (extraDigit >= 5) paise += 1;
    return sign * paise;
}

/**
 * Validates external transfer/deposit monetary input: must be > 0 with at most 2 decimal places.
 * Returns { valid: true, paise, rupees } or { valid: false, message }.
 */
function parsePositiveMoneyInput(value) {
    if (value === undefined || value === null || value === "") {
        return { valid: false, message: "Amount must be a valid positive number greater than 0" };
    }

    const str = String(value).trim();
    if (!/^\d+(\.\d{1,2})?$/.test(str)) {
        const numeric = Number(str);
        if (!Number.isFinite(numeric) || numeric <= 0) {
            return { valid: false, message: "Amount must be a valid positive number greater than 0" };
        }
        return { valid: false, message: "Amount can have at most 2 decimal places (paise precision)" };
    }

    const paise = toPaise(str);
    if (!Number.isSafeInteger(paise) || paise <= 0) {
        return { valid: false, message: "Amount must be a valid positive number greater than 0" };
    }

    return {
        valid: true,
        paise,
        rupees: fromPaise(paise)
    };
}

function fromPaise(paise) {
    if (!Number.isFinite(paise)) return 0;
    return Number((paise / 100).toFixed(2));
}

function toDecimal128(paise) {
    return mongoose.Types.Decimal128.fromString((paise / 100).toFixed(2));
}

function fromDecimal(value) {
    if (value === null || value === undefined) return 0;
    return fromPaise(toPaise(value));
}

module.exports = {
    toPaise,
    fromPaise,
    parsePositiveMoneyInput,
    toDecimal128,
    fromDecimal
};
