# Connector, Plugin & Tool Audit

**Audited:** 2026-11-29 (IST), Phase 0 · **Auditor:** Claude (CTO role)
**Method:** `ListConnectors`, `ListPlugins`, `SearchPlugins`, `SearchMcpRegistry`, and direct inspection of the build workspace.
Nothing was installed, connected, purchased or activated during this audit.

Legend: ✅ available and used · 🟡 available, optional/deferred · ⚠️ partially available · ❌ missing or blocked

---

## 1. Build workspace (where CourtOS is developed and tested)

| Component | Status | Notes |
|---|---|---|
| Ubuntu 24.04, x86_64, 2 vCPU, 7.8 GB RAM | ✅ | Cloud sandbox; files persist only within the session, so source of truth is the Git repo |
| Python 3.13.18 + `uv` + `poetry` | ✅ | Backend runtime and dependency management (`uv`) |
| Node 22.23.5 / npm 10.9.9 | ✅ | Frontend toolchain |
| PostgreSQL 16.15 server + contrib | ✅ | Local cluster for dev/tests. `btree_gist` verified installable by a **non-superuser** role (it is a trusted extension) — required by the booking exclusion constraint |
| Redis 7.0.15 | ✅ | Available; not required until Phase 7 (Celery) |
| Docker CLI 29.9.3 + Compose v5.7.1 | ⚠️ | **No Docker daemon in the sandbox.** Compose/Dockerfiles are written but can only be executed on a Docker host (owner's machine / CI) |
| Google Chrome for Testing 153 | ✅ | Playwright E2E runs against it (`channel`/`executablePath`) |
| PyPI / npm registries | ✅ | Reachable through the egress proxy |
| `gh` CLI | ❌ | Token invalid; not needed (git uses the session proxy) |

## 2. GitHub

| Item | Status | Action |
|---|---|---|
| Repo `paddlepointmandya-svg/smash-it-up` | ✅ attached (read) | Was empty at audit time; work happens on `feature/courtos-foundation` |
| Push from this workspace | ❌ **refused** | A collaborator invite does not grant Claude push. Install the **Claude GitHub App** on the account/repo — https://github.com/apps/claude/installations/select_target — or reconnect GitHub in claude.ai → Settings → Connectors |
| `github` connector (claude.ai) | ❌ `connect_incomplete` | Reconnect if you want GitHub MCP tools (issues/PRs) in chat |
| GitHub plugin (official MCP) | 🟡 enabled on account | Tools not loaded in this cloud session; needs GitHub auth |
| Repo visibility | ⚠️ **PUBLIC** | Recommend **private**: it is a commercial product; a public repo exposes business logic and makes vulnerability hunting easier. Secrets are never committed either way |

Policy (from the brief): no new repos, remotes, pushes or PRs without approval. Approval for **this repo** was given on 2026-11-29; pushing is blocked only by the access issue above.

## 3. Connectors (claude.ai) — what is connected today

| Connector | State | Relevance to CourtOS | Decision |
|---|---|---|---|
| Figma | connected | Screen reviews, design handoff | 🟡 Optional. The design system lives **in code** (Tailwind tokens + components) as the source of truth; use Figma for stakeholder review from Phase 3 if wanted |
| Neon (serverless Postgres) | connected | Managed Postgres for staging/prod (supports `btree_gist`) | 🟡 Deferred. Creating projects/branches can incur cost on paid tiers → needs approval |
| Render | connected | Hosting: web service, Postgres, key-value, cron | 🟡 Deferred. Any deploy needs approval (see Deployment Guide for options) |
| draw.io | connected | Diagrams | 🟡 Optional; docs use Mermaid in-repo |
| Canva | connected | Printable court QR posters / signage | 🟡 Optional (Phase 3 print materials) |
| ElevenLabs | connected (2nd instance incomplete) | Future AI voice booking agent | 🟡 Deferred (Phase 9 agent channel) |
| Atlassian Rovo, Notion, Slack | connected | Tracking / chat | Not used — no operational requirement (per brief) |
| Gmail, Google Calendar, Drive, Sheets | connected | Personal workspace | Not used for product runtime. Transactional email needs a dedicated provider |
| LlamaParse, higgsfield, Spotify, Vibe Prospecting | connected | — | Not used |
| github, Google Compute Engine, Greenhouse | `connect_incomplete` | — | GitHub: reconnect (§2). Others not used |

### Registry search — not installed

| Connector | What it does | Verdict |
|---|---|---|
| **Context7** | Version-specific docs (FastAPI, SQLAlchemy, React, Tailwind, Razorpay) | **Recommended** (dev productivity). Requires Context7 sign-in; check plan limits. Pick connector *or* plugin, not both |
| **Razorpay** (dashboard assistant) | Read/inspect payments, orders, refunds | 🟡 Deferred until a Razorpay account exists. Touches payment data → approval required. The product integrates Razorpay via REST + webhooks, not via MCP |
| Bird | Email/SMS/WhatsApp API | 🟡 Evaluate in Phase 7 against Meta Cloud API + Indian SMS providers |
| Playwright | — (no claude.ai connector) | Available as a **plugin** (below) and as a library in the workspace (used) |
| PostgreSQL MCP | — | Not needed: `psql` + SQLAlchemy + Alembic locally; Neon MCP covers Neon-hosted DBs |
| Docker MCP | — | Not needed: Docker CLI on a Docker host |

## 4. Plugins (Anthropic Directory) — checked against actual components

| Plugin | Publisher | Components / reach | Verdict |
|---|---|---|---|
| frontend-design | Anthropic | 1 skill · contained | **Skip** — duplicate of the frontend-design skill already available |
| superpowers | obra (partner) | 15 skills + `SessionStart` hook · privileged | 🟡 Optional — TDD/debugging discipline; the hook injects into every session |
| code-review | Anthropic | `/code-review` multi-agent PR review · privileged | **Recommended** once PRs flow (after GitHub access) |
| context7 | Upstash | remote MCP | **Recommended** (or the connector) |
| playwright | Microsoft | MCP server · remote | **Recommended** for local Claude Code sessions; in this workspace Playwright is driven directly |
| github | GitHub | MCP server | Already enabled; needs auth |
| feature-dev | Anthropic | command + 3 agents · contained | 🟡 Optional — overlaps with current workflow |
| code-simplifier | Anthropic | agent · contained | 🟡 Optional — refactor passes after Phase 4 |
| claude-md-management | Anthropic | skill + command · privileged | **Recommended** — keeps `CLAUDE.md` current across sessions |

Plugins are offered via install cards for the owner to approve; none were installed by Claude.

## 5. Business integrations (product runtime)

Adapters are **designed behind interfaces**; dev uses mock/console implementations. Nothing live is activated.

### 5.1 Razorpay — payments (Phase 4 adapter; mock adapter live now)
- **Does:** UPI/cards/netbanking checkout, Orders API, webhooks (`payment.captured`, `payment.failed`, `order.paid`, `refund.processed`), refunds, settlement reports.
- **Why:** prepaid online/QR bookings, refunds on cancellation, reconciliation.
- **Provider:** Razorpay (RBI-authorised payment aggregator) — https://razorpay.com
- **Setup:** create account → KYC (business PAN, bank account, GSTIN if registered) → Test-mode keys → webhook `https://<api-host>/api/v1/payments/webhooks/razorpay` with a webhook secret → env `RAZORPAY_KEY_ID`, `RAZORPAY_KEY_SECRET`, `RAZORPAY_WEBHOOK_SECRET` → `PAYMENT_PROVIDER=razorpay` in staging → full test-mode E2E → live keys only after written approval.
- **Credentials/permissions:** key secret and webhook secret are server-only; only `key_id` reaches the browser.
- **Cost (verify at signup):** standard plan ~2% + 18% GST on most domestic methods including UPI, no setup fee or AMC; premium methods (EMI, corporate cards, Amex/Diners) higher; a 90-day 0% platform-fee offer for new merchants was advertised in 2026 (caps/exclusions apply). Source: razorpay.com/pricing.
- **Security:** never store card data; verify webhook HMAC; idempotent event processing; amount cross-check; never trust frontend success.

### 5.2 WhatsApp Business Platform — notifications & OTP (Phase 7)
- **Does:** booking confirmations, reminders, cancellations, membership notices, OTP via authentication templates.
- **Provider:** Meta Cloud API directly, or an official Meta BSP (Gupshup, Interakt, AiSensy, WATI). **No unofficial automation.**
- **Setup:** Meta Business Manager → business verification → WhatsApp Business Account → dedicated number (not on the consumer app) → system user + permanent token → templates submitted for approval (`booking_confirmed`, `booking_reminder`, `booking_cancelled`, `otp_login`) → status webhook (app-secret signature).
- **Cost (verify on Meta's rate card):** per-message pricing since 1 Jul 2025; third-party summaries list India at roughly ₹0.115 per utility/authentication template and ~₹0.86 per marketing template; user-initiated service replies inside the 24-hour window are free. Volume tiers apply.
- **Lead time:** business verification + template approval can take days → start early.

### 5.3 SMS (fallback OTP / reminders, Phase 7)
- India requires **DLT registration** (TRAI) of the business entity, sender header and every template before sending commercial SMS — start early.
- Providers: MSG91, Exotel, Gupshup, Twilio. Paid per message.
- Recommendation: WhatsApp-first OTP, SMS fallback.

### 5.4 Email (receipts, Phase 7)
- Providers: Amazon SES, Resend, Brevo, Zoho ZeptoMail. Requires SPF, DKIM and DMARC on the domain. Free tiers exist; paid beyond limits.

### 5.5 Google Maps
- **Directions:** a `https://www.google.com/maps/dir/?api=1&destination=...` link needs **no API key and no cost** → used now.
- **Embedded map:** Maps Embed API needs an API key — verify current pricing before enabling. Optional.

### 5.6 Accounting — Zoho Books (deferred)
- Evaluate after Phase 7 only if GST invoicing/bookkeeping volume justifies it. CSV/PDF exports cover the first months.

### 5.7 Observability (Phase 8)
- Error tracking (e.g. Sentry free tier) and uptime checks. Optional, approval needed for any paid plan.

## 6. Setup checklist

**Owner (Kiran / KVS Ventures)**
- [ ] Install the Claude GitHub App on `paddlepointmandya-svg` (or reconnect GitHub) → unblocks push
- [ ] Decide repo visibility (recommend **private**)
- [ ] Confirm real prices, operating hours, cancellation/refund policy, GSTIN, booking domain
- [ ] Optional: Context7 connector; plugins playwright, claude-md-management, code-review
- [ ] Razorpay account + KYC (needed for Phase 4)
- [ ] Meta Business verification + WABA + templates (Phase 7 — start now for lead time)
- [ ] DLT registration if SMS is wanted
- [ ] Domain + DNS (e.g. `book.<domain>`), email authentication records

**Engineering (Claude)**
- [x] Local Postgres 16 + `btree_gist`, Redis available
- [x] Mock payment provider + console notifier for development
- [ ] Validate Docker Compose on a Docker host
- [ ] GitHub Actions CI once push works

## 7. Security rules for every integration
1. Least privilege; read-only first (GitHub read, Razorpay dashboard read).
2. Secrets only in environment/secret manager — **never in the repo (it is public)**.
3. Every inbound webhook: signature verification, replay/idempotency protection, amount checks.
4. No card data stored; only provider IDs.
5. Customer PII (phone, email) handled under India's DPDP Act 2023 principles: purpose limitation, consent for marketing, deletion on request.
6. No real customer notifications or live payments without explicit approval.
