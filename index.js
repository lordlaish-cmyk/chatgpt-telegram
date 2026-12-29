const TELEGRAM_API = "https://api.telegram.org";
const OPENAI_API = "https://api.openai.com/v1/responses";

export default {
  async fetch(request, env) {
    const url = new URL(request.url);

    if (request.method === "GET" && url.pathname === "/") {
      return new Response("ChatGPT Telegram Worker is running.");
    }

    if (request.method === "GET" && url.pathname === "/setup") {
      if (!env.SETUP_KEY || url.searchParams.get("key") !== env.SETUP_KEY) {
        return new Response("Unauthorized", { status: 401 });
      }

      const result = await telegram("setWebhook", {
        url: `${url.origin}/webhook`,
        secret_token: env.WEBHOOK_SECRET
      }, env);

      return Response.json(result);
    }

    if (request.method === "POST" && url.pathname === "/webhook") {
      const secret = request.headers.get(
        "X-Telegram-Bot-Api-Secret-Token"
      );

      if (env.WEBHOOK_SECRET && secret !== env.WEBHOOK_SECRET) {
        return new Response("Forbidden", { status: 403 });
      }

      let update;

      try {
        update = await request.json();
      } catch {
        return new Response("Bad Request", { status: 400 });
      }

      try {
        await handleUpdate(update, env);
      } catch (error) {
        console.error("Update error:", error);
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
        "Привет! Напиши мне сообщение — отвечу прямо здесь.",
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
    await sendMessage(
      chatId,
      "Пока я умею отвечать на текстовые сообщения.",
      env
    );
    return;
  }

  if (text === "/start") {
    await telegram("sendMessage", {
      chat_id: chatId,
      text: "Привет! Я ChatGPT-бот. Нажми кнопку ниже и отправь сообщение.",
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
    await sendMessage(
      chatId,
      "Просто отправь сообщение. Команда /reset очищает контекст.",
      env
    );
    return;
  }

  if (text === "/reset") {
    await sendMessage(
      chatId,
      "Готово. История диалога в этой версии не сохраняется.",
      env
    );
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
    return "Не настроен OPENAI_API_KEY.";
  }

  const model = env.OPENAI_MODEL || "gpt-6.2-sol";

  const instructions = `
Ты полезный русскоязычный ИИ-ассистент в Telegram.

Твои правила:
- Отвечай естественно, понятно и по существу.
- Не используй Markdown-звёздочки.
- Не используй заголовки с решётками.
- Не используй обратные кавычки.
- Пиши короткими абзацами.
- Используй списки, когда это удобно.
- Не добавляй лишние вступления.
- Не повторяй вопрос пользователя.
- Используй Telegram HTML для выделения текста.
`;

  const response = await fetch(OPENAI_API, {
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

  const data = await response.json();

  if (!response.ok) {
    console.error("OpenAI error:", data);
    return "Не получилось получить ответ. Проверь настройки API.";
  }

  const output = (data.output || [])
    .flatMap(item => item.content || [])
    .filter(item => item.type === "output_text")
    .map(item => item.text)
    .join("\n")
    .trim();

  return output || "Получен пустой ответ. Попробуй ещё раз.";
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
        text: stripHtml(chunk),
        disable_web_page_preview: true
      }, env);
    }
  }
}

async function telegram(method, body, env) {
  if (!env.TELEGRAM_BOT_TOKEN) {
    throw new Error("TELEGRAM_BOT_TOKEN is not configured");
  }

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

  if (remaining) {
    parts.push(remaining);
  }

  return parts;
}

function stripHtml(text) {
  return String(text).replace(/<[^>]*>/g, "");
}
