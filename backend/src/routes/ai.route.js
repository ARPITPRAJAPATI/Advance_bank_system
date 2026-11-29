const express = require("express");
const authMiddleware = require("../middleware/auth.middleware");
const aiController = require("../controllers/ai.controller");
const { aiRateLimiter } = require("../middleware/rateLimit.middleware");

const router = express.Router();

router.post("/chat", authMiddleware.authMiddleware, aiRateLimiter, aiController.aiChatController);
router.post("/approve-transfer", authMiddleware.authMiddleware, aiRateLimiter, aiController.approveTransferController);

module.exports = router;
