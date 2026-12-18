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
- Provide context when links are reshared
- Cross-channel link notifications
- Thread-aware link tracking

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

## Getting Started

### Prerequisites
- Node.js (latest LTS version)
- npm
- A Slack workspace where you can create apps

### Installation

1. Clone the repository:
```bash
git clone https://github.com/mergesort/Camille.git
cd Camille/camille-bot
```

2. Install dependencies:
```bash
npm install --ignore-scripts --no-save wrangler@4.168.0 @cloudflare/workers-types@5.20261123.1
```

3. Create your configuration files:
```bash
cp .dev.vars.example .dev.vars
cp wrangler.toml.example.toml wrangler.dev.toml
```

4. Set `name` to `camille-local` in `wrangler.dev.toml`. Fill in the workspace settings there and keep secrets in `.dev.vars`.

- `API_HOST`: The host URL for the API
- `LOST_HOURS_CHANNEL_ID`: (Optional) Channel ID for lost-hours tracking feature
- `SLACK_API_TOKEN`: Slack Bot User OAuth Token
- `SLACK_BOT_ID`: The bot's Slack User ID
- `SLACK_COMMUNITY_ID`: Your Slack workspace ID
- `SLACK_SIGNING_SECRET`: Slack signing secret for request verification

5. Start the development server. Wrangler simulates KV locally. If you want to test with Slack, install and authenticate the ngrok CLI first.

```bash
npm run start-local
```

To start the server with an ngrok tunnel instead, run

```bash
npm run dev-local
```

For more detailed instructions, see: [Local Testing](/project_docs/local_testing.md)

## Documentation

Detailed documentation is available in the `project_docs` directory:
- [Running Documentation](./project_docs/documentation.md)
- [Local Testing Guide](./project_docs/local_testing.md)
- [Cloudflare Deployment Guide](./project_docs/cloudflare_deployment.md)

## Development

### Running Tests
```bash
# Run all tests
npm test

# Run specific test suites
npm test -- --testPathPattern=link-tracking
npm test -- --testPathPattern=karma
```

### Local Development
For local development with real Slack events:
```bash
npm run dev-local
```

### Deployment

Pull requests and merges validate the Worker. Only an authorized manual run on main can publish it. Follow the [release guide](./project_docs/cloudflare_deployment.md).

## Contributing

Run `npm run build` and `npm test -- --runInBand` in `camille-bot/` before opening a pull request. Include the behavior you verified and update the relevant guide in `project_docs/`.

## License

This project is licensed under the MIT License - see the [LICENSE](LICENSE) file for details.

## Credits

This rewrite of Camille was inspired by the original [Camille](https://github.com/bugkrusha/Camille), primarily maintained by the gracious and wonderful combo of [Ian Keen](https://github.com/IanKeen) and [Jazbo Beason](https://github.com/bugkrusha). Special thanks to them all of the hard work over the years, and foundation that made this project possible.

## Support

If you encounter any issues or have questions, please file an issue on the project's issue tracker.
