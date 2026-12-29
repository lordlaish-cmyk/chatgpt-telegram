const TELEGRAM_API = "https://api.telegram.org";
const OPENAI_API = "https://api.openai.com/v1/responses";

export default {
  async fetch(request, env) {
    const url = new URL(request.url);

    if (url.pathname === "/") {
      return new Response("ChatGPT Telegram Bot is running!");
    }

    if (url.pathname === "/setup" && request.method === "GET") {
      if (!env.SETUP_KEY || url.searchParams.get("key") !== env.SETUP_KEY) {
        return new Response("Unauthorized", { status: 401 });
      }

      const result = await telegram("setWebhook", {
        url: `${url.origin}/webhook`,
        secret_token: env.WEBHOOK_SECRET
      }, env);

      return Response.json(result);
    }

    if (url.pathname === "/webhook" && request.method === "POST") {
      const secret = request.headers.get(
        "X-Telegram-Bot-Api-Secret-Token"
      );

      if (env.WEBHOOK_SECRET && secret !== env.WEBHOOK_SECRET) {
        return new Response("Forbidden", { status: 403 });
      }

      try {
        const update = await request.json();
        await handleUpdate(update, env);
      } catch (error) {
        console.error("Webhook error:", error);
      }

      return new Response("OK");
    }

    return new Response("Not found", { status: 404 });
  }
};

async function handleUpdate(update, env) {
  if (update.callback_query) {
    const query = update.callback_query;

    await telegram("answerCallbackQuery", {
      callback_query_id: query.id
    }, env);

    if (query.data === "start_chat") {
      await sendMessage(
        query.message.chat.id,
        "Привет! Напиши мне сообщение — начнём общение.",
        env
      );
    }

    return;
  }

  const message = update.message;
  if (!message?.chat?.id) return;

  const chatId = message.chat.id;
  const text = (message.text || "").trim();

  if (!text) {
    await sendMessage(chatId, "Пока я понимаю только текстовые сообщения.", env);
    return;
  }

  if (text === "/start") {
    await telegram("sendMessage", {
      chat_id: chatId,
      text: "Привет! Я ChatGPT. Нажми кнопку ниже, чтобы начать общение.",
      reply_markup: {
        inline_keyboard: [[
          {
            text: "💬 Начать общение",
            callback_data: "start_chat"
          }
        ]]
      }
    }, env);
    return;
  }

  if (text === "/help") {
    await sendMessage(chatId, "Отправь любое сообщение, и я отвечу.", env);
    return;
  }

  if (text === "/reset") {
    await sendMessage(chatId, "Контекст очищен. Можем начать заново.", env);
    return;
  }

  await telegram("sendChatAction", {
    chat_id: chatId,
    action: "typing"
  }, env);

  const answer = await askOpenAI(text, env);
  await sendMessage(chatId, answer, env);
}

async function askOpenAI(userText, env) {
  if (!env.OPENAI_API_KEY) {
    return "Ошибка: не настроен OPENAI_API_KEY.";
  }

  const model = env.OPENAI_MODEL || "gpt-6.2-sol";

  const instructions = `
Ты современный интеллектуальный ИИ-ассистент в Telegram.

Отвечай естественно, грамотно и по существу.
Пиши в удобном для Telegram формате.
Используй короткие абзацы.
Не используй Markdown-звёздочки и решётки.
Не добавляй ненужные вступления.
Не повторяй вопрос пользователя.
Если просят код — предоставляй полный рабочий код.
Если вопрос сложный — объясняй подробно.
`;

  let response;

  try {
    response = await fetch(OPENAI_API, {
      method: "POST",
      headers: {
        "Authorization": `Bearer ${env.OPENAI_API_KEY}`,
        "Content-Type": "application/json"
      },
      body: JSON.stringify({
        model,
        instructions,
        input: userText,
        store: false,
        reasoning: {
          effort: "medium"
        }
      })
    });
  } catch (error) {
    console.error("Connection error:", error);
    return "Ошибка соединения с OpenAI: " + error.message;
  }

  const data = await response.json();

  if (!response.ok) {
    console.error("OpenAI error:", data);

    return `Ошибка OpenAI (${response.status}): ${
      data.error?.message || JSON.stringify(data)
    }`;
  }

  const output = (data.output || [])
    .flatMap(item => item.content || [])
    .filter(item => item.type === "output_text")
    .map(item => item.text)
    .join("\n")
    .trim();

  return output || "Модель вернула пустой ответ.";
}

async function sendMessage(chatId, text, env) {
  const chunks = splitText(text, 3900);

  for (const chunk of chunks) {
    const result = await telegram("sendMessage", {
      chat_id: chatId,
      text: chunk,
      parse_mode: "HTML",
      disable_web_page_preview: true
    }, env);

    if (!result.ok) {
      await telegram("sendMessage", {
        chat_id: chatId,
        text: stripHtml(chunk)
      }, env);
    }
  }
}

async function telegram(method, body, env) {
  const response = await fetch(
    `${TELEGRAM_API}/bot${env.TELEGRAM_BOT_TOKEN}/${method}`,
    {
      method: "POST",
      headers: {
        "Content-Type": "application/json"
      },
      body: JSON.stringify(body)
    }
  );

  return response.json();
}

function splitText(text, maxLength) {
  const parts = [];
  let remaining = String(text || "");

  while (remaining.length > maxLength) {
    let cut = remaining.lastIndexOf("\n", maxLength);

    if (cut < maxLength * 0.5) {
      cut = remaining.lastIndexOf(" ", maxLength);
    }

    if (cut < maxLength * 0.5) {
      cut = maxLength;
    }

    parts.push(remaining.slice(0, cut));
    remaining = remaining.slice(cut).trimStart();
  }

  if (remaining) parts.push(remaining);

  return parts;
}

function stripHtml(text) {
  return String(text).replace(/<[^>]*>/g, "");
}
