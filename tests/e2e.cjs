#!/usr/bin/env node
'use strict';

/*
 * Полный сценарий в реальном Chromium:
 * вёрстка, темы, настройки, таймер, пауза, взрыв, выбывание, победитель, PWA.
 * Запуск: npm run test:e2e
 */

const assert = require('node:assert/strict');
const fs = require('node:fs');
const path = require('node:path');
const { spawn } = require('node:child_process');
const { once } = require('node:events');
const { chromium } = require('playwright-core');
const { builtin } = require('../js/themes.js');

const ROOT = path.resolve(__dirname, '..');
const PREVIEWS = path.join(ROOT, 'previews');
const BASE = process.env.BASE_URL || 'http://127.0.0.1:4173/';
const CHROME =
  process.env.CHROME_PATH ||
  [
    'C:/Program Files/Google/Chrome/Application/chrome.exe',
    'C:/Program Files (x86)/Google/Chrome/Application/chrome.exe',
    'C:/Program Files (x86)/Microsoft/Edge/Application/msedge.exe',
    'C:/Program Files/Microsoft/Edge/Application/msedge.exe',
  ].find((candidate) => fs.existsSync(candidate));

let serverProcess = null;
let browser = null;
let page = null;
const consoleErrors = [];

async function isServerUp() {
  try {
    const controller = new AbortController();
    const timer = setTimeout(() => controller.abort(), 1200);
    const response = await fetch(BASE, { signal: controller.signal });
    clearTimeout(timer);
    return response.ok;
  } catch (error) {
    return false;
  }
}

async function ensureServer() {
  if (await isServerUp()) return;
  serverProcess = spawn(process.execPath, [path.join(ROOT, 'tools', 'serve.cjs'), '4173', '127.0.0.1'], {
    cwd: ROOT,
    stdio: 'ignore',
  });
  for (let attempt = 0; attempt < 40; attempt += 1) {
    await new Promise((resolve) => setTimeout(resolve, 150));
    if (await isServerUp()) return;
  }
  throw new Error('Локальный сервер не запустился на ' + BASE);
}

function attachErrorListeners(targetPage) {
  targetPage.on('console', (message) => {
    if (message.type() === 'error') consoleErrors.push('console: ' + message.text());
  });
  targetPage.on('pageerror', (error) => {
    consoleErrors.push('pageerror: ' + error.message);
  });
}

async function shot(name) {
  fs.mkdirSync(PREVIEWS, { recursive: true });
  await page.screenshot({ path: path.join(PREVIEWS, name), type: 'png' });
}

function textOf(selector) {
  return page.locator(selector).innerText().then((text) => text.trim());
}

async function setRange(selector, value) {
  await page.locator(selector).evaluate((element, nextValue) => {
    element.value = String(nextValue);
    element.dispatchEvent(new Event('input', { bubbles: true }));
  }, value);
}

async function assertNoOverflow(label) {
  const overflow = await page.evaluate(() => ({
    viewport: window.innerWidth,
    html: document.documentElement.scrollWidth,
    body: document.body.scrollWidth,
  }));
  assert.ok(overflow.html <= overflow.viewport + 1, label + ': горизонтальная прокрутка html');
  assert.ok(overflow.body <= overflow.viewport + 1, label + ': горизонтальная прокрутка body');
}

async function waitForPhase(expected, timeout) {
  await page.waitForFunction((phase) => document.getElementById('app').dataset.phase === phase, expected, {
    timeout: timeout || 5000,
  });
}

async function openSettings() {
  await page.locator('#settingsBtn').click();
  await page.waitForSelector('#settingsDialog[open]');
  await page.waitForTimeout(400);
}

async function closeSettings() {
  await page.locator('#settingsDone').click();
  await page.waitForSelector('#settingsDialog:not([open])', { state: 'attached' });
  await page.waitForTimeout(120);
}

const results = [];
async function step(name, callback) {
  const startedAt = Date.now();
  try {
    await callback();
    results.push({ name, ok: true, ms: Date.now() - startedAt });
    console.log('  ✔ ' + name + ' (' + (Date.now() - startedAt) + ' мс)');
  } catch (error) {
    results.push({ name, ok: false, ms: Date.now() - startedAt });
    console.error('  ✖ ' + name + '\n' + (error.stack || error));
    throw error;
  }
}

async function runDesktopLikeScenario() {
  const context = await browser.newContext({
    viewport: { width: 412, height: 915 },
    deviceScaleFactor: 2,
    isMobile: true,
    hasTouch: true,
    locale: 'ru-RU',
    timezoneId: 'Europe/Moscow',
  });
  // Ненавязчивый зонд: убеждаемся, что Web Audio действительно создаёт узлы звука.
  await context.addInitScript(() => {
    window.__audioProbe = { contexts: [], oscillatorStarts: 0, bufferStarts: 0 };
    const OriginalAudio = window.AudioContext || window.webkitAudioContext;
    if (OriginalAudio) {
      function WrappedAudioContext(...args) {
        const instance = new OriginalAudio(...args);
        window.__audioProbe.contexts.push(instance);
        return instance;
      }
      WrappedAudioContext.prototype = OriginalAudio.prototype;
      window.AudioContext = WrappedAudioContext;
      if (window.webkitAudioContext) window.webkitAudioContext = WrappedAudioContext;
    }
    if (typeof OscillatorNode !== 'undefined') {
      const originalStart = OscillatorNode.prototype.start;
      OscillatorNode.prototype.start = function (...args) {
        window.__audioProbe.oscillatorStarts += 1;
        return originalStart.apply(this, args);
      };
    }
    if (typeof AudioBufferSourceNode !== 'undefined') {
      const originalStart = AudioBufferSourceNode.prototype.start;
      AudioBufferSourceNode.prototype.start = function (...args) {
        window.__audioProbe.bufferStarts += 1;
        return originalStart.apply(this, args);
      };
    }
  });
  page = await context.newPage();
  attachErrorListeners(page);

  await step('Стартовый экран: параметры по умолчанию, крупная бомба и кнопки внизу', async () => {
    await page.goto(BASE, { waitUntil: 'networkidle' });
    await page.evaluate(() => document.fonts.ready);
    assert.equal(await page.locator('#app').getAttribute('data-phase'), 'ready');
    assert.equal(await textOf('#playersRemaining'), '20');
    assert.equal(await textOf('#roundNumber'), '01');
    assert.equal(await textOf('#deckBadge'), '24');
    const initialTheme = await textOf('#themeText');
    assert.ok(builtin.some((theme) => theme.text === initialTheme));
    assert.equal(await page.locator('#startKicker').textContent(), 'Запустить раунд');
    assert.equal(await page.locator('#startLabel').innerText(), 'Старт');
    assert.equal(await page.locator('#startBtn').isEnabled(), true);
    assert.equal(await page.locator('#pauseBtn').isDisabled(), true);
    assert.equal(await page.locator('#eliminateBtn').isDisabled(), true);
    assert.equal(await page.locator('#newRoundBtn').isEnabled(), true);
    const layout = await page.evaluate(() => {
      const rect = (selector) => document.querySelector(selector).getBoundingClientRect();
      return {
        vw: innerWidth,
        vh: innerHeight,
        start: rect('#startBtn'),
        pause: rect('#pauseBtn'),
        controls: rect('#controls'),
        theme: rect('#themeCard'),
        playfield: rect('#stagePlayfield'),
        topbar: rect('.topbar'),
        hud: rect('.hud'),
      };
    });
    assert.ok(layout.start.height >= 60, 'кнопка «Старт» должна быть крупной');
    assert.ok(layout.pause.height >= 60, 'кнопка «Пауза» должна быть крупной');
    assert.ok(layout.controls.top > layout.vh * 0.75, 'управление должно быть в нижней части экрана');
    assert.ok(layout.controls.bottom <= layout.vh, 'управление должно полностью помещаться по высоте');
    assert.ok(layout.playfield.height >= 380, 'бомба должна занимать большую часть сцены');
    assert.ok(layout.theme.top > layout.hud.top && layout.theme.bottom < layout.controls.top);
    assert.equal(await page.evaluate(() => document.fonts.check('800 27px Onest')), true);
    assert.equal(await page.evaluate(() => document.fonts.check('700 16px Unbounded')), true);
    await assertNoOverflow('стартовый экран');
    await shot('initial-412.png');
  });

  await step('Все 24 темы хорошо читаются, самая длинная не ломает экран', async () => {
    const originalTheme = await textOf('#themeText');
    const measurements = await page.evaluate((themes) => {
      const title = document.getElementById('themeText');
      const card = document.getElementById('themeCard');
      const controls = document.getElementById('controls');
      let max = { height: 0, text: '', lines: 0 };
      for (const theme of themes) {
        title.textContent = theme;
        const cardRect = card.getBoundingClientRect();
        const style = getComputedStyle(title);
        const height = Math.round(title.getBoundingClientRect().height);
        const lines = Math.round(height / parseFloat(style.lineHeight));
        if (height > max.height) max = { height, text: theme, lines };
        if (cardRect.bottom >= controls.top) {
          throw new Error('Тема перекрывает управление: ' + theme);
        }
      }
      return max;
    }, builtin.map((theme) => theme.text));
    assert.ok(measurements.height > 0);
    assert.ok(measurements.lines <= 3, 'самая длинная тема должна занимать не больше 3 строк: ' + JSON.stringify(measurements));
    await page.evaluate((text) => {
      document.getElementById('themeText').textContent = text;
    }, measurements.text);
    await assertNoOverflow('длинная тема');
    await shot('long-theme-412.png');
    await page.evaluate((text) => {
      document.getElementById('themeText').textContent = text;
    }, originalTheme);
  });

  await step('Правила открываются, объясняют ротацию и закрываются', async () => {
    await page.locator('#rulesBtn').click();
    await page.waitForSelector('#rulesDialog[open]');
    const rules = await textOf('#rulesDialog');
    assert.ok(rules.includes('20 игроков → 19 раундов'));
    assert.ok(rules.includes('25 игроков → 24 раунда'));
    assert.ok(rules.includes('не повторяются'));
    assert.ok(rules.includes('«Игрок выбыл»'));
    await page.waitForTimeout(420);
    await shot('rules-412.png');
    await page.locator('#rulesDialog .sheet__footer [data-close-dialog]').click();
    await page.waitForSelector('#rulesDialog:not([open])', { state: 'attached' });
    assert.equal(await page.locator('#app').getAttribute('data-phase'), 'ready');
  });

  await step('Настройки: значения по умолчанию и все 24 базовые темы на месте', async () => {
    await openSettings();
    await page.evaluate(() => document.fonts.ready);
    assert.equal(await page.locator('#playersInput').inputValue(), '20');
    assert.equal(await page.locator('#playersRange').inputValue(), '20');
    assert.equal(await page.locator('#minRange').inputValue(), '15');
    assert.equal(await page.locator('#maxRange').inputValue(), '45');
    assert.equal(await page.locator('#minValue').innerText(), '15 сек');
    assert.equal(await page.locator('#maxValue').innerText(), '45 сек');
    assert.equal(await page.locator('#soundToggle').isChecked(), true);
    assert.ok((await textOf('#playersHint')).includes('20 игроков → 19 раундов'));
    assert.equal(await textOf('#settingsDeckBadge'), '24 в колоде');
    assert.equal(await textOf('#allThemesCount'), '24');
    const listed = await page
      .locator('#allThemesList .all-themes__text')
      .evaluateAll((elements) => elements.map((element) => (element.textContent || '').trim()));
    assert.deepEqual(listed, builtin.map((theme) => theme.text));
    assert.equal(await page.locator('#customThemesList .custom-theme').count(), 0);
    assert.equal(await page.locator('#customEmpty').isVisible(), true);
    await shot('settings-412.png');
    await assertNoOverflow('панель настроек');
  });

  await step('Свои темы: добавление, проверка дублей, удаление и полный список колоды', async () => {
    await page.locator('#newThemeInput').fill('Любимые зацепки');
    await page.locator('#newThemeInput').press('Enter');
    await page.waitForSelector('.custom-theme');
    assert.equal(await page.locator('#customThemesList .custom-theme').count(), 1);
    assert.equal((await page.locator('.custom-theme__text').first().innerText()).trim(), 'Любимые зацепки');
    assert.equal(await textOf('#customCount'), '1');
    assert.equal(await textOf('#settingsDeckBadge'), '25 в колоде');
    assert.equal(await textOf('#allThemesCount'), '25');
    assert.equal(await page.locator('#newThemeInput').inputValue(), '');
    assert.equal(await page.locator('#themeError').isVisible(), false);

    await page.locator('#newThemeInput').fill('  ЛЮБИМЫЕ   зацепки  ');
    await page.locator('#newThemeInput').press('Enter');
    assert.equal(await page.locator('#themeError').isVisible(), true);
    assert.ok((await textOf('#themeError')).includes('уже есть'));
    assert.equal(await page.locator('#customThemesList .custom-theme').count(), 1);

    await page.locator('#newThemeInput').fill('Города');
    await page.locator('#newThemeInput').press('Enter');
    assert.ok((await textOf('#themeError')).includes('уже есть'));

    await page.locator('#newThemeInput').fill('x');
    await page.locator('#newThemeInput').press('Enter');
    assert.ok((await textOf('#themeError')).includes('хотя бы 2 символа'));

    await page.locator('#newThemeInput').fill('Что кричит тренер');
    await page.locator('#newThemeInput').press('Enter');
    await page.waitForFunction(() => document.querySelectorAll('.custom-theme').length === 2);
    assert.equal(await textOf('#settingsDeckBadge'), '26 в колоде');
    assert.equal(await textOf('#customCount'), '2');
    assert.equal(await page.locator('#themeError').isVisible(), false);

    await page.locator('button[aria-label="Удалить тему «Любимые зацепки»"]').click();
    await page.waitForFunction(() => document.querySelectorAll('.custom-theme').length === 1);
    assert.equal((await page.locator('.custom-theme__text').first().innerText()).trim(), 'Что кричит тренер');
    assert.equal(await textOf('#settingsDeckBadge'), '25 в колоде');
    assert.equal(await textOf('#customCount'), '1');
    const saved = await page.evaluate(() => JSON.parse(localStorage.getItem('skalobomba.settings.v1')));
    assert.deepEqual(saved.customThemes.map((theme) => theme.text), ['Что кричит тренер']);

    await page.locator('#settingsBody').evaluate((element) => {
      element.scrollTop = element.scrollHeight;
    });
    await page.waitForTimeout(250);
    await shot('settings-themes-412.png');

    await page.locator('#allThemesDetails summary').click();
    assert.equal(await page.locator('#allThemesList .all-themes__item').count(), 25);
    const customRow = page.locator('#allThemesList .all-themes__item').last();
    assert.ok((await customRow.innerText()).includes('Что кричит тренер'));
    assert.ok((await customRow.innerText()).includes('своя'));
    await assertNoOverflow('список всех тем');
    await page.evaluate(() => {
      const body = document.getElementById('settingsBody');
      body.scrollTop = 0;
    });
  });

  await step('Время: границы 15–45, применение и сохранение', async () => {
    await setRange('#maxRange', 15);
    assert.equal(await page.locator('#maxRange').inputValue(), '15');
    assert.equal(await page.locator('#maxValue').innerText(), '15 сек');
    assert.ok((await textOf('#timeHint')).includes('Время взрыва — 15 сек'));
    assert.ok((await textOf('#controlsNote')).includes('взрыв через 15 сек'));
    assert.equal(await page.evaluate(() => JSON.parse(localStorage.getItem('skalobomba.settings.v1')).maxSeconds), 15);
    // Минимум не может стать выше максимума.
    await setRange('#minRange', 30);
    assert.equal(await page.locator('#minRange').inputValue(), '15');
    assert.equal(await page.locator('#minValue').innerText(), '15 сек');
    // Расширяем диапазон и проверяем, что максимум не опускается ниже минимума.
    await setRange('#maxRange', 45);
    await setRange('#minRange', 20);
    assert.equal(await page.locator('#minValue').innerText(), '20 сек');
    assert.equal(await page.locator('#maxValue').innerText(), '45 сек');
    assert.ok((await textOf('#timeHint')).includes('от 20 до 45 сек'));
    await setRange('#maxRange', 15);
    assert.equal(await page.locator('#maxValue').innerText(), '20 сек', 'максимум не должен опускаться ниже минимума');
    await setRange('#minRange', 15);
    await setRange('#maxRange', 15);
    assert.equal(await page.locator('#minValue').innerText(), '15 сек');
    assert.equal(await page.locator('#maxValue').innerText(), '15 сек');
  });

  await step('Игроки: степпер, диапазон, подсказка о раундах и перемешивании', async () => {
    assert.ok((await textOf('#playersHint')).includes('20 игроков → 19 раундов'));
    await page.locator('#playersMinus').click();
    assert.equal(await page.locator('#playersInput').inputValue(), '19');
    assert.equal(await textOf('#playersRemaining'), '19');
    assert.equal(await textOf('#roundNumber'), '01');
    assert.ok((await textOf('#playersHint')).includes('19 игроков → 18 раундов'));
    assert.ok((await textOf('#controlsNote')).includes('15 сек'));

    await page.locator('#playersInput').fill('25');
    await page.locator('#playersInput').press('Enter');
    await page.waitForFunction(() => document.getElementById('playersInput').value === '25');
    assert.ok((await textOf('#playersHint')).includes('25 игроков → 24 раунда'));
    assert.ok((await textOf('#playersHint')).includes('Тем в колоде: 25') === false);

    await page.locator('#playersInput').fill('27');
    await page.locator('#playersInput').press('Enter');
    await page.waitForFunction(() => document.getElementById('playersInput').value === '27');
    const reshuffleHint = await textOf('#playersHint');
    assert.ok(reshuffleHint.includes('27 игроков → 26 раундов'));
    assert.ok(reshuffleHint.includes('Тем в колоде: 25'));
    assert.ok(reshuffleHint.includes('перемешается заново'));

    await page.locator('#playersPlus').click();
    assert.equal(await page.locator('#playersInput').inputValue(), '28');
    await page.locator('#playersMinus').click();
    assert.equal(await page.locator('#playersInput').inputValue(), '27');

    await page.locator('#playersInput').fill('3');
    await page.locator('#playersInput').press('Enter');
    await page.waitForFunction(() => document.getElementById('playersInput').value === '3');
    assert.equal(await textOf('#playersRemaining'), '3');
    assert.equal(await textOf('#roundNumber'), '01');
    assert.ok((await textOf('#playersHint')).includes('3 игрока → 2 раунда'));
    assert.equal(await page.locator('#playersMinus').isEnabled(), true);
    assert.equal(await page.locator('#playersPlus').isEnabled(), true);
    const saved = await page.evaluate(() => JSON.parse(localStorage.getItem('skalobomba.settings.v1')));
    assert.equal(saved.players, 3);
    assert.equal(saved.minSeconds, 15);
    assert.equal(saved.maxSeconds, 15);
  });

  await step('Звук: переключатель в настройках и быстрая кнопка синхронизированы', async () => {
    await page.locator('label.switch').first().click();
    assert.equal(await page.locator('#soundToggle').isChecked(), false);
    assert.equal(await page.locator('#quickSoundBtn').getAttribute('aria-pressed'), 'false');
    assert.equal(await page.locator('#quickSoundBtn').getAttribute('aria-label'), 'Включить звук');
    assert.equal(await page.locator('#quickSoundBtn').evaluate((element) => element.classList.contains('is-muted')), true);
    assert.equal(await page.evaluate(() => JSON.parse(localStorage.getItem('skalobomba.settings.v1')).sound), false);
    await page.locator('label.switch').first().click();
    assert.equal(await page.locator('#soundToggle').isChecked(), true);
    assert.equal(await page.locator('#quickSoundBtn').getAttribute('aria-pressed'), 'true');
    assert.equal(await page.evaluate(() => JSON.parse(localStorage.getItem('skalobomba.settings.v1')).sound), true);
    if (await page.locator('#vibrationRow').isVisible()) {
      const vibrationSwitch = page.locator('#vibrationRow .switch');
      const original = await page.locator('#vibrationToggle').isChecked();
      await vibrationSwitch.click();
      assert.notEqual(await page.locator('#vibrationToggle').isChecked(), original);
      await vibrationSwitch.click();
      assert.equal(await page.locator('#vibrationToggle').isChecked(), original);
    }
  });

  await step('Настройки закрываются, а после перезагрузки сохраняются', async () => {
    await closeSettings();
    assert.equal(await page.locator('#app').getAttribute('data-phase'), 'ready');
    assert.equal(await textOf('#playersRemaining'), '3');
    assert.equal(await textOf('#deckBadge'), '25');
    assert.equal(await page.locator('#startBtn').isEnabled(), true);

    await page.reload({ waitUntil: 'networkidle' });
    await page.evaluate(() => document.fonts.ready);
    assert.equal(await textOf('#playersRemaining'), '3');
    assert.equal(await textOf('#deckBadge'), '25');
    assert.ok((await textOf('#controlsNote')).includes('15 сек'));
    await openSettings();
    assert.equal(await page.locator('#playersInput').inputValue(), '3');
    assert.equal(await page.locator('#minRange').inputValue(), '15');
    assert.equal(await page.locator('#maxRange').inputValue(), '15');
    assert.equal(await page.locator('#allThemesCount').innerText(), '25');
    assert.equal(await page.locator('#customThemesList .custom-theme').count(), 1);
    assert.equal((await page.locator('.custom-theme__text').first().innerText()).trim(), 'Что кричит тренер');
    await closeSettings();
  });

  const themeBeforeRound = await textOf('#themeText');
  let themeAfterFirstElimination = '';

  await step('Старт, пауза, возобновление: таймер не идёт на паузе и не показывает цифры', async () => {
    await page.locator('#startBtn').click();
    await waitForPhase('running');
    assert.equal(await page.locator('#startBtn').isDisabled(), true);
    assert.equal(await page.locator('#pauseBtn').isEnabled(), true);
    assert.equal(await page.locator('#eliminateBtn').isEnabled(), true);
    assert.equal(await textOf('#statusText'), 'Фитиль горит — передавайте бомбу');
    assert.equal(/\d/.test(await textOf('#statusText')), false, 'в статусе не должно быть цифр таймера');
    assert.equal(await textOf('#themeText'), themeBeforeRound);

    await page.waitForTimeout(1250);
    await page.locator('#pauseBtn').click();
    await waitForPhase('paused');
    assert.equal(await textOf('#statusText'), 'Пауза — таймер остановлен');
    assert.equal(await page.locator('#startLabel').innerText(), 'Продолжить');
    assert.equal(await page.locator('#pauseBtn').isDisabled(), true);
    assert.equal(await page.locator('#startBtn').isEnabled(), true);
    await page.waitForTimeout(1200);
    assert.equal(await page.locator('#app').getAttribute('data-phase'), 'paused', 'на паузе взрыв не должен происходить');
    assert.equal(await textOf('#themeText'), themeBeforeRound);
    assert.equal(/\d/.test(await textOf('#statusText')), false);

    await page.locator('#startBtn').click();
    await waitForPhase('running');
    assert.equal(await page.locator('#startBtn').isDisabled(), true);
    assert.equal(await page.locator('#pauseBtn').isEnabled(), true);
    assert.equal(await textOf('#statusText'), 'Фитиль горит — передавайте бомбу');
    const audioProbe = await page.evaluate(() => ({
      contexts: window.__audioProbe.contexts.length,
      state: window.__audioProbe.contexts[0] ? window.__audioProbe.contexts[0].state : null,
      oscillators: window.__audioProbe.oscillatorStarts,
      buffers: window.__audioProbe.bufferStarts,
    }));
    assert.ok(audioProbe.contexts >= 1, 'Web Audio должен инициализироваться после касания «Старт»');
    assert.equal(audioProbe.state, 'running');
    assert.ok(audioProbe.oscillators >= 2, 'обычные тики должны создавать звуковые осцилляторы');
    assert.ok(audioProbe.buffers >= 2, 'поджиг и тики должны использовать шумовые щелчки');
  });

  await step('Последние 10 секунд: ускорение, нерегулярные тики и пауза в ускоренной фазе', async () => {
    await page.waitForSelector('#app.is-urgent', { timeout: 7000 });
    assert.ok((await textOf('#statusText')).includes('Фитиль разгорается'));
    assert.equal(/\d/.test(await textOf('#statusText')), false, 'ускорение не должно раскрывать секунды');
    assert.equal(await page.locator('#app').evaluate((element) => element.classList.contains('is-urgent')), true);

    // Частота появления искр и ускоренных тиков проверяется косвенно по CSS-анимации.
    const animationState = await page.evaluate(() => {
      const flame = getComputedStyle(document.querySelector('.flame'));
      const spark = getComputedStyle(document.querySelector('.spark'));
      const pulse = getComputedStyle(document.querySelector('.stage__glow'));
      return {
        flameDuration: parseFloat(flame.animationDuration),
        sparkPlayState: spark.animationPlayState,
        glowDuration: parseFloat(pulse.animationDuration),
      };
    });
    assert.ok(animationState.flameDuration <= 0.25, 'пламя должно чаще колебаться в ускоренной фазе');
    assert.ok(animationState.glowDuration <= 1.1, 'свечение должно пульсировать быстрее');
    assert.equal(animationState.sparkPlayState, 'running');
    await page.waitForTimeout(550);
    await shot('urgent-412.png');

    await page.locator('#pauseBtn').click();
    await waitForPhase('paused');
    assert.equal(await page.locator('#app').evaluate((element) => element.classList.contains('is-urgent')), true);
    const pausedFlame = await page.evaluate(() => getComputedStyle(document.querySelector('.flame')).animationPlayState);
    assert.equal(pausedFlame, 'paused', 'на паузе анимация пламени должна замирать');
    await page.waitForTimeout(850);
    assert.equal(await page.locator('#app').getAttribute('data-phase'), 'paused');
    await page.locator('#startBtn').click();
    await waitForPhase('running');
    assert.equal(await page.locator('#app').evaluate((element) => element.classList.contains('is-urgent')), true);
  });

  await step('Взрыв: анимация, звук без ошибок, статус и ручное подтверждение выбывания', async () => {
    await page.waitForFunction(() => document.getElementById('app').dataset.phase === 'exploded', null, {
      timeout: 14000,
    });
    assert.equal(await textOf('#statusText'), 'Взрыв! Нажмите «Игрок выбыл»');
    assert.equal(await textOf('#startLabel'), 'БАБАХ!');
    assert.equal(await page.locator('#startBtn').isDisabled(), true);
    assert.equal(await page.locator('#pauseBtn').isDisabled(), true);
    assert.equal(await page.locator('#eliminateBtn').isEnabled(), true);
    assert.equal(await page.locator('#app').evaluate((element) => element.classList.contains('is-urgent')), false);
    assert.equal(await textOf('#playersRemaining'), '3', 'игрок выбывает только после нажатия кнопки');
    assert.equal(await textOf('#roundNumber'), '01');
    assert.equal(await page.locator('#eliminateBtn').evaluate((element) => element === document.activeElement), true);
    await page.waitForTimeout(430);
    const blast = await page.evaluate(() => {
      const word = document.querySelector('.blast__word');
      const style = getComputedStyle(word);
      const rect = word.getBoundingClientRect();
      return { opacity: parseFloat(style.opacity), width: rect.width, height: rect.height, animation: style.animationName };
    });
    assert.ok(blast.opacity > 0.3, 'надпись «БАБАХ!» должна быть видна после взрыва');
    assert.ok(blast.width > 150 && blast.height > 30);
    const audioAfterExplosion = await page.evaluate(() => ({
      contexts: window.__audioProbe.contexts.length,
      oscillators: window.__audioProbe.oscillatorStarts,
      buffers: window.__audioProbe.bufferStarts,
    }));
    assert.ok(audioAfterExplosion.contexts >= 1);
    assert.ok(audioAfterExplosion.oscillators >= 8, 'тиканье и низкий удар взрыва должны озвучиваться');
    assert.ok(audioAfterExplosion.buffers >= 5, 'взрыв должен добавлять шумовые слои');
    await shot('exploded-412.png');
    await assertNoOverflow('экран взрыва');
  });

  await step('«Игрок выбыл»: счётчик уменьшается, открывается новая уникальная тема', async () => {
    await page.locator('#eliminateBtn').click();
    await waitForPhase('ready');
    assert.equal(await textOf('#playersRemaining'), '2');
    assert.equal(await page.locator('#playersUnit').innerText(), 'игрока');
    assert.equal(await textOf('#roundNumber'), '02');
    assert.equal(await textOf('#statusText'), 'Игрок выбыл · осталось 2');
    themeAfterFirstElimination = await textOf('#themeText');
    assert.notEqual(themeAfterFirstElimination, themeBeforeRound);
    assert.equal(await page.locator('#startBtn').isEnabled(), true);
    assert.equal(await page.locator('#pauseBtn').isDisabled(), true);
    assert.equal(await page.locator('#eliminateBtn').isDisabled(), true);
    assert.equal(await page.locator('#newRoundBtn').isEnabled(), true);
    assert.equal(await textOf('#deckBadge'), '25');
    assert.equal(await page.locator('#themeCard').evaluate((element) => element.classList.contains('is-entering')), true);
  });

  await step('«Новый раунд» в ожидании меняет тему, не уменьшая число игроков', async () => {
    await page.locator('#newRoundBtn').click();
    await waitForPhase('ready');
    assert.equal(await textOf('#playersRemaining'), '2');
    assert.equal(await textOf('#roundNumber'), '03');
    assert.equal(await textOf('#statusText'), 'Новая тема готова — можно стартовать');
    assert.notEqual(await textOf('#themeText'), themeAfterFirstElimination);
    assert.equal(await page.locator('#eliminateBtn').isDisabled(), true);
  });

  await step('Подтверждения: отмена возобновляет таймер, а новый раунд не выбивает игрока', async () => {
    await page.locator('#startBtn').click();
    await waitForPhase('running');
    await page.waitForTimeout(300);
    await page.locator('#eliminateBtn').click();
    await page.waitForSelector('#confirmDialog[open]');
    await page.waitForTimeout(120);
    assert.equal(await page.locator('#app').getAttribute('data-phase'), 'paused', 'на время подтверждения таймер должен быть на паузе');
    assert.ok((await textOf('#confirmText')).includes('2 → 1'));
    await shot('confirm-412.png');
    await page.locator('#confirmCancel').click();
    await page.waitForSelector('#confirmDialog:not([open])', { state: 'attached' });
    await waitForPhase('running');
    assert.equal(await textOf('#statusText'), 'Фитиль горит — передавайте бомбу');

    const roundBeforeCancel = await textOf('#roundNumber');
    await page.locator('#newRoundBtn').click();
    await page.waitForSelector('#confirmDialog[open]');
    await page.waitForTimeout(120);
    assert.equal(await page.locator('#app').getAttribute('data-phase'), 'paused');
    assert.equal(await textOf('#confirmTitle'), 'Начать новый раунд?');
    await page.locator('#confirmCancel').click();
    await page.waitForSelector('#confirmDialog:not([open])', { state: 'attached' });
    await waitForPhase('running');
    assert.equal(await textOf('#roundNumber'), roundBeforeCancel);
    await page.waitForTimeout(700);
    assert.equal(await page.locator('#app').getAttribute('data-phase'), 'running');

    // Подтверждённый новый раунд: тема меняется, игроки остаются, таймер остановлен.
    await page.locator('#newRoundBtn').click();
    await page.waitForSelector('#confirmDialog[open]');
    await page.locator('#confirmOk').click();
    await page.waitForSelector('#confirmDialog:not([open])', { state: 'attached' });
    await waitForPhase('ready');
    assert.equal(await textOf('#playersRemaining'), '2');
    assert.equal(await textOf('#roundNumber'), String(Number(roundBeforeCancel) + 1).padStart(2, '0'));
    assert.equal(await page.locator('#startBtn').isEnabled(), true);
    assert.equal(await page.locator('#newRoundBtn').isEnabled(), true);
    await page.waitForTimeout(500);
    assert.equal(await page.locator('#app').getAttribute('data-phase'), 'ready', 'после подтверждения таймер не должен возобновляться сам');
  });

  await step('Автопауза при сворачивании экрана и ручное продолжение', async () => {
    await page.locator('#startBtn').click();
    await waitForPhase('running');
    await page.waitForTimeout(300);
    await page.evaluate(() => {
      Object.defineProperty(document, 'hidden', { configurable: true, get: () => true });
      document.dispatchEvent(new Event('visibilitychange'));
    });
    await waitForPhase('paused');
    assert.equal(await textOf('#statusText'), 'Пауза — экран был свёрнут');
    await page.waitForTimeout(650);
    assert.equal(await page.locator('#app').getAttribute('data-phase'), 'paused');
    await page.evaluate(() => {
      delete document.hidden;
      document.dispatchEvent(new Event('visibilitychange'));
    });
    await page.waitForTimeout(300);
    assert.equal(await page.locator('#app').getAttribute('data-phase'), 'paused', 'после возврата игра ждёт ручного продолжения');
    await page.locator('#startBtn').click();
    await waitForPhase('running');
    assert.equal(await page.locator('#startBtn').isDisabled(), true);
    await page.locator('#pauseBtn').click();
    await waitForPhase('paused');
  });

  await step('Досрочное выбывание и финал: победитель, статистика и новая игра', async () => {
    const beforeCount = Number(await textOf('#playersRemaining'));
    await page.locator('#eliminateBtn').click();
    await page.waitForSelector('#confirmDialog[open]');
    assert.equal(await page.locator('#app').getAttribute('data-phase'), 'paused');
    assert.ok((await textOf('#confirmText')).includes(beforeCount + ' → ' + (beforeCount - 1)));
    await page.locator('#confirmOk').click();
    await waitForPhase('finished');
    await page.waitForSelector('#resultDialog[open]');
    await page.waitForTimeout(500);
    assert.equal(await textOf('#playersRemaining'), '1');
    assert.equal(await textOf('#resultTitle'), 'Победитель определён!');
    assert.equal(await textOf('#resultPlayers'), '3');
    assert.equal(await textOf('#resultRounds'), '4');
    assert.equal(await textOf('#resultThemes'), '25');
    assert.equal(await textOf('#statusText'), 'Партия окончена — победитель определён');
    const resultLayout = await page.evaluate(() => {
      const card = document.querySelector('.result-card').getBoundingClientRect();
      return { x: card.x, y: card.y, w: card.width, h: card.height, vw: innerWidth, vh: innerHeight };
    });
    assert.ok(resultLayout.x >= 0 && resultLayout.y >= 0);
    assert.ok(resultLayout.x + resultLayout.w <= resultLayout.vw + 1);
    assert.ok(resultLayout.y + resultLayout.h <= resultLayout.vh + 1, 'карточка победителя должна целиком помещаться на экране');
    await shot('result-412.png');
    await assertNoOverflow('окно победителя');

    await page.locator('#playAgainBtn').click();
    await page.waitForSelector('#resultDialog:not([open])', { state: 'attached' });
    await waitForPhase('ready');
    assert.equal(await textOf('#playersRemaining'), '3');
    assert.equal(await page.locator('#playersUnit').innerText(), 'игрока');
    assert.equal(await textOf('#roundNumber'), '01');
    assert.equal(await textOf('#deckBadge'), '25');
    assert.equal(await page.locator('#startBtn').isEnabled(), true);
    assert.equal(await page.locator('#pauseBtn').isDisabled(), true);
    assert.equal(await page.locator('#eliminateBtn').isDisabled(), true);
    assert.equal(await page.locator('#newRoundBtn').isEnabled(), true);
    assert.equal(await textOf('#statusText'), 'Фитиль готов к старту');
    assert.equal(await page.locator('#startLabel').innerText(), 'Старт');
  });

  await step('PWA: манифест, service worker, офлайн-перезагрузка и локальные шрифты', async () => {
    const manifestResponse = await context.request.get(new URL('manifest.webmanifest', BASE).href);
    assert.equal(manifestResponse.status(), 200);
    const manifest = await manifestResponse.json();
    assert.equal(manifest.short_name, 'СкалоБомба');
    assert.equal(manifest.display, 'standalone');
    assert.equal(manifest.orientation, 'portrait');
    assert.ok(manifest.icons.some((icon) => icon.src.includes('icon-maskable-512.png') && icon.purpose === 'maskable'));
    for (const icon of manifest.icons) {
      const iconResponse = await context.request.get(new URL(icon.src, BASE).href);
      assert.equal(iconResponse.status(), 200, 'иконка манифеста должна существовать: ' + icon.src);
      assert.ok((await iconResponse.body()).length > 1000);
    }
    const cdp = await context.newCDPSession(page);
    const manifestInfo = await cdp.send('Page.getAppManifest');
    assert.equal(manifestInfo.errors.length, 0, 'Chrome не должен находить ошибок в манифесте');
    assert.ok(manifestInfo.url.includes('manifest.webmanifest'));

    const swReady = await page.evaluate(async () => {
      const registration = await navigator.serviceWorker.ready;
      return { active: Boolean(registration.active), scope: registration.scope };
    });
    assert.equal(swReady.active, true);
    assert.ok(swReady.scope.startsWith(BASE.replace(/\/$/, '')));

    // Повторная загрузка нужна, чтобы страницей управлял активированный service worker.
    await page.reload({ waitUntil: 'networkidle' });
    await page.waitForFunction(() => Boolean(navigator.serviceWorker.controller));
    const cacheInfo = await page.evaluate(async () => {
      const keys = await caches.keys();
      const key = keys.find((name) => name.startsWith('skalobomba-'));
      if (!key) return null;
      const cache = await caches.open(key);
      return { key, count: (await cache.keys()).length };
    });
    assert.ok(cacheInfo && cacheInfo.key.startsWith('skalobomba-'));
    assert.ok(cacheInfo.count >= 19, 'оболочка приложения должна быть сохранена в кэш: ' + JSON.stringify(cacheInfo));

    await context.setOffline(true);
    try {
      await page.reload({ waitUntil: 'domcontentloaded', timeout: 15000 });
      await page.waitForSelector('#themeText');
      await page.waitForFunction(() => document.getElementById('themeText').textContent.trim().length > 0);
      await page.evaluate(() => document.fonts.ready);
      await waitForPhase('ready', 5000);
      assert.equal(await textOf('#playersRemaining'), '3');
      assert.equal(await textOf('#deckBadge'), '25');
      assert.equal(await page.locator('#startBtn').isEnabled(), true);
      assert.equal(await page.evaluate(() => document.fonts.check('800 27px Onest')), true);
      assert.equal(await page.evaluate(() => document.fonts.check('700 16px Unbounded')), true);
      await assertNoOverflow('офлайн-экран');
      await shot('offline-412.png');
      await page.locator('#startBtn').click();
      await waitForPhase('running');
      assert.equal(await textOf('#statusText'), 'Фитиль горит — передавайте бомбу');
      await page.locator('#pauseBtn').click();
      await waitForPhase('paused');
    } finally {
      await context.setOffline(false);
    }
  });

  await context.close();
}

async function testResponsive(label, width, height, options) {
  const config = options || {};
  return step('Адаптивность ' + label + ': без горизонтальной прокрутки, управление на экране', async () => {
    const context = await browser.newContext({
      viewport: { width, height },
      deviceScaleFactor: 2,
      isMobile: true,
      hasTouch: true,
      locale: 'ru-RU',
    });
    const target = await context.newPage();
    const errorsBefore = consoleErrors.length;
    attachErrorListeners(target);
    try {
      await target.goto(BASE, { waitUntil: 'networkidle' });
      await target.evaluate(() => document.fonts.ready);
      const info = await target.evaluate(() => {
        const rect = (selector) => document.querySelector(selector).getBoundingClientRect();
        const controls = rect('#controls');
        const theme = rect('#themeCard');
        const start = rect('#startBtn');
        const pause = rect('#pauseBtn');
        const playfield = rect('#stagePlayfield');
        return {
          vw: innerWidth,
          vh: innerHeight,
          scrollWidth: Math.max(document.documentElement.scrollWidth, document.body.scrollWidth),
          scrollHeight: document.documentElement.scrollHeight,
          controls: { top: controls.top, bottom: controls.bottom },
          theme: { top: theme.top, bottom: theme.bottom, height: theme.height },
          startH: start.height,
          pauseH: pause.height,
          playfieldH: playfield.height,
          brandTagline: getComputedStyle(document.querySelector('.brand__tagline')).display,
          noteDisplay: getComputedStyle(document.querySelector('#controlsNote')).display,
          appMinHeight: getComputedStyle(document.getElementById('app')).minHeight,
        };
      });
      assert.ok(info.scrollWidth <= info.vw + 1, label + ': горизонтальная прокрутка');
      assert.ok(info.controls.bottom <= info.vh + 1, label + ': нижние кнопки обрезаны (' + JSON.stringify(info) + ')');
      assert.ok(info.theme.bottom < info.controls.top, label + ': тема перекрывает управление');
      assert.ok(info.startH >= 54 && info.pauseH >= 54, label + ': кнопки слишком маленькие');
      assert.ok(info.playfieldH >= 165, label + ': сцена с бомбой слишком низкая');
      assert.ok(info.theme.height >= 90, label + ': карточка темы слишком маленькая');
      if (config.screenshot) {
        await target.screenshot({ path: path.join(PREVIEWS, config.screenshot), type: 'png' });
      }
      assert.equal(consoleErrors.length, errorsBefore, label + ': ошибки в консоли');
      if (config.extra) await config.extra(target);
    } finally {
      await context.close();
    }
  });
}

async function runResponsiveScenarios() {
  await testResponsive('360×740', 360, 740, { screenshot: 'initial-360x740.png' });
  await testResponsive('360×640', 360, 640, { screenshot: 'initial-360x640.png' });
  await testResponsive('393×852', 393, 852);
  await testResponsive('412×830', 412, 830);
  await testResponsive('412×915', 412, 915);
}

async function runSafeAreaScenario() {
  await step('Безопасные зоны: вырез сверху и системная панель снизу не перекрывают игру', async () => {
    const context = await browser.newContext({
      viewport: { width: 412, height: 915 },
      deviceScaleFactor: 2,
      isMobile: true,
      hasTouch: true,
      locale: 'ru-RU',
    });
    const target = await context.newPage();
    attachErrorListeners(target);
    try {
      const client = await context.newCDPSession(target);
      await client.send('Emulation.setSafeAreaInsetsOverride', {
        insets: { top: 42, bottom: 24, left: 0, right: 0 },
      });
      await target.goto(BASE, { waitUntil: 'networkidle' });
      await target.evaluate(() => document.fonts.ready);
      await target.waitForTimeout(250);
      const info = await target.evaluate(() => {
        const appStyle = getComputedStyle(document.getElementById('app'));
        const rect = (selector) => {
          const box = document.querySelector(selector).getBoundingClientRect();
          return { top: box.top, bottom: box.bottom, left: box.left, right: box.right };
        };
        return {
          vw: innerWidth,
          vh: innerHeight,
          scrollWidth: Math.max(document.documentElement.scrollWidth, document.body.scrollWidth),
          paddingTop: appStyle.paddingTop,
          paddingBottom: appStyle.paddingBottom,
          topbar: rect('.topbar'),
          controls: rect('#controls'),
          skip: rect('.skip-link'),
        };
      });
      assert.equal(info.paddingTop, '51px', 'верхний safe-area должен добавляться к отступу приложения');
      assert.equal(info.paddingBottom, '33px', 'нижний safe-area должен добавляться к отступу приложения');
      assert.ok(info.topbar.top >= 42, 'шапка должна начинаться ниже выреза камеры');
      assert.ok(info.controls.bottom <= info.vh - 24 + 1, 'кнопки должны быть выше системной панели');
      assert.ok(info.skip.bottom <= 0, 'скрытая ссылка для клавиатуры не должна вылезать в область выреза');
      assert.ok(info.scrollWidth <= info.vw + 1, 'safe-area не должна вызывать горизонтальную прокрутку');
      await target.screenshot({ path: path.join(PREVIEWS, 'safearea-412.png'), type: 'png' });

      await target.locator('#settingsBtn').click();
      await target.waitForSelector('#settingsDialog[open]');
      await target.waitForTimeout(350);
      const sheetInfo = await target.evaluate(() => {
        const rect = (selector) => {
          const box = document.querySelector(selector).getBoundingClientRect();
          return { top: box.top, bottom: box.bottom, left: box.left, right: box.right };
        };
        return {
          vh: innerHeight,
          vw: innerWidth,
          sheet: rect('#settingsDialog .sheet'),
          closeButton: rect('#settingsDialog .icon-button'),
          doneButton: rect('#settingsDone'),
        };
      });
      assert.ok(sheetInfo.sheet.top >= 42, 'панель настроек не должна заходить под вырез');
      assert.ok(sheetInfo.closeButton.top >= 42);
      assert.ok(sheetInfo.doneButton.bottom <= sheetInfo.vh - 24 + 1, 'кнопка «Готово» должна быть выше системной панели');
      assert.ok(sheetInfo.sheet.left >= 0 && sheetInfo.sheet.right <= sheetInfo.vw + 1);
      await target.locator('#settingsDone').click();
      await target.waitForSelector('#settingsDialog:not([open])', { state: 'attached' });
    } finally {
      await context.close();
    }
  });
}

async function runReducedMotionScenario() {
  await step('Режим уменьшенной анимации: декор остановлен, управление работает', async () => {
    const context = await browser.newContext({
      viewport: { width: 412, height: 915 },
      deviceScaleFactor: 2,
      isMobile: true,
      hasTouch: true,
      reducedMotion: 'reduce',
      locale: 'ru-RU',
    });
    const target = await context.newPage();
    try {
      await target.goto(BASE, { waitUntil: 'networkidle' });
      await target.evaluate(() => document.fonts.ready);
      const states = await target.evaluate(() => {
        const animation = (selector) => getComputedStyle(document.querySelector(selector)).animationName;
        return {
          rig: animation('.bomb-rig'),
          flame: animation('.flame'),
          glow: animation('.stage__glow'),
          smoke: animation('.smoke__wisp'),
        };
      });
      assert.equal(states.rig, 'none');
      assert.equal(states.flame, 'none');
      assert.equal(states.glow, 'none');
      assert.equal(states.smoke, 'none');
      await target.locator('#startBtn').click();
      await target.waitForFunction(() => document.getElementById('app').dataset.phase === 'running');
      const runningStates = await target.evaluate(() => {
        const animation = (selector) => getComputedStyle(document.querySelector(selector)).animationName;
        return {
          rig: animation('.bomb-rig'),
          flame: animation('.flame'),
          status: document.getElementById('statusText').textContent,
        };
      });
      assert.equal(runningStates.rig, 'none');
      assert.equal(runningStates.flame, 'none');
      assert.equal(runningStates.status, 'Фитиль горит — передавайте бомбу');
      await target.locator('#pauseBtn').click();
      await target.waitForFunction(() => document.getElementById('app').dataset.phase === 'paused');
      assert.ok((await target.locator('#eliminateBtn').isEnabled()));
    } finally {
      await context.close();
    }
  });
}

async function main() {
  if (!CHROME) throw new Error('Не найден Chrome/Edge. Укажите путь в переменной CHROME_PATH.');
  await ensureServer();
  browser = await chromium.launch({
    executablePath: CHROME,
    headless: true,
    args: ['--no-sandbox', '--disable-gpu'],
  });
  try {
    console.log('Сценарий 1: интерфейс, настройки, игровой цикл и PWA (412×915)');
    await runDesktopLikeScenario();
    console.log('\nСценарий 2: адаптивность');
    await runResponsiveScenarios();
    console.log('\nСценарий 3: безопасные зоны и доступность');
    await runSafeAreaScenario();
    await runReducedMotionScenario();

    if (consoleErrors.length) {
      throw new Error('Ошибки браузера:\n' + consoleErrors.join('\n'));
    }
    console.log('\nГотово: ' + results.length + ' проверок, ошибок браузера нет.');
  } finally {
    if (browser) await browser.close();
    if (serverProcess) {
      serverProcess.kill();
      await Promise.race([once(serverProcess, 'exit'), new Promise((resolve) => setTimeout(resolve, 1500))]);
    }
  }
}

main().catch(function (error) {
  console.error('\nE2E остановлен с ошибкой:\n' + (error.stack || error));
  process.exitCode = 1;
});
