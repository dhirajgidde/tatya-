# Setup & Running Tatya

## Prerequisites

- **Node.js 22+** (`node --version`)
- **pnpm 9+** (`corepack enable && corepack prepare pnpm@latest --activate`)
- **Telegram bot token** — message [@BotFather](https://t.me/BotFather) on Telegram, create a new bot, copy the token
- **At least one LLM API key** — Gemini (free tier available) or Groq (free tier)

## Configure

```bash
cd tatya

# Create .env with your keys
cp .env.example .env
nano .env
```

Fill in your `.env`:
```
TELEGRAM_BOT_TOKEN=your_bot_token_here
GEMINI_API_KEY=your_gemini_key_here
GROQ_API_KEY=your_groq_key_here
```

Then create the config:
```bash
cp tatya.config.yaml.example tatya.config.yaml
```

Edit `tatya.config.yaml` if you want to:
- Add your Telegram user ID to the `security.allowlist` (recommended)
- Change the default LLM provider/model
- Enable `autoTrust: true` for testing (skips pairing codes)

## Install & Build

```bash
pnpm install
pnpm build
```

## Run

```bash
pnpm start
```

## Connect

- Open Telegram, find your bot by its username
- If pairing is enabled (default), Tatya will show a 6-digit code in the terminal — send that code to the bot
- If you added your ID to `allowlist` or set `autoTrust: true`, you can message directly
- Tatya responds in Kolhapuri Marathi

## Quick Test with autoTrust

If you just want to test quickly without pairing:
```yaml
# In tatya.config.yaml
security:
  autoTrust: true
```

## Environment Variables

| Variable | Required | Description |
|----------|----------|-------------|
| `TELEGRAM_BOT_TOKEN` | Yes | Telegram bot token from @BotFather |
| `GEMINI_API_KEY` | One of these | Google Gemini API key |
| `GROQ_API_KEY` | One of these | Groq API key |
| `SARVAM_API_KEY` | No | Sarvam AI API key |

## Docker

```bash
docker build -t tatya .
docker run -d \
  --env-file .env \
  -v ./data:/app/data \
  -v ./tatya.config.yaml:/app/tatya.config.yaml \
  -p 3777:3777 \
  tatya
```
