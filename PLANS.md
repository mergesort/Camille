# Camille maintainability roadmap

Work through one phase per pull request. Verify each milestone locally, record the evidence here and open a draft before starting the next phase. Production changes require separate approval.

## Progress

- [x] 1. Project foundations. Start from main at 9e8f31b, share project instructions and the verification skill through dotagents, document contributor and operator workflows, and require explicit dispatch for production.
- [x] 2. Development infrastructure. Reconcile tooling, pin Node and pnpm, generate Worker types, format separately, enable strict checks, unify CI, harden releases and group monthly Dependabot updates.
- [ ] 3. Behavioral correctness. Reconcile Slack authentication, acknowledgement, retries, immutable link records, real leaderboard results, community flags, partial writes and independent feature failures.
- [ ] 4. Testing. Preserve Jest coverage through Vitest migration, then audit fixtures, Worker integration and parser properties.
- [ ] 5. Architecture. Separate runtime validation, Slack dispatch, transport and feature modules within one Worker.
- [ ] 6. Operations. Review storage consistency, safe native Cloudflare diagnostics and community onboarding.
- [ ] 7. Final review. Audit correctness, test quality, complexity, performance and clean installation.

## Decisions and evidence

Keep TypeScript and module boundaries simple. Skip Effect, Sentry, Git hooks, Knip and dependency-cruiser. The upstream clean-link and notification changes are already in main. Carry the local configuration and tooling into phase 2 and the remaining application changes into phase 3. Ignore incidental executable bits.

Phase 1 used the workflow dependency versions. TypeScript built, 181 tests passed in 12 suites and Wrangler bundled with KV and AI in dry-run mode. Agent links are tracked so ordinary checkouts need no interactive setup. Hosted validation and production behavior remain unverified.

Phase 2 uses Node 24.24.0 and pnpm 10.33.0. A clean export passed frozen installation and `pnpm check`, including 181 Jest tests, generated types, separate Worker and test builds, type-aware promise checks and a dry-run bundle. Actionlint passed. Offline release simulations covered promotion, rollback, push rejection, stale main, stale deployment, preview failure and malformed input. No production operation was performed.

The Worker uses Node compatibility for crypto, so Worker types include Node while Jest globals remain test-only. Phase 3 must close the missing-signature path, remove request-body logging and move the existing karma token lookup into typed configuration. The release smoke test checks a stale timestamp. It does not prove missing-header rejection. Review production variable values before authorizing any release.

During review, a simulated interrupted transfer returned the expected HTTP status and still allowed promotion. The release script now checks that both HTTP transfers finish successfully. The regression test failed before the fix and passed afterward.

The local setup guide points to `camille-bot/.dev.vars`. An isolated Git check caught the unprotected root file before the fix and now covers both locations, named environments and the tracked template. The release guard accepted the account from the original workflow and rejected a different ID offline.
