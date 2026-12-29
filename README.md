# ChatGPT Telegram Bot

Telegram-бот на базе OpenAI API и Cloudflare Workers.

## Возможности
- Ответы на сообщения через OpenAI API
- Telegram-кнопка «Начать общение»
- Индикатор «печатает…»
- Команды /start, /help и /reset
- Поддержка длинных ответов

## Настройка Cloudflare

Добавить Secrets:

- OPENAI_API_KEY
- TELEGRAM_BOT_TOKEN
- WEBHOOK_SECRET
- SETUP_KEY

## Деплой

Build command: оставить пустым.

Deploy command:

npx wrangler deploy

Root directory: /

## Настройка Webhook

После деплоя открыть:

/setup?key=SETUP_KEY
