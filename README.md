# Camille 🦎

Camille is an extensible Slack bot designed to enhance community management and interaction in your Slack workspace. Built on Cloudflare Workers with TypeScript, it provides a lightweight and efficient solution for managing karma, tracking shared links, and fostering inclusive communication.

## Features

### 🌟 Karma System
- Give or take karma points from users with simple commands
- Track user karma scores across channels
- View karma leaderboards
- Anti-gaming measures to prevent self-karma

### 🔗 Link Tracking
- Track shared links across channels
- Check that the original message still contains the link before replying to a reshare.
- Cross-channel link notifications
- Skip bare domains and avoid pointing people back to the thread they’re already in

### 🤝 Community Management
- Automatic responses to common phrases
- Thread replies with tracking parameters removed from [supported links](./project_docs/documentation.md#clean-links)
- Real-time message monitoring

### ⏰ Lost Hours Tracking
- Track cumulative hours lost to bugs and debugging
- Simple syntax: mention #lost-hours with +N or -N
- Automatically updates channel topic and description
- Works from any channel in the workspace

### 💡 Help System
- Easy-to-use help commands
- Comprehensive command documentation
- Organized by feature category

## Choosing features for your workspace

Setting up Camille for another community? Start with the [installation checklist](project_docs/cloudflare_deployment.md#configuring-a-separate-installation). Run `pnpm test workspace.test` to check your tracked settings without connecting to Slack or Cloudflare.

Each deployment serves one Slack workspace. Set `vars.SLACK_COMMUNITY_ID` in [wrangler.jsonc](camille-bot/wrangler.jsonc) and turn off anything you don’t want in `vars.FEATURES`. For instance, leave `cleanLinks` on and turn `linkTracking` off if you want Camille to clean links without keeping a history of who shared them.

All eight switches default to on, including `blueskyUnfurls` for Bluesky previews. After changing them, run `pnpm types:generate` and `pnpm check`. Commit the updated configuration and generated types together. Changes take effect on deployment. See [workspace settings](project_docs/documentation.md#workspace-settings) for details.

## Getting started

Use the Node version in `.nvmrc` and pnpm 10.33.0 as pinned in `package.json`. Run commands at the repository root. Tests and dry runs require no Slack or Cloudflare credentials.

```sh
git clone https://github.com/mergesort/Camille.git
cd Camille
nvm install
corepack enable pnpm
pnpm install --frozen-lockfile
pnpm check
```

If you manage Node without nvm, select the version in `.nvmrc` first. If Corepack is unavailable, install the pinned pnpm version separately.

## Contributing

Keep tests in a `tests/` folder beside the code they exercise. For instance, `src/link-tracking/tests/links.test.ts` runs as a suite and `src/link-tracking/tests/test-store.ts` supplies its in-memory store. Only `*.test.ts` files inside these folders run as suites. Worker code can’t import test helpers.

Run `pnpm test worker.test` to send signed requests to a local copy of the Worker. Miniflare runs the Wrangler bundle with temporary KV storage and intercepts outbound requests. You don’t need Slack or Cloudflare credentials. If a fast-check test fails, keep the seed and path from its output so you can replay the same inputs.

Run `pnpm check` before opening a PR. It checks project links, formatting, lint rules, generated types, Worker and test TypeScript, Vitest, simulated releases and the Worker bundle. GitHub Actions runs this gate and validates workflow syntax. Include the behavior you verified in your PR.

| Task | Command |
| --- | --- |
| Run Vitest or watch tests | `pnpm test` or `pnpm test:watch` |
| Run one feature suite | `pnpm test karma` |
| Check types | `pnpm typecheck` |
| Lint or fix | `pnpm lint` or `pnpm lint:fix` |
| Format or verify | `pnpm format` or `pnpm format:check` |
| Refresh bindings after editing Wrangler config | `pnpm types:generate` |
| Bundle without publishing | `pnpm build` |

Commit the root lockfile after changing dependencies. Dependabot proposes monthly updates, grouping minor and patch changes separately for pnpm and Actions. Review major upgrades individually. Regenerate bindings after updating Wrangler.

## Local development and releases

Run `pnpm dev` for a local Worker with simulated KV. For Slack testing, follow the [local setup guide](project_docs/local_testing.md) with an isolated test workspace. See the [feature guide](project_docs/documentation.md) for behavior.

For a missed reply, an unexpected score or an uncertain topic update, see [troubleshooting a callback](project_docs/documentation.md#troubleshooting-a-callback).

Merging to main validates the Worker. Production deployment and rollback require [explicit GitHub Actions dispatch](project_docs/cloudflare_deployment.md).

## License

This project is licensed under the MIT License - see the [LICENSE](LICENSE) file for details.

## Credits

This rewrite of Camille was inspired by the original [Camille](https://github.com/bugkrusha/Camille), primarily maintained by the gracious and wonderful combo of [Ian Keen](https://github.com/IanKeen) and [Jazbo Beason](https://github.com/bugkrusha). Special thanks to them all of the hard work over the years, and foundation that made this project possible.

## Support

If you encounter any issues or have questions, please file an issue on the project's issue tracker.
