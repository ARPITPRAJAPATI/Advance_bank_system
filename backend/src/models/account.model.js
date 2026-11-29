const mongoose = require('mongoose');
const ledgerModel = require('./ledger.model');
const { toPaise, fromPaise } = require('../utils/money');

const accountSchema = new mongoose.Schema({
  user: {
    type: mongoose.Schema.Types.ObjectId,
    ref: "user",
    required: [true, "Account must be associated with a user"],
    index: true
  },
  status: {
    type: String,
    enum: {
      values: ["ACTIVE", "FROZEN", "CLOSED"],
      message: "status can be either active, frozen or closed"
    },
    default: "ACTIVE"
  },
  currency: {
    type: String,
    required: [true, "currency is required for creating account"],
    default: "INR"
  },
  // Explicit version & timestamp fields so Mongoose strict mode does NOT strip write-locks
  version: {
    type: Number,
    default: 0
  },
  lastTransactionAt: {
    type: Date,
    default: null
  }
}, { timestamps: true });

accountSchema.index({
  user: 1,
  status: 1
});

/**
 * Computes exact account balance in INR using integer paise arithmetic.
 * Accepts an optional Mongoose session so balance reads participate in transaction snapshot isolation.
 */
accountSchema.methods.getBalance = async function (session = null) {
  const agg = ledgerModel.aggregate([
    {
      $match: { account: this._id }
    },
    {
      $group: {
        _id: null,
        totalDebit: {
          $sum: {
            $cond: [
              { $eq: ["$type", "DEBIT"] },
              "$amount",
              0
            ]
          }
        },
        totalCredit: {
          $sum: {
            $cond: [
              { $eq: ["$type", "CREDIT"] },
              "$amount",
              0
            ]
          }
        }
      }
    }
  ]);

  if (session) {
    agg.session(session);
  }

  const balanceData = await agg;
  const debitPaise = toPaise(balanceData[0]?.totalDebit || 0);
  const creditPaise = toPaise(balanceData[0]?.totalCredit || 0);

  return fromPaise(creditPaise - debitPaise);
};

const accountModel = mongoose.model("account", accountSchema);

module.exports = accountModel;
