# Scene Clock for SillyTavern

**English · [Русский](#русский)**

Makes the character live by the clock: it knows the real time, sees when each recent message was written, and checks events against that time before replying. Nobody finishes breakfast in two minutes, and nobody is still at breakfast in the evening.

No extra requests to the model are made.

## Features
- **Three levels, chosen with buttons:** only knows the time / takes it into account / checks before replying (default).
- **Time check:** each reply starts with a short `<time_check>` line in which the model works out what is still going on and what is over. It is removed from the message, so it never stays in the chat or returns to the prompt.
- **Clean replies:** if the model copies any part of the block into a reply, that part is removed from the message text. A button removes old traces from the current chat.
- **Message times:** the bot sees the pause before your latest message and the times of recent messages, with short quotes. Messages older than the extension are dated from SillyTavern's own record.
- **Real time** from your computer, or **your own time** that keeps ticking. Quick buttons: **Now**, **+15 min**, **+1 hour**, **+1 day**.
- **Clock over the chat**, opened with the clock button next to the message box. It also shows the latest time check.
- **Location** field with your 5 most recent locations. Time and location are stored per chat.
- The block is added through SillyTavern's extension prompt and its text cannot be edited. The language setting changes the interface only.
- Optional macros: `{{clock_time}}`, `{{clock_date}}`, `{{clock_weekday}}`, `{{clock_location}}`.

## Install
In SillyTavern: **Extensions → Install extension** → paste the URL of this repository.

## Notes
- The extension skips quiet (background) generations.
- Advanced settings (collapsed): role, insert depth, time zone, and a preview of what the bot receives.

## Adding a language
1. Copy `locales/ru.json` to `locales/<name>.json` and translate the values (keys are the English strings).
2. Add the language to `locales/_manifest.json` with its file name and date locale (e.g. `de-DE`).

---

## Русский

Заставляет персонажа жить по часам: он знает настоящее время, видит, когда написаны последние сообщения, и сверяет с этим временем события перед ответом. За две минуты никто не позавтракает, а вечером завтрак уже не идёт.

Дополнительных запросов к модели нет.

### Возможности
- **Три уровня, выбираются кнопками:** просто знает время / учитывает / сверяет перед ответом (по умолчанию).
- **Проверка времени:** каждый ответ начинается с короткой строки `<time_check>`, где модель прикидывает, что ещё идёт, а что закончилось. Она удаляется из сообщения, поэтому не остаётся в чате и не возвращается в промпт.
- **Чистые ответы:** если модель скопирует в ответ часть блока, эта часть удаляется из текста сообщения. Старые следы в текущем чате убирает отдельная кнопка.
- **Время сообщений:** бот видит паузу перед твоим последним сообщением и время последних сообщений с короткими цитатами. Для сообщений старше расширения дата берётся из записи самой SillyTavern.
- **Реальное время** с компьютера или **своё время**, которое идёт само. Быстрые кнопки: **Сейчас**, **+15 мин**, **+1 час**, **+1 день**.
- **Часы поверх чата**: открываются кнопкой с часами рядом с полем ввода и показывают последнюю проверку времени.
- Поле **«Локация»** и список из 5 последних локаций. Время и локация хранятся отдельно для каждого чата.
- Блок добавляется через extension prompt SillyTavern, его текст не редактируется. Настройка языка меняет только интерфейс.
- Необязательные макросы: `{{clock_time}}`, `{{clock_date}}`, `{{clock_weekday}}`, `{{clock_location}}`.

### Установка
В SillyTavern: **Extensions → Install extension** → вставьте ссылку на этот репозиторий.

### Заметки
- Тихие (фоновые) генерации расширение пропускает.
- «Дополнительно» (свёрнуто): роль, глубина вставки, часовой пояс и предпросмотр того, что получает бот.
