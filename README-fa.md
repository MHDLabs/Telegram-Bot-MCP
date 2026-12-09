# Telegram Bot MCP

یک پل ساده و تک‌مالک میان Telegram Bot API و یک MCP Server روی Cloudflare Workers. احراز هویت OAuth 2.1 انجام می‌شود و مالک هر درخواست اتصال را از طریق چت خصوصی ربات تلگرام تأیید می‌کند.

[English README](README.md)

## قابلیت‌ها

- فقط یک ابزار MCP با نام **send_message**.
- ارسال پیام متنی به چت خصوصی مالک از طریق Telegram Bot API رسمی.
- پشتیبانی از متن ساده و قالب‌بندی HTML تلگرام.
- OAuth 2.1 با Authorization Code و PKCE (S256)، محدودسازی توکن به منبع مشخص، Access Token کوتاه‌عمر و Refresh Token چرخشی.
- شناسایی خودکار کلاینت ChatGPT با Client ID Metadata Documents یا CIMD.
- تأیید هر درخواست اتصال جدید توسط مالک در چت خصوصی تلگرام.
- ساخت خودکار دیتابیس Cloudflare D1 و اجرای Migrationها هنگام دیپلوی.
- دیپلوی خودکار با GitHub Actions از شاخه main.

پنل مدیریت وب، سیستم چندکاربره و قابلیت تولید پیام وجود ندارد.

## Secrets موردنیاز GitHub

در مسیر **Settings → Secrets and variables → Actions → New repository secret** این چهار Secret را بساز:

| نام | توضیح |
| --- | --- |
| CLOUDFLARE_API_TOKEN | توکن API کلادفلر برای دیپلوی Worker و مدیریت D1 |
| CLOUDFLARE_ACCOUNT_ID | شناسه حساب Cloudflare |
| TELEGRAM_BOT_TOKEN | توکن ربات ساخته‌شده با BotFather |
| ADMIN_ID | شناسه عددی اکانت شخصی تلگرام مالک |

همه مقادیر در GitHub به‌صورت Secret ذخیره می‌شوند. هیچ‌کدام را داخل کد یا فایل‌های مخزن قرار نده.

توکن Cloudflare باید این دسترسی‌ها را داشته باشد:

- **Workers Scripts: Edit**
- **D1: Edit**

هر دو دسترسی را فقط به حساب موردنظر محدود کن. دسترسی D1 لازم است تا Workflow در اولین دیپلوی دیتابیس را بسازد و در دیپلوی‌های بعدی همان دیتابیس را پیدا کند.

هیچ Client Secret، MCP Bearer Token یا Webhook Secret دستی لازم نیست. Secret وب‌هوک تلگرام با HMAC-SHA-256 از Bot Token مشتق می‌شود.

## راه‌اندازی اولیه

1. در تلگرام به @BotFather برو، دستور /newbot را اجرا کن و Bot Token را بگیر.
2. شناسه عددی اکانت شخصی تلگرامت را پیدا کن. این مقدار باید شناسه خودت باشد، نه شناسه ربات.
3. در Cloudflare یک API Token با دسترسی Workers Scripts Edit و D1 Edit بساز و Account ID را بردار.
4. چهار Secret بالا را در تنظیمات مخزن GitHub ثبت کن.
5. روی main پوش بده یا از مسیر **Actions → Deploy Worker → Run workflow** اجرای دستی را انجام بده.
6. ربات را در تلگرام باز کن و دکمه Start را بزن یا /start بفرست. ربات تا زمانی که خودت گفتگو را شروع نکنی نمی‌تواند به چت خصوصی‌ات پیام بدهد.
7. دستور /mcp را برای ربات بفرست تا آدرس MCP را دریافت کنی.

GitHub Actions وابستگی‌ها و تست‌ها را اجرا می‌کند، دیتابیس `telegram-bot-mcp-auth` را می‌سازد یا دیتابیس موجود را پیدا می‌کند، Migrationها را اعمال می‌کند، Worker را دیپلوی می‌کند و Webhook و دستورات ربات را تنظیم می‌کند.

شناسه D1 هنگام دیپلوی از API کلادفلر دریافت می‌شود؛ لازم نیست آن را به‌عنوان Secret ثبت کنی یا داخل مخزن قرار بدهی.

اگر یک یا چند Secret ثبت نشده باشد، تست‌ها اجرا می‌شوند اما دیپلوی انجام نمی‌شود.

## اتصال ChatGPT

**محدودیت پلن:** طبق راهنمای فعلی OpenAI، اتصال کامل Custom MCP همراه با ابزارهای نوشتنی برای پلن‌های Business و Enterprise/Edu ارائه شده است؛ حساب‌های شخصی Free در فهرست پلن‌های پشتیبانی‌شده نیستند. چون این سرور ابزار ارسال پیام دارد، با پلن Free نمی‌توانی آن را از داخل ChatGPT متصل و استفاده کنی؛ هرچند خود سرور دیپلوی شده و OAuth آن آماده است. قبل از اتصال، شرایط فعلی پلن و Workspace را بررسی کن.

1. در ChatGPT وارد فرایند افزودن Custom MCP Server یا App شو.
2. آدرسی را که دستور /mcp نمایش می‌دهد وارد کن: `https://<worker-subdomain>.workers.dev/mcp`.
3. روش احراز هویت را روی **OAuth** قرار بده.
4. اتصال را شروع کن. ChatGPT اطلاعات OAuth را خودش از Metadata کشف می‌کند و با Client ID Metadata Document خودش را معرفی می‌کند؛ نیازی به کپی‌کردن Client ID، Client Secret یا Bearer Token نیست.
5. صفحه مجوزدهی از تو می‌خواهد اتصال را در چت خصوصی ربات تأیید کنی. دستور دقیق `/approve CODE` را که ربات فرستاده، برایش بفرست.
6. مرورگر فرایند OAuth را کامل می‌کند و ChatGPT توکن‌های دسترسی و تمدید را دریافت می‌کند.

**نکته:** آدرس MCP را همچنان باید یک‌بار در ChatGPT اضافه کنی. OAuth احراز هویت و مدیریت توکن‌ها را خودکار می‌کند، نه اینکه سرور ناشناخته را بدون دخالت تو به حساب ChatGPT اضافه کند.

## دستورات ربات

| دستور | کاربرد |
| --- | --- |
| /start | شروع گفتگو و نمایش راهنما |
| /help | نمایش دستورات |
| /status | نمایش وضعیت ربات و Webhook |
| /mcp | نمایش آدرس MCP |
| /approve CODE | تأیید درخواست اتصال OAuth |
| /deny CODE | رد درخواست اتصال OAuth |
| /refresh | ثبت دوباره Webhook و دستورات ربات |
| /ping | بررسی پاسخ‌گویی ربات |

فقط پیام‌هایی پردازش می‌شوند که از شناسه ADMIN_ID و در چت خصوصی همان اکانت آمده باشند. پیام سایر افراد و پیام‌های گروه نادیده گرفته می‌شوند. کد تأیید فقط پنج دقیقه اعتبار دارد و یک‌بار قابل استفاده است.

## ابزار MCP

تنها ابزار موجود **send_message** است:

- **text**: متن پیام، حداکثر ۴۰۹۶ code point یونیکد.
- **parse_mode**: اختیاری؛ فقط مقدار HTML پذیرفته می‌شود. برای متن ساده این گزینه را ارسال نکن.

مقصد پیام از سمت سرور و برابر ADMIN_ID است؛ فراخواننده MCP نمی‌تواند مقصد را تغییر دهد. بعد از دریافت پیام در چت ربات، می‌توانی آن را دستی برای مخاطب موردنظر Forward کنی.

این ابزار به Scope با نام `telegram:send` نیاز دارد. Access Token پس از یک ساعت منقضی می‌شود. Refresh Token هنگام استفاده تعویض می‌شود و پس از ۳۰ روز منقضی خواهد شد. توکن‌ها به‌صورت SHA-256 hash در D1 ذخیره می‌شوند.

## Endpointهای OAuth

- **GET /.well-known/oauth-protected-resource**: متادیتای منبع محافظت‌شده مطابق RFC 9728.
- **GET /.well-known/oauth-authorization-server**: متادیتای سرور OAuth مطابق RFC 8414.
- **GET /authorize**: فرایند Authorization Code و PKCE.
- **POST /token**: تعویض کد مجوز یا Refresh Token.
- **POST /revoke**: لغو توکن.
- **GET /oauth/approval-status**: مسیر بررسی وضعیت تأیید مالک در مرورگر.
- **POST /telegram/webhook**: وب‌هوک تلگرام با اعتبارسنجی هدر X-Telegram-Bot-Api-Secret-Token.
- **/mcp**: MCP روی Streamable HTTP بدون‌حالت.

سرور آدرس‌های HTTPS مربوط به Client ID Metadata Document کلاینت ChatGPT را می‌پذیرد و Redirect URI را با اطلاعات منتشرشده در همان سند تطبیق می‌دهد. PKCE با S256، Resource Indicator و Issuer Identification نیز بررسی می‌شوند.

## توسعه محلی

Node.js نسخه ۲۲ یا جدیدتر لازم است:

~~~sh
npm install
cp .dev.vars.example .dev.vars
# فایل .dev.vars را با مقادیر آزمایشی تلگرام تکمیل کن.
npm run dev
~~~

Endpointهای OAuth به یک D1 محلی با Binding به نام `DB` نیاز دارند. برای تست محلی OAuth، با Wrangler یک دیتابیس محلی بساز و Binding را در یک فایل تنظیمات محلی اضافه کن. ساخت D1 محیط Production توسط GitHub Actions انجام می‌شود.

اجرای بررسی‌ها:

~~~sh
npm run check
~~~

فایل .dev.vars و تنظیمات موقت تولیدشده برای دیپلوی را هرگز commit نکن.

## رفتار دیپلوی

هر push به main و هر اجرای دستی Workflow، ابتدا بررسی‌های پروژه را اجرا می‌کند. اگر هر چهار Secret موجود باشند، D1 ساخته یا بازیابی می‌شود، Migrationها اجرا می‌شوند، Worker دیپلوی و Webhook تلگرام تنظیم می‌شود؛ در غیر این صورت دیپلوی رد می‌شود و راهنمای تنظیم Secrets در خلاصه Workflow قرار می‌گیرد.
