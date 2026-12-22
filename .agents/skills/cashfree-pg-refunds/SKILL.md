---
name: cashfree-pg-refunds
description: "Use when integrating Cashfree refund flows — creating refunds, checking status, handling partial or multi-refunds, choosing INSTANT vs STANDARD speed, reacting to REFUND_STATUS_WEBHOOK, and reversing pre-authorized payments. Triggers: refund customer, process refund, issue refund, cancel payment, reverse payment, partial refund, multi-refund, instant refund, refund speed, refund_amount, refund_id, PGOrderCreateRefund, PGOrderFetchRefund, PGOrderFetchRefunds, POST orders refunds, refund webhook, REFUND_STATUS_WEBHOOK, refund_arn, refund PENDING, refund ONHOLD, refund CANCELLED, refund failed, reverse preauth, VOID pre-authorization, refund vs void, refund within 6 months, refund after settlement, refund before settlement, refund on UPI, refund on card, refund split, refund PCI, refund taxes, refund GST. Pair with pg/webhooks (for REFUND_STATUS_WEBHOOK) and settlements-and-reconciliation (for how refunds appear as DEBIT events in settlement recon)."
---

Read docs/CODEX.md from the repository root, then read and follow ".claude/skills/cashfree-pg-refunds/SKILL.md".
