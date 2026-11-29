const transactionModel = require("../models/transaction.model");
const auditLogModel = require("../models/auditLog.model");

async function checkVelocityBurst(fromAccountId) {
    const tenMinutesAgo = new Date(Date.now() - 10 * 60 * 1000);

    // MongoDB se direct count lo (faster, no memory allocation)
    const pastCount = await transactionModel.countDocuments({
        fromAccount: fromAccountId,
        status: "COMPLETED",
        createdAt: { $gte: tenMinutesAgo }
    });

    // Current in-flight transaction ko jod kar total attempts
    const totalAttempts = pastCount + 1;

    // 5 ya usse zyada transfers 10 min mein: Severe Burst (30 pts)
    if (totalAttempts >= 5) {
        return {
            triggered: true,
            points: 30,
            reason: `Velocity burst: ${totalAttempts} transfers attempted in last 10 mins`
        };
    }

    // 3 ya 4 transfers: Elevated velocity (15 pts)
    if (totalAttempts >= 3) {
        return {
            triggered: true,
            points: 15,
            reason: `Elevated velocity: ${totalAttempts} transfers attempted in last 10 mins`
        };
    }

    return { triggered: false, points: 0, reason: null };
}
async function checkAmountZScore(fromAccountId, amount) {
    const thirtyDaysAgo = new Date(Date.now() - 30 * 24 * 60 * 60 * 1000);

    const history = await transactionModel
        .find({
            fromAccount: fromAccountId,
            status: "COMPLETED",
            createdAt: { $gte: thirtyDaysAgo }
        })
        .select("amount")
        .lean();

    if (history.length < 5) {
        return { triggered: false, points: 0, reason: null };
    }

    const amounts = history.map((t) => t.amount);
    const mean = amounts.reduce((sum, val) => sum + val, 0) / amounts.length;
    const variance =
        amounts.reduce((sum, val) => sum + Math.pow(val - mean, 2), 0) / amounts.length;
    const stdDev = Math.sqrt(variance);

    if (stdDev === 0) {
        const ratio = mean > 0 ? amount / mean : 1;
        if (ratio >= 3) {
            return {
                triggered: true,
                points: 25,
                reason: `₹${amount} is ${ratio.toFixed(1)}x higher than fixed avg ₹${mean}`
            };
        }
        return { triggered: false, points: 0, reason: null };
    }

    const zScore = (amount - mean) / stdDev;

    if (zScore >= 3) {
        return {
            triggered: true,
            points: 30,
            reason: `Severe spike: ${zScore.toFixed(2)}σ above 30d avg (₹${Math.round(mean)})`
        };
    }
    if (zScore >= 2) {
        return {
            triggered: true,
            points: 15,
            reason: `Moderate spike: ${zScore.toFixed(2)}σ above 30d avg (₹${Math.round(mean)})`
        };
    }

    return { triggered: false, points: 0, reason: null };
}
/**
 * Check 3: New / Untrusted Beneficiary Check
 * Agar user pehli baar kisi anjaan account ko bada amount bhej raha hai, toh risk points add honge.
 */
async function checkNewBeneficiary(fromAccountId, toAccountId, amount) {
    // Agar toAccount missing hai ya sender aur receiver same hain
    if (!toAccountId || fromAccountId.toString() === toAccountId.toString()) {
        return { triggered: false, points: 0, reason: null, isNewBeneficiary: false };
    }

    // Check karo kya pehle kabhi is account ko paise bheje hain?
    const priorTransfer = await transactionModel
        .findOne({
            fromAccount: fromAccountId,
            toAccount: toAccountId,
            status: "COMPLETED"
        })
        .select("_id")
        .lean();

    // Agar pehle kabhi nahi bheje (First-time beneficiary)
    if (!priorTransfer) {
        // Agar bada amount (>= ₹5,000) hai toh +20 points, chota amount hai toh sirf +5 points
        const points = amount >= 5000 ? 20 : 5;
        return {
            triggered: true,
            points,
            reason: `First-time transfer to new beneficiary (₹${amount})`,
            isNewBeneficiary: true
        };
    }

    // Agar pehle transfer ho chuka hai (Known/Trusted Payee)
    return { triggered: false, points: 0, reason: null, isNewBeneficiary: false };
}
/**
 * Check 4: Balance Drain / Liquidation Check
 * Flags when a single transfer attempts to wipe out almost the entire account balance.
 * Classic Account Takeover (ATO) / Unauthorized Drain pattern.
 */
function checkBalanceDrain(amount, currentBalance) {
    // Agar balance zero ya invalid hai, skip safely
    if (!currentBalance || currentBalance <= 0) {
        return { triggered: false, points: 0, reason: null, drainRatio: 0 };
    }
    if (
        !Number.isFinite(amount) ||
        !Number.isFinite(currentBalance) ||
        amount <= 0 ||
        currentBalance <= 0
    ) {
        return { triggered: false, points: 0, reason: null, drainRatio: 0 };
    }

    const drainRatio = amount / currentBalance;

    // Critical Drain: Agar 85% ya usse zyada balance ek jhatke mein nikal raha hai
    if (drainRatio >= 0.85) {
        return {
            triggered: true,
            points: 20,
            reason: `High balance drain: attempting to transfer ${(drainRatio * 100).toFixed(0)}% of account balance`,
            drainRatio
        };
    }

    // Moderate Drain: Agar 70% se 84% ke beech balance drain ho raha hai
    if (drainRatio >= 0.70) {
        return {
            triggered: true,
            points: 10,
            reason: `Moderate balance drain: attempting to transfer ${(drainRatio * 100).toFixed(0)}% of account balance`,
            drainRatio
        };
    }

    // Normal spending (< 70% of balance)
    return { triggered: false, points: 0, reason: null, drainRatio };
}

/**
 * Master Function: evaluateTransferRisk
 * Orchestrates all Tier-0 deterministic risk checks in parallel.
 * Execution time: < 5ms. Cost: ₹0.
 *
 * @param {Object} params
 * @param {string} params.fromAccountId - Sender account ID
 * @param {string} params.toAccountId - Receiver account ID
 * @param {number} params.amount - Transfer amount in INR
 * @param {number} params.currentBalance - Sender's current balance before transfer
 * @returns {Promise<Object>} Final risk evaluation with score, level, and reasons
 */
async function evaluateTransferRisk({ fromAccountId, toAccountId, amount, currentBalance }) {
    const startTime = Date.now();

    // 1. Run database-backed checks concurrently using Promise.all (High Performance)
    const [velocity, zScore, beneficiary] = await Promise.all([
        checkVelocityBurst(fromAccountId),
        checkAmountZScore(fromAccountId, amount),
        checkNewBeneficiary(fromAccountId, toAccountId, amount)
    ]);

    // 2. Run in-memory balance drain check
    const drain = checkBalanceDrain(amount, currentBalance);

    // 3. Aggregate points (Capped at 100 max)
    const rawScore = velocity.points + zScore.points + beneficiary.points + drain.points;
    const riskScore = Math.min(100, rawScore);

    // 4. Collect all triggered reasons for compliance audit
    const reasons = [];
    if (velocity.triggered) reasons.push(velocity.reason);
    if (zScore.triggered) reasons.push(zScore.reason);
    if (beneficiary.triggered) reasons.push(beneficiary.reason);
    if (drain.triggered) reasons.push(drain.reason);

    // 5. Determine Risk Tier
    let riskLevel = "LOW";
    if (riskScore >= 40) {
        riskLevel = "HIGH";
    } else if (riskScore >= 20) {
        riskLevel = "MEDIUM";
    }

    const evalTimeMs = Date.now() - startTime;

    return {
        riskScore,
        riskLevel,
        requiresAIInvestigation: riskScore >= 40,
        reasons,
        evalTimeMs,
        breakdown: {
            velocity,
            zScore,
            beneficiary,
            drain
        }
    };
}

module.exports = {
    evaluateTransferRisk,
    checkVelocityBurst,
    checkAmountZScore,
    checkNewBeneficiary,
    checkBalanceDrain
};