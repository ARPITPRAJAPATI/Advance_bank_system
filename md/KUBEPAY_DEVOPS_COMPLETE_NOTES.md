# KubePay — Complete DevSecOps & Cloud Architecture Notes

> **Purpose:** Structured study and interview notes for KubePay's Docker, Nginx, Jenkins, security scanning, GitOps, Kubernetes/EKS, monitoring and Terraform workflow.
>
> **How to use:** Read the concept, follow the flow, understand the commands, then practise the interview questions.
>
> **Accuracy note:** These notes describe the documented project design and an earlier setup snapshot. IPs, instance sizes, image tags, Kubernetes versions, endpoints and prices change. Verify current configuration before running commands or claiming a component is deployed. No live IPs or credentials are included here.

---

## Contents

1. Architecture overview
2. Docker and multi-stage builds
3. Nginx and environment configuration
4. Jenkins controller and agents
5. Jenkins CI pipeline
6. Security scanning
7. GitOps CD with ArgoCD
8. Kubernetes fundamentals
9. Amazon EKS and cluster sizing
10. Kubernetes networking
11. Monitoring and observability
12. Terraform
13. Troubleshooting
14. Security checklist
15. Interview revision

---

## 1. Architecture overview

### 1.1 End-to-end delivery flow

KubePay's documented DevOps flow has two main parts:

- **CI (Continuous Integration):** checkout, tests, builds, scans and publishing container images.
- **CD (Continuous Delivery):** update deployment manifests with a new image tag; ArgoCD reads the desired state from Git and reconciles the cluster.

~~~text
Developer
   |
   | git push
   v
GitHub repository
   |
   | webhook
   v
Jenkins Controller
   |
   | schedules build
   v
Jenkins Build Agent
   |-- install dependencies
   |-- run tests / lint / build
   |-- filesystem and code scans
   |-- build container images
   |-- scan images
   |-- push versioned images to registry
   |
   | update deployment manifests
   v
Git repository (Kubernetes manifests)
   |
   | ArgoCD watches repository
   v
ArgoCD in Kubernetes
   |
   | reconcile desired state
   v
Kubernetes / Amazon EKS
   |-- frontend Pods
   |-- backend Pods
   |-- Services
   |-- monitoring components
   v
Managed database / third-party APIs
~~~

### 1.2 Component responsibilities

| Component | Responsibility |
|---|---|
| GitHub | Stores application source and deployment manifests |
| Jenkins Controller | UI, job scheduling, credentials and pipeline coordination |
| Jenkins Agent | Executes tests, builds, scans and image publishing |
| Docker | Packages application and runtime dependencies |
| Container Registry | Stores versioned images |
| ArgoCD | Pulls desired state from Git and reconciles cluster state |
| Kubernetes / EKS | Runs and manages application containers |
| Prometheus | Collects time-series metrics |
| Grafana | Displays dashboards |
| Terraform | Defines and provisions infrastructure as code |

A technology appearing in notes is not proof that it is currently deployed. Verify the pipeline, manifests and running resources.

---

## 2. Docker and multi-stage builds

### 2.1 Core terms

- **Dockerfile:** instructions used to build an image.
- **Image:** packaged template containing application files and runtime dependencies.
- **Container:** running instance of an image.
- **Registry:** remote storage for images.
- **Volume:** persistent storage mounted into containers.
- **Network:** connectivity between containers.

### 2.2 Common commands

~~~bash
# Build an image
docker build -t kubepay-backend:local ./backend

# Run a container
docker run --rm -p 3000:3000 --env-file ./backend/.env kubepay-backend:local

# List running containers
docker ps

# Read container logs
docker logs <container-name-or-id>

# List local images
docker images

# Inspect Docker disk usage
docker system df
~~~

Do not commit real environment files or expose secrets in shell history.

### 2.3 Backend Dockerfile pattern

~~~dockerfile
FROM node:22-alpine
WORKDIR /app

COPY package*.json ./
RUN npm install

COPY . .
EXPOSE 3000
CMD ["npm", "start"]
~~~

**Why copy package files first?** Docker builds an image in layers. If dependency manifests have not changed, Docker can reuse the dependency-install layer when application source changes.

**Production improvements to evaluate:**

- Prefer npm ci when a lockfile is committed and reproducible installation is required.
- Install only runtime dependencies in the final image where appropriate.
- Run as a non-root user.
- Use a maintained, deliberately pinned base image.
- Add a .dockerignore to exclude node_modules, local build output, Git metadata and secrets.
- Test the actual image; Alpine is not automatically the best choice for every native dependency.

### 2.4 Frontend multi-stage build

~~~dockerfile
# Stage 1: build frontend assets
FROM node:22-alpine AS builder
WORKDIR /app

COPY package*.json ./
RUN npm ci

COPY . .
RUN npm run build

# Stage 2: serve static assets
FROM nginx:alpine
COPY nginx.conf /etc/nginx/conf.d/default.conf
COPY --from=builder /app/dist /usr/share/nginx/html

EXPOSE 80
CMD ["nginx", "-g", "daemon off;"]
~~~

**How it works:**

1. Builder stage installs dependencies and runs the frontend build.
2. The build tool generates static HTML, CSS and JavaScript in dist/.
3. Runtime stage copies only generated assets and Nginx configuration.
4. Nginx serves those files to the browser.

React is not executed by Nginx. React's compiled JavaScript runs in the user's browser.

**Why multi-stage builds?**

- Build tools and development dependencies are excluded from the runtime image.
- Smaller images can reduce storage and transfer time.
- Runtime contains fewer packages to maintain.
- Frontend and backend can be deployed independently.

### 2.5 Why Nginx uses daemon off

A container remains alive while its main process (PID 1) is running. The command below keeps Nginx in the foreground so the container runtime can supervise it:

~~~dockerfile
CMD ["nginx", "-g", "daemon off;"]
~~~

Image size alone does not automatically reduce fixed EC2 instance rent. Savings depend on image storage, transfer, startup time and resource utilization.

---

## 3. Nginx and environment configuration

### 3.1 Reverse proxy

A reverse proxy receives client requests and forwards them to an internal application service. It can also serve static assets, terminate TLS and apply routing rules.

In this architecture:

- / serves the frontend.
- /api/ forwards API requests to the backend.
- The browser does not need to know the backend Pod IP.

### 3.2 SPA fallback

For a React single-page application, a user may directly open /dashboard or refresh that page. Nginx should return the SPA entry point when the requested path is not a physical file.

~~~nginx
location / {
    try_files $uri $uri/ /index.html;
}
~~~

The browser loads the JavaScript bundle, and the frontend router decides which page to render.

### 3.3 API proxy example

~~~nginx
location /api/ {
    proxy_pass http://backend:3000;
    proxy_set_header Host $host;
    proxy_set_header X-Real-IP $remote_addr;
    proxy_set_header X-Forwarded-For $proxy_add_x_forwarded_for;
    proxy_set_header X-Forwarded-Proto $scheme;
}
~~~

Check trailing-slash behaviour of proxy_pass against the exact location and URI structure; it can change how Nginx constructs the upstream URI.

**Client IP caution:** Trust forwarded headers only from known reverse proxies. Incorrect Express trust proxy configuration can allow clients to spoof IP information.

### 3.4 Service discovery

In Docker Compose, containers can generally reach another service by its Compose service name, for example backend.

In Kubernetes, a Service provides a stable DNS name. Within the same namespace, a backend Service may be reachable as:

~~~text
http://backend:3000
~~~

Across namespaces, use:

~~~text
http://backend.<namespace>.svc.cluster.local:3000
~~~

### 3.5 Environment variables and secrets

| Environment | Configuration approach |
|---|---|
| Local development | Local .env file, excluded from Git |
| Docker Compose | Environment file or secret injection at runtime |
| Kubernetes | Secret / ConfigMap references or external secret manager |
| CI pipeline | Jenkins Credentials or another managed secret store |

Never bake production secrets into Docker images or frontend bundles. Frontend build-time variables are generally visible to browser users.

For cookie-based authentication, review HTTPS, Secure, HttpOnly, SameSite, CORS and CSRF requirements together.

---

## 4. Jenkins controller and agents

### 4.1 Controller vs agent

Jenkins commonly separates orchestration from workload execution.

| Jenkins Controller | Jenkins Agent |
|---|---|
| Hosts Jenkins UI and job configuration | Executes pipeline steps |
| Schedules jobs | Runs tests, builds and scans |
| Stores managed credentials | Receives credentials needed by a job |
| Coordinates agents | Reports logs and results |

Keeping heavy builds off the controller improves isolation and stability. Configuring zero build executors on the controller is one way to enforce this separation.

### 4.2 SSH agent connection

An SSH-based connection typically requires:

1. A reachable network path from controller to agent.
2. An SSH key pair configured correctly.
3. The public key authorized on the agent.
4. The private key stored in Jenkins Credentials.
5. A compatible Java runtime on the agent for Jenkins remoting.
6. Required build tools installed on the agent.

The Jenkins remoting process provides the communication channel through which the controller coordinates agent work.

Some SSH client/plugin combinations have key-format requirements. Use a format supported by the installed plugin rather than assuming every environment needs PEM.

### 4.3 Network security

Prefer private networking when controller and agent are in the same VPC or connected networks. Restrict SSH inbound rules to the controller's security group or trusted source range.

Do not open SSH to 0.0.0.0/0 as a convenience.

### 4.4 Agent sizing and cost

Build-agent sizing depends on concurrent builds and peak memory usage of:

- Node.js dependency installation and frontend bundling.
- Docker image builds.
- Trivy scans.
- SonarScanner.
- OWASP Dependency-Check.

Measure actual CPU, memory and disk use before choosing an EC2 size. Prices in older notes are historical estimates; check current AWS pricing and region before budgeting.

A stopped EC2 instance generally stops compute charges, but attached EBS storage and other billable resources may continue to incur costs. Verify current public IPv4 and Elastic IP pricing as well.

---

## 5. Jenkins CI pipeline

### 5.1 Typical pipeline stages

~~~text
Checkout
   |
   v
Install dependencies
   |
   v
Run tests / lint / build
   |
   v
Filesystem and code scans
   |
   v
Build Docker images
   |
   v
Scan Docker images
   |
   v
Push versioned images to registry
   |
   v
Trigger deployment-manifest update
~~~

The exact stages and order must be checked in the current Jenkinsfile.

### 5.2 Why test before building images?

Tests and static checks can fail quickly. Running them before expensive image builds and scans avoids wasting compute on code that is already invalid.

### 5.3 Versioned image tags

Use an immutable tag such as a build number or commit SHA for each build.

~~~text
kubepay-backend:<build-number>
kubepay-frontend:<build-number>
~~~

A mutable tag such as latest can be useful for local experiments, but it is less reliable for traceability and rollback.

### 5.4 Workspace cleanup and caches

Jenkins workspace cleanup removes files from the job workspace. It does not necessarily remove caches stored elsewhere on the agent.

| Data | Typical location | Purpose |
|---|---|---|
| Checked-out source and reports | Jenkins job workspace | Fresh build inputs and outputs |
| Docker layers | Docker data directory | Speeds up image builds |
| npm cache | User cache directory | Reduces repeated downloads |
| Trivy database/cache | Trivy cache directory | Avoids repeated database downloads |
| Sonar cache | User cache directory | Reuses scanner components |
| OWASP database | Tool-specific data directory | Reduces repeated vulnerability-data downloads |

Persistent caches speed up builds but consume disk. Monitor disk usage and prune only data that is safe to recreate.

~~~bash
df -h
docker system df
docker ps -a
docker images
~~~

Avoid indiscriminate cleanup commands on shared agents because they may remove data needed by other jobs.

---

## 6. Security scanning

Different scanners inspect different parts of the software supply chain.

### 6.1 Scanner comparison

| Tool | Main focus | Typical findings |
|---|---|---|
| Trivy filesystem scan | Dependencies, filesystem, configuration and secrets (depending on options) | Vulnerable packages, exposed secrets, misconfiguration |
| Trivy image scan | Built container image layers and installed packages | OS package CVEs, application dependency CVEs |
| SonarQube | Source-code quality and static analysis | Bugs, code smells, selected security hotspots/vulnerabilities |
| OWASP Dependency-Check | Dependency identification and vulnerability matching | Dependency-to-CVE matches |

**SCA** (Software Composition Analysis) checks third-party dependencies.  
**SAST** (Static Application Security Testing) analyses source code without executing the application.

A scanner does not guarantee that software is secure. Findings need triage, prioritization and remediation.

### 6.2 Trivy examples

~~~bash
# Scan the current project directory
trivy fs --severity HIGH,CRITICAL .

# Scan a built image
trivy image --severity HIGH,CRITICAL kubepay-backend:<tag>
~~~

In CI, an exit-code policy can fail a build when findings meet the configured severity threshold. Decide how to handle exceptions and false positives explicitly.

### 6.3 SonarQube quality gate

1. SonarScanner analyses source files on the build agent.
2. It submits the analysis report to SonarQube.
3. SonarQube processes the report.
4. A webhook notifies Jenkins of the quality-gate result.
5. Jenkins continues or fails the pipeline based on the configured gate.

A quality gate is only as useful as its rules, exclusions and project configuration.

### 6.4 OWASP Dependency-Check

Dependency-Check identifies dependencies and matches them against known vulnerability information. Results can be affected by dependency metadata quality, ecosystem support and vulnerability-feed availability.

An NVD API key should be stored in Jenkins Credentials or another secret store. Never put the key in a committed Jenkinsfile or troubleshooting log.

### 6.5 Scan reports

Archive reports as build artifacts where useful, but check that reports do not contain secrets, internal hostnames or sensitive environment details before making them public.

---

## 7. GitOps CD with ArgoCD

### 7.1 Push-based CD vs GitOps

| Traditional push-based CD | GitOps with ArgoCD |
|---|---|
| CI connects to cluster and applies changes | CI updates manifests in Git |
| CI system needs cluster credentials | ArgoCD in cluster observes Git |
| Live changes may drift from source control | ArgoCD can detect drift |
| Rollback may involve rerunning a job or undoing a rollout | Revert the Git change and reconcile |

GitOps changes which component needs cluster access; it does not eliminate the need for secure credentials.

### 7.2 GitOps workflow

1. CI builds and scans an image.
2. CI pushes an immutable image tag to the registry.
3. A deployment job updates the image tag in Kubernetes manifests.
4. The change is committed to Git.
5. ArgoCD detects the new desired state.
6. ArgoCD syncs resources to Kubernetes.
7. Kubernetes performs the rollout.

### 7.3 ArgoCD terms

- **Desired state:** configuration declared in Git.
- **Live state:** resources currently running in the cluster.
- **Sync:** apply desired state to the cluster.
- **OutOfSync:** desired and live state differ.
- **Drift:** unintended difference between declared and live configuration.
- **Self-heal:** ArgoCD corrects supported live-state changes when configured.
- **Prune:** removes resources no longer declared, when enabled.

### 7.4 Avoiding CI/CD loops

If a CD job commits updated manifests to the same branch that triggers CI, that commit may trigger CI again.

Safeguards include:

- Path filters so manifest-only changes do not trigger application CI.
- Commit-message skip markers where supported.
- Avoiding commits when no manifest value changed.
- Separating application source and deployment manifests into different repositories when appropriate.

A skip marker alone should not be the only safeguard; verify how the webhook and CI trigger behave.

### 7.5 Rollback

With GitOps, revert the commit that changed the desired image tag. ArgoCD then reconciles the previous manifest state.

---

## 8. Kubernetes fundamentals

### 8.1 Core objects

| Object | Purpose |
|---|---|
| Cluster | Kubernetes control plane plus worker capacity |
| Node | Machine that runs Pods |
| Pod | Smallest deployable unit; contains one or more containers |
| Deployment | Manages stateless Pod replicas and rollout |
| ReplicaSet | Maintains requested Pod replica count |
| Service | Stable network endpoint for matching Pods |
| Namespace | Logical grouping of resources |
| ConfigMap | Stores non-sensitive configuration |
| Secret | Stores sensitive configuration; protect access and encryption |
| PersistentVolumeClaim | Requests persistent storage |

### 8.2 Deployment and Service relationship

A Deployment creates Pods using a label selector. A Service selects matching Pods using labels and provides a stable virtual IP/DNS name.

The Service selector and Pod template labels must match; otherwise the Service may have no endpoints.

### 8.3 Service types

| Type | Use |
|---|---|
| ClusterIP | Internal cluster access; default Service type |
| NodePort | Exposes a port on cluster nodes |
| LoadBalancer | Integrates with a cloud/load-balancer implementation |

NodePort is useful for learning or temporary access. For public production traffic, a managed load balancer and TLS are generally preferable.

### 8.4 Useful commands

~~~bash
kubectl get nodes -o wide
kubectl get pods -A
kubectl get all -n kubepay
kubectl describe pod <pod-name> -n kubepay
kubectl logs <pod-name> -n kubepay
kubectl logs <pod-name> -n kubepay --previous
kubectl get svc -n kubepay
kubectl get events -n kubepay --sort-by=.metadata.creationTimestamp
kubectl rollout status deployment/<deployment-name> -n kubepay
~~~

### 8.5 Requests, limits and probes

- **CPU/memory request:** resource amount used by the scheduler when placing a Pod.
- **CPU/memory limit:** upper resource boundary enforced by the runtime/kernel.
- **Readiness probe:** determines whether a container should receive traffic.
- **Liveness probe:** determines whether a container should be restarted.
- **Startup probe:** gives slow-starting applications time to initialize.

A readiness probe should reflect whether the application can safely handle requests. Avoid making liveness depend on a temporary external dependency if that could cause unnecessary restart loops.

---

## 9. Amazon EKS and cluster sizing

### 9.1 What is EKS?

Amazon Elastic Kubernetes Service is AWS's managed Kubernetes service. AWS operates the Kubernetes control plane; customer workloads run on supported compute such as managed EC2 node groups or Fargate.

### 9.2 Control plane vs data plane

| Control plane | Data plane |
|---|---|
| Kubernetes API server | Worker nodes / compute |
| Scheduler | Pods and containers |
| Controller managers | Application workloads |
| Cluster state management | Runtime networking and storage |

### 9.3 Why use EKS?

Benefits include a managed Kubernetes control plane, AWS networking and identity integration, standard Kubernetes APIs and a large ecosystem.

Trade-offs include cluster complexity, cloud cost, networking configuration and operational overhead. For a small application, a simpler deployment may be more economical.

### 9.4 Cluster sizing

Do not size a cluster using DAU alone. Estimate:

- Peak requests per second.
- CPU and memory per request.
- Login and password-hashing workload.
- Database latency and connection limits.
- Pod requests and limits.
- Number of platform components.
- Availability and failure requirements.
- Expected autoscaling behaviour.

Load-test the application and measure actual resource usage. Any traffic/DAU table is a scenario estimate, not proof of tested capacity.

### 9.5 HPA and VPA

- **HPA (Horizontal Pod Autoscaler):** changes the number of Pod replicas based on metrics.
- **VPA (Vertical Pod Autoscaler):** recommends or adjusts Pod resource sizing depending on configuration.

HPA is commonly used for stateless backend replicas. VPA is useful where vertical resource tuning is needed, but its update mode and restart behaviour must be understood.

HPA is reactive; it does not instantly add capacity. Metrics collection, scheduling, image pulls, startup and readiness all take time. Configure sensible minimum replicas and resource requests, then validate scaling with load tests.

### 9.6 Availability and node count

Multiple nodes can improve resilience, but two nodes alone do not guarantee high availability. Consider Availability Zone distribution, Pod topology spread, node autoscaling, load balancer health checks, database availability and disruption budgets.

---

## 10. Kubernetes networking

### 10.1 Why Services are needed

Pod IPs are ephemeral. Pods can be replaced during scaling, restarts and deployments. A Service provides a stable endpoint and selects ready Pods using labels.

### 10.2 Request path

~~~text
Browser
  |
  | NodeIP:NodePort or LoadBalancer
  v
Frontend Service
  |
  v
Frontend Pod (Nginx)
  |
  | http://backend:3000
  v
Backend Service (ClusterIP)
  |
  v
Backend Pod
  |
  v
Database / external APIs
~~~

### 10.3 Service port fields

| Field | Meaning |
|---|---|
| port | Port exposed by the Service |
| targetPort | Port on the selected Pod/container |
| nodePort | Port exposed on cluster nodes for a NodePort Service |

### 10.4 Production access pattern

A common public production pattern:

- Public load balancer receives HTTPS traffic.
- TLS certificate is managed through an appropriate certificate service.
- Worker nodes and application Pods remain in appropriately restricted subnets.
- Security groups and network policies limit access.
- Backend Services remain internal unless there is a specific reason to expose them.

Exact implementation depends on the chosen AWS load balancer controller and cluster setup.

---

## 11. Monitoring and observability

### 11.1 Why monitoring?

kubectl top pods gives a current snapshot. Metrics history helps identify trends such as memory growth, CPU saturation and recurring restarts.

### 11.2 Prometheus and Grafana

| Tool | Responsibility |
|---|---|
| Prometheus | Scrapes and stores time-series metrics |
| Exporter | Exposes metrics from a host or application |
| Grafana | Queries data sources and displays dashboards |
| Alertmanager | Groups and routes Prometheus alerts |

~~~text
Application / Node / Kubernetes metrics
                |
                v
            Prometheus
                |
           PromQL queries
                |
                v
             Grafana
                |
                v
       Dashboards and alerts
~~~

Node Exporter exposes host-level metrics. Kubernetes and kubelet/cAdvisor provide container and cluster-related metrics, depending on configuration.

### 11.3 Helm installation example

~~~bash
helm repo add prometheus-community https://prometheus-community.github.io/helm-charts
helm repo update

helm install monitoring prometheus-community/kube-prometheus-stack   --namespace monitoring   --create-namespace

kubectl get pods -n monitoring
kubectl get svc -n monitoring
~~~

Chart names, service names and values can change by chart version. Inspect rendered manifests and chart documentation before applying custom NodePort patches.

### 11.4 What should be monitored?

- HTTP request rate, latency and error rate.
- Backend process health.
- Database connection failures and latency.
- Pod restarts and readiness failures.
- CPU and memory saturation.
- Disk capacity on build agents and worker nodes.
- CI pipeline duration and failure rate.

Do not log passwords, access tokens, session cookies or sensitive financial information.

---

## 12. Terraform

### 12.1 What is Terraform?

Terraform describes infrastructure in configuration files. It compares declared configuration with current state and proposes changes.

~~~bash
terraform init
terraform fmt -check
terraform validate
terraform plan
terraform apply
~~~

Use terraform destroy only when you intentionally want to remove the managed resources.

### 12.2 Core concepts

| Concept | Purpose |
|---|---|
| Provider | Plugin for an infrastructure platform such as AWS |
| Resource | Infrastructure object Terraform manages |
| Data source | Reads information about existing infrastructure |
| Variable | Input to a configuration |
| Output | Exposes selected values after apply |
| State | Tracks Terraform's mapping between config and real resources |
| Module | Reusable group of Terraform configuration |

### 12.3 Security practices

- Never commit Terraform state if it contains sensitive values.
- Use a secure remote backend with locking where appropriate.
- Restrict state access.
- Avoid outputting private keys or credentials.
- Use IAM roles and least-privilege policies.
- Restrict SSH ingress to trusted CIDRs.
- Review terraform plan before applying changes.
- Pin provider versions and update them deliberately.

Marking an output as sensitive hides it from normal CLI display; it does not encrypt the value in the underlying state.

---

## 13. Troubleshooting

Use a repeatable process instead of changing multiple settings at once:

1. Capture the exact error, timestamp and affected component.
2. Define scope: one request, one Pod, one node, one pipeline or whole service?
3. Identify the layer: application, configuration, dependency, network, container, cluster or CI.
4. Inspect logs, events, status, metrics and recent changes.
5. State a root-cause hypothesis.
6. Apply the smallest safe fix.
7. Repeat the failing operation and verify recovery.
8. Add prevention through a test, alert, validation or documentation.

### Common failure patterns

| Symptom | What to inspect |
|---|---|
| Docker build fails | Dockerfile, build context, .dockerignore, lockfile |
| Container exits immediately | Main process, startup command, application logs |
| Nginx returns 404 on SPA refresh | try_files fallback and frontend router |
| Nginx returns 502 | Upstream service name, port, DNS and backend readiness |
| Jenkins agent offline | SSH connectivity, key, Java runtime and agent logs |
| Jenkins install stage fails | Node version, lockfile, registry connectivity and disk |
| Sonar quality gate times out | Scanner submission, server processing and webhook |
| Trivy database download fails | Network, registry access, cache and scanner version |
| Image push denied | Registry credentials, repository name and permissions |
| ArgoCD reports OutOfSync | Git revision, manifest diff, sync policy and cluster permissions |
| ArgoCD cannot find application path | Repository URL, target revision and manifest path |
| Pod is Pending | Scheduling events, resource requests, node capacity and taints |
| Pod is CrashLoopBackOff | Current/previous logs, probes, config and dependency connectivity |
| Service has no endpoints | Service selector, Pod labels and readiness |
| Pod cannot reach another Service | Namespace, DNS, Service port, NetworkPolicy and endpoints |
| Node disk is full | Image layers, logs, build caches and EBS capacity |
| Terraform plan is unexpected | State, provider version, variables and resource drift |

### Kubernetes debugging sequence

~~~bash
kubectl get pods -n kubepay
kubectl describe pod <pod-name> -n kubepay
kubectl logs <pod-name> -n kubepay
kubectl logs <pod-name> -n kubepay --previous
kubectl get svc,endpoints -n kubepay
kubectl get events -n kubepay --sort-by=.metadata.creationTimestamp
~~~

**Docker socket warning:** Do not use chmod 666 /var/run/docker.sock as a routine fix. Access to the Docker socket is highly privileged. Configure access securely and understand the implications of adding a user to the Docker group.

---

## 14. Security checklist

- [ ] Keep API keys, database URIs, JWT secrets, OAuth credentials and private keys out of Git.
- [ ] Rotate any credential that has ever been exposed.
- [ ] Keep real Kubernetes Secret values outside source control.
- [ ] Restrict Jenkins credentials to jobs and stages that need them.
- [ ] Use least-privilege IAM roles instead of long-lived AWS access keys where possible.
- [ ] Restrict SSH and database network access.
- [ ] Do not expose Docker socket access to untrusted users.
- [ ] Use HTTPS for public application traffic.
- [ ] Validate and authorize sensitive API operations on the server.
- [ ] Configure cookie security and CSRF protection correctly.
- [ ] Scan dependencies and container images; triage findings.
- [ ] Protect Terraform state and remote backend access.
- [ ] Avoid putting tokens, cookies or personal/financial data in application logs.
- [ ] Keep backups and test restore procedures.

If a secret was committed, revoke or rotate it first. Deleting it from the latest version does not remove it from Git history.

---

## 15. Interview revision

For every component, prepare answers in this order:

1. What problem does it solve?
2. Why is it used in this architecture?
3. How does the request or data flow work?
4. What did you configure or implement?
5. What can fail, and how would you debug it?
6. What trade-off or alternative did you consider?

### Docker and Nginx

**Q1. Image vs container?**  
An image is the packaged template; a container is a running instance of that image.

**Q2. Why multi-stage builds?**  
They separate build dependencies from runtime dependencies, producing a smaller and cleaner final image.

**Q3. Why does Nginx use daemon off in a container?**  
It keeps Nginx in the foreground as the main process, so the container runtime can supervise it.

**Q4. Why configure try_files for a React SPA?**  
A direct URL or browser refresh should return index.html, allowing the client-side router to render the correct page.

### Jenkins and security

**Q5. Controller vs agent?**  
The controller schedules and coordinates jobs; agents execute the pipeline workload.

**Q6. Why keep builds off the controller?**  
It improves isolation and prevents CPU/memory-heavy builds from destabilizing Jenkins.

**Q7. Trivy vs SonarQube?**  
Trivy focuses on dependency, filesystem, configuration, secret and image findings; SonarQube analyses source code for quality issues and selected security findings.

**Q8. Why use immutable image tags?**  
They make deployments traceable and rollbacks predictable.

### GitOps and Kubernetes

**Q9. What is GitOps?**  
Git stores the desired state; an in-cluster controller such as ArgoCD observes it and reconciles the cluster.

**Q10. What is drift?**  
A difference between the configuration declared in Git and the live cluster state.

**Q11. Pod vs Deployment vs Service?**  
A Pod runs containers, a Deployment manages replicas and rollouts, and a Service gives a stable endpoint to selected Pods.

**Q12. ClusterIP vs NodePort vs LoadBalancer?**  
ClusterIP is internal, NodePort exposes a port on nodes, and LoadBalancer integrates with an external load balancer.

**Q13. How do you debug CrashLoopBackOff?**  
Inspect Pod events, current and previous logs, probes, configuration, resource limits and dependency connectivity.

### AWS, monitoring and Terraform

**Q14. What is EKS?**  
AWS's managed Kubernetes service; AWS manages the control plane while customer workloads run on supported compute.

**Q15. HPA vs VPA?**  
HPA changes replica count; VPA adjusts or recommends Pod resource sizing.

**Q16. Prometheus vs Grafana?**  
Prometheus collects and stores metrics; Grafana visualizes data from Prometheus and other sources.

**Q17. What is Terraform state?**  
It maps Terraform configuration to real infrastructure resources and is needed to plan changes reliably.

**Q18. Why use private subnets and restricted security groups?**  
They reduce direct exposure of workloads and limit network access to required paths.

---

## Final revision checklist

- [ ] Explain the full path from Git push to running Kubernetes Pods.
- [ ] Explain Docker layers and multi-stage builds.
- [ ] Explain Nginx SPA fallback and API reverse proxy.
- [ ] Explain Jenkins controller/agent separation.
- [ ] Explain the purpose and limitations of each security scanner.
- [ ] Explain immutable image tags and the GitOps deployment flow.
- [ ] Explain Pod, Deployment, Service, ConfigMap and Secret.
- [ ] Explain EKS control plane vs worker nodes.
- [ ] Explain HPA, requests, limits and probes.
- [ ] Debug a failing Pod using logs, events and Service endpoints.
- [ ] Explain Prometheus metrics and Grafana dashboards.
- [ ] Explain Terraform plan/apply/state and state security.
- [ ] Clearly distinguish what is implemented, tested, deployed and only planned.

> **Interview honesty rule:** Implemented, tested, deployed and planned are different claims. Describe only work you can support with code, configuration, test output or a real deployment.
