const express = require("express");
const authController = require("../controllers/auth.controller");
const { authRateLimiter } = require("../middleware/rateLimit.middleware");

const router = express.Router();

router.post("/register", authRateLimiter, authController.userRegisterController);
router.post("/login", authRateLimiter, authController.userLoginController);
router.post("/logout", authController.userLogoutController);

module.exports = router;
