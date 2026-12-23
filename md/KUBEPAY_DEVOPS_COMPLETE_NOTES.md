# 📘 KubePay — Complete DevSecOps & Cloud Architecture Notes

> **Purpose:** Complete revision + first-principles study notes covering every layer of KubePay's infrastructure — from Docker & Nginx to Jenkins Master/Agent, Trivy/SonarQube/OWASP, GitOps CD + ArgoCD, AWS EKS Control/Data Plane, Traffic & Pod Scaling Math, Cluster Networking, `k8s/` YAML manifests, Prometheus/Grafana Observability, and Terraform IaC.
>
> **How to use these notes:**
> - **Understand deeply:** Read the **Core Concept**, **ASCII Flow**, and **Why / Tradeoff** blocks.
> - **Revise fast:** Scan the **Comparison Tables**, **Cheat-Sheets**, and **Interview One-Liners** (`💡`).

---

## 🗺️ Table of Contents

1. [Master Architecture Overview & Endpoint Map](#1-master-architecture-overview--endpoint-map)
2. [Module 1: Docker, Multi-Stage Builds, Nginx Reverse Proxy & Env Vars](#2-module-1-docker-multi-stage-builds-nginx-reverse-proxy--env-vars)
3. [Module 2: Jenkins Master & Worker Agent, SSH Internals, Sizing & Real Costing](#3-module-2-jenkins-master--worker-agent-ssh-internals-sizing--real-costing)
4. [Module 3: Jenkins CI (`Jenkinsfile` — 11 Stages), Security Gates & Persistent Caches](#4-module-3-jenkins-ci-jenkinsfile--11-stages-security-gates--persistent-caches)
5. [Module 4: GitOps Continuous Delivery (`Jenkinsfile-CD`) & ArgoCD](#5-module-4-gitops-continuous-delivery-jenkinsfile-cd--argocd)
6. [Module 5: Kubernetes Core, EKS Sizing, HPA/CPU Math, Traffic Simulation, Networking & YAML](#6-module-5-kubernetes-core-eks-sizing-hpacpu-math-traffic-simulation-networking--yaml)
7. [Module 6: Observability (`Prometheus` + `Grafana` + `Node Exporter`) & EKS vs Local](#7-module-6-observability-prometheus--grafana--node-exporter--eks-vs-local)
8. [Module 7: Infrastructure as Code (`terraform/`)](#8-module-7-infrastructure-as-code-terraform)
9. [Master Quick-Revision & Interview Cheat-Sheet](#9-master-quick-revision--interview-cheat-sheet)

---

## 1. Master Architecture Overview & Endpoint Map

### End-to-End Flow ("Factory vs Highway")

```text
Developer git push (main)
   │
   ▼  GitHub Webhook -> POST :8080/github-webhook/
[Jenkins Master EC2 — 13.126.10.89] (0 Executors, Scheduler, Vault, SonarQube :9000)
   │
   │  SSH :22 (PEM RSA key + persistent remoting.jar JVM tunnel)
   ▼
[Jenkins Worker Agent EC2 — 13.203.207.58] ("The Factory")
   ├── Tests & Build: npm ci + npm test (backend) | lint + vite build (frontend)
   ├── Shift-Left Scans: Trivy FS ➔ SonarQube (:9000 -> Webhook :8080) ➔ OWASP NVD
   ├── Docker Build (:BUILD_NUMBER + :latest) ➔ Trivy Image Scan ➔ DockerHub Push
   └── Triggers KubePay-CD (`Jenkinsfile-CD`, wait: false)
         │
         │  sed updates tag in k8s/*.yaml -> grep check -> push with [skip ci]
         ▼
[GitHub GitOps Repo (`k8s/`)]
         │
         │  Pull-based Watch & Reconcile (OutOfSync -> Sync, Self-Heal 180s)
         ▼
[AWS EKS Cluster — ap-south-1, K8s 1.32, 2 × t3.large Nodes] ("The Highway")
   ├── Worker Nodes: 13.232.59.33 & 13.127.50.2
   ├── Namespace `kubepay`: Frontend Pods (:80, NodePort :31100) ➔ Backend Pods (:3000, ClusterIP)
   ├── Namespace `argocd`: 5 ArgoCD microservices (UI NodePort :31136)
   ├── Namespace `monitoring`: Node Exporter DaemonSet (:9100) ➔ Prometheus (:30090) ➔ Grafana (:32000)
   └── External Managed Services (TLS over Internet): MongoDB Atlas (:27017), Groq AI, Gmail OAuth2
```

### Infrastructure Quick-Reference Card

| Component | Host / Spec | Ports / Endpoints | Key Role |
| :--- | :--- | :--- | :--- |
| **Jenkins Master** | Ubuntu 22.04 EC2 (`13.126.10.89`), Java 21, `jenkins.war` v2.568 | `:8080` (UI/Webhook), `:9000` (SonarQube Docker) | **0 Executors**; scheduler, Credentials Vault, SonarQube server |
| **Build Agent (`Node`)** | Ubuntu 22.04 EC2 (`13.203.207.58`), Java 21 + `remoting.jar` | Inbound `:22` (SSH) | Runs tests, Trivy, SonarScanner, OWASP, Docker build/push |
| **EKS Control Plane** | AWS Managed (Multi-AZ), K8s `1.32` (`ap-south-1`) | `:443` (`kube-apiserver`) | `etcd`, Scheduler, Controller Manager, Cloud Controller |
| **EKS Worker Nodes** | `2 × t3.large` (`13.232.59.33`, `13.127.50.2`), 4 vCPU, 16 GB RAM total | `:31100` (App), `:31136` (ArgoCD), `:30090` (Prom), `:32000` (Grafana) | Runs application, GitOps, CNI, and monitoring pods |

---

## 2. Module 1: Docker, Multi-Stage Builds, Nginx Reverse Proxy & Env Vars

### 2.1 Backend Container — [`backend/Dockerfile`](file:///c:/Users/arpit/adv_bank_system/backend/Dockerfile)

```dockerfile
FROM node:22-alpine
WORKDIR /app
COPY package*.json ./
RUN npm install
COPY . .
EXPOSE 3000
CMD ["npm", "start"]
```

- **Why `node:22-alpine`?** Standard `node:22` (~1 GB) vs Alpine Linux (~130–180 MB). Smaller OS = fewer packages = fewer Trivy OS CVEs + faster EKS pod image pulls.
- **Docker Layer Caching Trick (`COPY package*.json ./` BEFORE `COPY . .`):** Docker caches each layer. When you only edit `src/controllers/`, `package.json` and `package-lock.json` haven't changed — so Docker reuses the cached `RUN npm install` layer (~5 sec rebuild instead of ~45 sec).
- **Production Hardening Note:** Replace `RUN npm install` with `RUN npm ci --omit=dev` (exact lockfile install, skips devDependencies) and run as non-root `USER node`.

---

### 2.2 Frontend Multi-Stage Build — [`frontend/Dockerfile`](file:///c:/Users/arpit/adv_bank_system/frontend/Dockerfile) ("Factory vs Showroom")

```dockerfile
# Stage 1: The Factory (Heavy Node + Vite)
FROM node:22-alpine AS builder
WORKDIR /app
COPY package*.json ./
RUN npm install
COPY . .
RUN npm run build

# Stage 2: The Showroom (Tiny Nginx)
FROM nginx:alpine
COPY nginx.conf /etc/nginx/conf.d/default.conf
COPY --from=builder /app/dist /usr/share/nginx/html
EXPOSE 80
CMD ["nginx", "-g", "daemon off;"]
```

#### Why Multi-Stage Build?
1. **Stage 1 (`builder`):** Browsers do not understand `.jsx` or Tailwind CSS. Node + Vite + heavy `node_modules` compile React into static HTML/CSS/JS inside `/app/dist` (~393 kB total output in Vite build: `index.html`, 1 CSS file, 1 JS bundle `dist/assets/index-*.js` ~346 kB).
2. **Stage 2 (`nginx:alpine`):** Starting a second `FROM` tells Docker: *"Discard Stage 1 completely — keep ZERO `node_modules`, ZERO `.jsx` source files, ZERO Vite build tools."* Only `/app/dist` is copied into `/usr/share/nginx/html`, alongside our custom `nginx.conf`.
3. **Why `CMD ["nginx", "-g", "daemon off;"]`?**
   - Normally Nginx forks into the background (daemon) and its launcher process exits immediately.
   - **Docker PID 1 Rule:** A container stays `Running` only while its foreground **PID 1** process stays alive. If Nginx daemonizes, PID 1 exits (`Exited 0`) and Docker kills the container!
   - `-g "daemon off;"` keeps Nginx in the foreground as PID 1 listening on port `80`.

#### Wait — If `dist/` is Plain HTML/CSS/JS, How Does React Work?
React IS a JavaScript library, not a server runtime! During `npm run build`, Vite compiles `.jsx` into plain JS calls (`jsx("div", ...)`) and bundles your components + `react` + `react-dom` + `react-router-dom` + `axios` into `dist/assets/index-*.js`.
- **Nginx does NOT execute React.** Nginx simply hands `index.html` + `index-*.js` to the user's browser.
- The **browser** boots the React engine inside `<div id="root"></div>` and executes client-side routing (**Client-Side Rendering / SPA**).

#### Traditional Deployment vs Multi-Stage Docker + Cost Impact

| Approach | How It Works | Image / RAM | Production Drawbacks / Benefits |
| :--- | :--- | :--- | :--- |
| **Traditional VM (Direct EC2)** | SSH into EC2, `git pull`, `npm run build`, copy to `/var/www/html`, restart Nginx | N/A (manual VM) | Environment drift ("works on my laptop"), slow rollback, manual auto-scaling setup |
| **Monolith `express.static`** | Copy `dist/` into backend's `public/` and serve UI + API from Express | Tied to backend | Tightly coupled — backend crash takes down the entire UI too |
| **Single-Stage Docker (`FROM node`)** | Single image runs `npm install`, `npm run build`, and `vite preview`/`serve` | **~400–900 MB** image; **256Mi–512Mi** RAM/pod | Higher RAM cost, slower pulls, all dev `node_modules` CVEs remain in production |
| **Multi-Stage `nginx:alpine` (KubePay)** | Stage 1 builds & gets discarded; Stage 2 serves only Nginx + `dist/` | **~40–60 MB** image (~10× smaller); **64Mi** RAM req (`256Mi` limit) | Zero `node_modules` in runtime image, ultra-clean Trivy image scan, fast rollbacks |

**Honest Cloud Cost Catch:**
- On a **single fixed EC2 VM** (until RAM fills up), VM rent stays the same whether the image is 50 MB or 500 MB.
- Real savings happen in **EKS / Fargate / ECR**: **2–4× less RAM** per pod improves bin-packing (more pods per node = fewer EC2 nodes needed), lowers Fargate per-GB-second compute cost, and cuts ECR storage + cross-AZ transfer costs. *(Pure lowest-cost static alternative: S3 + CloudFront costs ~$0 compute, but KubePay keeps Nginx in EKS for unified GitOps and same-origin `/api/` proxying.)*

---

### 2.3 Nginx Reverse Proxy — [`frontend/nginx.conf`](file:///c:/Users/arpit/adv_bank_system/frontend/nginx.conf) ("The Receptionist")

```text
[User Browser]                  [Nginx Pod (:80 / :31100)]                 [Backend Pod (:3000)]
      │                                     │                                       │
      │── 1. GET /dashboard (F5 Refresh) ──▶│ (No /dashboard file on disk)          │
      │◀─ 2. Returns dist/index.html ───────│ (try_files -> /index.html)            │
      │── 3. GET /assets/index-*.js & .css ▶│                                       │
      │◀─ 4. Static bundles ────────────────│                                       │
      │   (Browser boots React Router -> renders DashboardPage)                     │
      │                                                                             │
      │── 5. POST /api/transaction/ ───────▶│── 6. proxy_pass http://backend:3000 ─▶│
      │   (HttpOnly JWT Cookie + x-device-id)   (+ X-Forwarded-For: <User Real IP>) │
      │◀─ 7. JSON (201 Settled / 403 OTP) ◀─│◀─ 8. Response back to Nginx ──────────│
```

1. **Rule 1 — `location /` (`try_files $uri $uri/ /index.html;`):**
   - **In-app clicks** (`/login` ➔ `/dashboard`): React Router switches screens purely inside browser memory — Nginx isn't even called!
   - **Browser F5 Refresh / Direct URL on `/dashboard`**: The browser asks Nginx for `/dashboard`. Because only `index.html` exists on disk, Nginx would return `404`. `try_files` says: *"Try file `$uri`, try dir `$uri/`, else serve `/index.html`"* so React Router can read the URL and render `DashboardPage` (or React's fallback/404 route if invalid).
2. **Rule 2 — `location /api/` (`proxy_pass http://backend:3000/api/;` + `X-Forwarded-For`):**
   - **Hidden Backend (Service Discovery):** Browser never knows Backend IPs (`ClusterIP` only). Nginx proxies `/api/` to `http://backend:3000/api/` via Docker DNS locally or Kubernetes CoreDNS (`backend.kubepay.svc.cluster.local:3000`) in EKS.
   - **Same-Origin `HttpOnly` JWT Cookies:** UI (`/`) and API (`/api/`) share one origin, so browsers send `HttpOnly` auth cookies seamlessly without cross-site cookie rejections.
   - **Real Client IP Preservation (`X-Forwarded-For`):** Because Express receives requests from Nginx, `req.ip` alone would be Nginx's internal IP! Nginx forwards `X-Forwarded-For` (`$proxy_add_x_forwarded_for`), which KubePay's risk engine / audit service reads for fraud/IP checks.

---

### 2.4 Local Orchestration & Secrets Across Environments (`docker-compose.yml` vs EKS)

- [`docker-compose.yml`](file:///c:/Users/arpit/adv_bank_system/docker-compose.yml): Starts `kubepay-backend` (`3001:3000`, `restart: unless-stopped`) and `kubepay-frontend` (`5173:80`, `depends_on: backend`). Naming the backend service `backend` means `http://backend:3000` in `nginx.conf` works identically in Docker Compose AND Kubernetes with **zero code changes**.
- **Environment Variable Handling (Zero Code Changes in Node.js — `process.env.*` everywhere):**
  1. **Local (`npm run dev`):** `dotenv` loads `backend/.env`.
  2. **Docker Image Build:** Both `.dockerignore` files block `.env` and `.env.*` so secrets are **never** baked into public DockerHub images. Frontend `api.js` uses fallback `'/api'` (proxied by Nginx), so the frontend image needs **zero runtime `.env`**.
  3. **Docker Compose:** `env_file: ./backend/.env.docker` injects secrets from host at container start.
  4. **AWS EKS (`k8s/`):** [`backend-deployment.yaml`](file:///c:/Users/arpit/adv_bank_system/k8s/backend-deployment.yaml) uses `envFrom.secretRef: backend-secret` created out-of-band in namespace `kubepay` (Git only stores [`backend-secret.example`](file:///c:/Users/arpit/adv_bank_system/k8s/backend-secret.example) — never real keys!).

---

## 3. Module 2: Jenkins Master & Worker Agent, SSH Internals, Sizing & Real Costing

### 3.1 Jenkins Master (`13.126.10.89`) Architecture

- **OS & Runtime:** Ubuntu 22.04 LTS EC2 running **Jenkins v2.568** as a pre-compiled `.war` Java enterprise web server (built-in Winstone/Jetty) via `systemd` daemon on port **`:8080`**.
- **Java 21 LTS Mandate:** Jenkins LTS 2.568+ requires Java 21 LTS (Java 17 fails with `exit status 1`; after 5 rapid systemd crashes, systemd's anti-flap limiter locks restarts until `sudo systemctl reset-failed jenkins`).
- **What Runs / Lives on Master:**
  - Web UI, GitHub Webhook Receiver (`POST /github-webhook/`), Build Queue, Plugin Engine, and `/var/lib/jenkins` **Encrypted Credentials Vault** (DockerHub, GitHub PAT, `sonar-token`, `nvd-api-key`, Gmail OAuth/App creds, Worker SSH Private Key — `withCredentials` injects secrets only per-stage and masks logs as `****`).
  - **SonarQube Server (`:9000`):** Runs in a Docker container on Master.
  - **Central Day-0 Setup CLIs:** `aws` CLI (install first ➔ run `aws configure` to save keys in `~/.aws/credentials`), `eksctl`, `kubectl`.
    > 🚨 **Critical Architecture Distinction:** `eksctl` and `kubectl` on Master are used **only for one-time EKS provisioning and bootstrapping ArgoCD/Secrets/Monitoring** — NOT for running `kubectl apply` on every CI build! Continuous deployments flow through GitOps (`Jenkinsfile-CD` ➔ GitHub `k8s/*.yaml` `[skip ci]` ➔ ArgoCD Pull Sync).

#### Golden Design Rule: Why `0 Executors` on Master?
1. **Security Isolation:** Arbitrary `npm install` or build scripts running on Master could read `/var/lib/jenkins` and steal the Credentials Vault!
2. **Controller Stability:** Heavy Docker builds, Vite bundling, Trivy, and OWASP spike RAM/CPU — if Master crashes with OOM, the entire UI and all pipelines go dark.
3. **Horizontal Scaling:** Builds offload cleanly via `agent { label 'Node' }` so workers can scale `1 ➔ N` without touching Master.

> 💡 **Polished 45-Second Master Interview Answer:**
> *"First, I provision our Jenkins Master EC2 inside the AWS VPC. Since Jenkins is a Java `.war` web application running on the JVM, I install Java 21 LTS, configure Jenkins (`:8080`) with `0` executors so heavy builds never expose Master credentials or crash the controller, and connect our Worker Agent via `ssh-keygen -m PEM` over Private IP (Master's public key in the agent's `~/.ssh/authorized_keys`, private key in Jenkins Credentials). On Master, I also run SonarQube (`:9000`) in Docker for SAST gates, plus `aws`, `eksctl`, and `kubectl` strictly for initial EKS bootstrap. At runtime, GitHub webhooks hit Master, which delegates CI/Docker/security execution to the Worker agent, while ArgoCD handles EKS deployments via GitOps."*

---

### 3.2 Master ↔ Worker Agent (`13.203.207.58`) SSH & `remoting.jar` Bridge

```text
[Jenkins Master EC2 (SSH Client)]            [Worker Build Agent 'Node' (SSH Server)]
  Holds: Master PRIVATE KEY   ─── SSH :22 ──▶ Holds: Master PUBLIC KEY
  (`-----BEGIN RSA PRIVATE KEY-----`)         (`~/.ssh/authorized_keys`)
         │                                             │
         ├── 1st connect only: pushes `remoting.jar` ─▶ Runs inside Worker Java 21 JVM
         └── Builds run over persistent tunnel ◀────── Streams commands ⇄ live console logs
```

- **Why `-m PEM` (`ssh-keygen -m PEM -t rsa`)?** Modern `ssh-keygen` creates `BEGIN OPENSSH PRIVATE KEY`, which older Jenkins Java SSH plugins (`trilead-api`) fail to parse. Classic PEM format (`-----BEGIN RSA PRIVATE KEY-----`) works reliably.
- **How `remoting.jar` Actually Works:** Master needs Java 21 on the Worker too! Over SSH, Master copies `remoting.jar` **once** (not on every build, and the `.jar` does NOT contain pipeline code) and starts `java -jar remoting.jar` as a persistent communication tunnel ("walkie-talkie"). For each build, Master streams shell instructions over this tunnel and receives live terminal output back.
- **Worker Installed Tools:** Java 21 LTS, Node.js + npm, Docker Engine (fixing `/var/run/docker.sock` via `usermod -aG docker` + fresh session or `chmod 666`), Trivy CLI, SonarScanner CLI (`$SONAR_HOME/bin/sonar-scanner`), OWASP Dependency-Check (`odc.mv.db`).

---

### 3.3 Network Routing: Same VPC + Private IP vs Public IP vs EC2 Plugin

- **Authentication vs Routing:** SSH keys authenticate identity anywhere, even across VPCs — **but** AWS isolates VPCs!
  - **Different VPCs:** Private IP won't route; you are forced to expose Port `22` publicly with an Elastic IP (`~$3.60/mo` if attached to a stopped instance) or add VPC Peering.
  - **Same VPC + Private IP (`172.31.x.x`):** `<1ms` latency on AWS internal backbone, **$0** same-AZ data transfer, Agent Security Group allows Port `22` **only from Master SG (`sg-master-xxx`)** (zero public SSH exposure!), and **Private IP NEVER changes across EC2 Stop/Start** (ENI stays attached).
- **Why Our Initial Setup Worked Without Private IP:** Initially we configured the Static Node with the Agent's Public IP (`13.203.207.58`). That works only as long as the EC2 stays 24×7 `Running`. The moment you Stop & Start for cost savings, AWS reassigns the Public IP and Master fails — unless you switch to Private IP or the **Jenkins EC2 Plugin**.
  *(Note: In WebSocket/JNLP inbound mode, the Agent initiates outbound connection to Master `:8080`, needing no Agent IP — whereas SSH mode requires Static Private IP or EC2 Plugin discovery.)*

#### How Jenkins EC2 Plugin (Dynamic Auto-Start / Auto-Stop) Works
1. Master has an IAM Role (`ec2:DescribeInstances`, `ec2:StartInstances`, `ec2:StopInstances`) + `"Connect using Private IP"`.
2. Webhook hits Master (`0` executors) ➔ job queues for `'Node'`.
3. EC2 Plugin checks `DescribeInstances` by Tag/Instance ID ➔ sees `stopped` ➔ calls `StartInstances`.
4. Agent boots (~30–45s; `docker` daemon auto-starts; EBS preserves Docker layers & OWASP cache).
5. AWS returns Private IP ➔ Master SSHs into `172.31.x.x:22`, runs 3–6 min pipeline, starts **10-min Idle Timer** *after* the build finishes ➔ if idle, calls `StopInstances` (`$0/hr` compute!).

---

### 3.4 Real AWS Pricing, Instance Sizing & Production Costing (`ap-south-1`, No Free Tier)

> 💡 **Golden Sizing Rule:** **Daily Active Users (DAU) sizes your EKS cluster — NOT your CI/CD servers!** CI/CD load depends on developer push frequency and tool RAM peaks.

#### EC2 On-Demand Reference Cost (`ap-south-1` Mumbai, 730 hrs/mo, compute only)

| Instance | vCPU | RAM | Hourly Rate | 24×7 Compute / mo | Role Verdict |
| :--- | :--- | :--- | :--- | :--- | :--- |
| **`t2.micro`** | 1 | 1 GiB | `$0.0120/hr` | `~$8.76 / mo` | Legacy Free Tier only; OOM & 10% baseline CPU throttle in prod! |
| **`t3.micro`** | 2 | 1 GiB | `$0.0112/hr` | `~$8.18 / mo` | Cheaper than `t2.micro`, double vCPU, Nitro! Still too tight for prod Master/Agent |
| **`t3.small`** | 2 | 2 GiB | `$0.0224/hr` | `~$16.35 / mo` | Tight budget Master (1–2 devs, 0 executors, NO SonarQube co-located) |
| **`t3.medium`** | 2 | 4 GiB | `$0.0448/hr` | `~$32.70 / mo` | Safe Prod Master (or tight Agent); **Note:** SonarQube alone uses **2–3 GB RAM** (add 4 GB Swap or separate host!) |
| **`t3.large`** | 2 | 8 GiB | `$0.0832–$0.089/hr` | `~$61–$65 / mo` | **Sweet spot for Build Agent** (handles ~5–6 GB tool peak); total waste on 0-executor Master |
| **`t3.xlarge`** | 4 | 16 GiB | `$0.1792/hr` | `~$130.82 / mo` | Complete overkill for 1k DAU / 2-dev CI/CD |

#### Why `t2.micro` Fails in Production Master (Even with `0` Executors)
1. **Java 21 JVM + Plugin Parsing OOM:** Ubuntu OS (~250–350 MB) + Jenkins Java 21 + `dependencyCheckPublisher` XML parsing + `archiveArtifacts` across 3–4 concurrent pipelines eats `700 MB–1.2 GB` ➔ OOM crash/freeze on 1 GiB.
2. **10% Baseline CPU Throttle:** `t2.micro` throttles to 10% CPU once burst credits drain ➔ `504` UI hangs.
3. **Co-Location Trap:** `aws`, `kubectl`, `eksctl` use `0 MB` RAM when idle, but **SonarQube** takes `2–3 GB` (or up to 4 GB under load) — impossible alongside Jenkins on 1 GiB.
4. **Compliance SPOF:** Banking CI/CD requires daily `$JENKINS_HOME` EBS snapshots, HTTPS behind Nginx/ALB, SG IP restriction, and EC2 IAM Instance Profiles instead of static IAM keys.

#### Build Agent Peak RAM Budget & Monthly Bill Comparison

- **Agent Peak RAM Usage (`Jenkinsfile`):** `npm ci` + `vite build` (`0.5–1 GB`) + `trivy` (`0.5–1.5 GB`) + `sonar-scanner` (`0.5–1 GB`) + **OWASP NVD XML** (`1.5–2.5 GB` peak) + `docker build` = **~5–6 GB safe target (`t3.large` 8 GiB)**.

| Strategy | Master | Build Agent | EBS Disk | Total / Month |
| :--- | :--- | :--- | :--- | :--- |
| **Static 24×7 (Budget Prod)** | `t3.small` (`$16.35`) | `t3.medium` (`$32.70`) | `~$5` | **`~$54 / mo`** |
| **Static 24×7 (Safe 2-Dev / Sonar)** | `t3.medium` (`$32.70` + 4GB swap / sep Sonar) | `t3.large` (`$61–$65`) | `~$6` (30GB+40GB) | **`~$100–$104 / mo`** |
| **Smart Auto-Stop Agent (Recommended)** | `t3.medium` (`$32.70`) | `t3.large` Auto-Stop (`~$5` compute) | `~$6` | **`~$40–$45 / mo`** |

#### How to Cut Agent Costs by 80–90%
1. **Jenkins EC2 Plugin (Auto-Start / 10-min Idle Auto-Stop):** Agents only work ~1–2 hrs/day. Drops `~$61/mo` compute down to `~$5/mo`! When stopped: Compute = `$0.00`, EBS `40 GB gp3` (retaining Docker layers & NVD cache) = `~$3.50/mo`. *Avoid attaching an Elastic IP to a stopped Agent (`~$3.60/mo` wasted charge)!*
2. **EC2 Spot Instances:** 60–70% cheaper (`~$0.025–$0.03/hr`); stateless pipelines with `cleanWs()` tolerate Spot interruptions cleanly.
3. **EKS Ephemeral Pod Agents (Modern Cloud-Native):** Spawn build pod inside existing EKS (`~5–15s` startup, `$0` extra VM cost), uses Kaniko/BuildKit for daemonless Docker builds. Tradeoff: EC2 Auto-Stop (`~45–60s` cold start) lets standard `docker build` work unchanged and preserves cached layers easily.

---

## 4. Module 3: Jenkins CI ([`Jenkinsfile`](file:///c:/Users/arpit/adv_bank_system/Jenkinsfile) — 11 Stages), Security Gates & Persistent Caches

### 4.1 Pipeline Config & `cleanWs()` Cache Behavior

- **Header:** `agent { label 'Node' }`, `SONAR_HOME = tool 'Sonar'`, `TAG = "${params.DOCKER_TAG ?: env.BUILD_NUMBER}"` (uses Jenkins `BUILD_NUMBER` e.g. `24`, `25` for immutable version rollback, or optional parameter override).

#### Crucial Systems Distinction: What `cleanWs()` Deletes vs Preserves

| Action | Exact Directories / Files | Why It Matters |
| :--- | :--- | :--- |
| **DELETED by `cleanWs()`** *(Only inside `<agent>/workspace/<JOB_NAME>/`)* | Old `backend/`, `frontend/`, `k8s/` repo code, `node_modules/`, `frontend/dist/`, old reports (`trivy-*.html`, `dependency-check-report.xml`, `.scannerwork/`) | Prevents stale build artifacts, leftover files, or old scan results from polluting the fresh CI run |
| **PRESERVED on Worker EC2** *(Outside job workspace — keeps builds fast!)* | 1. **Docker Base Images & Layer Cache:** `/var/lib/docker/`<br>2. **OWASP NVD DB:** `odc.mv.db` (~292 MB in `tools/OWASP`) — delta sync cuts `15 min` ➔ **`~3 sec`**<br>3. **npm Tarballs:** `~/.npm/` (disk cache speeds up `npm ci`)<br>4. **Trivy CVE DB:** `~/.cache/trivy/`<br>5. **Sonar Plugins:** `~/.sonar/cache/` | Next CI build runs in ~3–6 mins instead of downloading gigabytes of DBs & layers every push |

> ⚠️ **Production SRE Catch:** Because `cleanWs()` never touches `/var/lib/docker/`, every `BUILD_NUMBER` slowly fills Worker EBS storage until disk reaches 100%. Always schedule a periodic `docker system prune -f` cron!

---

### 4.2 All 11 CI Stages + `post` Block Breakdown

| Stage | Exact Mechanism & Flags | Gate / Output |
| :--- | :--- | :--- |
| **1. Workspace Cleanup** | `cleanWs()` | Clean slate inside job workspace |
| **2. Git: Code Checkout** | `git branch: 'main', changelog: false, poll: false` | Webhook-driven; `poll: false` disables polling |
| **3. Test & Build Verification** | `cd backend && npm ci && npm test`<br>`cd frontend && npm ci && npm run lint && npm run build` | Fail-fast gate: stops immediately before wasting Trivy/Sonar/Docker compute |
| **4. Trivy: Filesystem Scan** | `trivy fs --exit-code 1 --severity HIGH,CRITICAL --format table -o trivy-fs-report.html .` | Scans `package-lock.json` exact trees (incl. `vite` devDeps) + **leaked hardcoded secrets/API keys** *(Note: `--format table` outputs ASCII table text into `.html`; `--format template` makes HTML)* |
| **5. SonarQube: Code Analysis** | `withSonarQubeEnv('Sonar')` injects `SONAR_HOST_URL` (`:9000`) & `SONAR_AUTH_TOKEN` ➔ `$SONAR_HOME/bin/sonar-scanner` scans `backend,frontend` excluding `node_modules,dist,.git` | Parses source AST locally on Worker; **POSTs scanned report** (not raw code) directly to Master EC2 `:9000` (requires Master SG port `9000` open to Worker) |
| **6. SonarQube: Quality Gate** | `timeout(time: 5, unit: 'MINUTES') { waitForQualityGate abortPipeline: true, credentialsId: 'sonar-token' }` | Master waits up to 5 mins for SonarQube webhook `POST :8080/sonarqube-webhook/` (`OK` or `ERROR`); aborts on fail |
| **7. OWASP: Dependency-Check** | `withCredentials` (`nvd-api-key`) ➔ `dependencyCheck --scan ./ --disableYarnAudit --disableNodeAudit --format XML --nvdApiKey` + `dependencyCheckPublisher` | Direct NIST NVD CPE cross-check (skips flaky online npm/yarn audits); publishes XML Trend Graphs |
| **8. Docker: Build Images** | Builds `./backend` & `./frontend` locally with **dual tags**: `:${TAG}` (immutable) and `:latest` | Build only — **not pushed yet** |
| **9. Trivy: Container Image Scan** | `trivy image --exit-code 1 --severity HIGH,CRITICAL ...` on both `:${TAG}` images | Scans final built image layers **BEFORE push**; blocks vulnerable images from entering DockerHub |
| **10. Docker: Push Images** | `withDockerRegistry([credentialsId: 'docker', url: ''])` pushes `:${TAG}` + `:latest` for both services | Auto-logs out after stage |
| **11. Trigger: GitOps CD** | `build job: "KubePay-CD", parameters: [BACKEND_DOCKER_TAG, FRONTEND_DOCKER_TAG], wait: false` | Fires CD with `wait: false` so CI Worker frees immediately |
| **`post` Actions** | `always`: `archiveArtifacts artifacts: '*.html, **/dependency-check-report.xml', allowEmptyArchive: true`<br>`failure`: `emailext (attachLog: true, ...)` | Preserves reports even on early failure; emails full console logs + direct `${BUILD_URL}console` button |

---

### 4.3 Security Scanners Deep Comparison (Interview Gold)

#### A. `trivy fs` vs `trivy image` — Why Both?
- **How Trivy knows CVEs locally (`trivy-db`):** Pulls pre-compiled `trivy-db` from `ghcr.io/aquasecurity/trivy-db` (updated every few hours) merging NVD, GHSA, npm advisories, Alpine SecDB, Ubuntu/Debian trackers, RedHat OVAL. **100% local comparison** — zero source code uploaded!
- **4 Severities:** `LOW`, `MEDIUM` (pass `exit 0`) vs `HIGH`, `CRITICAL` (fail `--exit-code 1`).
- **Scope:**
  - `trivy fs` reads `package-lock.json` (not `package.json` `^` ranges!) + secrets **before Docker build** (cannot see Alpine OS/OpenSSL/Nginx C binaries).
  - `trivy image` opens image layers **after build** reading Alpine `/lib/apk/db/installed` (or Debian `/var/lib/dpkg/status`) + `/app/node_modules/**/package.json` (frontend Stage 2 has zero `node_modules`, so image scan is super clean & fast).

#### B. Trivy vs SonarQube (`SCA` vs `SAST`)
> 💡 **1-Line Answer:** *"Trivy checks whether the **third-party packages and OS layers** we depend on have known CVEs (SCA + Container scan), whereas SonarQube checks whether the **application code we wrote** has bugs, logic/injection security flaws, or maintainability debt (SAST)."*

#### C. Trivy (`trivy-db`) vs OWASP Dependency-Check
- **Difference:** Trivy uses Go + Aqua's compiled `trivy-db` with exact lockfile/OS coordinates (`~seconds`). OWASP uses Java (`1.5–2.5 GB` RAM), hits official US NIST NVD directly via `nvd-api-key` doing **CPE matching**, and produces XML feeds (`dependency-check-report.xml`) powering Jenkins' **multi-build Historical CVE Trend Graph**.
- **Honest Engineering Answer:** Modern Node.js + Docker pipelines get ~95% coverage faster from `trivy fs` + `SonarQube` + `trivy image` alone. KubePay retains OWASP as a secondary direct NIST NVD cross-check & XML trend audit artifact for banking compliance.

---

## 5. Module 4: GitOps Continuous Delivery ([`gitops/Jenkinsfile-CD`](file:///c:/Users/arpit/adv_bank_system/gitops/Jenkinsfile-CD)) & ArgoCD

### 5.1 Push-Based CD (Before GitOps) vs Pull-Based GitOps (KubePay)

| Dimension | Before GitOps (Traditional Push CD) | With GitOps / ArgoCD (Pull CD — KubePay) |
| :--- | :--- | :--- |
| **Who deploys?** | Jenkins Worker outside cluster holds `aws-creds` + `kubeconfig` and pushes `kubectl apply` / `kubectl set image` | Jenkins CD only bumps YAML tags on GitHub; **ArgoCD inside EKS** pulls changes & reconciles |
| **Jenkins Access / Blast Radius** | Jenkins holds Admin EKS/AWS credentials (compromised plugin = compromised prod banking cluster!) | Jenkins holds **ZERO EKS/AWS cluster credentials** (only DockerHub + GitHub PAT) |
| **Drift & Self-Heal** | Manual `kubectl edit` goes unnoticed until next build; Git YAML goes stale (`:23` in Git vs `:24` live) | ArgoCD detects `OutOfSync` and **Self-Heals in 180s** back to Git |
| **Rollback** | Re-run old Jenkins job or manual `kubectl rollout undo` | Clean `git revert` — ArgoCD reconciles previous state automatically |

---

### 5.2 [`gitops/Jenkinsfile-CD`](file:///c:/Users/arpit/adv_bank_system/gitops/Jenkinsfile-CD) Line-by-Line & Tag Bump (`:24 -> :25`)

1. **Tag Resolution:** `TARGET_BACKEND_TAG = "${params.BACKEND_DOCKER_TAG ?: 'latest'}"` (Elvis operator `?:` safely falls back to `'latest'` if blank). `ARGOCD_URL = 'https://13.203.207.58:31136'`.
2. **Checkout:** `git branch: 'main', changelog: false, poll: false`.
3. **Update Manifests (`sed -i`):**
   ```bash
   sed -i "s|image: aruhehe/kubepay-backend:.*|image: aruhehe/kubepay-backend:${env.TARGET_BACKEND_TAG}|g" k8s/backend-deployment.yaml
   ```
   - How `:24` becomes `:25`: CI run #25 sets `TAG = env.BUILD_NUMBER` (`25`), pushes `:25`, and passes `25` to `KubePay-CD`. In `sed`, **`|`** delimiter avoids colliding with slashes (`aruhehe/kubepay-backend`), `-i` edits in-place, and `.*` matches whatever old tag exists (`:23`, `:24`, `:latest`) and overwrites it with `:25`.
4. **Pre-Flight Manifest Validation:** `grep` confirms the exact new tag string actually exists inside both deployment YAMLs before committing (blocks silent `sed` regex failures).
5. **Commit & Push + Guards:**
   - **Idempotency (`git diff --quiet`):** If tag didn't change, skips commit cleanly (avoids Git empty-commit failure).
   - **`HEAD:main` Push:** Safely pushes from Jenkins' detached `HEAD` state to remote `main` using masked GitHub PAT (`withCredentials`).
   - **4-Layer Infinite Loop Defense:** GitHub webhooks trigger Jenkins CI on every push to `main`. Without protection: `CI -> CD pushes YAML -> Webhook triggers CI -> infinite loop!`
     - Guard 1: Commit message ends with **`[skip ci]`** *(Note: commit message in `Jenkinsfile-CD` interpolates `${params.BACKEND_DOCKER_TAG}`, whereas `sed`/`grep` use `${env.TARGET_BACKEND_TAG}` — if empty param is passed manually, message text looks blank though deploy works)*.
     - Guard 2: Jenkins CI webhook path filter excludes `k8s/.*`.
     - Guard 3: `poll: false` prevents periodic SCM polling loops.
     - Guard 4: `git diff --quiet` skips unchanged pushes.
     *(Production evolution note: Larger teams split App Source and `k8s/` Manifests into Two Separate Repos to eliminate loop risk completely.)*
6. **`post` Notifications:** Rich HTML `emailext` (`attachLog: true`) with "Open ArgoCD UI" (`ARGOCD_URL`) on success and console link on failure.

---

### 5.3 ArgoCD v2.14 Reconciliation & Why 5 Separate Microservice Pods?

- **Sync Lifecycle:** Watches `k8s/` on GitHub ➔ marks `OutOfSync` ➔ applies manifests ➔ EKS performs Zero-Downtime Rolling Update ➔ **Self-Heal (180s)** reverts manual `kubectl` drift ➔ **Auto-Prune** deletes removed manifests. *(Remember: if `k8s/` folder isn't pushed on target branch yet, `repo-server` throws `app path does not exist`.)*
- **Why ArgoCD Runs as 5 Pods Instead of 1 Monolith Pod (`argocd` namespace):**
  1. **Blast Radius Isolation:** `argocd-repo-server` clones repos & renders YAML/Helm (CPU/RAM spikes); if it OOMKills, `argocd-server` UI and `argocd-redis` stay unaffected.
  2. **Least-Privilege RBAC:** Only `argocd-application-controller` holds cluster write permissions to apply/delete workloads; internet-facing UI (`argocd-server` `:31136`) does not hold direct cluster-admin mutation rights.
  3. **Independent Scaling:** Scale `repo-server` to 3 replicas for 50 repos without duplicating Redis or Dex auth (`dex-server`).
  4. **Stateful vs Stateless Separation:** `argocd-redis` (in-memory cache) vs stateless UI/API servers enable safer upgrades.

---

## 6. Module 5: Kubernetes Core, EKS Sizing, HPA/CPU Math, Traffic Simulation, Networking & YAML

### 6.1 Docker vs Kubernetes & Control Plane vs Data Plane

| Feature | Docker / Docker Compose | Kubernetes (AWS EKS `1.32`) |
| :--- | :--- | :--- |
| **Scope** | Single host (`1` EC2) | Multi-node cluster (`2+` EC2s across AZs) |
| **Self-Healing** | Basic same-host `restart: unless-stopped` | Reschedules Pods onto surviving EC2 if a node dies |
| **Scaling** | Manual `--scale` on 1 machine | Automatic Pod scaling (**HPA**) + Node scaling (**Cluster Autoscaler**) |
| **Updates & LB** | Recreate downtime; single host port | Zero-Downtime Rolling Updates + `ClusterIP`/`NodePort`/`ALB` |

```text
┌─────────────────────────────────────────────────────────────────────────┐
│             KUBERNETES CONTROL PLANE (Managed by AWS EKS)               │
│  ┌────────────────┐   Reads/Writes   ┌───────────────────────────────┐  │
│  │ kube-apiserver │◄────────────────▶│ etcd (Raft Key-Value Cluster) │  │
│  └────┬───────┬───┘                  └───────────────────────────────┘  │
│       │       │  List-Watch (Long-lived HTTPS streams, NO polling!)     │
│       ▼       ▼                                                         │
│  ┌────────────────┐  ┌─────────────────────────┐  ┌──────────────────┐  │
│  │ kube-scheduler │  │ kube-controller-manager │  │ cloud-controller │  │
│  │ (Filter->Score)│  │ (Desired != Observed)   │  │ (AWS EC2/ELB/EBS)│  │
│  └────────────────┘  └─────────────────────────┘  └──────────────────┘  │
└────────────────────────────────────┬────────────────────────────────────┘
═════════════════════════════════════╪═════════════════════════════════════
                                     ▼
┌─────────────────────────────────────────────────────────────────────────┐
│           DATA PLANE — EKS Worker Nodes (2 × t3.large EC2s)             │
│   • kubelet (Node Captain) ──▶ containerd (Linux cgroups: 500m / 512Mi) │
│   • kube-proxy             ──▶ iptables/IPVS (Routes :31100 & :3000)    │
└─────────────────────────────────────────────────────────────────────────┘
```

#### Control Plane's 5 Components & Exact `:24 -> :25` Trace
1. **`kube-apiserver`:** Single HTTPS gatekeeper (nothing talks directly to `etcd`!). Validates requests in 3 steps: **Auth (IAM/OIDC/certs) ➔ Authorization (RBAC) ➔ Admission Controllers** ➔ writes `etcd`.
2. **`etcd`:** Distributed Raft Key-Value database storing desired cluster state, Services, and encrypted Secrets (AWS KMS at rest).
3. **`kube-scheduler`:** Watches `Pending` pods (`nodeName == empty`) and assigns nodes in 2 steps: **Filtering** (checks `requests` e.g. `100m`/`128Mi` fit) ➔ **Scoring** (ranks nodes, spreading `replicas: 2` across nodes/AZs).
4. **`kube-controller-manager`:** Background control loops (`DeploymentController`, `ReplicaSetController`, `NodeController`, `EndpointsController`). Rule: `Desired State != Observed State ➔ Fix it!`
5. **`cloud-controller-manager`:** AWS integration (removes terminated EC2s, manages ALB/NLB, EBS volumes).

**Exact Trace (`:24 -> :25`):** ArgoCD sends Deployment update (`:25`) ➔ `kube-apiserver` auth/RBAC + writes `etcd` ➔ `DeploymentController` / `ReplicaSetController` spin up a new `:25` `Pending` Pod ➔ `kube-scheduler` assigns Node 1/2 ➔ `kubelet` instructs `containerd` to pull `kubepay-backend:25`, inject `backend-secret`, enforce `500m`/`512Mi` cgroups ➔ Pod becomes `Ready` ➔ `EndpointsController` adds Pod IP to `backend` Endpoints ➔ `kube-proxy` updates `iptables` ➔ oldest `:24` Pod terminates ➔ repeats for Pod #2 (**Zero Downtime**)!

---

### 6.2 `eksctl` vs `kubectl` & Day-0 to Live Deployment Commands

| Tool | Role | Talks To | When Used |
| :--- | :--- | :--- | :--- |
| **`eksctl`** | *The Builder:* Creates/deletes AWS VPC, Subnets, EKS Control Plane, Managed NodeGroups, IAM OIDC | AWS Cloud API (CloudFormation) | Day-0 cluster creation / teardown only |
| **`kubectl`** | *The Manager:* Creates/inspects Namespaces, Secrets, Deployments, Pods, Services, Logs | Kubernetes API Server (`:443` via `~/.kube/config`) | Day-0 bootstrap (`Secret`, ArgoCD) + live debugging |

#### Day-0 Bootstrap Sequence (Exact Standard Commands Matching Cluster Specs)
```bash
# 1. Create EKS Cluster (eksctl auto-populates ~/.kube/config)
eksctl create cluster \
  --name kubepay-cluster \
  --region ap-south-1 \
  --version 1.32 \
  --nodegroup-name kubepay-nodes \
  --node-type t3.large \
  --nodes 2 --nodes-min 2 --nodes-max 3 \
  --with-oidc --managed

kubectl get nodes   # Verify Ready nodes: 13.232.59.33, 13.127.50.2

# 2. Namespace & Out-of-Band Secret (NEVER commit plain secrets to Git!)
kubectl apply -f k8s/namespace.yaml
kubectl create secret generic backend-secret --namespace kubepay --from-env-file=backend/.env.docker

# 3. Install ArgoCD v2.14 & Expose NodePort (:31136)
kubectl create namespace argocd
kubectl apply -n argocd -f https://raw.githubusercontent.com/argoproj/argo-cd/v2.14.0/manifests/install.yaml
kubectl patch svc argocd-server -n argocd -p '{"spec": {"type": "NodePort"}}'
kubectl -n argocd get secret argocd-initial-admin-secret -o jsonpath="{.data.password}" | base64 -d
```
- **What ArgoCD Automates vs What Stays Manual:** Creating the ArgoCD App pointing at `k8s/` (`Automated Sync`, `Self-Heal`, `Prune`) deploys `namespace.yaml`, both Deployments, and both Services automatically with **zero manual `kubectl apply` per release**. Only 2 things sit outside plain Git sync: Day-0 EKS+ArgoCD install & `backend-secret` creation *(automated in larger setups via Terraform + AWS Secrets Manager + External Secrets Operator)*.
- **Essential Debug Commands:** `kubectl get pods -n kubepay` · `kubectl describe pod <pod> -n kubepay` · `kubectl logs -f <pod> -n kubepay` · `kubectl get svc -n kubepay` · `kubectl rollout restart deployment/backend -n kubepay`.

---

### 6.3 Cluster Choice, Node Sizing, Pod Limits, HPA vs VPA & Storage

- **Why AWS EKS Instead of Plain EC2 ASG?** Sub-second container scaling (vs 2–5 min VM boots), dense multi-service bin-packing, CoreDNS discovery + self-healing, and declarative ArgoCD GitOps.
- **What Does "1-Node vs 2-Node Cluster" Mean?** `EKS Cluster = AWS Managed Control Plane + Your Worker EC2(s)`. Even 1 worker node forms a cluster managed by AWS Control Plane; adding Node #2 enables **High Availability** across failures.
- **Why `2 × t3.large` (`4 vCPU`, `16 GB RAM`, `~13.8 GB` allocatable)?**
  - **AWS VPC CNI Pod Limit (Critical Reason):** `t3.micro` maxes at **4 pods**, `t3.small` **11 pods**, `t3.medium` **17 pods**, while **`t3.large` allows 35 pods/node (`70` pods total)**.
  - Running our full stack on 1 node alone already needs **~16–17 pods** (`kube-system`: `aws-node`, `kube-proxy`, `coredns ×2`; `kubepay`: 2 BE + 2 FE; `argocd`: 5 pods; `monitoring`: `node-exporter`, `prometheus`, `grafana`).
- **RAM Budget & Headroom (`~13.8 GB` Allocatable):** Base stack uses **`~3.5–4.5 GB` RAM** and **`~1 vCPU`**, leaving **`~9–10 GB RAM`** and **`~3 vCPU` (~3000m)** free (~53 unused pod slots).
- **Storage Architecture:** Node EBS root disk (~20–30 GB `gp3`/`gp2`) holds OS, `containerd`, pulled images, and logs. KubePay app pods are **100% stateless** (banking data lives in external **MongoDB Atlas `:27017`** — no App PVC needed; Prometheus needs an EBS PVC in prod to keep TSDB history across restarts).
- **Single-Container Pod Rule:** 1 Pod = 1 Container (except tightly coupled sidecars) for independent HPA scaling (`Backend 2 -> 6` without cloning Nginx), zero-downtime independent deploys, and isolated OOMKill failure domains.

#### Cluster Sizing by Use Case

| Stage | Cluster Spec | Why |
| :--- | :--- | :--- |
| **Learning Only (No Monitoring)** | `2 × t3.medium` (`4 GB` each) | App + ArgoCD only; saves cost |
| **KubePay DevSecOps (Current)** | **`2 × t3.large` (`8 GB` each)** | App + ArgoCD + Prometheus TSDB + Grafana without OOMKills (`35 pods/node`) |
| **Small Banking Prod (`1k–15k DAU`)** | `2–3 × t3.large` Multi-AZ + Cluster Autoscaler (`min 2, max 5`) | Survives an entire AWS Availability Zone failure |
| **High-Scale Prod (`50k+ DAU`)** | Separate NodeGroups (`App` vs `Platform/Monitoring`) + ALB + WAF | Prometheus spikes never starve live payment pods |

#### HPA vs VPA & Why `limits.cpu: 500m` Matters Alongside 70% HPA
- **HPA (Horizontal):** Adds/removes Pod replicas (`2 -> 8`), zero downtime, ideal for stateless KubePay API/Nginx.
- **VPA (Vertical):** Resizes Pod RAM/CPU (`512Mi -> 1Gi`), requires Pod restart, ideal for stateful singletons like Prometheus TSDB. *(Rule: Never run HPA and VPA on the same CPU/RAM metric simultaneously.)*
- **Wait — If HPA Triggers at 70% of `100m` (`70m`), How Does a Pod Reach `120m`–`350m`, and Why Set `limits.cpu: 500m`?**
  1. **HPA is a Reactive Loop, NOT a Speed Limiter:** `metrics-server` polls every `15–60s` + new pod boot & MongoDB Atlas handshake takes `15–45s`. During that 30–60s window, incoming requests keep hitting existing pods, pushing them past `70m` to `120m–350m+`!
  2. **`limits.cpu: 500m` (`0.5 vCPU`) Gives Two Protections:** (a) **Burst Cushion** while new pods boot (if limit were `100m`, pods would throttle immediately and timeout users!), and (b) **Noisy-Neighbor Cap** once HPA hits `maxReplicas` (Linux CFS scheduler throttles backend at `500m` instead of letting an infinite loop/bcrypt flood starve `kubelet`, ArgoCD, and Prometheus). *(Pro-Tip: In real prod, tune `requests.cpu: 200m`–`250m` so 2–3 bcrypt logins don't cause hair-trigger HPA scales at `70m`.)*
- **Why Pods Don't Immediately Flap Down After Traffic Splits:** Suppose 2 pods at `120m` scale to 4 pods at `60m` each (`<100m`). Two HPA guards prevent oscillation:
  1. **Ceiling Math Guard:** $\lceil 4 \times 60\% / 70\% \rceil = \lceil 3.42 \rceil = 4$ pods (stays at 4!).
  2. **Scale-Down Stabilization Window (300s / 5 mins):** HPA scales up in ~15–30s, but waits 5 continuous minutes of low CPU before gradually scaling down.

---

### 6.4 When Each Component Scales & 0 ➔ 30k+ DAU Traffic Simulation

- **Who Scales with Customer Traffic?** Only **`kubepay-backend`** (first, Node.js single event loop + `bcrypt` CPU) and much later **`kubepay-frontend`** (Nginx C event loop handles thousands of connections/pod).
- **`kube-system` (`aws-node`, `kube-proxy`), `node-exporter`:** DaemonSets — scale ONLY when you add EC2 nodes (`coredns` only on heavy internal DNS spikes).
- **`argocd`:** Scales only with developer deploy frequency, NOT user traffic.
- **`prometheus`:** Scales vertically (VPA/RAM) as more app pods generate more scrape targets.

#### Step-by-Step Load Simulation (`2 × t3.large`, No Cluster Autoscaler — Bottleneck = `4 vCPU` Before `13.8 GB` RAM)

| Phase | Real-World Scenario | DAU | RPS | Logins/s | DB Ops/s | App Pods (BE + FE) | Cluster State & Bottleneck |
| :--- | :--- | :--- | :--- | :--- | :--- | :--- | :--- |
| **0. Idle** | 2 AM Midnight | `0–100` | `0–5` | `0–1` | `~5–15` | `2 + 2` | ~10–15m CPU/BE pod; completely idle |
| **1. Normal** | 9 AM Morning | `1k–3k` | `40–80` | `3–8` | `120–250` | `2 + 2` | BE ~50–65m CPU (below `70m` HPA trigger) |
| **2. Rush** | 10 AM Salary/Bill Peak | `5k–10k` | `150–280` | `15–25` | `450–800` | **`4 + 2`** | BE hits `90–120m` ➔ HPA $\lceil 2 \times \frac{120}{70} \rceil = 4$ pods (~5.0 GB total RAM) |
| **3. Peak** | Evening / Festival Sweet Spot | **`10k–20k` (max ~25k)** | `450–750` | `35–60` | `1.5k–2.5k` | **`6–8 + 3–4`** | BE ~200–350m each; ~7–8 GB RAM used; **`~3600m / 4000m` (~90% CPU)** |
| **4. Ceiling** | Flash Spike / Saturation | `30k+` | `850–1000+` | `70+` | `3,000+` | `8+ (Pending)` | **CPU CFS throttling (`500m`), `Insufficient cpu` Pending pods, `t3` burst credit drain, Atlas/Groq `429` limits** |

---

### 6.5 Cluster Networking Deep Dive & Why NodePort Needs an ALB in Prod

- **Why Services Exist:** Pods are ephemeral — crashes, HPA scales, and rolling updates destroy old Pod IPs (`192.168.12.45`) and create new ones. A **Service** provides a stable DNS name, fixed virtual IP, and load-balancing via **`selector` ➔ `Endpoints` list (live Ready Pod IPs across Node 1 & 2) ➔ `kube-proxy` (`iptables`/IPVS)**.

#### Packet Journey: `nodePort: 31100` vs `port: 80` vs `targetPort: 80` (`listen 80;`)

```text
User Browser ──(1) http://13.232.59.33:31100 ──▶ Node 1 kube-proxy (:31100) [Gate #31100]
                                                       │ (Translates :31100 -> :80; balances across
                                                       │  Node 1 & Node 2 Frontend Endpoints!)
                                                       ▼
                                              Frontend Pod (Nginx :80) [Flat #80 — `listen 80;`]
                                                       │
                                      Calls `http://backend:3000/api/`
                                                       ▼
                      CoreDNS resolves `backend.kubepay.svc.cluster.local` ➔ ClusterIP (:3000)
                                                       │
                                                       ▼
                                              Node kube-proxy (:3000) ──▶ Backend Pod (:3000)
                                                                                 │ TLS via AWS VPC
                                                                                 ▼
                                                                     MongoDB Atlas / Groq AI / Gmail
```

- **How 1 Node IP Routes Across BOTH Nodes:** Even without an AWS Load Balancer, applying `NodePort: 31100` opens `:31100` via `kube-proxy` on **every** EC2 node. Hitting `13.232.59.33:31100` still load-balances 50% of requests over the VPC to Frontend Pod #2 running on `13.127.50.2`! *(And `port: 80` is the internal ClusterIP service port if another pod calls `http://frontend:80`, while `targetPort: 80` matches Nginx's `listen 80;` — K8s restricts NodePorts to `30000–32767`.)*
- **Why Direct Node IP (`:31100`) Fails Production Banking Standards (4 Reasons):**
  1. **Single Point of Failure (SPOF):** If Node 1 dies or upgrades, `13.232.59.33:31100` goes unreachable even while Node 2 is healthy.
  2. **No TLS/HTTPS:** Banking requires `https://` (`:443`) for `Secure` JWT cookies; plain `:31100` HTTP is unsafe.
  3. **Cross-Node Network Hop:** 50% of traffic jumps nodes unnecessarily (extra latency + cross-AZ fee).
  4. **Public Exposure:** Production EKS worker nodes live in **Private Subnets** (no public IPs); only an **AWS ALB (`~$18–$22/mo`) + ACM SSL + AWS WAF** sits in public subnets, routing to one permanent HTTPS domain.

---

### 6.6 All 6 [`k8s/`](file:///c:/Users/arpit/adv_bank_system/k8s) Manifests Line-by-Line

| File | Key API / Kind | Critical Fields Decoded |
| :--- | :--- | :--- |
| [`namespace.yaml`](file:///c:/Users/arpit/adv_bank_system/k8s/namespace.yaml) | `v1` / `Namespace` | Isolates `kubepay` pods & secrets from `default`, `argocd`, `monitoring`, `kube-system` |
| [`backend-secret.example`](file:///c:/Users/arpit/adv_bank_system/k8s/backend-secret.example) | `v1` / `Secret` (`Opaque`) | Template only! Uses `stringData:` (plain strings auto-Base64-encoded by K8s into `etcd`) for `PORT`, `NODE_ENV`, `MONGO_URI`, `JWT_SECRET`, `HMAC_SECRET`, `ALLOWED_ORIGINS`, `GROQ_API_KEY`, `GROQ_MODEL`, Gmail OAuth keys |
| [`backend-deployment.yaml`](file:///c:/Users/arpit/adv_bank_system/k8s/backend-deployment.yaml) | `apps/v1` / `Deployment` | `replicas: 2` · `selector.matchLabels: app: backend` MUST match `template.metadata.labels` · `image: aruhehe/kubepay-backend:23` (bumped by `sed`) · `imagePullPolicy: Always` · `containerPort: 3000` · `envFrom.secretRef: backend-secret` · `requests: 100m / 128Mi` · `limits: 500m / 512Mi` |
| [`backend-service.yaml`](file:///c:/Users/arpit/adv_bank_system/k8s/backend-service.yaml) | `v1` / `Service` (`ClusterIP`) | **Internal only!** Selector `app: backend`, maps `port: 3000 -> targetPort: 3000`; blocks direct internet access to Express |
| [`frontend-deployment.yaml`](file:///c:/Users/arpit/adv_bank_system/k8s/frontend-deployment.yaml) | `apps/v1` / `Deployment` | `replicas: 2` · `image: aruhehe/kubepay-frontend:23` · `imagePullPolicy: Always` · `containerPort: 80` · **No `envFrom`** (static Vite bundle needs zero runtime secrets) · `requests: 50m / 64Mi` · `limits: 200m / 256Mi` |
| [`frontend-service.yaml`](file:///c:/Users/arpit/adv_bank_system/k8s/frontend-service.yaml) | `v1` / `Service` (`NodePort`) | Selector `app: frontend`, exposes `nodePort: 31100` ➔ `port: 80` ➔ `targetPort: 80` across all EKS worker nodes |

*(Production Enhancement Note: Add `readinessProbe` / `livenessProbe` on `/health` so `EndpointsController` waits until Node.js finishes connecting to MongoDB Atlas before routing live traffic during rolling updates.)*

---

## 7. Module 6: Observability (`Prometheus` + `Grafana` + `Node Exporter`) & EKS vs Local

### 7.1 Why We Need It & 3-Layer Pull Architecture
`kubectl top pods` only gives a live snapshot — it cannot tell you why a pod suffered an OOMKill (`512Mi`, `Exit 137`) at 2:30 AM (slow memory leak vs sudden spike).

```text
[Node Exporter DaemonSet :9100/metrics] + [kubelet/cAdvisor Pod Metrics]
                 │
                 │  Pull-based Scrape every 15s (ServiceMonitor)
                 ▼
[Prometheus :30090] (Time-Series Database — TSDB + Alertmanager)
                 │
                 │  PromQL Queries
                 ▼
[Grafana :32000] (Dashboards: RAM vs 512Mi Limit, CPU Throttling, HTTP 5xx, CrashLoopBackOff Alerts)
```

### 7.2 Helm Deployment (`kube-prometheus-stack` in `monitoring` Namespace)
```bash
helm repo add prometheus-community https://prometheus-community.github.io/helm-charts
helm repo update
helm install monitoring prometheus-community/kube-prometheus-stack --namespace monitoring --create-namespace

# Expose NodePorts (:30090 Prometheus, :32000 Grafana) & fetch Grafana admin password
kubectl patch svc monitoring-kube-prometheus-prometheus -n monitoring -p '{"spec":{"type":"NodePort","ports":[{"port":9090,"nodePort":30090}]}}'
kubectl patch svc monitoring-grafana -n monitoring -p '{"spec":{"type":"NodePort","ports":[{"port":80,"nodePort":32000}]}}'
kubectl get secret monitoring-grafana -n monitoring -o jsonpath="{.data.admin-password}" | base64 -d
```
*(In production, attach a `20–50 GB gp3` EBS PersistentVolumeClaim to Prometheus so TSDB history survives pod restarts.)*

### 7.3 AWS EKS vs Local Cluster (`Minikube` / `Kind` / `Docker Desktop`)

| Feature | Local Cluster (Minikube / Kind) | AWS EKS (KubePay Cloud) |
| :--- | :--- | :--- |
| **Control Plane** | Runs on your laptop RAM (laptop off = dead) | AWS-Managed Multi-AZ Control Plane (99.95% SLA) |
| **Worker Nodes** | Single virtual node (laptop CPU/RAM) | Real EC2s (`2 × t3.large`) in AWS VPC + Cluster Autoscaler |
| **Networking** | Local Docker bridge / virtual IP | **AWS VPC CNI (`aws-node`)**: every Pod gets a real VPC Subnet IP! |
| **Ingress / Services** | `minikube tunnel` / `localhost` | Real NodePorts on EC2 IPs or AWS ALB/NLB (`LoadBalancer`) |
| **Storage & IAM** | Laptop `hostPath` folders; no cloud IAM | Amazon EBS (`gp3`) / EFS + IAM OIDC (`--with-oidc`) for keyless pod auth |

---

## 8. Module 7: Infrastructure as Code ([`terraform/`](file:///c:/Users/arpit/adv_bank_system/terraform))

> **Why Terraform?** Reproducible, version-controlled EC2 + firewall + keypair provisioning (`terraform init -> plan -> apply -> destroy`) instead of error-prone manual AWS Console clicks.

| File | Exact Implementation Details |
| :--- | :--- |
| [`terraform.tf`](file:///c:/Users/arpit/adv_bank_system/terraform/terraform.tf) | Pins `hashicorp/aws` provider `~> 5.0` (allows `5.x` updates, blocks breaking `6.0` upgrades) and configures `region = var.aws_region` |
| [`variables.tf`](file:///c:/Users/arpit/adv_bank_system/terraform/variables.tf) | Inputs: `aws_region` (`us-east-2`), `instance_type` (`t2.micro`), `ami_id`, `key_name` (`ec2-key`), `public_key_path` (`~/.ssh/id_rsa.pub`).<br>**Security Validation Guard:** `ssh_allowed_cidr` defaults to fail-closed `["127.0.0.1/32"]` and includes `condition = !contains(var.ssh_allowed_cidr, "0.0.0.0/0")` — refuses `plan`/`apply` if anyone opens SSH Port `22` to the whole world! |
| [`ec2.tf`](file:///c:/Users/arpit/adv_bank_system/terraform/ec2.tf) | 1. `aws_default_vpc "default"`<br>2. `data.aws_ami "ubuntu"`: Dynamically queries Canonical (`owners = ["099720109477"]`) for latest Ubuntu 22.04 Jammy `amd64` AMI in any region (never expires!)<br>3. Conditional SSH Keypair (`count = fileexists(var.public_key_path) ? 0 : 1`): Uses local pubkey if present, else generates a fresh 4096-bit `tls_private_key` + `aws_key_pair`<br>4. `aws_security_group "ec2_sg"`: Ingress `22` (`ssh_allowed_cidr` only), `80`, `443`; Egress all outbound (`-1`)<br>5. `aws_instance "web"` launches EC2 |
| [`outputs.tf`](file:///c:/Users/arpit/adv_bank_system/terraform/outputs.tf) | Outputs `instance_id`, `public_ip`, `public_dns`, ready-to-paste `ssh_command`, and `generated_private_key_pem` marked **`sensitive = true`** so console logs never leak private keys (view via `terraform output -raw generated_private_key_pem`) |

---

## 9. Master Quick-Revision & Interview Cheat-Sheet

### Top 10 Rapid Self-Test Flashcards (Cover the Answer & Test Yourself!)

1. **Q: Why does `frontend/Dockerfile` stay alive only with `daemon off;`?**
   - *A:* Docker monitors PID 1; if Nginx daemonizes into the background, PID 1 exits and Docker stops the container.
2. **Q: How does React work if Stage 2 (`nginx:alpine`) removes `node_modules` and Node.js?**
   - *A:* Vite compiles React + components into plain JS inside `dist/assets/index-*.js` during Stage 1. Nginx serves static bundles; the **user's browser** runs React.
3. **Q: Why set `0 Executors` on Jenkins Master and connect Worker via Private IP `-m PEM`?**
   - *A:* Protects `/var/lib/jenkins` secrets and controller RAM/stability; `-m PEM` ensures Java `trilead-api` compatibility; Same VPC Private IP (`172.31.x.x`) is `<1ms`, `$0` same-AZ, never changes on Stop/Start, and keeps Port `22` off the public internet.
4. **Q: What does `cleanWs()` delete vs keep?**
   - *A:* Deletes only workspace files (`code`, `node_modules`, `dist/`, reports). Keeps `/var/lib/docker/`, OWASP `odc.mv.db` (~292 MB, `15m -> ~3s`), `~/.npm/`, `~/.cache/trivy/`, `~/.sonar/cache/`. Need `docker system prune -f` periodically so EBS doesn't fill!
5. **Q: Exact difference between Trivy, SonarQube, and OWASP Dependency-Check?**
   - *A:* **Trivy** = SCA (`package-lock.json` exact trees + leaked secrets) + Container OS scan (`/lib/apk/db/installed`) using local `trivy-db`. **SonarQube** = SAST (AST code logic bugs/injections/code smells via POST `:9000` + Webhook `:8080`). **OWASP** = Secondary NIST NVD CPE cross-check + historical Jenkins XML CVE trend graphs.
6. **Q: How do we avoid an infinite CI/CD loop when `Jenkinsfile-CD` pushes to `main`?**
   - *A:* Pull-based GitOps separates build from cluster deploy (`0` AWS creds in Jenkins). `[skip ci]` commit tag + `k8s/.*` CI webhook path filter + `poll: false` + `git diff --quiet` idempotency guard break the loop.
7. **Q: Why did we size EKS as `2 × t3.large` instead of `t3.medium` or `1` node?**
   - *A:* AWS VPC CNI caps `t3.medium` at `17` pods (`t3.small` = `11`), while our base stack needs ~16–17 pods; `t3.large` allows `35` pods/node (`70` total) + `16 GB` RAM (`~13.8 GB` allocatable, leaving `~9–10 GB` headroom), and `2` nodes give baseline HA.
8. **Q: Why set `limits.cpu: 500m` if HPA triggers at `70%` of `100m` (`70m`)?**
   - *A:* HPA isn't an instant cap — `15–60s` metrics lag + `15–45s` pod boot allow bursts up to `120–350m+` (`500m` prevents user timeouts), and once HPA hits `maxReplicas`, `500m` prevents noisy-neighbor starvation of `kubelet`/ArgoCD/Prometheus.
9. **Q: How does hitting `Node1-IP:31100` load-balance onto Node 2 without an AWS Load Balancer?**
   - *A:* `NodePort: 31100` opens on all nodes via `kube-proxy`, which uses `Endpoints` (containing ready Pod IPs from Node 1 AND Node 2) + `iptables` to forward ~50% of traffic over the VPC to Node 2's pod. *(In prod, replace direct NodePort exposure with AWS ALB + ACM HTTPS + WAF + Private Subnets.)*
10. **Q: How does Terraform secure SSH and EC2 AMIs in [`terraform/`](file:///c:/Users/arpit/adv_bank_system/terraform)?**
    - *A:* `variables.tf` validates `!contains(var.ssh_allowed_cidr, "0.0.0.0/0")`, `data.aws_ami` fetches Canonical `099720109477` Ubuntu 22.04 dynamically per region, `tls_private_key` falls back cleanly when `~/.ssh/id_rsa.pub` is missing, and `outputs.tf` marks private key output `sensitive = true`.
