# راهنمای Deploy دستی از Cloudflare Dashboard

این راهنما فایل آماده Worker را از GitHub Release دریافت و بدون استفاده از Workflow انتشار روی Cloudflare، مستقیماً از داشبورد Cloudflare منتشر می‌کند.

> [!WARNING]
> **هشدار امنیتی: Endpoint فعلی MCP عمومی و فاقد احراز هویت است. هر کسی که به آن دسترسی داشته باشد می‌تواند از طریق ربات شما send_message را اجرا کند. از توکنی که به گفتگوهای حساس دسترسی دارد استفاده نکن. این نسخه برای استفاده عمومی چندکاربره امن نیست.**

## ۱. دریافت فایل آماده

1. وارد صفحه Releases مخزن GitHub شو.
2. Release مربوط به نسخه موردنظر را باز کن.
3. فایل **worker.js** را از بخش Assets دریافت کن.
4. در صورت تمایل فایل **worker.js.sha256** را نیز بگیر و پیش از Deploy، Checksum را بررسی کن.

این Bundle با Wrangler و از همان Entry Point استفاده‌شده در Deploy معمولی Worker ساخته شده است.

## ۲. ساخت Worker

1. وارد Cloudflare Dashboard شو.
2. بخش **Workers & Pages** را باز کن.
3. یک Worker بساز. برای Worker جدید، قالب Hello World کافی است.
4. یک نام برای آن انتخاب کن؛ مثلاً **telegram-bot-mcp**.
5. وارد Worker شو و گزینه **Edit code** را باز کن.

## ۳. جایگزینی کد

1. فایل دانلودشده **worker.js** را با یک ویرایشگر متن باز کن.
2. تمام محتوای فایل را کپی کن.
3. کد اولیه داخل ویرایشگر Cloudflare را با کل محتوای Bundle جایگزین کن.
4. فرمت Worker باید Module Worker باقی بماند. فایل دارای ساختار ES Module و ورودی **export default** است؛ آن را به فرمت قدیمی addEventListener تبدیل نکن.
5. کد را ذخیره و Deploy کن.

## ۴. تنظیم Compatibility Date

وارد تنظیمات Worker شو و مقدار Compatibility Date را برابر **2026-12-08** قرار بده تا با تنظیمات Wrangler این مخزن یکسان باشد. در حال حاضر پروژه Compatibility Flag اضافه‌ای ندارد.

## ۵. ثبت توکن ربات تلگرام

1. به بخش **Settings → Variables and Secrets** برو.
2. یک Secret جدید بساز؛ نه یک Variable معمولی.
3. نام آن را دقیقاً **TELEGRAM_BOT_TOKEN** قرار بده.
4. توکنی را که از **@BotFather** گرفته‌ای به‌عنوان مقدار وارد کن.
5. Secret را ذخیره کن. اگر داشبورد برای اعمال تنظیمات جدید درخواست Deploy مجدد کرد، آن را انجام بده.

توکن را هرگز داخل worker.js، README، سورس پروژه یا متن Release قرار نده.

## ۶. فعال‌کردن آدرس workers.dev

در تنظیمات Worker مطمئن شو Route مربوط به **workers.dev** فعال است. نام دقیق گزینه‌ها ممکن است در نسخه‌های بعدی داشبورد تغییر کند.

پس از Deploy، آدرس‌ها به این شکل خواهند بود:

- Health: **https://YOUR-WORKER.workers.dev/health**
- MCP: **https://YOUR-WORKER.workers.dev/mcp**

Endpoint سلامت فقط وجود توکن را بررسی می‌کند و معتبر بودن آن را از طریق Telegram API آزمایش نمی‌کند.

## ۷. اتصال کلاینت MCP

آدرس MCP که به **/mcp** ختم می‌شود را در کلاینت وارد کن و حالت بدون احراز هویت را انتخاب کن. پیاده‌سازی فعلی OAuth یا روش دیگری برای احراز هویت کلاینت ندارد.

## هشدار درباره دو روش Deploy

مخزن یک Workflow جداگانه GitHub Actions نیز دارد که در صورت وجود هر سه Secret مربوط به Cloudflare، با هر Push روی شاخه **main**، Worker را Deploy می‌کند. در زمان نوشتن این راهنما، اجرای Deploy از GitHub Actions با موفقیت انجام شده و Secretهای لازم در مخزن وجود دارند.

اگر فقط می‌خواهی از Dashboard استفاده کنی، Secretهای **CLOUDFLARE_API_TOKEN** و **CLOUDFLARE_ACCOUNT_ID** را از مسیر **Settings → Secrets and variables → Actions** در مخزن GitHub حذف کن یا Workflow با نام **Deploy Worker** را غیرفعال کن. در غیر این صورت Push بعدی به main ممکن است کد مدیریت‌شده از داشبورد را با نسخه مخزن جایگزین کند. Secret مربوط به ربات یعنی **TELEGRAM_BOT_TOKEN** باید در خود Cloudflare باقی بماند.

برای Deploy خودکار از روی سورس، به‌جای این روش دستی از راهنمای اصلی README استفاده کن.
