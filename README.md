# Scene Clock for SillyTavern

**Version 0.4.1**

**English · [Русский](#русский)**

Scene Clock gives the model the current scene time and the time elapsed between turns. For Gemini, it asks the model to use that information silently when updating objects, the environment, and the character’s state.

No extra requests to the model are made.

## Features
- **Scene time:** the `<world_state>` block includes the current scene timestamp and elapsed time down to seconds.
- **Reply cleanup:** the extension removes recognizable copies of the time block from replies. A button removes old traces from the current chat.
- **Real time** from your computer, or **your own time** that keeps ticking. Quick buttons: **Now**, **+15 min**, **+1 hour**, **+1 day**.
- **Clock over the chat**, opened with the clock button next to the message box.
- **Location** field with your 5 most recent locations. Time and location are stored per chat.
- The block is added through SillyTavern's extension prompt and its text cannot be edited. The language setting changes the interface only.
- Optional macros: `{{clock_time}}`, `{{clock_date}}`, `{{clock_weekday}}`, `{{clock_location}}`.

## Install
In SillyTavern: **Extensions → Install extension** → paste the URL of this repository.

## Notes
- The extension skips quiet (background) generations.
- Advanced settings (collapsed): system role, insert depth (2 by default, or 3), time zone, and a preview of what the bot receives.

## Adding a language
1. Copy `locales/ru.json` to `locales/<name>.json` and translate the values (keys are the English strings).
2. Add the language to `locales/_manifest.json` with its file name and date locale (e.g. `de-DE`).

---

## Русский

**Версия 0.4.1**

Scene Clock передаёт модели текущее время сцены и длительность паузы между ходами. Для Gemini блок содержит указание учитывать это время при изменении предметов, окружения и состояния персонажа без упоминания паузы в репликах или описании.

Дополнительных запросов к модели нет.

### Возможности
- **Время сцены** передаётся в блоке `<world_state>` вместе с длительностью паузы с точностью до секунды.
- **Очистка ответов:** расширение удаляет узнаваемые копии служебного блока из ответов. Старые следы в текущем чате убирает отдельная кнопка.
- **Реальное время** с компьютера или **своё время**, которое идёт само. Быстрые кнопки: **Сейчас**, **+15 мин**, **+1 час**, **+1 день**.
- **Часы поверх чата**: открываются кнопкой с часами рядом с полем ввода.
- Поле **«Локация»** и список из 5 последних локаций. Время и локация хранятся отдельно для каждого чата.
- Блок добавляется через extension prompt SillyTavern, его текст не редактируется. Настройка языка меняет только интерфейс.
- Необязательные макросы: `{{clock_time}}`, `{{clock_date}}`, `{{clock_weekday}}`, `{{clock_location}}`.

### Установка
В SillyTavern: **Extensions → Install extension** → вставьте ссылку на этот репозиторий.

### Заметки
- Тихие (фоновые) генерации расширение пропускает.
- «Дополнительно» (свёрнуто): системная роль, глубина вставки (2 по умолчанию или 3), часовой пояс и предпросмотр того, что получает бот.
