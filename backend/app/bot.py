"""Telegram bot: answers /start with a button that opens the Mini App."""
from typing import Any, Protocol

import httpx

TEXTS = {
    "ru": {
        "start": (
            "Ассаляму алейкум, {name}!\n\n"
            "Этот бот помогает заучивать Коран по методике «Пять»: "
            "каждый аят читать 10 раз, слушать 5 раз и рассказывать наизусть.\n\n"
            "Главное не скорость, а прочность. Нажмите кнопку ниже, чтобы начать."
        ),
        "button": "Открыть заучивание",
        "no_app": "Приложение ещё настраивается. Попробуйте позже.",
    },
    "kk": {
        "start": (
            "Ассаламу алейкум, {name}!\n\n"
            "Бұл бот Құранды «Бес» әдісімен жаттауға көмектеседі: "
            "әр аятты 10 рет оқу, 5 рет тыңдау және жатқа айту.\n\n"
            "Ең бастысы — жылдамдық емес, берік жаттау. Бастау үшін төмендегі батырманы басыңыз."
        ),
        "button": "Жаттауды ашу",
        "no_app": "Қосымша әлі бапталуда. Кейінірек қайталап көріңіз.",
    },
}


def pick_language(code: str | None) -> str:
    return "kk" if (code or "").lower().startswith("kk") else "ru"


class TelegramClient(Protocol):
    async def send_message(self, chat_id: int, text: str, reply_markup: dict | None = None) -> None: ...


class HttpTelegramClient:
    def __init__(self, token: str):
        self._base = f"https://api.telegram.org/bot{token}"

    async def send_message(self, chat_id: int, text: str, reply_markup: dict | None = None) -> None:
        payload: dict[str, Any] = {"chat_id": chat_id, "text": text}
        if reply_markup:
            payload["reply_markup"] = reply_markup
        async with httpx.AsyncClient(timeout=10) as client:
            resp = await client.post(f"{self._base}/sendMessage", json=payload)
            resp.raise_for_status()


    async def setup(self, public_url: str, secret: str, webapp_url: str) -> None:
        """Points Telegram at our webhook and adds the menu button that opens the Mini App."""
        async with httpx.AsyncClient(timeout=10) as client:
            r = await client.post(
                f"{self._base}/setWebhook",
                json={"url": public_url.rstrip("/") + "/telegram/webhook", "secret_token": secret,
                      "allowed_updates": ["message"]},
            )
            r.raise_for_status()
            if webapp_url:
                r = await client.post(
                    f"{self._base}/setChatMenuButton",
                    json={"menu_button": {"type": "web_app", "text": "Коран / Құран", "web_app": {"url": webapp_url}}},
                )
                r.raise_for_status()


async def handle_update(update: dict, client: TelegramClient, webapp_url: str, lang: str | None = None) -> None:
    message = update.get("message") or {}
    text = (message.get("text") or "").strip()
    chat = message.get("chat") or {}
    sender = message.get("from") or {}
    if not text.startswith("/start") or "id" not in chat:
        return

    # The language chosen in the app wins; otherwise the Telegram app language.
    lang = lang if lang in TEXTS else pick_language(sender.get("language_code"))
    t = TEXTS[lang]
    if not webapp_url:
        await client.send_message(chat["id"], t["no_app"])
        return
    markup = {"inline_keyboard": [[{"text": t["button"], "web_app": {"url": webapp_url}}]]}
    await client.send_message(chat["id"], t["start"].format(name=sender.get("first_name") or ""), markup)
