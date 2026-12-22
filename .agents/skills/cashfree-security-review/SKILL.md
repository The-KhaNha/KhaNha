---
name: cashfree-security-review
description: "Use to audit AND fix security vulnerabilities in a Cashfree **payment-flow** integration — e.g. \"security review my Cashfree integration\", \"is my payment flow secure\", \"check my webhook verification\", \"am I verifying payments correctly\", \"scan my payment dependencies\", \"find vulnerabilities in my checkout code\". Scoped to payment-flow code only (order create/verify, webhooks, refunds, secrets, SDK/dependency posture) — NOT whole-codebase linting. Two modes: (A) integration security audit of how Cashfree was wired (client-trusted status, amount tampering, weak webhook verification, exposed secrets, PCI hygiene, authorization), and (B) dependency + version posture that flags a stale/deprecated Cashfree SDK or API version and shells out to live vulnerability scanners for companion packages. For a version upgrade plan use upgrade-advisor; for go-live steps use pg/go-live."
---

Read docs/CODEX.md from the repository root, then read and follow ".claude/skills/cashfree-security-review/SKILL.md".
