const transactionModel = require("../models/transaction.model")
const ledgerModel = require("../models/ledger.model")
const accountModel = require("../models/account.model")
const userModel = require("../models/user.model")
const emailService = require("../services/email.service")
const auditService = require("../services/audit.service")
const mongoose = require("mongoose")
const crypto = require("crypto")
const transferChallengeModel = require("../models/transferChallenge.model")
const { evaluateTransferRisk } = require("../ai/riskEngine")
const { investigateTransferWithAI } = require("../ai/fincrimeInvestigator")
const { parsePositiveMoneyInput, toPaise, fromPaise, toDecimal128, fromDecimal } = require("../utils/money")

/**
 * Extracts normalized network and device metadata from an incoming Express request.
 */
function extractRequestContext(req) {
    const forwarded = req?.headers?.["x-forwarded-for"];
    const ipAddress =
        (typeof forwarded === "string" && forwarded.split(",")[0].trim()) ||
        req?.socket?.remoteAddress ||
        req?.ip ||
        "UNKNOWN";
    const userAgent = req?.headers?.["user-agent"]?.trim() || "UNKNOWN";
    const deviceId = req?.headers?.["x-device-id"]?.trim() || "UNKNOWN";
    return { ipAddress, userAgent, deviceId };
}

/**
 * Executes the ACID double-entry transfer (daily limit, balance check, ledger credit/debit, audit, email).
 * Shared cleanly between direct transfers, AI-de-escalated transfers, and OTP-verified challenges.
 */
async function executeAtomicTransfer({
    fromUserAccount,
    toAccount,
    numericAmount,
    idempotencyKey,
    remarks = "",
    ipAddress = "UNKNOWN",
    userAgent = "UNKNOWN",
    deviceId = "UNKNOWN",
    req
}) {
    const fromAccount = fromUserAccount._id;
    const transferPaise = toPaise(numericAmount);
    const amountDecimal = toDecimal128(transferPaise);
    const session = await mongoose.startSession();
    session.startTransaction();

    let transaction;

    try {
        // Real MongoDB write-lock on the sender account document ($inc version exists in schema)
        await accountModel.findOneAndUpdate(
            { _id: fromAccount },
            { $inc: { version: 1 }, $set: { lastTransactionAt: new Date() } },
            { session }
        );

        const startOfToday = new Date();
        startOfToday.setHours(0, 0, 0, 0);

        const todaysDebits = await transactionModel.aggregate([
            {
                $match: {
                    fromAccount: fromUserAccount._id,
                    status: "COMPLETED",
                    createdAt: { $gte: startOfToday }
                }
            },
            {
                $group: {
                    _id: null,
                    totalToday: { $sum: "$amount" }
                }
            }
        ]).session(session);

        const spentTodayPaise = toPaise(todaysDebits[0]?.totalToday || 0);
        const DAILY_LIMIT_PAISE = 50000 * 100;

        if (spentTodayPaise + transferPaise > DAILY_LIMIT_PAISE) {
            await session.abortTransaction();
            session.endSession();
            return {
                ok: false,
                statusCode: 400,
                body: {
                    message: `Daily transfer limit exceeded. Max daily limit: ₹${fromPaise(DAILY_LIMIT_PAISE)}. Already spent today: ₹${fromPaise(spentTodayPaise)}. Attempted: ₹${numericAmount}`
                }
            };
        }

        const balance = await fromUserAccount.getBalance(session);
        if (toPaise(balance) < transferPaise) {
            await session.abortTransaction();
            session.endSession();
            return {
                ok: false,
                statusCode: 400,
                body: {
                    message: `Insufficient balance. Current balance is ${balance}. Required amount is ${numericAmount}`
                }
            };
        }

        const [txn] = await transactionModel.create([{
            fromAccount,
            toAccount,
            amount: amountDecimal,
            idempotencyKey,
            remarks,
            ipAddress,
            userAgent,
            deviceId,
            status: "PENDING"
        }], { session });

        transaction = txn;

        await ledgerModel.create([{
            account: toAccount,
            amount: amountDecimal,
            transaction: transaction._id,
            type: "CREDIT"
        }], { session });

        await ledgerModel.create([{
            account: fromAccount,
            amount: amountDecimal,
            transaction: transaction._id,
            type: "DEBIT"
        }], { session });

        transaction.status = "COMPLETED";
        await transaction.save({ session });

        await session.commitTransaction();
        session.endSession();

        await auditService.logAudit({
            user: req.user._id,
            action: 'TRANSFER_SUCCESS',
            account: fromAccount,
            details: {
                amount: numericAmount,
                toAccount,
                transactionId: transaction._id,
                idempotencyKey,
                remarks
            },
            req
        });
    } catch (err) {
        await session.abortTransaction();
        session.endSession();

        if (err.code === 11000) {
            const existingTxn = await transactionModel.findOne({ idempotencyKey });
            return {
                ok: false,
                statusCode: 200,
                body: {
                    message: "Transaction already processed (concurrent request handled)",
                    transaction: existingTxn
                }
            };
        }

        console.error("Atomic transfer failed:", err);
        await auditService.logAudit({
            user: req.user._id,
            action: 'TRANSFER_FAILED',
            account: fromAccount,
            details: {
                amount: numericAmount,
                toAccount,
                error: err.message
            },
            status: 'FAILED',
            req
        });

        return {
            ok: false,
            statusCode: 500,
            body: {
                message: "Transaction failed to process"
            }
        };
    }

    try {
        await emailService.sendTransactionEmail(
            req.user.email,
            req.user.name,
            numericAmount,
            toAccount
        );
    } catch (emailErr) {
        console.error("Email notification error (non-blocking):", emailErr.message);
    }

    return { ok: true, transaction };
}

async function createTransaction(req, res) {
    const { fromAccount, toAccount, amount, idempotencyKey, remarks } = req.body;
    const { ipAddress, userAgent, deviceId } = extractRequestContext(req);
    const safeRemarks = typeof remarks === "string" ? remarks.trim().slice(0, 200) : "";

    
    if (!fromAccount || !toAccount || amount === undefined || !idempotencyKey) {
        return res.status(400).json({
            message: "fromAccount, toAccount, amount and idempotencyKey are required"
        });
    }

    
    const parsedMoney = parsePositiveMoneyInput(amount);
    if (!parsedMoney.valid) {
        return res.status(400).json({
            message: parsedMoney.message
        });
    }
    const numericAmount = parsedMoney.rupees;

    
    if (fromAccount.toString() === toAccount.toString()) {
        return res.status(400).json({
            message: "Sender and receiver accounts cannot be the same"
        });
    }

    
    const fromUserAccount = await accountModel.findOne({
        _id: fromAccount,
        user: req.user._id
    });

    if (!fromUserAccount) {
        return res.status(404).json({
            message: "Sender account not found or does not belong to you"
        });
    }

    
    const toUserAccount = await accountModel.findOne({ _id: toAccount });
    if (!toUserAccount) {
        return res.status(404).json({
            message: "Receiver account not found"
        });
    }

    
    const isTransactonAlreadyExists = await transactionModel.findOne({ idempotencyKey });

    if (isTransactonAlreadyExists) {
        
        const isMatching =
            isTransactonAlreadyExists.fromAccount.toString() === fromAccount.toString() &&
            isTransactonAlreadyExists.toAccount.toString() === toAccount.toString() &&
            toPaise(isTransactonAlreadyExists.amount) === parsedMoney.paise;

        if (!isMatching) {
            return res.status(409).json({
                message: "Idempotency Conflict: An existing transaction with this idempotencyKey was found, but the transaction parameters (amount, sender, or receiver) do not match."
            });
        }

        if (isTransactonAlreadyExists.status === "COMPLETED") {
            return res.status(200).json({
                message: "Transaction already processed",
                transaction: isTransactonAlreadyExists
            });
        }
        if (isTransactonAlreadyExists.status === "PENDING") {
            return res.status(200).json({
                message: "Transaction is still processing"
            });
        }
        if (isTransactonAlreadyExists.status === "FAILED") {
            return res.status(200).json({
                message: "Transaction processing failed, please retry"
            });
        }
    }
    
    if (fromUserAccount.status !== "ACTIVE" || toUserAccount.status !== "ACTIVE") {
        return res.status(400).json({
            message: "Both fromAccount and toAccount must be ACTIVE to process transaction"
        });
    }

    // Pre-flight balance check before starting database write session
    const preFlightBalance = await fromUserAccount.getBalance();
    if (toPaise(preFlightBalance) < parsedMoney.paise) {
        return res.status(400).json({
            message: `Insufficient balance. Current balance is ${preFlightBalance}. Required amount is ${numericAmount}`
        });
    }

    // Tier-0 Deterministic Risk Evaluation (< 5ms)
    const risk = await evaluateTransferRisk({
        fromAccountId: fromAccount,
        toAccountId: toAccount,
        amount: numericAmount,
        currentBalance: preFlightBalance,
        ipAddress,
        userAgent,
        deviceId
    });

    let aiVerdict = null;

    // If High Risk (Score >= 40), invoke Tier-1 AI Investigator + Policy RAG
    if (risk.requiresAIInvestigation) {
        const populatedToAccount = await accountModel
            .findById(toAccount)
            .populate("user", "name email");

        aiVerdict = await investigateTransferWithAI({
            senderUser: req.user,
            fromAccountId: fromAccount,
            toAccount: populatedToAccount,
            amount: numericAmount,
            currentBalance: preFlightBalance,
            riskScore: risk.riskScore,
            reasons: risk.reasons,
            remarks: safeRemarks,
            ipAddress,
            userAgent,
            deviceId,
            lastSession: risk.breakdown?.deviceAndIp?.lastSession || null
        });

        // CASE 1: AI De-escalation (False Positive Suppression) -> proceed without OTP
        if (aiVerdict.decision === "DE_ESCALATE_ALLOW") {
            await auditService.logAudit({
                user: req.user._id,
                action: 'TRANSFER_DE_ESCALATED_BY_AI',
                account: fromAccount,
                details: {
                    amount: numericAmount,
                    toAccount,
                    originalRiskScore: risk.riskScore,
                    aiReasoning: aiVerdict.reasoning,
                    typology: aiVerdict.typology,
                    evalTimeMs: aiVerdict.evalTimeMs
                },
                status: 'SUCCESS',
                req
            });
        }
        // CASE 2: Emergency Freeze (Severe Malicious Attack)
        else if (aiVerdict.decision === "EMERGENCY_FREEZE") {
            fromUserAccount.status = "FROZEN";
            await fromUserAccount.save();

            await auditService.logAudit({
                user: req.user._id,
                action: 'ACCOUNT_FROZEN_BY_AI',
                account: fromAccount,
                details: {
                    amount: numericAmount,
                    toAccount,
                    aiReasoning: aiVerdict.reasoning,
                    sarDraft: aiVerdict.sarDraft
                },
                status: 'FROZEN',
                req
            });

            return res.status(403).json({
                status: "ACCOUNT_FROZEN",
                message: "Critical security violation detected. Account has been automatically FROZEN for your protection.",
                reason: aiVerdict.reasoning
            });
        }
        // CASE 3: Step-Up Challenge Required (Default / Suspicious Mule / ATO)
        else {
            const rawOtp = crypto.randomInt(100000, 999999).toString();
            const otpHash = crypto.createHash("sha256").update(rawOtp).digest("hex");

            const challenge = await transferChallengeModel.create({
                user: req.user._id,
                fromAccount,
                toAccount,
                amount: numericAmount,
                idempotencyKey,
                remarks: safeRemarks,
                ipAddress,
                userAgent,
                deviceId,
                otpHash,
                riskScore: risk.riskScore,
                reasons: risk.reasons,
                aiVerdict,
                expiresAt: new Date(Date.now() + 5 * 60 * 1000)
            });

            try {
                await emailService.sendTransferOtpEmail(
                    req.user.email,
                    req.user.name,
                    rawOtp,
                    numericAmount,
                    toAccount
                );
            } catch (emailErr) {
                console.error("Failed to dispatch challenge email:", emailErr.message);
            }

            await auditService.logAudit({
                user: req.user._id,
                action: 'TRANSFER_CHALLENGE_TRIGGERED',
                account: fromAccount,
                details: {
                    challengeId: challenge._id,
                    amount: numericAmount,
                    toAccount,
                    riskScore: risk.riskScore,
                    aiVerdict: aiVerdict.decision,
                    aiReasoning: aiVerdict.reasoning,
                    sarDraft: aiVerdict.sarDraft
                },
                status: 'FLAGGED',
                req
            });

            return res.status(403).json({
                status: "CHALLENGE_REQUIRED",
                message: "Unusual transfer activity detected. A 6-digit verification code has been sent to your registered email.",
                challengeId: challenge._id,
                expiresInSeconds: 300,
                riskScore: risk.riskScore,
                riskLevel: risk.riskLevel,
                aiTypology: aiVerdict.typology,
                aiReasoning: aiVerdict.reasoning,
                reasons: risk.reasons
            });
        }
    }

    const result = await executeAtomicTransfer({
        fromUserAccount,
        toAccount,
        numericAmount,
        idempotencyKey,
        remarks: safeRemarks,
        ipAddress,
        userAgent,
        deviceId,
        req
    });

    if (!result.ok) {
        return res.status(result.statusCode).json(result.body);
    }

    return res.status(201).json({
        message: "Transaction completed successfully",
        transaction: result.transaction,
        risk: {
            score: risk.riskScore,
            level: risk.riskLevel,
            evalTimeMs: risk.evalTimeMs,
            aiDecision: aiVerdict?.decision || "SKIPPED_CLEAN"
        }
    });
}

/**
 * Verifies the Step-Up Email OTP challenge and executes the ACID transfer atomically.
 * Route: POST /api/v1/transactions/verify-challenge
 */
async function verifyChallengeAndExecute(req, res) {
    const { challengeId, otp } = req.body;

    if (!challengeId || !otp) {
        return res.status(400).json({
            message: "challengeId and otp are required"
        });
    }

    if (!mongoose.isValidObjectId(challengeId)) {
        return res.status(400).json({ message: "Invalid challengeId format" });
    }

    const challenge = await transferChallengeModel.findOne({
        _id: challengeId,
        user: req.user._id
    });

    if (!challenge) {
        return res.status(404).json({
            message: "Verification challenge not found or expired"
        });
    }

    if (challenge.status !== "PENDING") {
        return res.status(400).json({
            message: `Challenge has already been marked as ${challenge.status}`
        });
    }

    if (Date.now() > challenge.expiresAt.getTime()) {
        challenge.status = "EXPIRED";
        await challenge.save();
        return res.status(410).json({
            message: "Verification code has expired. Please initiate the transfer again."
        });
    }

    if (challenge.attempts >= 3) {
        challenge.status = "FAILED";
        await challenge.save();
        return res.status(429).json({
            message: "Maximum OTP verification attempts exceeded. Please initiate a new transfer."
        });
    }

    const submittedHash = crypto
        .createHash("sha256")
        .update(String(otp).trim())
        .digest("hex");

    const isOtpValid = crypto.timingSafeEqual(
        Buffer.from(submittedHash, "hex"),
        Buffer.from(challenge.otpHash, "hex")
    );

    if (!isOtpValid) {
        challenge.attempts += 1;
        if (challenge.attempts >= 3) {
            challenge.status = "FAILED";
        }
        await challenge.save();

        const remaining = Math.max(0, 3 - challenge.attempts);
        return res.status(400).json({
            message: remaining > 0
                ? `Invalid OTP. ${remaining} attempt(s) remaining.`
                : "Invalid OTP. Maximum attempts exceeded; challenge locked."
        });
    }

    // Atomically claim PENDING -> VERIFIED to prevent concurrent double-execution
    const claimed = await transferChallengeModel.findOneAndUpdate(
        { _id: challenge._id, status: "PENDING" },
        { $set: { status: "VERIFIED" } },
        { new: true }
    );

    if (!claimed) {
        return res.status(409).json({
            message: "Challenge is already being processed or completed"
        });
    }

    const fromUserAccount = await accountModel.findOne({
        _id: challenge.fromAccount,
        user: req.user._id
    });
    const toUserAccount = await accountModel.findById(challenge.toAccount);

    if (!fromUserAccount || !toUserAccount) {
        return res.status(404).json({
            message: "Sender or receiver account no longer exists"
        });
    }

    if (fromUserAccount.status !== "ACTIVE" || toUserAccount.status !== "ACTIVE") {
        return res.status(400).json({
            message: "Both sender and receiver accounts must be ACTIVE to complete transfer"
        });
    }

    const result = await executeAtomicTransfer({
        fromUserAccount,
        toAccount: challenge.toAccount,
        numericAmount: challenge.amount,
        idempotencyKey: challenge.idempotencyKey,
        remarks: challenge.remarks,
        ipAddress: challenge.ipAddress,
        userAgent: challenge.userAgent,
        deviceId: challenge.deviceId,
        req
    });

    if (!result.ok) {
        return res.status(result.statusCode).json(result.body);
    }

    await auditService.logAudit({
        user: req.user._id,
        action: 'TRANSFER_CHALLENGE_VERIFIED',
        account: challenge.fromAccount,
        details: {
            challengeId: challenge._id,
            transactionId: result.transaction._id,
            amount: challenge.amount,
            toAccount: challenge.toAccount
        },
        status: 'SUCCESS',
        req
    });

    return res.status(200).json({
        message: "OTP verified and transaction completed successfully",
        transaction: result.transaction
    });
}

async function createInitialFundsTransaction(req, res) {
    const { toAccount, amount, idempotencyKey } = req.body;

    
    if (!toAccount || amount === undefined || !idempotencyKey) {
        return res.status(400).json({
            message: "toAccount, amount and idempotencyKey are required"
        });
    }

    
    const parsedMoney = parsePositiveMoneyInput(amount);
    if (!parsedMoney.valid) {
        return res.status(400).json({
            message: parsedMoney.message
        });
    }
    const numericAmount = parsedMoney.rupees;

    const existing = await transactionModel.findOne({ idempotencyKey });
    if (existing) {
        return res.status(200).json({
            message: "Transaction already processed",
            transaction: existing
        });
    }

    const toUserAccount = await accountModel.findOne({ _id: toAccount });
    if (!toUserAccount) {
        return res.status(404).json({ message: "toAccount not found" });
    }

    if (toUserAccount.status !== "ACTIVE") {
        return res.status(400).json({ message: "Target account is not ACTIVE" });
    }

    const fromUserAccount = await accountModel.findOne({ user: req.user._id });
    if (!fromUserAccount) {
        return res.status(400).json({ message: "System liquidity account not found" });
    }

    const amountDecimal = toDecimal128(parsedMoney.paise);

    const session = await mongoose.startSession();

    try {
        session.startTransaction();

        const [txn] = await transactionModel.create([{
            fromAccount: fromUserAccount._id,
            toAccount,
            amount: amountDecimal,
            idempotencyKey,
            status: "PENDING"
        }], { session });

        await ledgerModel.create([{
            account: fromUserAccount._id,
            amount: amountDecimal,
            transaction: txn._id,
            type: "DEBIT"
        }], { session });

        await ledgerModel.create([{
            account: toAccount,
            amount: amountDecimal,
            transaction: txn._id,
            type: "CREDIT"
        }], { session });

        txn.status = "COMPLETED";
        await txn.save({ session });

        await session.commitTransaction();
        session.endSession();

        return res.status(201).json({
            message: "Initial funds transaction completed successfully",
            transaction: txn
        });

    } catch (err) {
        await session.abortTransaction();
        session.endSession();

        if (err.code === 11000) {
            const existingTxn = await transactionModel.findOne({ idempotencyKey });
            return res.status(200).json({
                message: "Transaction already processed",
                transaction: existingTxn
            });
        }

        console.error("Initial funds transaction failed:", err);
        return res.status(500).json({
            message: "Transaction failed"
        });
    }
}

async function createWithdrawalTransaction(req, res) {
    const { fromAccount, amount, idempotencyKey } = req.body;

    if (!fromAccount || amount === undefined || !idempotencyKey) {
        return res.status(400).json({
            message: "fromAccount, amount and idempotencyKey are required"
        });
    }

    const parsedMoney = parsePositiveMoneyInput(amount);
    if (!parsedMoney.valid) {
        return res.status(400).json({
            message: parsedMoney.message
        });
    }
    const numericAmount = parsedMoney.rupees;

    const userAccount = await accountModel.findOne({
        _id: fromAccount,
        user: req.user._id
    });

    if (!userAccount) {
        return res.status(404).json({
            message: "Account not found or does not belong to you"
        });
    }

    if (userAccount.status !== "ACTIVE") {
        return res.status(400).json({
            message: "Account must be ACTIVE to withdraw funds"
        });
    }

    const existing = await transactionModel.findOne({ idempotencyKey });
    if (existing) {
        const isMatching =
            existing.fromAccount.toString() === userAccount._id.toString() &&
            toPaise(existing.amount) === parsedMoney.paise;

        if (!isMatching) {
            return res.status(409).json({
                message: "Idempotency Conflict: An existing transaction with this idempotencyKey was found, but withdrawal parameters (amount or account) do not match."
            });
        }

        return res.status(200).json({
            message: "Withdrawal already processed",
            transaction: existing
        });
    }

    const systemUser = await userModel.findOne({ systemUser: true }).select("_id");
    const systemAccount = systemUser
        ? await accountModel.findOne({ user: systemUser._id })
        : null;

    if (!systemAccount) {
        return res.status(500).json({
            message: "System cash settlement account not found"
        });
    }

    const amountDecimal = toDecimal128(parsedMoney.paise);
    const session = await mongoose.startSession();
    session.startTransaction();

    let transaction;
    try {
        await accountModel.findOneAndUpdate(
            { _id: userAccount._id },
            { $inc: { version: 1 }, $set: { lastTransactionAt: new Date() } },
            { session }
        );

        const balance = await userAccount.getBalance(session);
        if (toPaise(balance) < parsedMoney.paise) {
            await session.abortTransaction();
            session.endSession();
            return res.status(400).json({
                message: `Insufficient balance for withdrawal. Current balance: ${balance}, Requested: ${numericAmount}`
            });
        }

        const [txn] = await transactionModel.create([{
            fromAccount: userAccount._id,
            toAccount: systemAccount._id,
            amount: amountDecimal,
            idempotencyKey,
            status: "PENDING"
        }], { session });

        transaction = txn;

        await ledgerModel.create([{
            account: userAccount._id,
            amount: amountDecimal,
            transaction: transaction._id,
            type: "DEBIT"
        }], { session });

        await ledgerModel.create([{
            account: systemAccount._id,
            amount: amountDecimal,
            transaction: transaction._id,
            type: "CREDIT"
        }], { session });

        transaction.status = "COMPLETED";
        await transaction.save({ session });

        await session.commitTransaction();
        session.endSession();

        await auditService.logAudit({
            user: req.user._id,
            action: 'WITHDRAWAL_SUCCESS',
            account: userAccount._id,
            details: {
                amount: numericAmount,
                transactionId: transaction._id,
                idempotencyKey
            },
            req
        });

    } catch (err) {
        await session.abortTransaction();
        session.endSession();

        if (err.code === 11000) {
            const existingTxn = await transactionModel.findOne({ idempotencyKey });
            return res.status(200).json({
                message: "Withdrawal already processed",
                transaction: existingTxn
            });
        }

        console.error("Withdrawal failed:", err);
        await auditService.logAudit({
            user: req.user._id,
            action: 'TRANSFER_FAILED',
            account: userAccount._id,
            details: {
                type: 'WITHDRAWAL',
                amount: numericAmount,
                error: err.message
            },
            status: 'FAILED',
            req
        });

        return res.status(500).json({
            message: "Withdrawal failed to process"
        });
    }

    try {
        await emailService.sendTransactionEmail(
            req.user.email,
            req.user.name,
            numericAmount,
            "CASH_WITHDRAWAL"
        );
    } catch (emailErr) {
        console.error("Email notification error (non-blocking):", emailErr.message);
    }

    return res.status(201).json({
        message: "Withdrawal completed successfully",
        transaction
    });
}

async function getUserTransactions(req, res) {
    try {
        const {
            page = 1,
            limit = 10,
            type, 
            status, 
            startDate,
            endDate
        } = req.query;

        const accounts = await accountModel.find({ user: req.user._id });
        const accountIds = accounts.map(acc => acc._id);

        if (accountIds.length === 0) {
            return res.status(200).json({
                transactions: [],
                pagination: { total: 0, page: Number(page), limit: Number(limit), totalPages: 0 }
            });
        }

        
        let filter = {};

        const upperType = type ? type.toUpperCase() : null;
        if (upperType === "DEBIT") {
            filter.fromAccount = { $in: accountIds };
        } else if (upperType === "CREDIT") {
            filter.toAccount = { $in: accountIds };
        } else {
            
            filter.$or = [
                { fromAccount: { $in: accountIds } },
                { toAccount: { $in: accountIds } }
            ];
        }

        
        if (status) {
            filter.status = status.toUpperCase();
        }

        
        if (startDate || endDate) {
            filter.createdAt = {};
            if (startDate) filter.createdAt.$gte = new Date(startDate);
            if (endDate) {
                const end = new Date(endDate);
                end.setHours(23, 59, 59, 999);
                filter.createdAt.$lte = end;
            }
        }

        const pageNum = Math.max(1, parseInt(page));
        const limitNum = Math.max(1, parseInt(limit));
        const skip = (pageNum - 1) * limitNum;

        const [total, transactions] = await Promise.all([
            transactionModel.countDocuments(filter),
            transactionModel.find(filter)
                .sort({ createdAt: -1 })
                .skip(skip)
                .limit(limitNum)
                .populate('fromAccount', 'currency status')
                .populate('toAccount', 'currency status')
        ]);

        return res.status(200).json({
            transactions,
            pagination: {
                total,
                page: pageNum,
                limit: limitNum,
                totalPages: Math.ceil(total / limitNum)
            }
        });

    } catch (err) {
        console.error("Failed to fetch transactions:", err);
        return res.status(500).json({
            message: "Failed to fetch transactions"
        });
    }
}

async function getTransactionById(req, res) {
    try {
        const { id } = req.params;

        const transaction = await transactionModel.findById(id)
            .populate('fromAccount')
            .populate('toAccount');

        if (!transaction) {
            return res.status(404).json({ message: "Transaction not found" });
        }

        
        const userAccounts = await accountModel.find({ user: req.user._id });
        const userAccountIds = userAccounts.map(a => a._id.toString());

        const isSender = userAccountIds.includes(transaction.fromAccount._id.toString());
        const isReceiver = userAccountIds.includes(transaction.toAccount._id.toString());

        
        if (!isSender && !isReceiver && !req.user.systemUser) {
            return res.status(403).json({
                message: "You are not authorized to view this transaction"
            });
        }

        
        const ledgerEntries = await ledgerModel.find({ transaction: transaction._id });

        return res.status(200).json({
            transaction,
            receipt: {
                direction: isSender ? "DEBIT" : "CREDIT",
                ledgerAudit: ledgerEntries
            }
        });

    } catch (err) {
        console.error("Failed to fetch transaction details:", err);
        return res.status(500).json({
            message: "Failed to fetch transaction details"
        });
    }
}
async function getMonthlyAnalytics(req, res) {
    try {
        const { accountId, month, year } = req.query;

        if (!accountId) {
            return res.status(400).json({ message: "accountId query parameter is required" });
        }

        
        const account = await accountModel.findOne({ _id: accountId, user: req.user._id });
        if (!account) {
            return res.status(404).json({ message: "Account not found or does not belong to you" });
        }

        
        const currentYear = year ? parseInt(year) : new Date().getFullYear();
        const currentMonth = month ? parseInt(month) - 1 : new Date().getMonth(); 

        const startDate = new Date(currentYear, currentMonth, 1, 0, 0, 0, 0);
        const endDate = new Date(currentYear, currentMonth + 1, 0, 23, 59, 59, 999);

        
        const analytics = await ledgerModel.aggregate([
            {
                $match: {
                    account: account._id,
                    createdAt: { $gte: startDate, $lte: endDate }
                }
            },
            {
                $group: {
                    _id: null,
                    totalCredit: {
                        $sum: { $cond: [{ $eq: ["$type", "CREDIT"] }, "$amount", 0] }
                    },
                    totalDebit: {
                        $sum: { $cond: [{ $eq: ["$type", "DEBIT"] }, "$amount", 0] }
                    },
                    transactionCount: { $sum: 1 }
                }
            }
        ]);

        const creditPaise = toPaise(analytics[0]?.totalCredit || 0);
        const debitPaise = toPaise(analytics[0]?.totalDebit || 0);
        const totalCredit = fromPaise(creditPaise);
        const totalDebit = fromPaise(debitPaise);
        const netSavings = fromPaise(creditPaise - debitPaise);
        const count = analytics[0]?.transactionCount || 0;

        return res.status(200).json({
            period: {
                month: currentMonth + 1,
                year: currentYear,
                startDate,
                endDate
            },
            summary: {
                totalCredit,
                totalDebit,
                netSavings,
                transactionCount: count,
                financialHealth: netSavings >= 0 ? "SURPLUS" : "DEFICIT"
            }
        });

    } catch (err) {
        console.error("Monthly analytics error:", err);
        return res.status(500).json({
            message: "Failed to generate monthly analytics"
        });
    }
}

async function reconcileLedger(req, res) {
    try {
        
        const [globalAudit, unbalancedTransactions] = await Promise.all([
            
            ledgerModel.aggregate([
                {
                    $group: {
                        _id: null,
                        totalSystemCredits: {
                            $sum: { $cond: [{ $eq: ["$type", "CREDIT"] }, "$amount", 0] }
                        },
                        totalSystemDebits: {
                            $sum: { $cond: [{ $eq: ["$type", "DEBIT"] }, "$amount", 0] }
                        },
                        totalLedgerEntries: { $sum: 1 }
                    }
                }
            ]),

            
            ledgerModel.aggregate([
                {
                    $group: {
                        _id: "$transaction",
                        totalCredits: {
                            $sum: { $cond: [{ $eq: ["$type", "CREDIT"] }, "$amount", 0] }
                        },
                        totalDebits: {
                            $sum: { $cond: [{ $eq: ["$type", "DEBIT"] }, "$amount", 0] }
                        },
                        entryCount: { $sum: 1 }
                    }
                },
                {
                    $project: {
                        transactionId: "$_id",
                        totalCredits: 1,
                        totalDebits: 1,
                        entryCount: 1,
                        discrepancy: { $subtract: ["$totalCredits", "$totalDebits"] }
                    }
                },
                {
                    $match: {
                        $or: [
                            { discrepancy: { $ne: 0 } },
                            { entryCount: { $lt: 2 } }
                        ]
                    }
                },
                { $limit: 20 }
            ])
        ]);

        const totalCreditsPaise = toPaise(globalAudit[0]?.totalSystemCredits || 0);
        const totalDebitsPaise = toPaise(globalAudit[0]?.totalSystemDebits || 0);
        const globalDiscrepancyPaise = totalCreditsPaise - totalDebitsPaise;

        const isGloballyBalanced = globalDiscrepancyPaise === 0;
        const hasNoUnbalancedTxns = unbalancedTransactions.length === 0;
        const isFullyAudited = isGloballyBalanced && hasNoUnbalancedTxns;

        return res.status(200).json({
            timestamp: new Date().toISOString(),
            isBalanced: isFullyAudited,
            status: isFullyAudited ? "AUDIT_PASSED" : "AUDIT_FAILED_INTEGRITY_COMPROMISED",
            macroAudit: {
                totalSystemCredits: fromPaise(totalCreditsPaise),
                totalSystemDebits: fromPaise(totalDebitsPaise),
                discrepancy: fromPaise(globalDiscrepancyPaise),
                totalLedgerEntries: globalAudit[0]?.totalLedgerEntries || 0
            },
            microAudit: {
                corruptTransactionsFound: unbalancedTransactions.length,
                unbalancedTransactions: unbalancedTransactions.map((t) => ({
                    ...t,
                    totalCredits: fromDecimal(t.totalCredits),
                    totalDebits: fromDecimal(t.totalDebits),
                    discrepancy: fromDecimal(t.discrepancy)
                }))
            }
        });

    } catch (err) {
        console.error("Ledger reconciliation audit failed:", err);
        return res.status(500).json({
            message: "Ledger reconciliation audit failed"
        });
    }
}
module.exports = {
    createTransaction,
    verifyChallengeAndExecute,
    createInitialFundsTransaction,
    createWithdrawalTransaction,
    getUserTransactions,
    getTransactionById,
    getMonthlyAnalytics,
    reconcileLedger
};
