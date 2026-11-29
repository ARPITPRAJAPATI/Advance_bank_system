const rateLimit = require("express-rate-limit");

const authRateLimiter = rateLimit({
    windowMs: 15 * 60 * 1000,
    max: 15,
    standardHeaders: true,
    legacyHeaders: false,
    message: {
        message: "Too many authentication attempts. Please try again in 15 minutes."
    }
});

const aiRateLimiter = rateLimit({
    windowMs: 15 * 60 * 1000,
    max: 25,
    standardHeaders: true,
    legacyHeaders: false,
    message: {
        message: "AI request rate limit exceeded. Please wait before sending more prompts."
    }
});

const transactionRateLimiter = rateLimit({
    windowMs: 60 * 1000,
    max: 60,
    standardHeaders: true,
    legacyHeaders: false,
    message: {
        message: "Too many transaction requests. Please slow down."
    }
});

module.exports = {
    authRateLimiter,
    aiRateLimiter,
    transactionRateLimiter
};
