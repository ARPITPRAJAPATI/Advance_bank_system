### KubePay — AI FinCrime Triage, Vector RAG & Copilot HITL Architecture

```mermaid
%%{init: {'flowchart': {'nodeSpacing': 24, 'rankSpacing': 34, 'padding': 10}}}%%
graph LR

  I1["[1] 💳 Transfer Request<br/>POST /api/transactions/<br/>remarks · x-device-id"]
  I2["[2] 💬 Copilot Chat UI<br/>POST /api/ai/chat<br/>AiCopilotDrawer Query"]
  I3["[3] 🛡️ Input Guardrails<br/>Rate Limit · Sanitize History<br/>Remarks = Untrusted Data"]

  T0["[4] ⚡ Tier-0 Risk Engine<br/>Velocity · Z-Score · NewPayee<br/>Drain · IP/Device (<5ms)"]
  AG["[5] 🔄 Copilot ReAct Loop<br/>openai/gpt-oss-120b<br/>Temp 0.2 · Max 5 Turns"]
  TL["[6] 🛠️ 5 Copilot Tools<br/>balance · analytics · txns<br/>freeze · prepare_transfer"]

  CG["[7] ✅ Clean Gate (Score <40)<br/>Skip LLM · ₹0 AI Cost<br/>98% Direct Settlement"]
  RAG["[8] 📚 Policy Vector RAG<br/>In-Memory Cosine VSM<br/>Top-2 RBI Rules (<1ms)"]
  T1["[9] 🧠 Tier-1 Investigator<br/>Groq JSON (Temp 0.1)<br/>Inflow · Remarks · SAR"]
  HITL["[10] 🔐 HMAC HITL Gate<br/>Separate HMAC_SECRET<br/>timingSafeEqual · /approve"]

  DEC["[11] ⚖️ AI Triage Decision<br/>DE_ESCALATE | FREEZE<br/>Fail-Safe → CHALLENGE"]
  OTP["[12] 📧 Step-Up Email OTP<br/>SHA-256 · 5m TTL · 3 Tries<br/>POST /verify-challenge"]
  FRZ["[13] 🧊 Account Freeze Guard<br/>EMERGENCY_FREEZE → FROZEN<br/>AuditLog SAR Capture"]

  ACID["[14] ⚙️ Shared ACID Engine<br/>$inc version Lock · Paise<br/>Decimal128 · ₹50k Cap"]
  DB[("[15] 🍃 MongoDB Atlas<br/>transactions · ledger<br/>challenges · auditLog")]

  I1 --> T0
  I3 --> T0
  I2 --> AG
  I3 --> AG
  T0 -->|"< 40"| CG --> ACID
  T0 -->|">= 40"| RAG --> T1 --> DEC
  AG --> TL --> HITL
  HITL -->|"Tier-0+1 Check"| ACID
  DEC -->|"DE_ESCALATE"| ACID
  DEC -->|"CHALLENGE"| OTP --> ACID
  DEC -->|"FREEZE"| FRZ --> DB
  TL --> DB
  ACID --> DB

  classDef inp fill:#0369a1,stroke:#0284c7,color:#fff
  classDef gate fill:#1e293b,stroke:#64748b,color:#f8fafc
  classDef ai fill:#9f1239,stroke:#e11d48,color:#fff
  classDef hitl fill:#92400e,stroke:#f59e0b,color:#fff
  classDef db fill:#065f46,stroke:#10b981,color:#fff

  class I1,I2,I3 inp
  class T0,CG,TL gate
  class AG,RAG,T1,DEC,FRZ ai
  class OTP,HITL hitl
  class ACID,DB db
```