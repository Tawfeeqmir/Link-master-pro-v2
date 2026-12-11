const json = (statusCode, data) => ({
  statusCode,
  headers: { "Content-Type": "application/json" },
  body: JSON.stringify(data)
});

export async function handler(event) {
  if (event.httpMethod !== "POST") {
    return json(405, { error: "POST only" });
  }

  const token = process.env.TELEGRAM_BOT_TOKEN;
  const secret = process.env.TELEGRAM_WEBHOOK_SECRET;
  const site = process.env.SITE_URL;

  if (!token || !secret || !site) {
    return json(500, { error: "Bot configuration missing." });
  }

  if (event.headers["x-telegram-bot-api-secret-token"] !== secret) {
    return json(401, { error: "Unauthorized" });
  }

  try {
    const update = JSON.parse(event.body || "{}");
    const message = update.message;
    if (!message?.text || !message.chat?.id) {
      return json(200, { ok: true });
    }

    const text = message.text.trim();
    if (!/^https?:\/\//i.test(text)) {
      return json(200, { ok: true });
    }

    const response = await fetch(`${site.replace(/\/$/, "")}/.netlify/functions/resolve`, {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({ url: text })
    });

    const result = await response.json();
    const reply = result.finalUrl
      ? `Result: ${result.finalUrl}\nRedirects: ${result.hops}\nService: ${result.service}\n${result.checkpoint || ""}`
      : `Unable to resolve: ${result.error || "Unknown error"}`;

    await fetch(`https://api.telegram.org/bot${token}/sendMessage`, {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({
        chat_id: message.chat.id,
        text: reply
      })
    });

    return json(200, { ok: true });
  } catch {
    return json(500, { error: "Request failed." });
  }
}
