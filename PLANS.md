# Camille maintainability roadmap

Work through one phase per pull request. Verify each milestone locally, record the evidence here and open a draft before starting the next phase. Production changes require separate approval.

## Progress

- [x] 1. Project foundations. Start from main at 9e8f31b, share project instructions and the verification skill through dotagents, document contributor and operator workflows, and require explicit dispatch for production.
- [ ] 2. Development infrastructure. Reconcile tooling, pin Node and pnpm, generate Worker types, format separately, enable strict checks, unify CI, harden releases and group monthly Dependabot updates.
- [ ] 3. Behavioral correctness. Reconcile Slack authentication, acknowledgement, retries, immutable link records, real leaderboard results, community flags, partial writes and independent feature failures.
- [ ] 4. Testing. Preserve Jest coverage through Vitest migration, then audit fixtures, Worker integration and parser properties.
- [ ] 5. Architecture. Separate runtime validation, Slack dispatch, transport and feature modules within one Worker.
- [ ] 6. Operations. Review storage consistency, safe native Cloudflare diagnostics and community onboarding.
- [ ] 7. Final review. Audit correctness, test quality, complexity, performance and clean installation.

## Decisions and evidence

Keep TypeScript and module boundaries simple. Skip Effect, Sentry, Git hooks, Knip and dependency-cruiser. The upstream clean-link and notification changes are already in main. Carry the local configuration and tooling into phase 2 and the remaining application changes into phase 3. Ignore incidental executable bits.

Phase 1 used the workflow dependency versions. TypeScript built, 181 tests passed in 12 suites and Wrangler bundled with KV and AI in dry-run mode. Agent links are tracked so ordinary checkouts need no interactive setup. Hosted validation and production behavior remain unverified.

The local setup guide points to `camille-bot/.dev.vars`. An isolated Git check caught the unprotected root file before the fix and now covers both locations, named environments and the tracked template. The release guard accepted the account from the original workflow and rejected a different ID offline.
