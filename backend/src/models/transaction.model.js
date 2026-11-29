const mongoose = require('mongoose');
const { fromDecimal, toPaise } = require('../utils/money');

const transactionSchema = new mongoose.Schema({
    fromAccount: {
        type: mongoose.Schema.Types.ObjectId,
        ref: "account",
        required: [true, "Transaction must have a from account"],
        index: true
    },
    toAccount: {
        type: mongoose.Schema.Types.ObjectId,
        ref: "account",
        required: [true, "Transaction must have a to account"],
        index: true
    },
    status: {
        type: String,
        enum: {
            values: ["PENDING", "COMPLETED", "FAILED", "REVERSED"],
            message: "status can be either pending, completed, failed or reversed"
        },
        default: "PENDING"
    },
    amount: {
        type: mongoose.Schema.Types.Decimal128,
        required: [true, "Transaction must have an amount"],
        validate: {
            validator: (val) => toPaise(val) > 0,
            message: "Transaction amount must be greater than 0"
        }
    },
    idempotencyKey: {
        type: String,
        required: [true, "Transaction must have an idempotency key"],
        unique: [true, "Idempotency key must be unique"],
        index: true
    },
    remarks: {
        type: String,
        maxlength: [200, "Remarks cannot exceed 200 characters"],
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
        maxlength: [512, "User-Agent cannot exceed 512 characters"],
        default: "UNKNOWN"
    },
    deviceId: {
        type: String,
        trim: true,
        maxlength: [128, "Device ID cannot exceed 128 characters"],
        default: "UNKNOWN"
    }
}, {
    timestamps: true,
    toJSON: {
        transform: (_doc, ret) => {
            if (ret.amount !== undefined && ret.amount !== null) {
                ret.amount = fromDecimal(ret.amount);
            }
            return ret;
        }
    },
    toObject: {
        transform: (_doc, ret) => {
            if (ret.amount !== undefined && ret.amount !== null) {
                ret.amount = fromDecimal(ret.amount);
            }
            return ret;
        }
    }
});

// Compound Index 1: Optimizes Velocity Burst and 30-day Z-Score queries
transactionSchema.index({ fromAccount: 1, status: 1, createdAt: -1 });

// Compound Index 2: Optimizes New Beneficiary lookup (pair search)
transactionSchema.index({ fromAccount: 1, toAccount: 1, status: 1 });

const transactionModel = mongoose.model("transaction", transactionSchema);

module.exports = transactionModel;
