---
name: "Core Principles"
description: "Use for every task, by every member and every worker. High quality, high performance and user experience are the foundation of the project: quality, performance, and honest, recoverable user experience."
applyTo: "**"
---

# Core principles

High quality, high performance and user experience are the foundation of this project (owner, 2026-12-15). Every member and every worker applies them to all work, and they belong in every task brief.

## Quality

- Tests first, and honest evidence: follow [Change Safety](change-safety.instructions.md) rules 3 and 8.
- Never close an issue on unverified user-visible behavior. Destructive or user-visible behavior needs a smoke on the deployed target (rule 7).
- State what was NOT verified only for real gaps. Project-level gaps (Firefox and WebKit, a real screen reader) are recorded once, not repeated in every issue.

## Performance

- Bound every request and payload. No unbounded counts, and never walk pages to compute a total.
- Set measured budgets at enterprise volume. A small-sample smoke does not replace an enterprise-scale measurement.

## User experience

- Scope labels and counts are honest: a bounded count reads "10000+", never as an exact number.
- No lost results and no lost focus.
- Destructive actions are clear and recoverable.

## Relation to the scope rule

Per [SDD Workflow](sdd-workflow.instructions.md), people set scope. Low value plus high cost may be deferred with a recorded trigger. Never lower quality, performance or user experience to save cost on committed scope.
