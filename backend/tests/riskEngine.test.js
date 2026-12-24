const test = require("node:test");
const assert = require("node:assert/strict");

const transactionModel = require("../src/models/transaction.model");
const {
    evaluateTransferRisk,
    checkVelocityBurst,
    checkAmountZScore,
    checkNewBeneficiary,
    checkBalanceDrain,
    checkDeviceAndIpAnomaly
} = require("../src/ai/riskEngine");
const { retrieveRelevantPolicies } = require("../src/ai/policyRetriever");

// Save originals to restore cleanly after each test
const originals = {
    countDocuments: transactionModel.countDocuments,
    find: transactionModel.find,
    findOne: transactionModel.findOne
};

function mockQueryChain(result) {
    const chain = {
        sort() { return chain; },
        limit() { return chain; },
        select() { return chain; },
        lean: async () => result
    };
    return chain;
}

function setupTransactionMocks({
    pastVelocityCount = 0,
    zScoreHistory = [],
    priorBeneficiaryTx = { _id: "prev_tx_1" },
    lastSessionTx = { ipAddress: "49.36.1.10", userAgent: "iPhone Safari", deviceId: "dev-iphone-1" }
} = {}) {
    transactionModel.countDocuments = async () => pastVelocityCount;
    transactionModel.find = () => mockQueryChain(zScoreHistory);
    transactionModel.findOne = (query) => {
        if (Object.prototype.hasOwnProperty.call(query, "toAccount")) {
            return mockQueryChain(priorBeneficiaryTx);
        }
        return mockQueryChain(lastSessionTx);
    };
}

test.afterEach(() => {
    transactionModel.countDocuments = originals.countDocuments;
    transactionModel.find = originals.find;
    transactionModel.findOne = originals.findOne;
});

test("1 normal clean transfer evaluates as LOW risk without AI escalation", async () => {
    setupTransactionMocks({
        pastVelocityCount: 0,
        zScoreHistory: [
            { amount: 200 },
            { amount: 250 },
            { amount: 180 },
            { amount: 220 },
            { amount: 210 }
        ],
        priorBeneficiaryTx: { _id: "known_payee_tx" },
        lastSessionTx: { ipAddress: "49.36.1.10", userAgent: "iPhone Safari", deviceId: "dev-iphone-1" }
    });

    const res = await evaluateTransferRisk({
        fromAccountId: "acc_1",
        toAccountId: "acc_2",
        amount: 230,
        currentBalance: 10000,
        ipAddress: "49.36.1.10",
        userAgent: "iPhone Safari",
        deviceId: "dev-iphone-1"
    });

    assert.equal(res.riskScore, 0);
    assert.equal(res.riskLevel, "LOW");
    assert.equal(res.requiresAIInvestigation, false);
});

test("3 rapid transfers trigger elevated velocity (15 pts)", async () => {
    setupTransactionMocks({ pastVelocityCount: 2 }); // 2 completed + 1 incoming = 3
    const res = await checkVelocityBurst("acc_1");
    assert.equal(res.triggered, true);
    assert.equal(res.points, 15);
});

test("5 rapid transfers trigger severe velocity burst (30 pts)", async () => {
    setupTransactionMocks({ pastVelocityCount: 4 }); // 4 completed + 1 incoming = 5
    const res = await checkVelocityBurst("acc_1");
    assert.equal(res.triggered, true);
    assert.equal(res.points, 30);
});

test("First-time transfer of ₹100 adds 0 beneficiary points", async () => {
    setupTransactionMocks({ priorBeneficiaryTx: null });
    const res = await checkNewBeneficiary("acc_1", "acc_new", 100);
    assert.equal(res.triggered, false);
    assert.equal(res.points, 0);
});

test("First-time transfer of ₹10,000 adds 20 beneficiary points", async () => {
    setupTransactionMocks({ priorBeneficiaryTx: null });
    const res = await checkNewBeneficiary("acc_1", "acc_new", 10000);
    assert.equal(res.triggered, true);
    assert.equal(res.points, 20);
});

test("Z-score skips history < 5 and triggers 30 pts on severe spike (>= 3 sigma)", async () => {
    setupTransactionMocks({
        zScoreHistory: [{ amount: 100 }, { amount: 200 }, { amount: 300 }]
    });
    const coldRes = await checkAmountZScore("acc_1", 50000);
    assert.equal(coldRes.triggered, false);
    assert.equal(coldRes.points, 0);

    setupTransactionMocks({
        zScoreHistory: [
            { amount: 100 },
            { amount: 120 },
            { amount: 110 },
            { amount: 130 },
            { amount: 115 }
        ]
    });
    const spikeRes = await checkAmountZScore("acc_1", 10000);
    assert.equal(spikeRes.triggered, true);
    assert.equal(spikeRes.points, 30);
});

test("Balance drain flags 90% drain (20 pts) and guards invalid inputs", () => {
    const drain = checkBalanceDrain(9000, 10000);
    assert.equal(drain.triggered, true);
    assert.equal(drain.points, 20);

    assert.equal(checkBalanceDrain(NaN, 10000).points, 0);
    assert.equal(checkBalanceDrain(-500, 10000).points, 0);
    assert.equal(checkBalanceDrain(500, 0).points, 0);
});

test("IP/Device check distinguishes safe roaming, weak UA match, and full ATO mismatch", async () => {
    setupTransactionMocks({
        lastSessionTx: { ipAddress: "49.36.1.10", userAgent: "iPhone Safari", deviceId: "dev-iphone-1" }
    });

    // Roaming IP change with same deviceId -> safe
    const safeRoaming = await checkDeviceAndIpAnomaly("acc_1", {
        ipAddress: "103.50.9.9",
        userAgent: "iPhone Safari",
        deviceId: "dev-iphone-1"
    });
    assert.equal(safeRoaming.points, 0);

    // Different IP & deviceId, same User-Agent -> weak match (15 pts)
    const weakUa = await checkDeviceAndIpAnomaly("acc_1", {
        ipAddress: "103.50.9.9",
        userAgent: "iPhone Safari",
        deviceId: "dev-other"
    });
    assert.equal(weakUa.points, 15);

    // All three changed -> 25 pts
    const fullMismatch = await checkDeviceAndIpAnomaly("acc_1", {
        ipAddress: "185.22.1.5",
        userAgent: "Linux HeadlessChrome",
        deviceId: "dev-attacker"
    });
    assert.equal(fullMismatch.points, 25);
});

test("Combined high-risk transfer escalates to Tier-1 AI (score >= 40)", async () => {
    setupTransactionMocks({
        pastVelocityCount: 0,
        zScoreHistory: [
            { amount: 100 },
            { amount: 150 },
            { amount: 120 },
            { amount: 140 },
            { amount: 110 }
        ],
        priorBeneficiaryTx: null,
        lastSessionTx: { ipAddress: "49.36.1.10", userAgent: "iPhone Safari", deviceId: "dev-iphone-1" }
    });

    const res = await evaluateTransferRisk({
        fromAccountId: "acc_1",
        toAccountId: "acc_mule",
        amount: 40000,
        currentBalance: 45000,
        ipAddress: "185.22.1.5",
        userAgent: "Linux Chrome",
        deviceId: "dev-unknown"
    });

    assert.equal(res.riskLevel, "HIGH");
    assert.equal(res.requiresAIInvestigation, true);
    assert.ok(res.riskScore >= 40);
});

test("PolicyRetriever ranks matching RBI policies via cosine similarity", () => {
    const drainPolicies = retrieveRelevantPolicies("wipe out 90% liquid assets balance account takeover", 2);
    assert.equal(drainPolicies[0].id, "RULE_AML_04");

    const tuitionPolicies = retrieveRelevantPolicies("accredited educational institutions tuition fees university", 1);
    assert.equal(tuitionPolicies[0].id, "EXCEPTION_RULE_01");
});

test("PolicyRetriever includes benign exception policy without duplicates when requested", () => {
    const crowdedQuery =
        "rapid inflow pass-through mule layering high balance drain 85% z-score outlier new beneficiary";
    const withoutFlag = retrieveRelevantPolicies(crowdedQuery, 2);
    assert.ok(!withoutFlag.some((p) => p.id === "EXCEPTION_RULE_01"));

    const withFlag = retrieveRelevantPolicies(crowdedQuery, 3, { includeExceptions: true });
    assert.equal(withFlag.filter((p) => p.id === "EXCEPTION_RULE_01").length, 1);
    assert.equal(withFlag.length, new Set(withFlag.map((p) => p.id)).size);

    const alreadyMatched = retrieveRelevantPolicies(
        "accredited educational institutions tuition fees university",
        2,
        { includeExceptions: true }
    );
    assert.equal(alreadyMatched.filter((p) => p.id === "EXCEPTION_RULE_01").length, 1);
});
