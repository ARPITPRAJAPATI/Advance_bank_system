const express = require("express");
const authMiddleware = require("../middleware/auth.middleware");
const transactionController = require("../controllers/transaction.controller");
const { transactionRateLimiter } = require("../middleware/rateLimit.middleware");

const transactionRouter = express.Router();

transactionRouter.post("/", authMiddleware.authMiddleware, transactionRateLimiter, transactionController.createTransaction);
transactionRouter.post("/verify-challenge", authMiddleware.authMiddleware, transactionRateLimiter, transactionController.verifyChallengeAndExecute);
transactionRouter.post("/withdraw", authMiddleware.authMiddleware, transactionRateLimiter, transactionController.createWithdrawalTransaction);
transactionRouter.get("/my-transactions", authMiddleware.authMiddleware, transactionController.getUserTransactions);

transactionRouter.post(
  "/system/initial-funds",
  authMiddleware.authSystemUserMiddleware,
  transactionController.createInitialFundsTransaction
);
transactionRouter.get(
  "/admin/reconcile",
  authMiddleware.authSystemUserMiddleware,
  transactionController.reconcileLedger
);

transactionRouter.get(
  "/analytics/monthly",
  authMiddleware.authMiddleware,
  transactionController.getMonthlyAnalytics
);

transactionRouter.get(
  "/:id",
  authMiddleware.authMiddleware,
  transactionController.getTransactionById
);

module.exports = transactionRouter;
