### KubePay — Master Full-Stack, DevSecOps & AI Architecture

```mermaid
%%{init: {'flowchart': {'nodeSpacing': 24, 'rankSpacing': 34, 'padding': 10}}}%%
graph LR

  C1["[1] 👤 Customer (React 19)<br/>x-device-id · OTP Modal<br/>AiCopilot · HttpOnly Auth"]
  A1["[7] 💬 AI Copilot & Risk<br/>POST /api/ai/chat<br/>Transfer Remarks + Metadata"]
  D1["[11] 🐙 GitHub Monorepo<br/>Push main · Webhook<br/>[skip ci] Loop Guard"]
  I1["[15] 🏗️ Terraform + eksctl<br/>Restricted SSH CIDR · VPC<br/>AWS EKS 1.32 Infra"]

  C2["[2] ⚡ Nginx + API Guard<br/>Helmet · CORS Allowlist<br/>Rate Limit · HS256 JWT"]
  A2["[8] ⚡ Tier-0 + Tier-1 AI<br/>riskEngine (<5ms) · Vector RAG<br/>openai/gpt-oss-120b + SAR"]
  D2["[12] 🔍 Jenkins CI (3–6)<br/>npm test (16) · Trivy FS (1)<br/>SonarQube Gate (abort:true)"]
  I2["[16] ☸️ EKS t3.large Nodes<br/>ap-south-1 (.59.33 / .50.2)<br/>Node Exporter DaemonSet"]

  C3["[3] 💳 Express ACID Engine<br/>$inc Lock · Idempotency<br/>Paise Math · ₹50k Cap"]
  A3["[9] 🛠️ Tools & OTP Step-Up<br/>5 Copilot Tools · SHA-256 OTP<br/>5m TTL · timingSafeEqual"]
  D3["[13] 🐳 Jenkins CI (7–10)<br/>OWASP NVD Cred · Build<br/>Trivy Scan (Exit-1) → Push"]
  O3["[18] 🔥 Prometheus (:30090)<br/>ServiceMonitor Auto-Scrape<br/>15s TSDB Metrics"]

  L4["[4] 📒 Double-Entry Ledger<br/>Decimal128 · ΣCR − ΣDR<br/>Immutable · Reconciler"]
  H4["[10] 🔐 HMAC HITL Gate<br/>Separate HMAC_SECRET<br/>5m Token · /approve-transfer"]
  D4["[14] 🔄 CD + ArgoCD (:31136)<br/>sed Tag Bump [skip ci]<br/>Self-Heal 180s · Prune"]
  E4["[17] ☁️ kubepay Namespace<br/>Frontend ×2 (:31100)<br/>Backend ×2 (:3000) · Secrets"]

  DB1[("[5] 🍃 MongoDB Atlas (3-Node)<br/>users · accounts(ver)<br/>ledger(Dec128) · challenges")]
  DB2["[6] 📧 Audit & Alerts<br/>auditLog (setImmediate)<br/>Gmail OAuth2 OTP & Alerts"]
  O4["[19] 📊 Grafana (:32000)<br/>PromQL Dashboards<br/>Cluster · Pods · Errors"]

  C1 --> C2 --> C3 --> L4 --> DB1
  A1 --> A2 --> A3 --> H4 --> C3
  A3 --> DB2
  C3 --> DB2
  A3 --> L4
  D1 --> D2 --> D3 --> D4 --> E4 --> O4
  I1 --> I2 --> D4
  I1 --> O3 --> O4
  D4 --> DB2

  classDef bank fill:#0369a1,stroke:#0284c7,color:#fff
  classDef engine fill:#1e293b,stroke:#475569,color:#f8fafc
  classDef ai fill:#9f1239,stroke:#e11d48,color:#fff
  classDef hitl fill:#92400e,stroke:#d97706,color:#fff
  classDef db fill:#065f46,stroke:#10b981,color:#fff
  classDef ops fill:#3730a3,stroke:#6366f1,color:#fff
  classDef eks fill:#0c4a6e,stroke:#0ea5e9,color:#fff

  class C1,C2 bank
  class C3,L4 engine
  class A1,A2,A3 ai
  class H4,O3,O4 hitl
  class DB1,E4,DB2 db
  class D1,D2,D3,D4 ops
  class I1,I2 eks
```