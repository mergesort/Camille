# Camille maintainability roadmap

Work through one phase per pull request. Verify each milestone locally, record the evidence here and open a draft before starting the next phase. Production changes require separate approval.

## Progress

- [x] 1. Project foundations. Start from main at 9e8f31b, share project instructions and the verification skill through dotagents, document contributor and operator workflows, and require explicit dispatch for production.
- [x] 2. Development infrastructure. Reconcile tooling, pin Node and pnpm, generate Worker types, format separately, enable strict checks, unify CI, harden releases and group monthly Dependabot updates.
- [x] 3. Behavioral correctness. Reconcile Slack authentication, acknowledgement, retries, immutable link records, real leaderboard results, community flags, partial writes and independent feature failures.
- [x] 4. Testing. Preserve suite discovery and behavior through the Vitest migration. Audit test cases and fixtures, add Worker integration tests and check parser properties.
- [x] 5. Architecture. Split `shared/slack/events.ts` into request handling, authentication, event routing and message coordination. Move Bluesky unfurl orchestration to `bluesky-unfurl/` and keep Slack transport centralized within one Worker.
- [x] 6. Link tracking. Use the cleanup rules from [#16](https://github.com/mergesort/Camille/pull/16) when deciding whether two shares point to the same destination.
- [x] 7. Operations. Review storage consistency, safe native Cloudflare diagnostics and community onboarding.
- [x] 8. Final review. Audit correctness, test quality, complexity, performance and clean installation.
- [x] 9. Quieter link replies. Skip bare domains after removing tracking parameters and skip the current discussion when looking for earlier shares (#4 and #6).

## Phase 6 — Align link history with clean links

PR #16 cleaned threaded replies. History used to keep YouTube’s `si` and drop `t`. The reply and the history lookup now both keep the timestamp and drop the share ID.

- [x] 6.1. Reproduce missed matches and false matches. Eleven cases failed on main before the fix.
- [x] 6.2. Share query rules under `shared/links/`. Preserve the original target, X redirects, generic campaign filtering and Slack-only history selection.
- [x] 6.3. Use the same identity for duplicate detection, context, retries and deletions. Skip unexpired shares that no longer match the destination. A separate regression caught an old timestamped share matching a video’s starting URL.
- [x] 6.4. Exercise all four combinations of `cleanLinks` and `linkTracking`, failed notifications and allowlist exceptions.
- [x] 6.5. Update operator guidance and review the code and tests. After merging main at ed411d4, two new cases reproduced a collision between links on different ports. History now keeps nonstandard ports and treats explicit default ports like omitted ones. The local gate passed 354 tests across 15 files and a Worker dry run. Tests detected nine deliberate regressions in an isolated copy. All 351 unit tests passed after restoring the source.

The last manual workflow runs visible during review used 9e8f31b, before the message-specific hashes landed. No migration or live KV access is required. For deployments already running the earlier hashes, changed keys start fresh and the old records expire within a week. Check hosted CI on the PR before merging.

## Decisions and evidence

Keep TypeScript and module boundaries simple. Skip Effect, Sentry, Git hooks, Knip and dependency-cruiser. The upstream clean-link and notification changes are already in main. Carry the local configuration and tooling into phase 2 and the remaining application changes into phase 3. Ignore incidental executable bits.

Phase 1 used the workflow dependency versions. TypeScript built, 181 tests passed in 12 suites and Wrangler bundled with KV and AI in dry-run mode. Agent links are tracked so ordinary checkouts need no interactive setup. Hosted validation and production behavior remain unverified.

Phase 2 uses Node 24.24.0 and pnpm 10.33.0. A clean export passed frozen installation and `pnpm check`, including 181 Jest tests, generated types, separate Worker and test builds, type-aware promise checks and a dry-run bundle. Actionlint passed. Offline release simulations covered promotion, rollback, push rejection, stale main, stale deployment, preview failure and malformed input. No production operation was performed.

The Worker uses Node compatibility for crypto, so Worker types include Node while Jest globals remain test-only. Phase 3 must close the missing-signature path, remove request-body logging and move the existing karma token lookup into typed configuration. The release smoke test checks a stale timestamp. It does not prove missing-header rejection. Review production variable values before authorizing any release.

During review, a simulated interrupted transfer returned the expected HTTP status and still allowed promotion. The release script now checks that both HTTP transfers finish successfully. The regression test failed before the fix and passed afterward.

The local setup guide points to `camille-bot/.dev.vars`. An isolated Git check caught the unprotected root file before the fix and now covers both locations, named environments and the tracked template. The release guard accepted the account from the original workflow and rejected a different ID offline.

## Behavioral correctness

- [x] Verify Slack signatures before parsing, enforce workspace ownership and acknowledge independently of pending work.
- [x] Centralize Slack calls, gate features and help together, and isolate independent failures.
- [x] Distinguish rejected, uncertain and partially completed lost-hours writes.
- [x] Read real leaderboard scores and start link history fresh with immutable message-specific records.
- [x] Assess concurrency. Separate keys keep concurrent link shares distinct. KV score and leaderboard writes still race, and two Slack topic writers can read the same starting total. Evaluate per-user and per-channel coordination in phase 7. Whole-event deduplication would suppress recovery of unrelated work.

A frozen offline install and local Worker smoke test covered signed callbacks and challenges, changed bytes, missing headers, wrong workspace, malformed JSON and removed debug routes. The local gate passed 237 Jest tests, type checks, lint, formatting, generated binding checks, simulated releases and a dry run. No live Slack or production operation ran.

Review caught a mixed greeting and link where the greeting short-circuited history. That regression failed before the fix. Greetings now run alongside independent features. The follow-up also covers pending acknowledgements, reply placement, log redaction, foreign challenges, expired KV list entries, duplicate leaderboard IDs and a complete disabled Bluesky event. All 244 tests and the full local check passed.

A failed history listing let a retry overwrite a known deletion, and a delayed share could outlive its deletion marker. Both regressions failed on the previous code. Camille now checks each message independently and expires shares a week after posting. The local check passed all 248 tests, including the KV expiration boundary and failed marker reads. KV can still return stale results during propagation.

Simplified link processing and separated reply formatting from storage. A regression test showed one rejected deletion could end background processing while a second write was pending. Camille now waits for each deletion. A temporary comparison matched the prior replies, URLs, KV keys and expirations across 1,344 cases. Both earlier deletion reproductions and all 248 tests passed.

Restored verbose Slack delivery and link diagnostics. A signed local Worker deletion produced six correlated entries with a successful KV marker and no private URL marker. The local check passed all 249 tests. Cloudflare sampling stays at 10%. No live Slack or production operations ran.

Signed Slack fixtures reproduced unsafe retry advice after a topic write returned `internal_error` or `fatal_error`. Camille now asks the user to check the topic in both cases and when the error code is missing. The tests verify the threaded warning and that no second write follows. The full local check passed 252 tests with mocked Slack and a Worker dry run.

Link history starts fresh at deployment. Only message-specific keys under `link:<url-hash>:` participate. Old URL keys expire naturally. Renamed the enabled Bluesky switch to `blueskyUnfurls` and regenerated the bindings. All 250 tests and the local check passed. A disposable copy caught a broad listing prefix, a dropped deletion marker across pages and a bypassed preview switch. The restored focused tests passed with mocked Slack.

Each module keeps suites and helpers in `tests/`. Jest runs only `*.test.ts` there. The same 250 cases passed before and after the move. The Worker TypeScript project included zero test files and the test project included all 14. Oxlint rejected a direct import, a re-export and a dynamic import from Worker code in a disposable copy.

### Phase 4

Vitest picked up all 250 original cases across 12 suites before the audit. Wrapped array-valued leaderboard inputs in named fields so Vitest passes each array intact. Consolidated overlapping fixtures and removed two tests that forced the logger to throw. Link extraction cases now report each input separately. Karma assertions check the stored change and the score in the reply.

The bundled Worker runs locally in Miniflare with temporary KV and intercepted outbound requests. Signed fixtures exercise challenges, changed bytes, workspace checks and link persistence. Fast-check covers query fields and the earliest remaining share after retries and deletions.

A clean export passed a frozen offline install and `pnpm check`. All 280 tests across 13 files also passed in shuffled order. Disabling the duplicate-user guard and ignoring deletion markers in a disposable copy failed both targeted tests. No live Slack calls or deployment.

The first CI run passed. The beta Miniflare bundled with Wrangler pinned ws 8.21.0. Updated Wrangler and Miniflare together to use the stable runtime and regenerated its declarations. The binding hash and compatibility date stayed the same. The local check passed, the release flags were present in CLI help and pnpm audit reported no known vulnerabilities.

The karma tests now use a valid Slack ID for another user, check two users’ stored scores and count writes to the target’s score separately from leaderboard updates. In a disposable copy, ignoring the bot ID, returning zero for every score and applying repeated awards each failed the intended tests. All 278 unit cases passed after restoring the implementation.

Help and greetings now exercise messages addressed to a different user with a valid Slack ID. In a disposable copy, allowing any user mention to trigger each feature failed its corresponding test. All 13 help and greeting cases passed after restoring the handlers.

### Phase 5

Slack requests, authentication, event routing and message coordination have separate owners. The Worker still acknowledges callbacks with `waitUntil`. Bluesky owns lookup, post validation and preview formatting. Slack transport stays in `messaging.ts`. Feature switches remain explicit, with no new Worker bindings.

Separated karma parsing and leaderboard presentation, link extraction, and lost-hours commands and topic formatting. Greetings, help and autoresponders return their reply directly. A regression test on the merged baseline showed that a self-award could skip a teammate mentioned earlier. Parsing each operator without sharing a regex cursor preserves the teammate’s award. The lost-hours error message now reflects the existing inclusive limit of 1000 hours.

The baseline passed 282 tests. The refactor passed `pnpm check` with 313 tests across 15 files, simulated releases and a Worker dry run. In a disposable copy, tests caught seven changes affecting retries, deletion without an API token, bot filtering, repeated preview URLs, media selection, repeated karma and the singular hour in channel topics. All 310 unit cases passed after restoring the source. No live Slack, Bluesky or production operations ran.

The initial CI run passed. A clean frozen install and shuffled suite passed, and 270 signed message comparisons matched main for reply payloads and KV writes with a fixed clock. The review reproduced two malformed topic totals being rewritten as valid hours. The parser now rejects misplaced commas before either Slack write. A signed karma test also checks that a rejected reply does not prevent the self-award reaction.

The first lost-hours fix validated the whole amount, accepted correctly grouped thousands and used scaled integers for exact decimal addition and subtraction. Eight regression cases failed on the previous revision. The local gate passed 325 tests after the fix, including the additional negative-total case. A signed replay with mocked Slack saved 0.1, 0.3, 0 and then 1, applied 1,000 as a thousand and rejected 1.2.3 without a topic change.

Karma now validates the entire operand before taking the integer part. Slack link history uses the full target before the label, including apostrophes. Seven cases reproduced the two bugs on f7b1ee6. Native URL parsing handles web addresses and Bluesky routes. The linkify-it trial failed five of 102 cases around punctuation and labels, so Camille still scans Slack text itself.

The Worker uses big.js for exact hours and Valibot for Slack responses and Bluesky posts. Wrangler measured 88.14 KiB (23.05 gzip) before this pass and 108.56 KiB (28.57 gzip) afterward. In separate trials on the same baseline, big.js alone added 3.51 KiB gzip. Slack response validation brought the total to 25.20 KiB gzip with Valibot, 143.03 with Zod and 132.62 with Zod Mini.

The local gate passed 333 tests across 15 files. Independent decimal arithmetic matched 6,000 comparisons. Tests caught six deliberate regressions in an isolated copy covering link truncation, karma syntax and rounding, Bluesky routes, ambiguous Slack writes and hour precision. The restored unit suite passed. The production dependency audit reported no known vulnerabilities.

Slack text parsing now shares mention patterns and code handling. Karma and lost-hours commands live with their features. A labeled mention can trigger a greeting, leaderboard requests require a complete command, and examples inside code cannot change scores or totals. Link exceptions check exact hostnames and the specific YouTube video ID.

Seven cases failed on 0be514f before the fixes. The local gate passed 345 tests, including generated cases for malformed karma amounts, Slack labels and URL identity. The first mutation pass missed a disabled lost-hours channel check. A test with the same label on another channel closed that gap. All seven mutations failed as expected on the second pass and the restored unit suite passed. The Worker dry run measured 108.51 KiB (28.63 gzip).

### Phase 7

- [x] 7.1. Correlate callbacks without usable Slack event IDs and retain numeric HTTP status, counts, retry categories and lost-hours outcomes. Reject arbitrary metadata strings.
- [x] 7.2. Keep native Cloudflare logging and the existing sampling rate. Document diagnosis and recovery for partial operations.
- [x] 7.3. Batch leaderboard updates by message. Keep confirmed scores independent of index failure. Guard overlapping topic updates within an isolate and release the guard on every exit.
- [x] 7.4. Check tracked workspace settings offline and document fork-specific bindings, secrets, release guards and first deployment.
- [x] 7.5. Retain the monthly grouped dependency updates, pinned runtime and shared CI gate. The production dependency audit found no known vulnerabilities. No runtime or deployment configuration changed.

A per-user queue around KV would still read potentially stale values. A channel coordinator would need to reconcile manual edits and ambiguous Slack writes. Defer a Durable Object migration until there is a plan for authoritative state, backfill and rollback. Separate Worker instances can still race. Keep link-specific retry protection independent of these operations.

Starting from 354 tests on 15dd726, six regression cases reproduced the original failures. The local gate passed 365 tests across 16 files, release simulations and a 29.18 KiB gzipped Worker dry run. An isolated copy caught ten deliberate code regressions and five invalid workspace settings. All 362 non-Worker tests passed again after restoring that copy. No production requests or writes were needed.

Review after the first CI run reproduced missing feedback for partial karma changes and missing HTTP details for failed Slack topic and purpose writes. The reply now reports incomplete awards alongside the confirmed ones. Logs retain the HTTP status and distinguish partial from uncertain writes without emitting response bodies. All three regression cases passed in the full 367-test local gate. The Worker dry run measured 29.23 KiB gzip.

### Phase 8 and deleted Slack messages

The review of #26 found a duplicate karma setter with no callers outside its test. The unsafe score checks now exercise the same update path as the bot.

Signed callbacks reproduced a stale reply when Slack omitted the original message or the text had changed. One channel and timestamp marker now covers every share from that post. Before replying, Camille checks up to three distinct Slack sources and shares the result across URLs in the same event. Missing messages get a marker. A failed lookup leaves the source eligible for the next request.

A clean offline install passed the local gate and all 376 tests in both normal and shuffled order. The Worker dry run measured 29.94 KiB gzip. Tests caught all twelve deliberate regressions in a separate copy, and all 373 unit tests passed after restoration. Slack responses were mocked throughout.

The follow-up uses Slack history scopes and stores one marker under `link:deleted:<message-hash>`. Signed fixtures cover a deleted thread reply whose parent contains the same URL, incomplete history and invalid pagination data. A complete lookup that only returns the parent can retire the missing reply. An inconclusive lookup leaves the share eligible for a later check.

The updated local gate passed 381 tests in 16 suites and the Worker dry run measured 30.38 KiB gzip. Slack history responses were mocked.

### Clean link replies

Camille now selects the wording after she removes duplicate links. Three signed Slack tests check the wording and final period for one link, two copies of the same link and two distinct links. With the new wording, `pnpm check` passed all 381 tests and the Worker dry run. The tests used a mock Slack API.

### Phase 9

Camille compares the channel and root timestamp before looking up a previous share in Slack. She can still point to a different conversation when the first match is in the current thread. A homepage with only tracking fields is skipped during extraction. Homepage sections such as `/#news` and `/#faq` now have separate keys. The old entries expire within a week.

Six regression cases failed on b14a29d. The full gate passed 388 tests and a 30.40 KiB gzipped Worker dry run. The focused suites caught seven deliberate regressions in a temporary copy and passed all 224 tests after restoration. Slack calls were mocked.

After merging #28, a regression test showed that a failed deletion lookup for a message in the current thread could hide a discussion elsewhere. Camille now skips those entries before checking deletion markers. The local gate passed 388 tests and a 30.44 KiB gzipped dry run. The focused tests caught eight deliberate regressions and passed all 224 cases after restoration.

### X sharing codes

X keeps renaming the parameter that holds its sharing code, from `a` to names like `WB` and `2N`. Camille now drops the whole query from links to X posts and articles in both replies and link history. Seven regression cases failed on 77c9344. With the fix, `pnpm check` passed all 399 tests and the Worker dry run. The tests used a mock Slack API. Whether X adds these codes to other links is unverified.
