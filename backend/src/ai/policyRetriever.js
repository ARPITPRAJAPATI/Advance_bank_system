/**
 * In-Memory Vector Semantic Search & Policy Retriever (RAG)
 * Uses Vector Space Model (VSM) and Cosine Similarity.
 * Memory footprint: < 50KB. Latency: < 1ms.
 */

// 📜 RBI & PMLA Regulatory Chunks (Knowledge Base)
const RBI_POLICY_CHUNKS = [
    {
        id: "RULE_AML_01",
        title: "Pass-Through & Rapid In-and-Out Flow",
        category: "MONEY_MULE",
        text: "Rapid inflow followed by immediate outflow or multi-hop transfers within short intervals indicates money mule layering. Pass-through accounts require step-up challenge or account freezing under RBI AML Master Directions.",
        action: "CHALLENGE_REQUIRED"
    },
    {
        id: "RULE_AML_02",
        title: "Structuring & Velocity Smurfing",
        category: "STRUCTURING",
        text: "Successive high-frequency transfers spaced closely in time designed to evade single-transaction reporting limits and velocity thresholds. Indicates bot or smurfing attack.",
        action: "CHALLENGE_REQUIRED"
    },
    {
        id: "RULE_AML_03",
        title: "Severe Statistical Amount Anomaly (Z-Score Divergence)",
        category: "OUTLIER_AMOUNT",
        text: "A transfer deviating significantly above the historical 30-day mean (Z-Score >= 2.5 sigma) directed to a first-time beneficiary without historical ties. Mandatory step-up authentication required.",
        action: "CHALLENGE_REQUIRED"
    },
    {
        id: "RULE_AML_04",
        title: "Catastrophic Balance Liquidation (Account Drain)",
        category: "ACCOUNT_TAKEOVER",
        text: "A single debit transaction attempting to wipe out 80% to 100% of available liquid assets. Classic indicator of Account Takeover (ATO) or credential compromise.",
        action: "CHALLENGE_REQUIRED"
    },
    {
        id: "EXCEPTION_RULE_01",
        title: "Benign High-Value Utility & Institutional De-escalation",
        category: "BENIGN_EXCEPTION",
        text: "Transfers to accredited educational institutions, tuition fees, registered public utility companies, or self-transfers between verified KYC accounts can be de-escalated if velocity is normal.",
        action: "DE_ESCALATE_ALLOW"
    }
];

// 🔤 Stopwords to filter noise
const STOPWORDS = new Set([
    "a", "an", "the", "and", "or", "of", "to", "in", "is", "for", "on", "with",
    "by", "at", "it", "this", "that", "under", "be", "can", "if", "or"
]);

// Helper: Tokenize text into normalized word stems
function tokenize(text) {
    return text
        .toLowerCase()
        .replace(/[^a-z0-9\s]/g, " ")
        .split(/\s+/)
        .filter((word) => word.length > 2 && !STOPWORDS.has(word));
}

// Helper: Build Vector representation (Term Frequency map)
function getVector(text) {
    const tokens = tokenize(text);
    const vector = {};
    for (const token of tokens) {
        vector[token] = (vector[token] || 0) + 1;
    }
    return vector;
}

// 📐 Vector Math: Cosine Similarity between Vector A and Vector B
// Formula: (A · B) / (||A|| * ||B||)
function cosineSimilarity(vecA, vecB) {
    let dotProduct = 0;
    let normA = 0;
    let normB = 0;

    for (const term in vecA) {
        const valA = vecA[term];
        normA += valA * valA;
        if (vecB[term]) {
            dotProduct += valA * vecB[term];
        }
    }

    for (const term in vecB) {
        normB += vecB[term] * vecB[term];
    }

    if (normA === 0 || normB === 0) return 0;
    return dotProduct / (Math.sqrt(normA) * Math.sqrt(normB));
}

// Pre-compute vectors for our Policy Knowledge Base at module startup
const INDEXED_POLICIES = RBI_POLICY_CHUNKS.map((chunk) => ({
    ...chunk,
    vector: getVector(`${chunk.title} ${chunk.category} ${chunk.text}`)
}));

/**
 * Semantic Vector Search (RAG Retriever)
 * Takes incoming transaction risk query, calculates Cosine Similarity,
 * and returns top-K most relevant regulatory policies.
 *
 * @param {string} query - Risk description (e.g. "high velocity burst with balance drain")
 * @param {number} topK - Number of top relevant policies to return (default: 2)
 * @param {Object} [options]
 * @param {boolean} [options.includeExceptions=false] - Always append benign exception rules not already in top-K
 * @returns {Array<Object>} Ranked policies with similarity score
 */
function retrieveRelevantPolicies(query, topK = 2, { includeExceptions = false } = {}) {
    const queryVector = getVector(query);

    const scored = INDEXED_POLICIES.map((policy) => {
        const score = cosineSimilarity(queryVector, policy.vector);
        return {
            id: policy.id,
            title: policy.title,
            category: policy.category,
            text: policy.text,
            action: policy.action,
            similarityScore: Number(score.toFixed(4))
        };
    });

    // Sort descending by highest cosine similarity
    scored.sort((a, b) => b.similarityScore - a.similarityScore);

    const topMatches = scored.slice(0, topK);

    if (!includeExceptions) {
        return topMatches;
    }

    // Ensure benign exception policies are never crowded out by multiple AML hits
    const seenIds = new Set(topMatches.map((p) => p.id));
    const missingExceptions = scored.filter(
        (p) => p.action === "DE_ESCALATE_ALLOW" && !seenIds.has(p.id)
    );

    return [...topMatches, ...missingExceptions];
}

module.exports = {
    retrieveRelevantPolicies,
    RBI_POLICY_CHUNKS,
    cosineSimilarity
};