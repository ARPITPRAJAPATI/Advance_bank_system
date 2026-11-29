const mongoose = require('mongoose');
const { fromDecimal } = require('../utils/money');

const ledgerSchema = new mongoose.Schema({
    account: {
        type: mongoose.Schema.Types.ObjectId,
        ref: "account",
        required: [true, "Ledger must have an account"],
        index: true,
        immutable: true
    },
    amount: {
        type: mongoose.Schema.Types.Decimal128,
        required: [true, "Ledger must have an amount"],
        immutable: true
    },
    transaction: {
        type: mongoose.Schema.Types.ObjectId,
        ref: "transaction",
        required: [true, "Ledger must have a transaction"],
        index: true,
        immutable: true
    },
    type: {
        type: String,
        enum: {
            values: ["CREDIT", "DEBIT"],
            message: "type can be either credit or debit"
        },
        required: [true, "Ledger must have a type"],
        immutable: true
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

function preventLedgerModification() {
    throw new Error("Ledger entries cannot be modified or deleted.");
}

ledgerSchema.pre('updateOne', preventLedgerModification);
ledgerSchema.pre('deleteOne', preventLedgerModification);
ledgerSchema.pre('findOneAndUpdate', preventLedgerModification);
ledgerSchema.pre('findOneAndDelete', preventLedgerModification);
ledgerSchema.pre('remove', preventLedgerModification);
ledgerSchema.pre('deleteMany', preventLedgerModification);
ledgerSchema.pre('updateMany', preventLedgerModification);

const ledgerModel = mongoose.model("ledger", ledgerSchema);

module.exports = ledgerModel;
