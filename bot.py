"""
INFINEGO BOT — Python версия для запуска на любом сервере/ПК
Зависимости: pip install python-telegram-bot requests
"""

import os
import hmac
import time
import hashlib
import base64
import asyncio
import requests
from telegram import Update
from telegram.ext import ApplicationBuilder, CommandHandler, MessageHandler, filters, ContextTypes

# ТОКЕН БОТА ОТ @BotFather:
BOT_TOKEN = os.getenv("TELEGRAM_BOT_TOKEN", "")
ADMIN_SECRET = os.getenv("ADMIN_SECRET", "")

# СПИСОК АДМИНИСТРАТОРОВ (Telegram ID):
ADMIN_IDS = [6988812182, 757640249, 1683391243]

# URL ВАШЕГО САЙТА INFINEGO:
API_BASE_URL = os.getenv("APP_URL", "http://localhost:3000")

# Хранилище шагов диалога и буфер альбомов
user_drafts = {}
media_groups = {}

def get_admin_headers():
    if not ADMIN_SECRET:
        return {}
    payload = f"{ADMIN_IDS[0]}:{int(time.time() * 1000)}"
    sig = hmac.new(ADMIN_SECRET.encode("utf-8"), payload.encode("utf-8"), hashlib.sha256).hexdigest()
    token = base64.urlsafe_b64encode(f"{payload}:{sig}".encode("utf-8")).decode("utf-8").rstrip("=")
    return {"Authorization": f"Bearer {token}"}

def check_admin(user_id):
    return user_id in ADMIN_IDS

async def start(update: Update, context: ContextTypes.DEFAULT_TYPE):
    user_id = update.effective_user.id
    if not check_admin(user_id):
        await update.message.reply_text(f"⛔️ Доступ ограничен.\nВаш Telegram ID: {user_id}")
        return
    welcome = (
        "INFINEGO ARCHIVE BOT 🖤\n\n"
        "Отправьте одно или несколько фото (альбомом или по очереди) для публикации на сайте.\n\n"
        "Формат подписи к фото:\n"
        "Строка 1: Название вещи\n"
        "Строка 2: Цена (например: 48 000 ₽)\n"
        "Строка 3: Замеры (например: Длина 70 см, Грудь 60 см)\n\n"
        "Или отправьте фото без подписи — бот соберет все фото и запросит данные по шагам."
    )
    await update.message.reply_text(welcome)

async def upload_tg_photo(photo):
    file = await photo.get_file()
    img_data = requests.get(file.file_path, timeout=20).content
    b64 = "data:image/jpeg;base64," + base64.b64encode(img_data).decode('utf-8')
    upload_res = requests.post(
        f"{API_BASE_URL}/api/upload",
        json={"imageBase64": b64, "filename": "item.jpg"},
        headers=get_admin_headers(),
        timeout=20,
    )
    if upload_res.status_code != 200:
        return None
    return upload_res.json().get("url")

async def process_uploaded_photos(chat_id, bot, image_urls, caption):
    if not image_urls:
        await bot.send_message(chat_id=chat_id, text="❌ Ошибка загрузки фото на сайт.")
        return

    if caption:
        lines = [l.strip() for l in caption.split("\n") if l.strip()]
        title = lines[0] if len(lines) > 0 else "ARCHIVE ITEM"
        price = lines[1] if len(lines) > 1 else "ЦЕНА ПО ЗАПРОСУ"
        measurements_raw = ", ".join(lines[2:]) if len(lines) > 2 else "Стандарт"

        item_data = {
            "title": title,
            "price": price,
            "image": image_urls[0],
            "images": image_urls,
            "measurements": [{"label": "Замеры", "value": measurements_raw}]
        }

        save_res = requests.post(
            f"{API_BASE_URL}/api/items",
            json=item_data,
            headers=get_admin_headers(),
            timeout=20,
        )
        if save_res.status_code == 200:
            await bot.send_message(chat_id=chat_id, text=f"✅ Вещь '{title}' ({len(image_urls)} фото) успешно опубликована на сайте INFINEGO!")
        else:
            await bot.send_message(chat_id=chat_id, text="❌ Ошибка добавления в каталог.")
        return

    draft = user_drafts.get(chat_id)
    if draft and draft.get("step") == "title":
        for url in image_urls:
            if url not in draft["images"]:
                draft["images"].append(url)
        await bot.send_message(
            chat_id=chat_id,
            text=f"Фото добавлено! Всего: {len(draft['images'])} шт.\n\nОтправьте ещё фото или напишите название вещи (Шаг 1 из 3):"
        )
        return

    user_drafts[chat_id] = {"step": "title", "image": image_urls[0], "images": list(image_urls)}
    await bot.send_message(
        chat_id=chat_id,
        text=f"Фото сохранено ({len(image_urls)} шт.)!\n\nШаг 1 из 3: Отправьте ещё фото (если нужно) или напишите название вещи:"
    )

async def finalize_media_group(group_key, bot):
    await asyncio.sleep(1.1)
    group = media_groups.pop(group_key, None)
    if not group:
        return
    chat_id = group["chat_id"]
    photos = group["photos"]
    caption = group["caption"]
    await bot.send_message(chat_id=chat_id, text=f"⏳ Загружаю {len(photos)} фото на сервер...")
    urls = []
    for p in photos:
        url = await upload_tg_photo(p)
        if url:
            urls.append(url)
    await process_uploaded_photos(chat_id, bot, urls, caption)

async def handle_photo(update: Update, context: ContextTypes.DEFAULT_TYPE):
    user_id = update.effective_user.id
    if not check_admin(user_id):
        await update.message.reply_text(f"⛔️ Доступ ограничен.\nВаш Telegram ID: {user_id}")
        return

    chat_id = update.effective_chat.id
    photo = update.message.photo[-1]
    caption = update.message.caption or ""

    if update.message.media_group_id:
        group_key = f"{chat_id}:{update.message.media_group_id}"
        if group_key not in media_groups:
            media_groups[group_key] = {
                "chat_id": chat_id,
                "photos": [photo],
                "caption": caption,
                "task": asyncio.create_task(finalize_media_group(group_key, context.bot))
            }
        else:
            media_groups[group_key]["photos"].append(photo)
            if caption and not media_groups[group_key]["caption"]:
                media_groups[group_key]["caption"] = caption
            media_groups[group_key]["task"].cancel()
            media_groups[group_key]["task"] = asyncio.create_task(finalize_media_group(group_key, context.bot))
        return

    await update.message.reply_text("⏳ Загружаю фото на сервер...")
    image_url = await upload_tg_photo(photo)
    await process_uploaded_photos(chat_id, context.bot, [image_url] if image_url else [], caption)

async def handle_text(update: Update, context: ContextTypes.DEFAULT_TYPE):
    user_id = update.effective_user.id
    if not check_admin(user_id):
        await update.message.reply_text(f"⛔️ Доступ ограничен.\nВаш Telegram ID: {user_id}")
        return
    chat_id = update.effective_chat.id
    text = update.message.text.strip()

    if chat_id not in user_drafts:
        await update.message.reply_text("Отправьте фото вещи для добавления в каталог.")
        return

    draft = user_drafts[chat_id]

    if draft["step"] == "title":
        draft["title"] = text
        draft["step"] = "price"
        await update.message.reply_text(f"🏷 Название: {text}\n\nШаг 2 из 3: Укажите цену вещи:")
        return

    if draft["step"] == "price":
        draft["price"] = text
        draft["step"] = "measurements"
        await update.message.reply_text(f"💰 Цена: {text}\n\nШаг 3 из 3: Укажите замеры (или напишите 'пропустить'):")
        return

    if draft["step"] == "measurements":
        images = draft.get("images") or [draft["image"]]
        item_data = {
            "title": draft["title"],
            "price": draft["price"],
            "image": images[0],
            "images": images,
            "measurements": [{"label": "Замеры", "value": text}]
        }
        res = requests.post(
            f"{API_BASE_URL}/api/items",
            json=item_data,
            headers=get_admin_headers(),
            timeout=20,
        )
        del user_drafts[chat_id]

        if res.status_code == 200:
            await update.message.reply_text(f"✅ Вещь '{item_data['title']}' ({len(images)} фото) успешно добавлена на сайт INFINEGO!")
        else:
            await update.message.reply_text("❌ Ошибка сохранения.")

def main():
    if not BOT_TOKEN:
        print("Пожалуйста, укажите TELEGRAM_BOT_TOKEN!")
        return
    app = ApplicationBuilder().token(BOT_TOKEN).build()
    app.add_handler(CommandHandler("start", start))
    app.add_handler(MessageHandler(filters.PHOTO, handle_photo))
    app.add_handler(MessageHandler(filters.TEXT & (~filters.COMMAND), handle_text))
    print("Бот INFINEGO запущен...")
    app.run_polling()

if __name__ == "__main__":
    main()
