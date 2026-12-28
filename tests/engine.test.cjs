'use strict';

const test = require('node:test');
const assert = require('node:assert/strict');
const { builtin } = require('../js/themes.js');
const {
  LIMITS,
  DEFAULT_SETTINGS,
  ThemeDeck,
  Game,
  RoundTimer,
  sanitizeSettings,
  validateCustomTheme,
  randomInt,
  themeKey,
} = require('../js/engine.js');

function mulberry32(seed) {
  let value = seed >>> 0;
  return function () {
    value += 0x6d2b79f5;
    let t = value;
    t = Math.imul(t ^ (t >>> 15), t | 1);
    t ^= t + Math.imul(t ^ (t >>> 7), t | 61);
    return ((t ^ (t >>> 14)) >>> 0) / 4294967296;
  };
}

class FakeClock {
  constructor() {
    this.time = 0;
    this.timers = new Map();
    this.nextId = 1;
  }
  now = () => this.time;
  setTimer = (fn, delay) => {
    const id = this.nextId++;
    this.timers.set(id, { due: this.time + Math.max(0, delay), fn });
    return id;
  };
  clearTimer = (id) => {
    this.timers.delete(id);
  };
  advance(ms) {
    const target = this.time + ms;
    for (;;) {
      let next = null;
      for (const [id, timer] of this.timers) {
        if (timer.due > target) continue;
        if (!next || timer.due < next.timer.due || (timer.due === next.timer.due && id < next.id)) {
          next = { id, timer };
        }
      }
      if (!next) break;
      this.timers.delete(next.id);
      this.time = next.timer.due;
      next.timer.fn();
    }
    this.time = target;
  }
}

test('Встроенная колода содержит ровно 24 темы из брифа и все они уникальны', () => {
  assert.equal(builtin.length, 24);
  assert.equal(new Set(builtin.map((theme) => themeKey(theme.text))).size, 24);
  assert.ok(builtin.some((theme) => theme.text === 'Причины, по которым не прошёл трассу'));
  assert.ok(builtin.some((theme) => theme.text === 'Что можно услышать на скалодроме'));
  assert.ok(builtin.every((theme) => theme.builtin === true && /^base-\d\d$/.test(theme.id)));
});

test('20 игроков: 19 раундов, все темы разные, после 19-го выбывания игра окончена', () => {
  const rng = mulberry32(101);
  const game = new Game({ themes: builtin, players: 20, rng });
  const themes = [game.currentTheme.text];
  let finished = false;
  for (let round = 1; round <= 19; round += 1) {
    const result = game.eliminatePlayer();
    if (round < 19) {
      assert.equal(result.finished, false, 'партия не должна заканчиваться раньше 19-го раунда');
      assert.equal(game.playersRemaining, 20 - round);
      assert.equal(game.roundNumber, round + 1);
      themes.push(result.theme.text);
    } else {
      finished = result.finished;
    }
  }
  assert.equal(finished, true);
  assert.equal(game.playersRemaining, 1);
  assert.equal(game.roundNumber, 19);
  assert.equal(themes.length, 19);
  assert.equal(new Set(themes).size, 19);
});

test('25 игроков: 24 раунда и все 24 темы ровно по одному разу', () => {
  const rng = mulberry32(202);
  const game = new Game({ themes: builtin, players: 25, rng });
  const themes = [game.currentTheme.text];
  let finished = false;
  for (let round = 1; round <= 24; round += 1) {
    const result = game.eliminatePlayer();
    if (round < 24) {
      assert.equal(result.finished, false);
      themes.push(result.theme.text);
    } else {
      finished = result.finished;
    }
  }
  assert.equal(finished, true);
  assert.equal(game.playersRemaining, 1);
  assert.equal(game.roundNumber, 24);
  assert.equal(themes.length, 24);
  assert.deepEqual(new Set(themes), new Set(builtin.map((theme) => theme.text)));
});

test('26 игроков: 25 раундов, колода перемешивается и последняя тема не повторяется первой', () => {
  const rng = mulberry32(303);
  const game = new Game({ themes: builtin, players: 26, rng });
  const themes = [game.currentTheme.text];
  for (let round = 1; round <= 24; round += 1) {
    const result = game.eliminatePlayer();
    assert.equal(result.finished, false);
    themes.push(result.theme.text);
  }
  assert.equal(game.playersRemaining, 2);
  assert.equal(new Set(themes.slice(0, 24)).size, 24);
  const final = game.eliminatePlayer();
  assert.equal(final.finished, true);
  assert.equal(themes.length, 25);
  assert.ok(themes.slice(0, 24).includes(themes[24]), '25-я тема должна быть повтором из колоды');
  assert.notEqual(themes[23], themes[24], 'последняя тема не должна открывать новую колоду');
});

test('Ротация на длинной дистанции: каждый цикл — все 24 темы, на стыке колод нет повтора', () => {
  for (const seed of [1, 2, 3, 17, 99, 12345]) {
    const rng = mulberry32(seed);
    const deck = new ThemeDeck(builtin, rng);
    const draws = [];
    for (let i = 0; i < 240; i += 1) draws.push(deck.draw().text);
    for (let i = 0; i < draws.length; i += 24) {
      assert.equal(new Set(draws.slice(i, i + 24)).size, 24, `seed ${seed}, цикл с позиции ${i}`);
    }
    for (let i = 1; i < draws.length; i += 1) {
      assert.notEqual(draws[i], draws[i - 1], `seed ${seed}, соседние темы на позиции ${i}`);
    }
  }
});

test('Крайний случай перемешивания: если перемешивание ставит прошлую тему первой — она меняется местами', () => {
  const themes = [{ id: 'a', text: 'Тема А' }, { id: 'b', text: 'Тема Б' }];
  const deck = new ThemeDeck(themes, () => 0);
  assert.equal(deck.draw().id, 'a');
  assert.equal(deck.draw().id, 'b');
  assert.equal(deck.lastDrawnId, 'b');
  // rng=0: shuffle даёт [b, a], а замена ставит на первое место a.
  const next = deck.draw();
  assert.equal(next.id, 'a');
  assert.deepEqual(deck.deck, ['b']);
});

test('Новая тема встраивается в текущую колоду и не вызывает повторов', () => {
  const deck = new ThemeDeck(builtin, mulberry32(404));
  const seen = [];
  for (let i = 0; i < 6; i += 1) seen.push(deck.draw().text);
  const custom = { id: 'custom-test-1', text: 'Любимые зацепки', builtin: false };
  deck.setThemes([...builtin, custom]);
  for (let i = 0; i < 19; i += 1) seen.push(deck.draw().text);
  assert.equal(seen.length, 25);
  assert.equal(new Set(seen).size, 25);
  assert.ok(seen.includes(custom.text));
  // Следующий цикл — уже 25 тем, без повторов.
  const nextCycle = [];
  for (let i = 0; i < 25; i += 1) nextCycle.push(deck.draw().text);
  assert.equal(new Set(nextCycle).size, 25);
  assert.ok(nextCycle.includes(custom.text));
  assert.notEqual(nextCycle[0], seen[23]);
});

test('Удалённая тема исчезает из оставшейся колоды, а новая встаёт на её место', () => {
  const deck = new ThemeDeck(builtin, mulberry32(505));
  const first = deck.draw();
  const removed = deck.deck[0];
  const remaining = [...builtin.filter((theme) => theme.id !== removed.id), {
    id: 'custom-replacement',
    text: 'Новая тема вместо удалённой',
    builtin: false,
  }];
  deck.setThemes(remaining);
  const rest = [];
  for (let i = 0; i < 24; i += 1) rest.push(deck.draw());
  assert.equal(rest.some((theme) => theme.id === removed.id), false);
  assert.equal(rest.some((theme) => theme.id === first.id), false);
  assert.equal(new Set(rest.map((theme) => theme.id)).size, 24);
  assert.ok(rest.some((theme) => theme.id === 'custom-replacement'));
});

test('Настройки по умолчанию и санитизация некорректных значений', () => {
  assert.deepEqual(DEFAULT_SETTINGS, {
    players: 20,
    minSeconds: 15,
    maxSeconds: 45,
    sound: true,
    vibration: true,
    customThemes: [],
  });
  const sanitized = sanitizeSettings(
    {
      players: 999,
      minSeconds: 60,
      maxSeconds: 1,
      sound: 'yes',
      vibration: false,
      customThemes: [
        { id: 'custom-a', text: '  Моя   тема  ' },
        { id: 'custom-b', text: 'моя тема' },
        { id: 'custom-c', text: 'Города' },
        { id: 'custom-d', text: 'x' },
        { id: 'bad id!', text: 'Ещё одна своя тема' },
        'Тема строкой',
        { text: 'Ещё одна своя тема' },
      ],
    },
    builtin,
  );
  assert.equal(sanitized.players, 50);
  assert.equal(sanitized.minSeconds, 45);
  assert.equal(sanitized.maxSeconds, 45);
  assert.equal(sanitized.sound, true);
  assert.equal(sanitized.vibration, false);
  assert.deepEqual(sanitized.customThemes.map((theme) => theme.text), ['Моя тема', 'Ещё одна своя тема', 'Тема строкой']);
  assert.match(sanitized.customThemes[1].id, /^custom-restored-/);
  assert.equal(sanitizeSettings({ players: 1, minSeconds: 20, maxSeconds: 15 }, builtin).players, 2);
  assert.equal(sanitizeSettings({ minSeconds: 20, maxSeconds: 15 }, builtin).maxSeconds, 20);
  assert.equal(sanitizeSettings(null, builtin).players, 20);
});

test('Проверка своей темы: пустая, длинная и дубликат отклоняются', () => {
  const active = [...builtin];
  assert.equal(validateCustomTheme('   ', active, 0).ok, false);
  assert.equal(validateCustomTheme('a', active, 0).ok, false);
  assert.equal(validateCustomTheme('x'.repeat(81), active, 0).ok, false);
  assert.equal(validateCustomTheme('  ГОРОДА ', active, 0).ok, false);
  assert.equal(validateCustomTheme('Причины, по которым не прошел трассу', active, 0).ok, false);
  const ok = validateCustomTheme('  Любимые   марки скальников ', active, 0);
  assert.deepEqual(ok, { ok: true, text: 'Любимые марки скальников', error: '' });
  assert.equal(validateCustomTheme('Ещё одна', active, LIMITS.maxCustomThemes).ok, false);
});

test('randomInt включает границы и не выходит за диапазон', () => {
  assert.equal(randomInt(15, 45, () => 0), 15);
  assert.equal(randomInt(15, 45, () => 0.999999), 45);
  for (let i = 0; i < 1000; i += 1) {
    const value = randomInt(15, 45);
    assert.ok(Number.isInteger(value) && value >= 15 && value <= 45);
  }
});

function createTimer(clock, overrides = {}) {
  const events = [];
  const timer = new RoundTimer({
    now: clock.now,
    setTimer: clock.setTimer,
    clearTimer: clock.clearTimer,
    random: () => 0.5,
    onTick: (tick) => events.push({ type: 'tick', at: clock.now(), urgent: tick.urgent }),
    onUrgentChange: (urgent) => events.push({ type: 'urgent', at: clock.now(), urgent }),
    onExplode: () => events.push({ type: 'explode', at: clock.now() }),
    ...overrides,
  });
  return { timer, events };
}

test('Таймер: обычные тики раз в секунду, последние 10 секунд — нерегулярные 1–2 тика/с, взрыв в срок', () => {
  const clock = new FakeClock();
  const { timer, events } = createTimer(clock);
  timer.start(30000);
  clock.advance(30000);

  const ticks = events.filter((event) => event.type === 'tick');
  const regular = ticks.filter((tick) => !tick.urgent);
  const urgent = ticks.filter((tick) => tick.urgent);
  assert.equal(timer.state, 'idle');
  assert.deepEqual(regular.map((tick) => tick.at), Array.from({ length: 19 }, (_, i) => (i + 1) * 1000));
  assert.ok(urgent.length >= 10 && urgent.length <= 22, `неожиданное число ускоренных тиков: ${urgent.length}`);
  assert.equal(ticks.filter((tick) => tick.at === 20000)[0].urgent, true);
  assert.ok(urgent.every((tick) => tick.at >= 20000 && tick.at < 30000));

  const gaps = urgent.slice(1).map((tick, index) => tick.at - urgent[index].at);
  assert.ok(gaps.every((gap) => gap >= 120 && gap <= LIMITS.tickGapMs.max));
  // При random()=0.5 интервал 690 мс — это примерно 1,45 тика в секунду.
  assert.ok(gaps.slice(0, -1).every((gap) => gap > LIMITS.tickGapMs.min && gap < LIMITS.tickGapMs.max));
  assert.equal(events.filter((event) => event.type === 'explode').length, 1);
  assert.equal(events.filter((event) => event.type === 'explode')[0].at, 30000);
  assert.equal(events.filter((event) => event.type === 'urgent' && event.urgent === true)[0].at, 20000);
  assert.equal(events[events.length - 1].type, 'explode');
});

test('Таймер: нерегулярные интервалы действительно различаются при случайном rng', () => {
  const clock = new FakeClock();
  const rng = mulberry32(777);
  const { timer, events } = createTimer(clock, { random: rng });
  timer.start(45000);
  clock.advance(45000);
  const urgent = events.filter((event) => event.type === 'tick' && event.urgent);
  const gaps = urgent.slice(1).map((tick, index) => tick.at - urgent[index].at).slice(0, -1);
  assert.ok(new Set(gaps).size > 3, 'интервалы должны быть нерегулярными');
  assert.ok(gaps.every((gap) => gap >= LIMITS.tickGapMs.min && gap <= LIMITS.tickGapMs.max));
  const durationSeconds = (urgent[urgent.length - 1].at - urgent[0].at) / 1000;
  assert.ok((urgent.length - 1) / durationSeconds >= 1.05 && (urgent.length - 1) / durationSeconds <= 2.05);
});

test('Пауза сохраняет остаток времени: нет тиков и взрыва, пока таймер остановлен', () => {
  const clock = new FakeClock();
  const { timer, events } = createTimer(clock);
  timer.start(15000);
  clock.advance(3000);
  assert.equal(timer.pause(), true);
  const countBeforePause = events.length;
  clock.advance(5000);
  assert.equal(events.length, countBeforePause, 'во время паузы событий быть не должно');
  assert.equal(timer.state, 'paused');
  assert.equal(timer.resume(), true);
  clock.advance(12000);
  assert.equal(timer.state, 'idle');
  const explosions = events.filter((event) => event.type === 'explode');
  assert.equal(explosions.length, 1);
  assert.equal(explosions[0].at, 20000, 'взрыв через 12 секунд активного времени после паузы на 5 секунд');
  // После возобновления первый тик снова отсчитывается от одного секундного интервала.
  assert.ok(events.some((event) => event.type === 'tick' && event.at === 9000));
});

test('Пауза в ускоренной фазе и возобновление не сбрасывают оставшееся время', () => {
  const clock = new FakeClock();
  const { timer, events } = createTimer(clock);
  timer.start(15000);
  clock.advance(7000); // осталось 8 секунд, уже ускоренная фаза
  assert.equal(timer.urgent, true);
  timer.pause();
  const pausedTicks = events.filter((event) => event.type === 'tick').length;
  clock.advance(4000);
  assert.equal(events.filter((event) => event.type === 'tick').length, pausedTicks);
  timer.resume();
  assert.equal(timer.urgent, true);
  clock.advance(8000);
  const explosion = events.find((event) => event.type === 'explode');
  assert.equal(explosion.at, 19000);
  assert.ok(events.filter((event) => event.type === 'tick' && event.at > 19000).length === 0);
});

test('stop отменяет таймеры, взрыва после stop нет', () => {
  const clock = new FakeClock();
  const { timer, events } = createTimer(clock);
  timer.start(15000);
  clock.advance(4000);
  timer.stop();
  clock.advance(50000);
  assert.equal(timer.state, 'idle');
  assert.equal(timer.urgent, false);
  assert.equal(events.filter((event) => event.type === 'explode').length, 0);
});

test('Взрыв при случайном раннем срабатывании переносится на реальный дедлайн', () => {
  const clock = new FakeClock();
  const { timer, events } = createTimer(clock);
  timer.start(15000);
  clock.advance(14900);
  // Искусственно вызываем обработчик взрыва на 100 мс раньше срока.
  const explodeId = [...clock.timers.entries()].find(([, value]) => value.due === 15000)?.[0];
  assert.ok(explodeId);
  const scheduled = clock.timers.get(explodeId);
  clock.timers.delete(explodeId);
  scheduled.fn();
  assert.equal(events.filter((event) => event.type === 'explode').length, 0, 'рано взрыва быть не должно');
  assert.equal(timer.state, 'running');
  assert.ok(clock.timers.size > 0, 'взрыв должен быть переназначен');
  clock.advance(100);
  assert.equal(events.filter((event) => event.type === 'explode')[0].at, 15000);
});
