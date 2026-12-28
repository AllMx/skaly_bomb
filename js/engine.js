/* СкалоБомба — чистая игровая логика: колода, раунды, настройки, таймер. */
(function (global, factory) {
  const api = factory();
  if (typeof module === 'object' && module.exports) {
    module.exports = api;
  } else {
    global.BombEngine = api;
  }
})(typeof globalThis !== 'undefined' ? globalThis : this, function () {
  'use strict';

  const LIMITS = Object.freeze({
    players: Object.freeze({ min: 2, max: 50 }),
    seconds: Object.freeze({ min: 15, max: 45 }),
    tickGapMs: Object.freeze({ min: 520, max: 860 }),
    urgentMs: 10000,
    theme: Object.freeze({ minLength: 2, maxLength: 80 }),
    maxCustomThemes: 100,
  });

  const DEFAULT_SETTINGS = Object.freeze({
    players: 20,
    minSeconds: 15,
    maxSeconds: 45,
    sound: true,
    vibration: true,
    customThemes: Object.freeze([]),
  });

  function clampInt(value, min, max, fallback) {
    const number = Number(value);
    if (!Number.isFinite(number)) return fallback;
    return Math.min(max, Math.max(min, Math.round(number)));
  }

  function secureRng() {
    if (typeof crypto !== 'undefined' && crypto && typeof crypto.getRandomValues === 'function') {
      const values = new Uint32Array(1);
      crypto.getRandomValues(values);
      return values[0] / 4294967296;
    }
    return Math.random();
  }

  function randomInt(min, max, rng) {
    const random = typeof rng === 'function' ? rng : secureRng;
    const value = Math.floor(random() * (max - min + 1));
    return Math.min(max, Math.max(min, min + value));
  }

  function normalizeText(text) {
    return String(text == null ? '' : text)
      .replace(/\s+/g, ' ')
      .trim();
  }

  function themeKey(text) {
    return normalizeText(text)
      .toLocaleLowerCase('ru-RU')
      .replace(/ё/g, 'е');
  }

  function shuffle(items, rng) {
    const random = typeof rng === 'function' ? rng : secureRng;
    const result = Array.from(items);
    for (let i = result.length - 1; i > 0; i -= 1) {
      const j = Math.floor(random() * (i + 1));
      const buffer = result[i];
      result[i] = result[j];
      result[j] = buffer;
    }
    return result;
  }

  function hashText(text) {
    let hash = 2166136261;
    for (let i = 0; i < text.length; i += 1) {
      hash ^= text.charCodeAt(i);
      hash = Math.imul(hash, 16777619);
    }
    return (hash >>> 0).toString(36);
  }

  function makeCustomId(text) {
    return 'custom-' + hashText(themeKey(text)) + '-' + Date.now().toString(36);
  }

  function toEntries(themes) {
    const entries = new Map();
    if (!Array.isArray(themes)) return entries;
    themes.forEach(function (item, index) {
      let id;
      let text;
      let builtin = false;
      if (typeof item === 'string') {
        id = 'theme-' + index;
        text = item;
      } else if (item && typeof item === 'object') {
        id = typeof item.id === 'string' && item.id.trim() ? item.id.trim().slice(0, 80) : 'theme-' + index;
        text = item.text;
        builtin = Boolean(item.builtin);
      } else {
        return;
      }
      const clean = normalizeText(text);
      if (!clean) return;
      entries.set(id, { id: id, text: clean, builtin: builtin });
    });
    return entries;
  }

  /**
   * Колода без повторов внутри цикла.
   * После опустошения перемешивается заново; первая тема нового цикла
   * не совпадает с последней темой предыдущего (если тем больше одной).
   * Новые темы, добавленные в середине цикла, встраиваются в оставшуюся часть.
   */
  class ThemeDeck {
    constructor(themes, rng) {
      this.rng = typeof rng === 'function' ? rng : secureRng;
      this.entries = new Map();
      this.deck = [];
      this.used = new Set();
      this.lastDrawnId = null;
      this.current = null;
      this.setThemes(themes);
    }

    setThemes(themes) {
      const next = toEntries(themes);
      this.entries = next;
      this.deck = this.deck.filter((id) => next.has(id) && !this.used.has(id));
      if (!next.size) {
        this.deck = [];
        return;
      }

      const fresh = [];
      for (const id of next.keys()) {
        if (!this.used.has(id) && !this.deck.includes(id)) fresh.push(id);
      }
      shuffle(fresh, this.rng).forEach((id) => {
        const position = Math.floor(this.rng() * (this.deck.length + 1));
        this.deck.splice(position, 0, id);
      });

      if (this.current && next.has(this.current.id)) {
        this.current = { id: this.current.id, text: next.get(this.current.id).text };
      }
    }

    startNewCycle() {
      const ids = shuffle(Array.from(this.entries.keys()), this.rng);
      if (ids.length > 1 && ids[0] === this.lastDrawnId) {
        const swapIndex = 1 + Math.floor(this.rng() * (ids.length - 1));
        const buffer = ids[0];
        ids[0] = ids[swapIndex];
        ids[swapIndex] = buffer;
      }
      this.deck = ids;
      this.used = new Set();
    }

    draw() {
      if (!this.entries.size) throw new Error('В колоде нет тем');
      if (!this.deck.length) this.startNewCycle();
      const id = this.deck.shift();
      this.used.add(id);
      this.lastDrawnId = id;
      const entry = this.entries.get(id);
      this.current = { id: entry.id, text: entry.text };
      return { id: entry.id, text: entry.text };
    }

    get totalCount() {
      return this.entries.size;
    }

    get upcomingCount() {
      return this.deck.length;
    }
  }

  /**
   * Партия: счётчик игроков и номер раунда.
   * В обычном сценарии игрок выбывает после каждого взрыва:
   *   N игроков → N − 1 раундов → один победитель.
   */
  class Game {
    constructor(options) {
      const config = options || {};
      this.rng = typeof config.rng === 'function' ? config.rng : secureRng;
      this.initialPlayers = clampInt(config.players, LIMITS.players.min, LIMITS.players.max, DEFAULT_SETTINGS.players);
      this.playersRemaining = this.initialPlayers;
      this.roundNumber = 1;
      this.deck = new ThemeDeck(config.themes, this.rng);
      this.currentTheme = this.deck.draw();
    }

    eliminatePlayer() {
      if (this.playersRemaining <= 1) {
        return { finished: true, theme: this.currentTheme, playersRemaining: this.playersRemaining };
      }
      this.playersRemaining -= 1;
      if (this.playersRemaining <= 1) {
        return { finished: true, theme: this.currentTheme, playersRemaining: this.playersRemaining };
      }
      this.roundNumber += 1;
      this.currentTheme = this.deck.draw();
      return { finished: false, theme: this.currentTheme, playersRemaining: this.playersRemaining };
    }

    newRound() {
      this.roundNumber += 1;
      this.currentTheme = this.deck.draw();
      return this.currentTheme;
    }

    setThemes(themes) {
      this.deck.setThemes(themes);
      this.currentTheme = this.deck.current
        ? { id: this.deck.current.id, text: this.deck.current.text }
        : this.currentTheme;
      return this.currentTheme;
    }

    get activeThemeCount() {
      return this.deck.totalCount;
    }
  }

  function sanitizeSettings(raw, builtinThemes) {
    const input = raw && typeof raw === 'object' ? raw : {};
    const builtins = Array.isArray(builtinThemes) ? builtinThemes : [];
    const minSeconds = clampInt(input.minSeconds, LIMITS.seconds.min, LIMITS.seconds.max, DEFAULT_SETTINGS.minSeconds);
    let maxSeconds = clampInt(input.maxSeconds, LIMITS.seconds.min, LIMITS.seconds.max, DEFAULT_SETTINGS.maxSeconds);
    if (maxSeconds < minSeconds) maxSeconds = minSeconds;

    const seen = new Set(builtins.map((theme) => themeKey(typeof theme === 'string' ? theme : theme.text)));
    const customThemes = [];
    const inputCustom = Array.isArray(input.customThemes) ? input.customThemes : [];
    inputCustom.forEach(function (item, index) {
      if (customThemes.length >= LIMITS.maxCustomThemes) return;
      const rawText = typeof item === 'string' ? item : item && item.text;
      const text = normalizeText(rawText);
      const key = themeKey(text);
      if (text.length < LIMITS.theme.minLength || text.length > LIMITS.theme.maxLength) return;
      if (seen.has(key)) return;
      seen.add(key);
      let id = item && typeof item.id === 'string' ? item.id.trim().slice(0, 80) : '';
      if (!id || !/^[A-Za-z0-9_-]+$/.test(id)) id = 'custom-restored-' + hashText(key + ':' + index);
      customThemes.push({ id: id, text: text, builtin: false });
    });

    return {
      players: clampInt(input.players, LIMITS.players.min, LIMITS.players.max, DEFAULT_SETTINGS.players),
      minSeconds: minSeconds,
      maxSeconds: maxSeconds,
      sound: typeof input.sound === 'boolean' ? input.sound : DEFAULT_SETTINGS.sound,
      vibration: typeof input.vibration === 'boolean' ? input.vibration : DEFAULT_SETTINGS.vibration,
      customThemes: customThemes,
    };
  }

  function validateCustomTheme(text, activeThemes, customCount) {
    const clean = normalizeText(text);
    if (clean.length < LIMITS.theme.minLength) {
      return { ok: false, error: 'Введите тему — хотя бы 2 символа.' };
    }
    if (clean.length > LIMITS.theme.maxLength) {
      return { ok: false, error: 'Тема должна быть не длиннее 80 символов.' };
    }
    if ((customCount || 0) >= LIMITS.maxCustomThemes) {
      return { ok: false, error: 'Достигнут лимит: не более 100 своих тем.' };
    }
    const key = themeKey(clean);
    const duplicate = (activeThemes || []).some((theme) => themeKey(theme.text || theme) === key);
    if (duplicate) {
      return { ok: false, error: 'Такая тема уже есть в колоде.' };
    }
    return { ok: true, text: clean, error: '' };
  }

  /**
   * Скрытый таймер раунда.
   * Обычные тики — раз в секунду. В последние 10 секунд — через случайные
   * интервалы 520–860 мс (примерно 1,2–1,9 тика в секунду).
   * Наружу не отдаётся оставшееся время: только факт тика, признаки
   * «фитиль разгорается» и событие взрыва.
   */
  class RoundTimer {
    constructor(options) {
      const config = options || {};
      this.now = typeof config.now === 'function' ? config.now : function () { return performance.now(); };
      this.setTimer = typeof config.setTimer === 'function'
        ? config.setTimer
        : function (callback, delay) { return setTimeout(callback, delay); };
      this.clearTimer = typeof config.clearTimer === 'function'
        ? config.clearTimer
        : function (id) { clearTimeout(id); };
      this.random = typeof config.random === 'function' ? config.random : Math.random;
      this.onTick = typeof config.onTick === 'function' ? config.onTick : function () {};
      this.onExplode = typeof config.onExplode === 'function' ? config.onExplode : function () {};
      this.onUrgentChange = typeof config.onUrgentChange === 'function' ? config.onUrgentChange : function () {};
      this.urgentMs = LIMITS.urgentMs;
      this.gapMin = LIMITS.tickGapMs.min;
      this.gapMax = LIMITS.tickGapMs.max;
      this.state = 'idle';
      this.deadline = 0;
      this.remainingMs = 0;
      this.urgent = false;
      this.tickTimer = null;
      this.explodeTimer = null;
      this.urgentTimer = null;
    }

    get isRunning() {
      return this.state === 'running';
    }

    clearScheduled() {
      if (this.tickTimer !== null) this.clearTimer(this.tickTimer);
      if (this.explodeTimer !== null) this.clearTimer(this.explodeTimer);
      if (this.urgentTimer !== null) this.clearTimer(this.urgentTimer);
      this.tickTimer = null;
      this.explodeTimer = null;
      this.urgentTimer = null;
    }

    setUrgent(value) {
      const next = Boolean(value);
      if (this.urgent === next) return;
      this.urgent = next;
      this.onUrgentChange(next);
    }

    start(durationMs) {
      const duration = Number(durationMs);
      if (!Number.isFinite(duration) || duration <= 0) throw new Error('Некорректная длительность раунда');
      this.clearScheduled();
      this.setUrgent(false);
      this.remainingMs = duration;
      this.deadline = this.now() + duration;
      this.state = 'running';
      this.scheduleExplosion(duration);
      this.scheduleUrgency(duration);
      this.scheduleInitialTick(duration);
    }

    pause() {
      if (this.state !== 'running') return false;
      this.remainingMs = Math.max(0, this.deadline - this.now());
      this.clearScheduled();
      this.state = 'paused';
      return true;
    }

    resume() {
      if (this.state !== 'paused') return false;
      if (this.remainingMs <= 0) {
        this.state = 'idle';
        const explode = this.onExplode;
        this.setUrgent(false);
        explode();
        return true;
      }
      this.deadline = this.now() + this.remainingMs;
      this.state = 'running';
      this.scheduleExplosion(this.remainingMs);
      this.scheduleUrgency(this.remainingMs);
      this.scheduleInitialTick(this.remainingMs);
      return true;
    }

    stop() {
      const wasActive = this.state === 'running' || this.state === 'paused';
      this.clearScheduled();
      this.state = 'idle';
      this.remainingMs = 0;
      if (wasActive) this.setUrgent(false);
    }

    gap() {
      return this.gapMin + this.random() * (this.gapMax - this.gapMin);
    }

    safeGap(remainingMs) {
      const delay = Math.min(this.gap(), remainingMs - 140);
      return delay >= 120 ? delay : null;
    }

    scheduleInitialTick(remainingMs) {
      if (remainingMs <= 250) return;
      let delay = 1000;
      if (remainingMs <= this.urgentMs) delay = this.safeGap(remainingMs);
      if (delay === null) return;
      this.tickTimer = this.setTimer(() => this.fireTick(), delay);
    }

    fireTick() {
      this.tickTimer = null;
      if (this.state !== 'running') return;
      const remaining = this.deadline - this.now();
      if (remaining <= 0) return;
      const urgentNow = this.urgent || remaining <= this.urgentMs;
      this.onTick(Object.freeze({ urgent: urgentNow }));

      let delay;
      if (remaining > this.urgentMs + 1000) {
        delay = 1000;
      } else if (remaining > this.urgentMs && remaining - 1000 >= this.urgentMs) {
        delay = 1000;
      } else {
        delay = this.safeGap(remaining);
      }
      if (delay !== null && this.state === 'running') {
        this.tickTimer = this.setTimer(() => this.fireTick(), delay);
      }
    }

    scheduleUrgency(remainingMs) {
      if (remainingMs <= this.urgentMs) {
        this.setUrgent(true);
        return;
      }
      this.urgentTimer = this.setTimer(() => {
        this.urgentTimer = null;
        if (this.state === 'running') this.setUrgent(true);
      }, remainingMs - this.urgentMs);
    }

    scheduleExplosion(remainingMs) {
      this.explodeTimer = this.setTimer(() => this.fireExplosion(), Math.max(0, remainingMs));
    }

    fireExplosion() {
      this.explodeTimer = null;
      if (this.state !== 'running') return;
      const remaining = this.deadline - this.now();
      if (remaining > 1) {
        this.scheduleExplosion(remaining);
        return;
      }
      this.clearScheduled();
      this.state = 'idle';
      this.remainingMs = 0;
      this.setUrgent(false);
      this.onExplode();
    }
  }

  return {
    LIMITS: LIMITS,
    DEFAULT_SETTINGS: DEFAULT_SETTINGS,
    ThemeDeck: ThemeDeck,
    Game: Game,
    RoundTimer: RoundTimer,
    clampInt: clampInt,
    secureRng: secureRng,
    randomInt: randomInt,
    normalizeText: normalizeText,
    themeKey: themeKey,
    shuffle: shuffle,
    hashText: hashText,
    makeCustomId: makeCustomId,
    sanitizeSettings: sanitizeSettings,
    validateCustomTheme: validateCustomTheme,
  };
});
