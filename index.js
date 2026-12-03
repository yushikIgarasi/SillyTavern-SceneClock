// Scene Clock — SillyTavern extension
// Gives the character the current date and time and the timing of recent messages,
// and makes it check events against that clock before replying. The block goes in through
// SillyTavern's own extension prompt. Anything of it the model writes into a reply is
// removed from the message. No extra requests to the model.

const MODULE = 'scene_clock';     // key in extensionSettings
const META_KEY = 'scene_clock';   // key in chat metadata (per-chat state)
const STAMP_KEY = 'scene_clock';  // key in message.extra (time and time check of a message)
const PROMPT_KEY = 'scene_clock'; // key of the main extension prompt
const HEAD_KEY = 'scene_clock_head'; // key of the reminder at the start of the prompt
const MAX_RECENT = 5;             // how many recent locations to remember
const EXCERPT_LENGTH = 90;        // characters of each message quoted in the timeline
const MINUTE = 60_000;
const HOUR = 3_600_000;

// The block for the bot is always in English. The language setting of SillyTavern
// changes the interface only.
const PROMPT_LOCALE = 'en-US';

// SillyTavern's extension_prompt_types and extension_prompt_roles.
const IN_PROMPT = 0;
const IN_CHAT = 1;
const ROLES = { system: 0, user: 1, assistant: 2 };

const DEFAULTS = Object.freeze({
    enabled: true,
    logic: 'check',      // off | normal | check: how firmly the bot must reason about time
    history: 6,          // how many recent messages are listed with their times
    showDate: true,      // weekday and date
    showPartOfDay: true, // morning / afternoon / evening / night
    showPause: true,     // how much story time passed since the previous message
    quotes: true,        // short quotes in the message list
    showHud: false,      // floating clock over the chat
    role: 'system',      // system | user | assistant
    depth: 0,            // 0 = after the last message, 1 = before it, ...
    timezone: '',        // '' = this computer's time zone (used in real-time mode only)
    recentLocations: [],
});

const LOGIC_RULES = [
    'Treat this clock as the true time of the story. The timestamps show when each message was really written.',
    'Judge events by the clock. Compare how long an activity takes with how much time has actually passed:',
    '- Too little time for it to be over: it is still going on. Someone cannot finish breakfast in two minutes, so do not ask how it was or treat it as done.',
    '- Much more time than it takes: it is long over and the day has moved on. Breakfast mentioned at 09:00 is not current at 19:00.',
    'Match behaviour to the time of day and to how much time has passed since the previous message, but only through the world: light, tiredness, hunger, food gone cold, what changed in the meantime. If the user says what they are doing now, believe it instead of questioning it.',
    'If little time has passed, the user has not had time to finish what they are doing (a trip, an errand, a meal). Do not ask how it went, and do not repeat a question about it, until enough time has really passed.',
    'Never contradict the clock, even if earlier messages in this chat ignored it.',
];
const QUIET_RULE = 'RULE about time_passed_since_previous_message and message times: use them silently, only to decide what changed in the world (light, tiredness, hunger, cold food, what is finished). NEVER write about the gap itself: no remarks on how long the user took, on delay, pause, silence, waiting, absence or being away, in any words and in any tone, even as a joke, a sarcastic jab or a complaint, even if the character is impatient or teasing. Talk about it only if the user speaks of it first. You may say the time of day when it comes up naturally.';
const PRIVATE_RULE = 'This block is private. Let it shape the reply, but never copy any of it into the reply.';
const CHECK_RULE = 'Begin your reply with one line: <time_check>time now; what is still going on; what is already over</time_check>. It is removed automatically and the reader never sees it. Then write the reply, which must fit that check. Never mention the check or any delay in the user\'s replies.';
const HEAD_REMINDER = 'Every reply in this chat begins with a short <time_check>…</time_check> line, described in the scene_clock block near the end of this prompt.';

const ctx = () => SillyTavern.getContext();

// ───────────────────────── i18n ─────────────────────────
// locales/_manifest.json maps a language name to its file and date locale.
// A translation file maps English UI strings to translated ones.
// Missing translation -> the English string is shown.

let manifest = {};
let table = {};
let activeLocale = 'en-US';

async function fetchJson(relativePath) {
    try {
        const response = await fetch(new URL(relativePath, import.meta.url));
        return response.ok ? await response.json() : null;
    } catch {
        return null;
    }
}

const t = (key) => table[key] ?? key;

function resolveLanguage() {
    let guess = '';
    try { guess = String(ctx().getCurrentLocale?.() || ''); } catch { /* ignore */ }
    guess = (guess || globalThis.document?.documentElement?.lang || globalThis.navigator?.language || 'en').toLowerCase();
    for (const [name, info] of Object.entries(manifest)) {
        if (info.locale && guess.startsWith(info.locale.slice(0, 2).toLowerCase())) return name;
    }
    return 'English';
}

async function initI18n() {
    manifest = (await fetchJson('locales/_manifest.json')) || { English: { file: null, locale: 'en-US' } };
    const info = manifest[resolveLanguage()] || {};
    activeLocale = info.locale || 'en-US';
    table = info.file ? ((await fetchJson('locales/' + info.file)) || {}) : {};
}

// ───────────────────────── settings & per-chat state ─────────────────────────

function getSettings() {
    const store = ctx().extensionSettings;
    if (!store[MODULE]) store[MODULE] = {};
    const settings = store[MODULE];
    // Older versions had an editable template and a language for the block.
    if ('template' in settings || 'language' in settings) {
        delete settings.template;
        delete settings.language;
        settings.depth = DEFAULTS.depth;
    }
    for (const [key, value] of Object.entries(DEFAULTS)) {
        if (!(key in settings)) settings[key] = Array.isArray(value) ? [...value] : value;
    }
    return settings;
}

const saveSettings = () => ctx().saveSettingsDebounced();

// Per-chat state:
//   useReal  - true: bot gets the computer's time; false: bot gets "your time"
//   base     - "your time" (ms, wall-clock-as-UTC) at the moment `start`; frozen while useReal
//   start    - Date.now() when `base` was set / resumed
//   location - free text
let detachedState = null; // used when no chat is open yet (not saved)

function newState() {
    return { useReal: true, base: realNow(), start: Date.now(), location: '' };
}

function getChatState() {
    const metadata = ctx().chatMetadata;
    let state;
    if (metadata) {
        state = metadata[META_KEY];
        if (!state || typeof state !== 'object') {
            state = metadata[META_KEY] = newState();
            saveChat();
        }
    } else {
        state = detachedState ??= newState();
    }
    if (!Number.isFinite(state.base) || !Number.isFinite(state.start)) Object.assign(state, newState());
    return state;
}

function saveChat() {
    try {
        const c = ctx();
        (c.saveMetadataDebounced || c.saveMetadata)?.call(c);
    } catch (e) {
        console.warn('[Scene Clock] could not save chat metadata', e);
    }
}

// ───────────────────────── time ─────────────────────────
// "Wall-clock" time is stored as a UTC timestamp (so it has no time zone and no DST jumps).
// Date and time are one value: midnight rolls the date over by itself.

const formatterCache = new Map();

function realNow() {
    let timeZone = getSettings().timezone || undefined;
    const key = timeZone || '';
    let formatter = formatterCache.get(key);
    if (!formatter) {
        const options = { hourCycle: 'h23', year: 'numeric', month: '2-digit', day: '2-digit', hour: '2-digit', minute: '2-digit', second: '2-digit' };
        try {
            formatter = new Intl.DateTimeFormat('en-CA', { ...options, timeZone });
        } catch {
            formatter = new Intl.DateTimeFormat('en-CA', options); // invalid zone -> computer's zone
        }
        formatterCache.set(key, formatter);
    }
    const p = {};
    for (const part of formatter.formatToParts(new Date())) p[part.type] = part.value;
    return Date.UTC(+p.year, +p.month - 1, +p.day, +p.hour, +p.minute, +p.second);
}

const manualValue = (state) => (state.useReal ? state.base : state.base + (Date.now() - state.start));
const worldNow = (state) => (state.useReal ? realNow() : manualValue(state));

function describe(ms, locale = PROMPT_LOCALE) {
    const date = new Date(ms);
    return {
        weekday: new Intl.DateTimeFormat(locale, { weekday: 'long', timeZone: 'UTC' }).format(date),
        date: new Intl.DateTimeFormat(locale, { day: 'numeric', month: 'long', year: 'numeric', timeZone: 'UTC' }).format(date),
        time: date.toISOString().slice(11, 16),
    };
}

function partOfDay(ms) {
    const hour = new Date(ms).getUTCHours();
    if (hour < 5) return 'night';
    if (hour < 12) return 'morning';
    if (hour < 17) return 'afternoon';
    if (hour < 23) return 'evening';
    return 'night';
}

// ── message timestamps ──
// Every message gets the clock's time when it is sent (yours) or received (the bot's).
// It is stored in message.extra, never in the message text.

function stampMessage(messageId) {
    try {
        if (!getSettings().enabled) return;
        const message = ctx().chat?.[messageId];
        if (!message || message.is_system) return;
        message.extra = message.extra || {};
        message.extra[STAMP_KEY] = { ...message.extra[STAMP_KEY], t: worldNow(getChatState()) };
    } catch (e) {
        console.warn('[Scene Clock] could not stamp the message', e);
    }
}

const isBotMessage = (message) => !message.is_user && !message.is_system;

// Messages written before the extension was installed still have SillyTavern's send_date.
// It is a real date, so it only makes sense while the clock shows real time.
function sendDateOf(message) {
    if (!getChatState().useReal) return null;
    const raw = message?.send_date;
    if (!raw) return null;
    const parsed = new Date(typeof raw === 'number' ? raw : String(raw).replace(/(\d)(am|pm)$/i, '$1 $2'));
    if (!Number.isFinite(parsed.getTime())) return null;
    return Date.UTC(parsed.getFullYear(), parsed.getMonth(), parsed.getDate(), parsed.getHours(), parsed.getMinutes(), parsed.getSeconds());
}

const stampOf = (message) => {
    const value = message?.extra?.[STAMP_KEY]?.t;
    return Number.isFinite(value) ? value : sendDateOf(message);
};

// Which messages count for this generation, oldest first, with their times.
function collectMessages(type) {
    const chat = ctx().chat || [];
    let end = chat.length;
    // When regenerating / swiping, the bot's last reply is being replaced, so it doesn't count.
    if ((type === 'regenerate' || type === 'swipe') && end > 0 && isBotMessage(chat[end - 1])) end--;
    return chat.slice(0, end)
        .filter((message) => !message.is_system)
        .map((message) => ({ message, stamp: stampOf(message) }))
        .filter((entry) => entry.stamp !== null);
}

function shortStamp(ms, nowMs) {
    const date = new Date(ms);
    const options = { day: 'numeric', month: 'short', timeZone: 'UTC' };
    if (date.getUTCFullYear() !== new Date(nowMs).getUTCFullYear()) options.year = 'numeric';
    return `${new Intl.DateTimeFormat(PROMPT_LOCALE, options).format(date)}, ${date.toISOString().slice(11, 16)}`;
}

// Used both in the block for the bot and in the panel, so the unit words are passed in.
function formatElapsed(ms, words) {
    if (ms < 0) return ''; // time was moved backwards: say nothing
    const total = Math.floor(ms / MINUTE);
    if (total < 1) return words.none;
    const days = Math.floor(total / 1440);
    const hours = Math.floor((total % 1440) / 60);
    const minutes = total % 60;
    const parts = [];
    if (days) parts.push(words.d.replace('{n}', days));
    if (hours) parts.push(words.h.replace('{n}', hours));
    if (minutes) parts.push(words.m.replace('{n}', minutes));
    return parts.join(' ');
}

const PROMPT_UNITS = { none: 'less than a minute', d: '{n} d', h: '{n} h', m: '{n} min' };
const panelUnits = () => ({ none: t('less than a minute'), d: t('{n} d'), h: t('{n} h'), m: t('{n} min') });

// A quote must not break out of the block or be read as a macro.
function excerpt(text) {
    const clean = String(text || '').replace(/\{\{|\}\}|[<>]/g, '').replace(/\s+/g, ' ').trim();
    return clean.length > EXCERPT_LENGTH ? `${clean.slice(0, EXCERPT_LENGTH).trimEnd()}…` : clean;
}

// The pause the character has to react to: from the last message before the user's
// newest run of messages to the first message of that run.
function lastPause(entries) {
    let i = entries.length - 1;
    if (i < 0 || !entries[i].message.is_user) return null;
    while (i > 0 && entries[i - 1].message.is_user) i--;
    return i > 0 ? entries[i].stamp - entries[i - 1].stamp : null;
}

// A continued reply already has its check, and an impersonated message is the user's own text.
const asksForCheck = (type) => getSettings().logic === 'check' && type !== 'continue' && type !== 'impersonate';

function buildPromptText(type = 'normal') {
    try {
        const settings = getSettings();
        const state = getChatState();
        const nowMs = worldNow(state);
        const { weekday, date, time } = describe(nowMs);
        const entries = collectMessages(type);
        const lines = ['<scene_clock>'];

        lines.push(`now: ${settings.showDate ? `${weekday}, ${date}, ` : ''}${time}`);
        if (settings.showPartOfDay) lines.push(`part_of_day: ${partOfDay(nowMs)}`);
        const location = (state.location || '').trim();
        if (location) lines.push(`location: ${location}`);

        const pause = lastPause(entries);
        if (settings.showPause && pause !== null && pause >= 0) lines.push(`time_passed_since_previous_message: ${formatElapsed(pause, PROMPT_UNITS)} (silent background info: it changes the world, it is never a topic)`);

        const recent = settings.history > 0 ? entries.slice(-settings.history) : [];
        if (recent.length) {
            lines.push('recent_messages:');
            for (const { message, stamp } of recent) {
                const who = message.is_user ? 'user' : 'character';
                const quote = settings.quotes ? excerpt(message.mes) : '';
                lines.push(`- ${shortStamp(stamp, nowMs)} ${who}${quote ? `: "${quote}"` : ''}`);
            }
        }

        lines.push('');
        if (settings.logic !== 'off') lines.push(...LOGIC_RULES);
        lines.push(QUIET_RULE);
        lines.push(PRIVATE_RULE);
        if (asksForCheck(type)) lines.push(CHECK_RULE);
        lines.push('</scene_clock>');
        return lines.join('\n');
    } catch (e) {
        console.warn('[Scene Clock] could not build the block', e);
        return '';
    }
}

// ───────────────────────── prompt injection ─────────────────────────
// Same mechanism as tracker extensions: the block is registered as an extension prompt
// and SillyTavern places it in the chat by itself when it assembles the prompt.

let scriptModule = null;

async function loadSetExtensionPrompt() {
    if (ctx().setExtensionPrompt) return;
    try {
        scriptModule = await import('../../../../script.js');
    } catch (e) {
        console.error('[Scene Clock] setExtensionPrompt is not available', e);
    }
}

function setPrompts(text, head) {
    const settings = getSettings();
    const setExtensionPrompt = ctx().setExtensionPrompt || scriptModule?.setExtensionPrompt;
    const role = ROLES[settings.role] ?? ROLES.system;
    setExtensionPrompt?.(PROMPT_KEY, text, IN_CHAT, settings.depth, false, role);
    setExtensionPrompt?.(HEAD_KEY, head, IN_PROMPT, 0, false, role);
}

let generationType = 'normal';

function updatePrompt() {
    try {
        if (!getSettings().enabled || generationType === 'quiet') {
            setPrompts('', '');
            return;
        }
        setPrompts(buildPromptText(generationType), asksForCheck(generationType) ? HEAD_REMINDER : '');
    } catch (e) {
        console.error('[Scene Clock] could not update the prompt', e);
    }
}

function onGenerationAfterCommands(type, _options, dryRun) {
    if (!dryRun) generationType = type || 'normal';
    updatePrompt();
}

// The user's message enters the chat after GENERATION_AFTER_COMMANDS, so the block
// is rebuilt here to include it.
function onMessageSent(messageId) {
    stampMessage(messageId);
    updatePrompt();
    refreshUI();
}

// ───────────────────────── keeping replies clean ─────────────────────────
// The finished reply must not contain the time check or any part of the block.
// The text itself is changed, so nothing returns to the prompt with the chat history.

const CHECK_PATTERN = /<time_check>([\s\S]*?)<\/time_check>/gi;
const UNCLOSED_CHECK_PATTERN = /<time_check>[^\n]*\n*/gi;
const BLOCK_PATTERN = /<scene_clock>[\s\S]*?(<\/scene_clock>|$)/gi;
const STRAY_TAG_PATTERN = /<\/?(scene_clock|time_check)>/gi;

// Lines of the block (this version and older ones) that were copied without its tags.
const STRAY_LINE_PATTERNS = [
    /^now: .*\d{2}:\d{2}\s*$/,
    /^part_of_day: (night|morning|afternoon|evening)\s*$/,
    /^pause_before_latest_user_message: .*$/,
    /^time_passed_since_previous_message: .*$/,
    /^recent_messages:\s*$/,
    /^- [A-Z][a-z]{2} \d{1,2},(?: \d{4},)? \d{2}:\d{2} (user|character)(: ".*")?\s*$/,
    /^date: .*\d{4}\s*$/,
    /^time: \d{2}:\d{2}\s*$/,
    /^user_messages_since_your_last_reply: .*$/,
    /^your_previous_reply_at: .*$/,
    /^time_since_last_user_message: .*$/,
    /^This is reference data about the current moment in the story\..*$/,
    /^Это справочные данные о текущем моменте в истории\..*$/,
    /^This block is private\..*$/,
];

function cleanText(text) {
    let check = '';
    let clean = String(text ?? '').replace(CHECK_PATTERN, (_match, inner) => {
        check = inner.trim();
        return '';
    });
    clean = clean.replace(UNCLOSED_CHECK_PATTERN, '').replace(BLOCK_PATTERN, '').replace(STRAY_TAG_PATTERN, '');
    let previousRemoved = false;
    const lines = clean.split('\n').filter((line) => {
        // "location: ..." can be ordinary text, so it goes only right after another block line.
        const remove = STRAY_LINE_PATTERNS.some((pattern) => pattern.test(line)) || (previousRemoved && /^location: .*$/.test(line));
        previousRemoved = remove;
        return !remove;
    });
    return { clean: lines.join('\n').replace(/\n{3,}/g, '\n\n').trim(), check };
}

// Returns true if the message was changed.
function cleanMessage(message, keepCheck = false) {
    if (!message || message.is_user || message.is_system || typeof message.mes !== 'string') return false;
    const { clean, check } = cleanText(message.mes);
    const changed = clean !== message.mes.trim();
    if (changed) message.mes = clean;
    if (keepCheck && check) {
        message.extra = message.extra || {};
        message.extra[STAMP_KEY] = { ...message.extra[STAMP_KEY], check };
    }
    if (Array.isArray(message.swipes)) {
        message.swipes = message.swipes.map((swipe) => cleanText(swipe).clean);
    }
    return changed;
}

function redrawMessage(messageId) {
    try {
        const c = ctx();
        if (globalThis.document?.querySelector(`#chat .mes[mesid="${messageId}"]`)) {
            c.updateMessageBlock?.(messageId, c.chat[messageId]);
        }
    } catch (e) {
        console.warn('[Scene Clock] could not redraw the message', e);
    }
}

function cleanAndRedraw(messageId) {
    try {
        const message = ctx().chat?.[Number(messageId)];
        const changed = cleanMessage(message, true);
        if (changed) redrawMessage(Number(messageId));
        return changed;
    } catch (e) {
        console.warn('[Scene Clock] could not clean the message', e);
        return false;
    }
}

function onMessageReceived(messageId) {
    cleanAndRedraw(messageId);
    stampMessage(messageId);
    refreshUI();
}

function onCharacterMessageRendered(messageId) {
    if (cleanAndRedraw(messageId)) ctx().saveChat?.();
    refreshUI();
}

// Last line of defence: whatever path the reply took, it is clean when generation ends.
function onGenerationEnded() {
    const chat = ctx().chat || [];
    for (let i = chat.length - 1; i >= 0; i--) {
        if (chat[i].is_user) break;
        if (isBotMessage(chat[i])) {
            if (cleanAndRedraw(i)) ctx().saveChat?.();
            break;
        }
    }
    refreshUI();
}

// Old messages that already contain the block would teach the model to repeat it.
function cleanWholeChat() {
    const chat = ctx().chat || [];
    let count = 0;
    chat.forEach((message, i) => {
        if (cleanMessage(message)) {
            count++;
            redrawMessage(i);
        }
    });
    if (count) ctx().saveChat?.();
    globalThis.toastr?.info(t('Messages cleaned: {n}').replace('{n}', count), t('Scene Clock'));
}

// ───────────────────────── macros ─────────────────────────
// Optional: {{clock_time}} {{clock_date}} {{clock_weekday}} {{clock_location}}
// can be used by hand in a character card or a prompt.

function registerMacros() {
    const c = ctx();
    const current = () => describe(worldNow(getChatState()));
    const definitions = {
        clock_time: ['Current time (HH:MM) from Scene Clock', () => current().time],
        clock_date: ['Current date from Scene Clock', () => current().date],
        clock_weekday: ['Current day of the week from Scene Clock', () => current().weekday],
        clock_location: ['Current location from Scene Clock', () => (getChatState().location || '').trim()],
    };

    for (const [name, [description, compute]] of Object.entries(definitions)) {
        const handler = () => {
            try { return getSettings().enabled ? compute() : ''; } catch { return ''; }
        };
        try {
            if (c.macros?.register) {
                c.macros.register(name, { category: c.macros.category?.STATE || 'state', description, handler });
            } else if (c.registerMacro) {
                c.registerMacro(name, handler, description); // older SillyTavern
            }
        } catch (e) {
            console.warn('[Scene Clock] could not register macro', name, e);
        }
    }
}

// ───────────────────────── settings panel ─────────────────────────

function segmented(setting, options) {
    const buttons = options.map(([value, label]) => `<div class="menu_button" data-seg="${setting}" data-value="${value}">${t(label)}</div>`);
    return `<div class="sc-seg">${buttons.join('')}</div>`;
}

function toggle(setting, label) {
    return `<label class="checkbox_label"><input type="checkbox" data-toggle="${setting}"><span>${t(label)}</span></label>`;
}

function bodyHtml() {
    return `
    <label class="checkbox_label"><input type="checkbox" id="sc_enabled"><span>${t('Enable extension')}</span></label>

    <div class="sc-clock">
        <div class="sc-clock-time" data-clock="time"></div>
        <div class="sc-clock-date" data-clock="date"></div>
        <div class="sc-clock-pause" data-clock="pause"></div>
    </div>

    <div class="sc-block">
        <div class="sc-title">${t('How the character treats time')}</div>
        ${segmented('logic', [['off', 'Only knows it'], ['normal', 'Takes it into account'], ['check', 'Checks before replying']])}
        <small class="sc-hint" id="sc_logic_hint"></small>
    </div>

    <div class="sc-block">
        <div class="sc-title">${t('Recent messages with their times')}</div>
        ${segmented('history', [[0, 'None'], [3, '3'], [6, '6'], [12, '12']])}
    </div>

    <div class="sc-block">
        <div class="sc-title">${t('Also tell the character')}</div>
        ${toggle('showDate', 'Date and day of the week')}
        ${toggle('showPartOfDay', 'Part of the day')}
        ${toggle('showPause', 'Time since the previous message')}
        ${toggle('quotes', 'Short quotes from the messages')}
    </div>

    <div class="sc-block">
        <label class="sc-field">${t('Location')}
            <input type="text" id="sc_loc" class="text_pole" list="sc_loc_list" placeholder="${t('e.g. Café, Saint Petersburg')}">
            <datalist id="sc_loc_list"></datalist>
        </label>
    </div>

    <div class="sc-block">
        <label class="checkbox_label"><input type="checkbox" id="sc_real"><span>${t('Use real time')}</span></label>
        <small class="sc-hint">${t('Uses your computer clock. Turn off to set your own time, which keeps ticking from the point you set.')}</small>
        <div id="sc_manual">
            <div class="sc-row">
                <label class="sc-field">${t('Date')}<input type="date" id="sc_date" class="text_pole"></label>
                <label class="sc-field">${t('Time')}<input type="time" id="sc_time" class="text_pole"></label>
            </div>
            <div class="sc-row">
                <div class="menu_button" id="sc_now">${t('Now')}</div>
                <div class="menu_button" data-delta="${15 * MINUTE}">${t('+15 min')}</div>
                <div class="menu_button" data-delta="${HOUR}">${t('+1 hour')}</div>
                <div class="menu_button" data-delta="${24 * HOUR}">${t('+1 day')}</div>
            </div>
        </div>
    </div>

    <div class="sc-block">
        ${toggle('showHud', 'Show the clock over the chat')}
        <div class="menu_button" id="sc_clean">${t('Remove traces of the block from this chat')}</div>
    </div>

    <details class="sc-advanced">
        <summary>${t('Advanced')}</summary>
        <label class="sc-field">${t('Message role')}
            <select id="sc_role" class="text_pole">
                <option value="system">${t('System')}</option>
                <option value="user">${t('User')}</option>
                <option value="assistant">${t('Assistant')}</option>
            </select>
        </label>
        <label class="sc-field">${t('Insert depth (0 = after the last message, 1 = before it)')}<input type="number" id="sc_depth" class="text_pole" min="0" max="50" step="1"></label>
        <label class="sc-field">${t('Time zone for real time (empty = this computer)')}<input type="text" id="sc_tz" class="text_pole" placeholder="Europe/Moscow"></label>
        <div class="sc-title">${t('What the bot receives (not shown in chat):')}</div>
        <pre id="sc_preview" class="sc-preview"></pre>
    </details>`;
}

function renderPanel() {
    const host = $('#extensions_settings2').length ? $('#extensions_settings2') : $('#extensions_settings');
    if (!host.length) return;
    $('#scene_clock_settings').remove();
    host.append(`
    <div id="scene_clock_settings" class="scene-clock">
        <div class="inline-drawer">
            <div class="inline-drawer-toggle inline-drawer-header">
                <b id="sc_title"></b>
                <div class="inline-drawer-icon fa-solid fa-circle-chevron-down down"></div>
            </div>
            <div class="inline-drawer-content" id="sc_body"></div>
        </div>
    </div>`);
    renderBody();
}

function renderBody() {
    if (!$('#sc_body').length) return;
    const settings = getSettings();
    $('#sc_title').text(t('Scene Clock'));
    $('#sc_body').html(bodyHtml());

    $('#sc_role').val(settings.role);
    $('#sc_depth').val(settings.depth);
    $('#sc_tz').val(settings.timezone);
    fillRecentLocations();
    bindEvents();
    refreshUI(true);
}

// ── clock over the chat ──

function renderHud() {
    $('#sc_hud, #sc_trigger').remove();
    $('body').append(`
    <div id="sc_hud" class="scene-clock sc-hud">
        <div class="sc-clock-time" data-clock="time"></div>
        <div class="sc-clock-date" data-clock="date"></div>
        <div class="sc-clock-pause" data-clock="pause"></div>
        <div class="sc-hud-check" id="sc_hud_check"></div>
    </div>`);
    const trigger = `<div id="sc_trigger" class="fa-solid fa-clock interactable" title="${t('Scene Clock')}"></div>`;
    if ($('#leftSendForm').length) $('#leftSendForm').append(trigger);
    else $('#send_form').prepend(trigger);
    $('#sc_trigger').on('click', () => {
        const settings = getSettings();
        settings.showHud = !settings.showHud;
        saveSettings();
        refreshUI();
    });
}

function fillRecentLocations() {
    const list = $('#sc_loc_list').empty();
    for (const place of getSettings().recentLocations) list.append($('<option>').val(place));
}

function rememberLocation(place) {
    if (!place) return;
    const settings = getSettings();
    settings.recentLocations = [place, ...settings.recentLocations.filter((x) => x !== place)].slice(0, MAX_RECENT);
    saveSettings();
    fillRecentLocations();
}

function setUseReal(on) {
    const state = getChatState();
    if (on === state.useReal) return;
    if (on) {
        state.base = manualValue(state); // freeze "your time" where it is
        state.useReal = true;
    } else {
        state.useReal = false;           // resume from the frozen value
        state.start = Date.now();
    }
    saveChat();
    refreshUI(true);
}

function setManual(ms) {
    const state = getChatState();
    state.base = ms;
    state.start = Date.now();
    saveChat();
    refreshUI(true);
}

function applyManualFields() {
    const state = getChatState();
    if (state.useReal) return;
    const date = $('#sc_date').val();
    let time = $('#sc_time').val();
    if (!date || !time) return;
    if (time.length === 5) time += ':00';
    const ms = Date.parse(`${date}T${time}Z`);
    if (Number.isFinite(ms)) setManual(ms);
}

function bindEvents() {
    $('#sc_enabled').on('change', (e) => { getSettings().enabled = e.target.checked; saveSettings(); updatePrompt(); refreshUI(); });
    $('#sc_real').on('change', (e) => setUseReal(e.target.checked));
    $('#sc_date, #sc_time').on('change', applyManualFields);

    $('#sc_body [data-seg]').on('click', function () {
        const setting = this.dataset.seg;
        getSettings()[setting] = typeof DEFAULTS[setting] === 'number' ? Number(this.dataset.value) : this.dataset.value;
        saveSettings();
        refreshUI();
    });
    $('#sc_body [data-toggle]').on('change', function () {
        getSettings()[this.dataset.toggle] = this.checked;
        saveSettings();
        refreshUI();
    });
    $('#sc_clean').on('click', cleanWholeChat);

    $('#sc_now').on('click', () => { if (!getChatState().useReal) setManual(realNow()); });
    $('#sc_body [data-delta]').on('click', function () {
        const state = getChatState();
        if (!state.useReal) setManual(manualValue(state) + Number($(this).data('delta')));
    });

    $('#sc_loc')
        .on('input', (e) => { getChatState().location = e.target.value; saveChat(); refreshUI(); })
        .on('change', (e) => rememberLocation(e.target.value.trim()));

    $('#sc_role').on('change', (e) => { getSettings().role = e.target.value; saveSettings(); });
    $('#sc_depth').on('change', (e) => {
        const depth = Math.min(50, Math.max(0, Math.floor(Number(e.target.value) || 0)));
        getSettings().depth = depth;
        e.target.value = depth;
        saveSettings();
    });
    $('#sc_tz').on('change', (e) => {
        const zone = e.target.value.trim();
        if (zone) {
            try {
                new Intl.DateTimeFormat('en', { timeZone: zone });
            } catch {
                globalThis.toastr?.warning(t('Invalid time zone'), t('Scene Clock'));
                e.target.value = getSettings().timezone;
                return;
            }
        }
        getSettings().timezone = zone;
        saveSettings();
        refreshUI();
    });
}

const LOGIC_HINTS = {
    off: 'The character is given the time but no instructions about it.',
    normal: 'The character judges events by the clock: breakfast is not over in two minutes and is not still going on in the evening.',
    check: 'The same, and each reply starts with a short check of what is over by now. The check is removed from the message. Takes a few more tokens.',
};

function lastCheck() {
    const chat = ctx().chat || [];
    for (let i = chat.length - 1; i >= 0; i--) {
        if (isBotMessage(chat[i])) return chat[i].extra?.[STAMP_KEY]?.check || '';
    }
    return '';
}

function refreshUI(force = false) {
    const settings = getSettings();
    const state = getChatState();
    const nowMs = worldNow(state);
    const shown = describe(nowMs, activeLocale);
    const pause = lastPause(collectMessages('normal'));

    $('[data-clock="time"]').text(shown.time);
    $('[data-clock="date"]').text(`${shown.weekday}, ${shown.date} · ${t(partOfDay(nowMs))}`);
    $('[data-clock="pause"]').text(pause !== null && pause >= 0 ? `${t('Pause before your last message:')} ${formatElapsed(pause, panelUnits())}` : '');
    $('#sc_hud').toggle(settings.enabled && settings.showHud);
    $('#sc_trigger').toggle(settings.enabled);
    $('#sc_hud_check').text(lastCheck());

    if (!$('#sc_body').length) return;
    $('#sc_enabled').prop('checked', settings.enabled);
    $('#sc_real').prop('checked', state.useReal);
    $('#sc_manual').toggle(!state.useReal);

    $('#sc_body [data-seg]').each(function () {
        $(this).toggleClass('sc-active', String(settings[this.dataset.seg]) === this.dataset.value);
    });
    $('#sc_body [data-toggle]').each(function () {
        $(this).prop('checked', Boolean(settings[this.dataset.toggle]));
    });
    $('#sc_logic_hint').text(t(LOGIC_HINTS[settings.logic] || ''));

    // Don't overwrite a field while the person is typing in it.
    if (force || !$('#sc_date, #sc_time').is(':focus')) {
        try {
            const iso = new Date(manualValue(state)).toISOString();
            $('#sc_date').val(iso.slice(0, 10));
            $('#sc_time').val(iso.slice(11, 16));
        } catch { /* date out of range: leave the fields alone */ }
    }
    if (force || !$('#sc_loc').is(':focus')) $('#sc_loc').val(state.location || '');

    $('#sc_preview').text(settings.enabled ? (buildPromptText() || '—') : t('Extension is off'));
}

// ───────────────────────── start ─────────────────────────

jQuery(async () => {
    try {
        getSettings();
        await initI18n();
        await loadSetExtensionPrompt();
        renderPanel();
        renderHud();
        registerMacros();
        refreshUI(true);

        const c = ctx();
        const events = c.eventTypes || c.event_types;
        if (c.eventSource && events) {
            c.eventSource.on(events.CHAT_CHANGED, () => { setPrompts('', ''); refreshUI(true); });
            c.eventSource.on(events.GENERATION_AFTER_COMMANDS, onGenerationAfterCommands);
            c.eventSource.on(events.GENERATION_ENDED, onGenerationEnded);
            c.eventSource.on(events.MESSAGE_SENT, onMessageSent);
            c.eventSource.on(events.MESSAGE_RECEIVED, onMessageReceived);
            c.eventSource.on(events.CHARACTER_MESSAGE_RENDERED, onCharacterMessageRendered);
        }
        // Keep the clock and the preview ticking while they are on screen.
        setInterval(() => {
            if ($('#sc_body').is(':visible') || $('#sc_hud').is(':visible')) refreshUI();
        }, 1000);
    } catch (e) {
        console.error('[Scene Clock] failed to start', e);
    }
});
