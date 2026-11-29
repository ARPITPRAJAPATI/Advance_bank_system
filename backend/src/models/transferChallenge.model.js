const mongoose = require("mongoose");

const transferChallengeSchema = new mongoose.Schema(
    {
        user: {
            type: mongoose.Schema.Types.ObjectId,
            ref: "user",
            required: true,
            index: true
        },
        fromAccount: {
            type: mongoose.Schema.Types.ObjectId,
            ref: "account",
            required: true
        },
        toAccount: {
            type: mongoose.Schema.Types.ObjectId,
            ref: "account",
            required: true
        },
        amount: {
            type: Number,
            required: true
        },
        idempotencyKey: {
            type: String,
            required: true
        },
        remarks: {
            type: String,
            maxlength: 200,
            trim: true,
            default: ""
        },
        ipAddress: {
            type: String,
            trim: true,
            default: "UNKNOWN"
        },
        userAgent: {
            type: String,
            trim: true,
            maxlength: 512,
            default: "UNKNOWN"
        },
        deviceId: {
            type: String,
            trim: true,
            maxlength: 128,
            default: "UNKNOWN"
        },
        otpHash: {
            type: String,
            required: true
        },
        attempts: {
            type: Number,
            default: 0
        },
        status: {
            type: String,
            enum: ["PENDING", "VERIFIED", "EXPIRED", "FAILED"],
            default: "PENDING"
        },
        riskScore: {
            type: Number,
            required: true
        },
        reasons: [{ type: String }],
        aiVerdict: {
            type: mongoose.Schema.Types.Mixed,
            default: null
        },
        expiresAt: {
            type: Date,
            required: true,
            // MongoDB TTL Index: 5 minute baad database se document automatically delete ho jayega!
            index: { expires: 0 }
        }
    },
    { timestamps: true }
);

const transferChallengeModel = mongoose.model("transferChallenge", transferChallengeSchema);

module.exports = transferChallengeModel;