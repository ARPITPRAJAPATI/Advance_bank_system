# KubePay — Technical Notes

> **Purpose:** KubePay project ko samajhne, revise karne aur interview mein clearly explain karne ke liye structured notes.  
> **Language:** Simple Hinglish + standard technical terminology.  
> **Important:** Commands, versions, IP addresses aur deployment details project ke us snapshot se hain jismein notes likhe gaye the. Inhe current/live configuration samajhne se pehle verify karein.

---

## 1. Notes kaise use karein

Har topic ko is order mein padhein:

1. **Concept** — technology ya component kya karta hai?
2. **Project mein role** — KubePay mein iska use kahan hai?
3. **Request / data flow** — request kaise travel karti hai?
4. **Implementation** — relevant files, configuration aur commands.
5. **Failure cases** — kya galat ho sakta hai aur debug kaise karein?
6. **Interview revision** — trade-offs, alternatives aur real-world examples.

> Tip: Sirf commands yaad na karein. Har command ke liye yeh samjhein: *yeh kya change karti hai, kyun zaroori hai, aur verify kaise karenge?*

---

## 2. Recommended learning path

| Order | Topic | File | Focus |
|---:|---|---|---|
| 1 | Project overview & architecture | [ARCHITECTURE.md](./ARCHITECTURE.md) | Components, boundaries, request/data flow |
| 2 | Backend fundamentals | [BACKEND_LEARNINGS.md](./BACKEND_LEARNINGS.md) | Express app, routes, middleware, models, services |
| 3 | Frontend integration | [FRONTEND_LEARNINGS.md](./FRONTEND_LEARNINGS.md) | UI, API calls, auth state, error handling |
| 4 | End-to-end build sequence | [PROJECT_STEPS.md](./PROJECT_STEPS.md) | Project ko step-by-step build karne ka order |
| 5 | DevOps foundations | [DEVOPS_LEARNINGS.md](./DEVOPS_LEARNINGS.md) | Linux, Docker, Jenkins, AWS, Kubernetes |
| 6 | Full deployment walkthrough | [KUBEPAY_DEVOPS_COMPLETE_NOTES.md](./KUBEPAY_DEVOPS_COMPLETE_NOTES.md) | Infrastructure setup and deployment flow |
| 7 | Common concepts & decisions | [IMPORTANT_LEARNINGS.md](./IMPORTANT_LEARNINGS.md) | Important technical learnings and trade-offs |
| 8 | Interview revision | [INTERVIEW_LEARNINGS.md](./INTERVIEW_LEARNINGS.md) | Explain concepts, decisions and project work |
| 9 | Debugging reference | [TROUBLESHOOTING_LOG.md](./TROUBLESHOOTING_LOG.md) | Symptoms, root causes and resolutions |

---

## 3. KubePay: one-minute project overview

KubePay is a banking application project. Its core backend responsibilities include user authentication, account operations and money transfers. The transaction flow is designed around safe balance updates, transaction records and auditability.

The wider engineering notes also cover containerization, CI/CD, Kubernetes deployment, GitOps and monitoring. These are separate concerns from the banking business logic:

- **Application layer:** APIs, authentication, accounts and transfers.
- **Data layer:** persistence, transaction consistency and audit records.
- **Delivery layer:** build, test, scan and publish application artifacts.
- **Runtime layer:** containers, Kubernetes workloads and networking.
- **Operations layer:** deployment reconciliation, metrics and troubleshooting.

Use the architecture document to verify which of these components are implemented in the current repository and which are planned, historical or experimental.

---

## 4. Core request flow to understand

A typical authenticated API request follows this conceptual path:

1. Client sends an HTTP request.
2. Reverse proxy / ingress routes it to the backend service.
3. Express middleware parses the request and checks authentication.
4. Route handler calls the relevant controller or service.
5. Business logic validates inputs and applies authorization rules.
6. Database operations persist the result.
7. The API returns a success or error response to the client.

For a money transfer, additionally understand:

- Sender and receiver validation.
- Positive amount and sufficient-balance checks.
- Atomicity of balance changes and transaction records.
- Idempotency and safe retry behaviour.
- Audit trail and failure handling.

Do not describe a feature as production-ready merely because a design or configuration file exists. Confirm it with code, tests and a successful end-to-end run.

---

## 5. Quick revision checklist

### Backend
- [ ] Explain the difference between route, controller, service, middleware and model.
- [ ] Trace login and authenticated request flow.
- [ ] Explain password hashing and JWT validation.
- [ ] Explain database transactions and rollback.
- [ ] Explain idempotency and why retries can be dangerous.
- [ ] Explain double-entry ledger records and audit logs.
- [ ] Identify validation, authorization and error-handling boundaries.

### Frontend
- [ ] Explain component structure and state ownership.
- [ ] Trace an API request from UI to backend.
- [ ] Explain how authentication state is maintained.
- [ ] Explain loading, success and error states.

### DevOps / Cloud
- [ ] Explain image build vs container run.
- [ ] Explain Dockerfile, image, container, volume and network.
- [ ] Explain Jenkins CI stages and quality/security gates.
- [ ] Explain VPC, subnet, route table, security group and IAM.
- [ ] Explain EKS control plane, worker nodes, Pod, Deployment and Service.
- [ ] Explain ClusterIP vs NodePort vs LoadBalancer.
- [ ] Explain GitOps reconciliation and ArgoCD sync.
- [ ] Explain what Prometheus collects and what Grafana visualizes.

### Troubleshooting
- [ ] Read the error message before changing configuration.
- [ ] Identify the failing layer: application, network, database, container or cluster.
- [ ] Check logs and resource status.
- [ ] State the root cause before applying a fix.
- [ ] Verify the fix and record the prevention step.

---

## 6. Security and accuracy notes

- **Never commit real credentials.** Keep API keys, database URIs, JWT secrets, SMTP credentials and private keys outside Git. Use environment variables or a dedicated secret manager.
- **Rotate exposed credentials.** If a real secret ever entered Git history, deleting the visible file is not enough; revoke/rotate that credential.
- **Avoid unsafe Docker socket permissions.** Do not use `chmod 666 /var/run/docker.sock` as a routine fix. Prefer correctly managed group membership or a safer build architecture; Docker socket access is highly privileged.
- **Do not publish infrastructure identifiers unnecessarily.** Public notes generally do not need live public IPs, private IPs, hostnames or account-specific endpoints.
- **Re-check version-sensitive commands.** AWS EKS versions, Jenkins Java requirements, ArgoCD manifests, Node packages and CLI flags change over time.
- **Separate implemented from planned.** Mark a feature as `Implemented`, `Tested`, `Planned` or `Needs verification` based on repository evidence.

---

## 7. Interview explanation template

For any major component, prepare a 60–90 second explanation:

1. **Problem:** What problem did this component solve?
2. **Choice:** Why did you choose this technology or design?
3. **Implementation:** Which files or resources implement it?
4. **Failure handling:** What happens when a dependency fails?
5. **Trade-off:** What limitation or alternative did you consider?
6. **Evidence:** How did you test or verify that it works?

Example: For idempotency, explain duplicate client retries, the idempotency key, how the backend detects a repeated request, what response is returned, and how concurrent requests are handled.

---

## 8. Suggested status labels

Use these labels consistently while maintaining the individual notes:

- `Implemented` — code/configuration exists.
- `Tested` — behaviour was verified with a repeatable test.
- `Deployed` — running in the stated environment.
- `Planned` — design or future work only.
- `Needs verification` — historical note; current status is not confirmed.

---

## 9. File map

- [Architecture](./ARCHITECTURE.md)
- [Backend Learnings](./BACKEND_LEARNINGS.md)
- [Frontend Learnings](./FRONTEND_LEARNINGS.md)
- [DevOps Learnings](./DEVOPS_LEARNINGS.md)
- [Complete DevOps Notes](./KUBEPAY_DEVOPS_COMPLETE_NOTES.md)
- [Project Steps](./PROJECT_STEPS.md)
- [Important Learnings](./IMPORTANT_LEARNINGS.md)
- [Interview Learnings](./INTERVIEW_LEARNINGS.md)
- [Troubleshooting Log](./TROUBLESHOOTING_LOG.md)
