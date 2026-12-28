/* СкалоБомба — интерфейс, таймер раунда, настройки и звук. */
(function () {
  'use strict';

  const STORAGE_KEY = 'skalobomba.settings.v1';
  const { builtin } = window.BombThemes;
  const E = window.BombEngine;
  const { SoundEngine } = window.BombAudio;

  const byId = (id) => document.getElementById(id);
  const dom = {
    app: byId('app'),
    themeCard: byId('themeCard'),
    themeText: byId('themeText'),
    roundNumber: byId('roundNumber'),
    playersRemaining: byId('playersRemaining'),
    playersUnit: byId('playersUnit'),
    deckBadge: byId('deckBadge'),
    statusText: byId('statusText'),
    startBtn: byId('startBtn'),
    startKicker: byId('startKicker'),
    startLabel: byId('startLabel'),
    pauseBtn: byId('pauseBtn'),
    newRoundBtn: byId('newRoundBtn'),
    eliminateBtn: byId('eliminateBtn'),
    eliminateLabel: byId('eliminateLabel'),
    controlsNote: byId('controlsNote'),
    quickSoundBtn: byId('quickSoundBtn'),
    rulesBtn: byId('rulesBtn'),
    settingsBtn: byId('settingsBtn'),
    rulesDialog: byId('rulesDialog'),
    settingsDialog: byId('settingsDialog'),
    settingsBody: byId('settingsBody'),
    settingsDone: byId('settingsDone'),
    confirmDialog: byId('confirmDialog'),
    confirmTitle: byId('confirmTitle'),
    confirmText: byId('confirmText'),
    confirmOk: byId('confirmOk'),
    confirmCancel: byId('confirmCancel'),
    resultDialog: byId('resultDialog'),
    resultClose: byId('resultClose'),
    resultRounds: byId('resultRounds'),
    resultPlayers: byId('resultPlayers'),
    resultThemes: byId('resultThemes'),
    playAgainBtn: byId('playAgainBtn'),
    resultSettingsBtn: byId('resultSettingsBtn'),
    playersMinus: byId('playersMinus'),
    playersPlus: byId('playersPlus'),
    playersInput: byId('playersInput'),
    playersRange: byId('playersRange'),
    playersHint: byId('playersHint'),
    minRange: byId('minRange'),
    maxRange: byId('maxRange'),
    minValue: byId('minValue'),
    maxValue: byId('maxValue'),
    timeHint: byId('timeHint'),
    soundToggle: byId('soundToggle'),
    vibrationToggle: byId('vibrationToggle'),
    settingsDeckBadge: byId('settingsDeckBadge'),
    addThemeForm: byId('addThemeForm'),
    newThemeInput: byId('newThemeInput'),
    themeError: byId('themeError'),
    customCount: byId('customCount'),
    customThemesList: byId('customThemesList'),
    customEmpty: byId('customEmpty'),
    allThemesDetails: byId('allThemesDetails'),
    allThemesCount: byId('allThemesCount'),
    allThemesList: byId('allThemesList'),
    settingsFootnote: byId('settingsFootnote'),
    vibrationRow: byId('vibrationRow'),
  };

  const audio = new SoundEngine();
  let settings = loadSettings();
  audio.setEnabled(settings.sound);

  let game = null;
  let phase = 'ready';
  let lastEvent = 'fresh';
  let urgent = false;
  let confirmAction = null;
  let confirmResume = false;
  let resultTimeout = null;
  let shakeTimeout = null;
  let storageAvailable = true;
  let newCustomId = null;
  let hudRendered = false;
  let playersBumped = false;
  let newThemesAnnouncer = null;

  const timer = new E.RoundTimer({
    onTick: function (tick) {
      audio.playTick(Boolean(tick.urgent));
    },
    onUrgentChange: function (value) {
      urgent = Boolean(value);
      dom.app.classList.toggle('is-urgent', urgent);
      renderStatus();
    },
    onExplode: handleExplosion,
  });

  /* ------------------------------------------------------------------------
     Хранилище настроек
     ------------------------------------------------------------------------ */

  function loadSettings() {
    try {
      const raw = window.localStorage.getItem(STORAGE_KEY);
      if (!raw) return E.sanitizeSettings({}, builtin);
      return E.sanitizeSettings(JSON.parse(raw), builtin);
    } catch (error) {
      storageAvailable = false;
      return E.sanitizeSettings({}, builtin);
    }
  }

  function persistSettings() {
    try {
      window.localStorage.setItem(STORAGE_KEY, JSON.stringify(settings));
      storageAvailable = true;
    } catch (error) {
      storageAvailable = false;
    }
    if (dom.settingsFootnote) {
      dom.settingsFootnote.textContent = storageAvailable
        ? 'Настройки сохраняются на этом устройстве. Игра работает без интернета.'
        : 'Не удалось сохранить настройки в этом браузере — они действуют до перезагрузки.';
    }
  }

  function activeThemes() {
    return [...builtin, ...settings.customThemes];
  }

  /* ------------------------------------------------------------------------
     Вспомогательные функции
     ------------------------------------------------------------------------ */

  function pluralRu(count, forms) {
    const n = Math.abs(Number(count));
    const lastTwo = n % 100;
    const lastOne = n % 10;
    if (lastOne === 1 && lastTwo !== 11) return forms[0];
    if (lastOne >= 2 && lastOne <= 4 && (lastTwo < 12 || lastTwo > 14)) return forms[1];
    return forms[2];
  }

  function playersWord(count) {
    return pluralRu(count, ['игрок', 'игрока', 'игроков']);
  }

  function roundsWord(count) {
    return pluralRu(count, ['раунд', 'раунда', 'раундов']);
  }

  function restartAnimation(element, className) {
    element.classList.remove(className);
    void element.offsetWidth;
    element.classList.add(className);
  }

  function vibrate(pattern) {
    if (!settings.vibration || typeof navigator.vibrate !== 'function') return;
    try {
      navigator.vibrate(pattern);
    } catch (error) {
      /* вибрация не критична для игры */
    }
  }

  function announce(message) {
    if (!newThemesAnnouncer) return;
    newThemesAnnouncer.textContent = '';
    window.setTimeout(function () {
      newThemesAnnouncer.textContent = message;
    }, 30);
  }

  function setPhase(nextPhase) {
    phase = nextPhase;
    dom.app.dataset.phase = nextPhase;
  }

  /* ------------------------------------------------------------------------
     Игровой цикл
     ------------------------------------------------------------------------ */

  function createGame(message, animate) {
    window.clearTimeout(resultTimeout);
    timer.stop();
    urgent = false;
    dom.app.classList.remove('is-urgent', 'is-shaking');
    game = new E.Game({ themes: activeThemes(), players: settings.players });
    lastEvent = message || 'fresh';
    setPhase('ready');
    renderTheme(animate !== false);
    updateUI();
  }

  function renderTheme(animate) {
    const text = game.currentTheme.text;
    if (dom.themeText.textContent !== text) dom.themeText.textContent = text;
    if (animate) restartAnimation(dom.themeCard, 'is-entering');
  }

  function renderHud() {
    const roundText = String(game.roundNumber).padStart(2, '0');
    if (dom.roundNumber.textContent !== roundText) {
      dom.roundNumber.textContent = roundText;
      if (hudRendered) restartAnimation(dom.roundNumber, 'is-bumped');
    }

    const playersText = String(game.playersRemaining);
    if (dom.playersRemaining.textContent !== playersText) {
      dom.playersRemaining.textContent = playersText;
      if (hudRendered) restartAnimation(dom.playersRemaining, 'is-bumped');
    }
    dom.playersUnit.textContent = playersWord(game.playersRemaining);
    dom.deckBadge.textContent = String(game.activeThemeCount);
    hudRendered = true;
  }

  function updateUI() {
    renderHud();
    if (dom.themeText.textContent !== game.currentTheme.text) {
      dom.themeText.textContent = game.currentTheme.text;
    }
    renderStatus();
    renderControls();
    syncSoundButtons();
  }

  function renderStatus() {
    let message;
    if (phase === 'running') {
      message = urgent ? 'Фитиль разгорается — быстрее!' : 'Фитиль горит — передавайте бомбу';
    } else if (phase === 'paused') {
      message = lastEvent === 'hidden' ? 'Пауза — экран был свёрнут' : 'Пауза — таймер остановлен';
    } else if (phase === 'exploded') {
      message = 'Взрыв! Нажмите «Игрок выбыл»';
    } else if (phase === 'finished') {
      message = 'Партия окончена — победитель определён';
    } else if (lastEvent === 'eliminated') {
      message = 'Игрок выбыл · осталось ' + game.playersRemaining;
    } else if (lastEvent === 'newRound') {
      message = 'Новая тема готова — можно стартовать';
    } else if (lastEvent === 'playersChanged') {
      message = 'Состав изменён — новая партия готова';
    } else {
      message = 'Фитиль готов к старту';
    }
    if (dom.statusText.textContent !== message) dom.statusText.textContent = message;
  }

  function renderControls() {
    let startKicker = 'Запустить раунд';
    let startLabel = 'Старт';
    let startDisabled = false;
    let pauseDisabled = true;
    let eliminateDisabled = true;
    let newRoundDisabled = false;

    if (phase === 'running') {
      startKicker = 'Фитиль горит';
      startLabel = 'Идёт раунд';
      startDisabled = true;
      pauseDisabled = false;
      eliminateDisabled = false;
    } else if (phase === 'paused') {
      startKicker = 'Продолжить раунд';
      startLabel = 'Продолжить';
      pauseDisabled = true;
      eliminateDisabled = false;
    } else if (phase === 'exploded') {
      startKicker = 'Раунд завершён';
      startLabel = 'БАБАХ!';
      startDisabled = true;
      eliminateDisabled = game.playersRemaining <= 1;
    } else if (phase === 'finished') {
      startKicker = 'Сыграть ещё';
      startLabel = 'Новая игра';
      pauseDisabled = true;
      eliminateDisabled = true;
      newRoundDisabled = true;
    }

    if (dom.startKicker.textContent !== startKicker) dom.startKicker.textContent = startKicker;
    if (dom.startLabel.textContent !== startLabel) dom.startLabel.textContent = startLabel;
    dom.startBtn.disabled = startDisabled;
    dom.pauseBtn.disabled = pauseDisabled;
    dom.eliminateBtn.disabled = eliminateDisabled;
    dom.newRoundBtn.disabled = newRoundDisabled;
  }

  function startOrResume() {
    if (phase === 'ready') {
      audio.unlock();
      audio.setEnabled(settings.sound);
      lastEvent = 'started';
      urgent = false;
      dom.app.classList.remove('is-urgent');
      setPhase('running');
      const seconds = E.randomInt(settings.minSeconds, settings.maxSeconds);
      timer.start(seconds * 1000);
      audio.playIgnite();
      updateUI();
    } else if (phase === 'paused') {
      audio.unlock();
      audio.setEnabled(settings.sound);
      lastEvent = 'resumed';
      setPhase('running');
      timer.resume();
      updateUI();
    } else if (phase === 'finished') {
      closeDialog(dom.resultDialog);
      createGame('fresh', true);
    }
  }

  function pauseGame() {
    if (phase !== 'running') return;
    if (timer.pause()) {
      lastEvent = 'paused';
      setPhase('paused');
      updateUI();
    }
  }

  function handleExplosion() {
    if (phase !== 'running') return;
    lastEvent = 'exploded';
    setPhase('exploded');
    urgent = false;
    dom.app.classList.remove('is-urgent');
    audio.playExplosion();
    vibrate([75, 45, 130]);
    shakeScreen();
    updateUI();
    dom.eliminateBtn.focus({ preventScroll: true });
  }

  function shakeScreen() {
    restartAnimation(dom.app, 'is-shaking');
    window.clearTimeout(shakeTimeout);
    shakeTimeout = window.setTimeout(function () {
      dom.app.classList.remove('is-shaking');
    }, 620);
  }

  function requestNewRound() {
    if (phase === 'finished') return;
    if (phase === 'running' || phase === 'paused') {
      openConfirm({
        title: 'Начать новый раунд?',
        text: 'Текущая бомба погаснет, а игроки останутся в игре. Выбранная тема больше не появится до конца колоды.',
        confirmLabel: 'Новый раунд',
        pauseRunning: phase === 'running',
        onConfirm: performNewRound,
      });
    } else if (phase === 'exploded') {
      openConfirm({
        title: 'Пропустить выбывание?',
        text: 'Начнётся новый раунд, но счётчик игроков не изменится. Если игрок с бомбой выбывает, нажмите «Игрок выбыл».',
        confirmLabel: 'Всё равно пропустить',
        pauseRunning: false,
        onConfirm: performNewRound,
      });
    } else {
      performNewRound();
    }
  }

  function performNewRound() {
    timer.stop();
    urgent = false;
    dom.app.classList.remove('is-urgent');
    game.newRound();
    lastEvent = 'newRound';
    setPhase('ready');
    renderTheme(true);
    updateUI();
  }

  function requestEliminate() {
    if (phase === 'ready' || phase === 'finished' || game.playersRemaining <= 1) return;
    if (phase === 'exploded') {
      applyElimination();
      return;
    }
    const before = game.playersRemaining;
    openConfirm({
      title: 'Игрок выбыл досрочно?',
      text:
        'Игрок с бомбой выйдет из игры, а текущий раунд завершится без взрыва. Осталось игроков: ' +
        before +
        ' → ' +
        (before - 1) +
        '.',
      confirmLabel: 'Игрок выбыл',
      pauseRunning: phase === 'running',
      onConfirm: function () {
        timer.stop();
        urgent = false;
        dom.app.classList.remove('is-urgent');
        applyElimination();
      },
    });
  }

  function applyElimination() {
    if (phase === 'finished' || game.playersRemaining <= 1) return;
    timer.stop();
    urgent = false;
    dom.app.classList.remove('is-urgent');
    const result = game.eliminatePlayer();
    vibrate(18);

    if (result.finished) {
      lastEvent = 'finished';
      setPhase('finished');
      updateUI();
      audio.playVictory();
      window.clearTimeout(resultTimeout);
      resultTimeout = window.setTimeout(showResult, 280);
      return;
    }

    lastEvent = 'eliminated';
    setPhase('ready');
    renderTheme(true);
    updateUI();
  }

  function showResult() {
    if (phase !== 'finished' || dom.resultDialog.open || document.querySelector('dialog[open]')) return;
    dom.resultRounds.textContent = String(game.roundNumber);
    dom.resultPlayers.textContent = String(game.initialPlayers);
    dom.resultThemes.textContent = String(game.activeThemeCount);
    openDialog(dom.resultDialog, dom.playAgainBtn);
  }

  function playAgain() {
    closeDialog(dom.resultDialog);
    createGame('fresh', true);
  }

  /* ------------------------------------------------------------------------
     Диалоги
     ------------------------------------------------------------------------ */

  function syncModalState() {
    document.body.classList.toggle('modal-open', Boolean(document.querySelector('dialog[open]')));
  }

  function openDialog(dialog, focusTarget) {
    if (!dialog || dialog.open) return;
    const otherOpen = document.querySelector('dialog[open]');
    if (otherOpen) otherOpen.close();
    dialog.showModal();
    syncModalState();
    if (focusTarget && typeof focusTarget.focus === 'function') {
      window.requestAnimationFrame(function () {
        if (dialog.open) focusTarget.focus({ preventScroll: true });
      });
    }
  }

  function closeDialog(dialog) {
    if (dialog && dialog.open) dialog.close();
  }

  function openConfirm(options) {
    dom.confirmTitle.textContent = options.title;
    dom.confirmText.textContent = options.text;
    dom.confirmOk.textContent = options.confirmLabel || 'Подтвердить';
    confirmAction = options.onConfirm;

    if (options.pauseRunning && phase === 'running') {
      if (timer.pause()) {
        lastEvent = 'paused';
        setPhase('paused');
        updateUI();
        confirmResume = true;
      }
    }

    if (dom.confirmDialog.open) {
      dom.confirmCancel.focus({ preventScroll: true });
      return;
    }
    openDialog(dom.confirmDialog, dom.confirmCancel);
  }

  function pauseForSheet() {
    if (phase === 'running' && timer.pause()) {
      lastEvent = 'paused';
      setPhase('paused');
      updateUI();
    }
  }

  function openSettings() {
    pauseForSheet();
    clearThemeError();
    dom.settingsBody.scrollTop = 0;
    syncPlayersControls();
    syncTimeControls();
    syncFeedbackControls();
    renderThemeLists();
    openDialog(dom.settingsDialog);
  }

  function openRules() {
    pauseForSheet();
    const body = dom.rulesDialog.querySelector('.sheet__body');
    if (body) body.scrollTop = 0;
    openDialog(dom.rulesDialog);
  }

  /* ------------------------------------------------------------------------
     Настройки: игроки, время, звук, темы
     ------------------------------------------------------------------------ */

  function setPlayers(nextValue) {
    const next = E.clampInt(nextValue, E.LIMITS.players.min, E.LIMITS.players.max, settings.players);
    if (next === settings.players) {
      syncPlayersControls();
      return;
    }
    settings.players = next;
    persistSettings();
    syncPlayersControls();
    createGame('playersChanged', true);
  }

  function syncPlayersHint() {
    const players = settings.players;
    const rounds = players - 1;
    const themes = activeThemes().length;
    let text = players + ' ' + playersWord(players) + ' → ' + rounds + ' ' + roundsWord(rounds) + '. ';
    if (rounds > themes) {
      text +=
        'Тем в колоде: ' +
        themes +
        ' — на все раунды не хватит, поэтому колода перемешается заново. ';
    }
    text += 'Изменение числа игроков начинает партию заново.';
    dom.playersHint.textContent = text;
  }

  function syncPlayersControls() {
    const value = settings.players;
    dom.playersInput.value = String(value);
    dom.playersRange.value = String(value);
    setRangeFill(dom.playersRange, value, E.LIMITS.players.min, E.LIMITS.players.max);
    dom.playersMinus.disabled = value <= E.LIMITS.players.min;
    dom.playersPlus.disabled = value >= E.LIMITS.players.max;
    syncPlayersHint();
  }

  function setRangeFill(input, value, min, max) {
    const percent = ((Number(value) - min) / (max - min)) * 100;
    input.style.setProperty('--fill', Math.max(0, Math.min(100, percent)).toFixed(2) + '%');
  }

  function syncTimeControls() {
    const min = settings.minSeconds;
    const max = settings.maxSeconds;
    dom.minRange.min = String(E.LIMITS.seconds.min);
    dom.minRange.max = String(max);
    dom.minRange.value = String(min);
    dom.maxRange.min = String(min);
    dom.maxRange.max = String(E.LIMITS.seconds.max);
    dom.maxRange.value = String(max);
    setRangeFill(dom.minRange, min, E.LIMITS.seconds.min, E.LIMITS.seconds.max);
    setRangeFill(dom.maxRange, max, E.LIMITS.seconds.min, E.LIMITS.seconds.max);
    dom.minValue.textContent = min + ' сек';
    dom.maxValue.textContent = max + ' сек';

    if (min === max) {
      dom.timeHint.textContent =
        'Время взрыва — ' + min + ' сек. Последние 10 секунд тиканье ускоряется, обратный отсчёт не показывается.';
      dom.controlsNote.textContent = 'Таймер скрыт · взрыв через ' + min + ' сек';
    } else {
      dom.timeHint.textContent =
        'Взрыв происходит в случайный момент от ' +
        min +
        ' до ' +
        max +
        ' сек. Последние 10 секунд тиканье ускоряется и становится нерегулярным. Обратный отсчёт не показывается.';
      dom.controlsNote.textContent =
        'Таймер скрыт · взрыв через ' + min + '–' + max + ' сек в случайный момент';
    }
  }

  function syncFeedbackControls() {
    dom.soundToggle.checked = settings.sound;
    dom.vibrationToggle.checked = settings.vibration;
    syncSoundButtons();
  }

  function syncSoundButtons() {
    dom.quickSoundBtn.classList.toggle('is-muted', !settings.sound);
    dom.quickSoundBtn.setAttribute('aria-pressed', String(settings.sound));
    dom.quickSoundBtn.setAttribute('aria-label', settings.sound ? 'Выключить звук' : 'Включить звук');
    dom.quickSoundBtn.title = settings.sound ? 'Звук включён' : 'Звук выключен';
  }

  function setSound(enabled, fromGesture) {
    settings.sound = Boolean(enabled);
    persistSettings();
    if (fromGesture) audio.unlock();
    audio.setEnabled(settings.sound);
    syncFeedbackControls();
  }

  function setVibration(enabled) {
    settings.vibration = Boolean(enabled);
    persistSettings();
    syncFeedbackControls();
    if (settings.vibration) vibrate(22);
  }

  function renderThemeLists() {
    const custom = settings.customThemes;
    const all = activeThemes();
    const total = all.length;

    dom.settingsDeckBadge.textContent = total + ' в колоде';
    dom.allThemesCount.textContent = String(total);
    dom.customCount.textContent = String(custom.length);
    dom.customEmpty.hidden = custom.length > 0;

    // Свои темы
    dom.customThemesList.replaceChildren();
    custom.forEach(function (theme, index) {
      const item = document.createElement('li');
      item.className = 'custom-theme';
      if (newCustomId === theme.id) item.classList.add('is-new');
      item.dataset.themeId = theme.id;

      const number = document.createElement('span');
      number.className = 'custom-theme__num';
      number.textContent = String(index + 1).padStart(2, '0');
      number.setAttribute('aria-hidden', 'true');

      const text = document.createElement('span');
      text.className = 'custom-theme__text';
      text.textContent = theme.text;

      const remove = document.createElement('button');
      remove.className = 'custom-theme__remove';
      remove.type = 'button';
      remove.setAttribute('aria-label', 'Удалить тему «' + theme.text + '»');
      remove.title = 'Удалить тему';
      remove.innerHTML =
        '<svg viewBox="0 0 24 24" aria-hidden="true"><path d="M5 7h14M9.5 7V5.2c0-.7.5-1.2 1.2-1.2h2.6c.7 0 1.2.5 1.2 1.2V7M7.5 7l.8 11.1c.1.9.8 1.4 1.6 1.4h4.2c.8 0 1.5-.5 1.6-1.4L16.5 7M10.2 10.5v5.5M13.8 10.5v5.5"/></svg>';
      remove.addEventListener('click', function () {
        removeCustomTheme(theme.id);
      });

      item.append(number, text, remove);
      dom.customThemesList.appendChild(item);
    });
    newCustomId = null;

    // Полная колода
    dom.allThemesList.replaceChildren();
    all.forEach(function (theme, index) {
      const item = document.createElement('li');
      item.className = 'all-themes__item';

      const number = document.createElement('span');
      number.className = 'all-themes__num';
      number.textContent = String(index + 1).padStart(2, '0');
      number.setAttribute('aria-hidden', 'true');

      const text = document.createElement('span');
      text.className = 'all-themes__text';
      text.textContent = theme.text;

      item.append(number, text);
      if (!theme.builtin) {
        const tag = document.createElement('span');
        tag.className = 'all-themes__tag';
        tag.textContent = 'своя';
        item.append(tag);
      }
      dom.allThemesList.appendChild(item);
    });

    syncPlayersHint();
    updateDeckIndicators();
  }

  function updateDeckIndicators() {
    const total = activeThemes().length;
    dom.settingsDeckBadge.textContent = total + ' в колоде';
    dom.allThemesCount.textContent = String(total);
  }

  function clearThemeError() {
    dom.themeError.hidden = true;
    dom.themeError.textContent = '';
    dom.newThemeInput.removeAttribute('aria-invalid');
  }

  function showThemeError(message) {
    dom.themeError.textContent = message;
    dom.themeError.hidden = false;
    dom.newThemeInput.setAttribute('aria-invalid', 'true');
  }

  function addCustomTheme(rawText) {
    const result = E.validateCustomTheme(rawText, activeThemes(), settings.customThemes.length);
    if (!result.ok) {
      showThemeError(result.error);
      dom.newThemeInput.focus({ preventScroll: true });
      return false;
    }
    const id = E.makeCustomId(result.text);
    const theme = { id: id, text: result.text, builtin: false };
    settings.customThemes.push(theme);
    newCustomId = id;
    persistSettings();
    game.setThemes(activeThemes());
    clearThemeError();
    dom.newThemeInput.value = '';
    renderThemeLists();
    updateUI();
    announce('Тема добавлена в колоду.');
    window.requestAnimationFrame(function () {
      const added = dom.customThemesList.querySelector('[data-theme-id="' + id + '"]');
      if (added && typeof added.scrollIntoView === 'function') {
        added.scrollIntoView({ block: 'nearest' });
      }
    });
    return true;
  }

  function removeCustomTheme(id) {
    const removed = settings.customThemes.find(function (theme) {
      return theme.id === id;
    });
    if (!removed) return;
    settings.customThemes = settings.customThemes.filter(function (theme) {
      return theme.id !== id;
    });
    persistSettings();
    game.setThemes(activeThemes());
    renderThemeLists();
    updateUI();
    announce('Тема удалена из колоды.');
  }

  /* ------------------------------------------------------------------------
     Слушатели
     ------------------------------------------------------------------------ */

  dom.startBtn.addEventListener('click', startOrResume);
  dom.pauseBtn.addEventListener('click', pauseGame);
  dom.newRoundBtn.addEventListener('click', requestNewRound);
  dom.eliminateBtn.addEventListener('click', requestEliminate);

  dom.settingsBtn.addEventListener('click', openSettings);
  dom.rulesBtn.addEventListener('click', openRules);

  dom.quickSoundBtn.addEventListener('click', function () {
    setSound(!settings.sound, true);
    announce(settings.sound ? 'Звук включён.' : 'Звук выключен.');
  });

  dom.playAgainBtn.addEventListener('click', playAgain);
  dom.resultClose.addEventListener('click', function () {
    closeDialog(dom.resultDialog);
  });
  dom.resultSettingsBtn.addEventListener('click', function () {
    closeDialog(dom.resultDialog);
    openSettings();
  });

  // Игроки
  dom.playersMinus.addEventListener('click', function () {
    setPlayers(settings.players - 1);
  });
  dom.playersPlus.addEventListener('click', function () {
    setPlayers(settings.players + 1);
  });
  dom.playersRange.addEventListener('input', function () {
    setPlayers(dom.playersRange.value);
  });
  dom.playersInput.addEventListener('change', function () {
    const raw = dom.playersInput.value.trim();
    if (raw === '' || !Number.isFinite(Number(raw))) {
      syncPlayersControls();
      return;
    }
    setPlayers(raw);
  });
  dom.playersInput.addEventListener('keydown', function (event) {
    if (event.key === 'Enter') {
      event.preventDefault();
      dom.playersInput.blur();
    }
  });

  // Время
  dom.minRange.addEventListener('input', function () {
    settings.minSeconds = E.clampInt(dom.minRange.value, E.LIMITS.seconds.min, settings.maxSeconds, settings.minSeconds);
    persistSettings();
    syncTimeControls();
  });
  dom.maxRange.addEventListener('input', function () {
    settings.maxSeconds = E.clampInt(dom.maxRange.value, settings.minSeconds, E.LIMITS.seconds.max, settings.maxSeconds);
    persistSettings();
    syncTimeControls();
  });

  // Звук и вибрация
  dom.soundToggle.addEventListener('change', function () {
    setSound(dom.soundToggle.checked, true);
    announce(settings.sound ? 'Звук включён.' : 'Звук выключен.');
  });
  dom.vibrationToggle.addEventListener('change', function () {
    setVibration(dom.vibrationToggle.checked);
  });

  // Свои темы
  dom.addThemeForm.addEventListener('submit', function (event) {
    event.preventDefault();
    addCustomTheme(dom.newThemeInput.value);
  });
  dom.newThemeInput.addEventListener('input', function () {
    if (!dom.themeError.hidden) clearThemeError();
  });

  // Закрытие диалогов
  [dom.settingsDialog, dom.rulesDialog, dom.resultDialog].forEach(function (dialog) {
    dialog.addEventListener('click', function (event) {
      if (event.target === dialog) closeDialog(dialog);
    });
    dialog.addEventListener('close', syncModalState);
  });

  dom.settingsDialog.querySelectorAll('[data-close-dialog]').forEach(function (button) {
    button.addEventListener('click', function () {
      closeDialog(dom.settingsDialog);
    });
  });
  dom.rulesDialog.querySelectorAll('[data-close-dialog]').forEach(function (button) {
    button.addEventListener('click', function () {
      closeDialog(dom.rulesDialog);
    });
  });
  dom.settingsDone.addEventListener('click', function () {
    closeDialog(dom.settingsDialog);
  });

  dom.confirmDialog.addEventListener('click', function (event) {
    if (event.target === dom.confirmDialog) closeDialog(dom.confirmDialog);
  });
  dom.confirmCancel.addEventListener('click', function () {
    closeDialog(dom.confirmDialog);
  });
  dom.confirmOk.addEventListener('click', function () {
    const action = confirmAction;
    confirmAction = null;
    confirmResume = false;
    closeDialog(dom.confirmDialog);
    if (typeof action === 'function') action();
  });
  dom.confirmDialog.addEventListener('close', function () {
    confirmAction = null;
    syncModalState();
    if (confirmResume) {
      confirmResume = false;
      if (phase === 'paused') {
        lastEvent = 'resumed';
        setPhase('running');
        timer.resume();
        updateUI();
      }
    }
  });

  // Автопауза, если телефон свернули или заблокировали
  document.addEventListener('visibilitychange', function () {
    if (document.hidden && phase === 'running' && timer.pause()) {
      lastEvent = 'hidden';
      setPhase('paused');
      updateUI();
    }
  });

  dom.themeText.addEventListener('animationend', function () {
    dom.themeCard.classList.remove('is-entering');
  });

  /* ------------------------------------------------------------------------
     Запуск
     ------------------------------------------------------------------------ */

  newThemesAnnouncer = document.createElement('div');
  newThemesAnnouncer.className = 'sr-only';
  newThemesAnnouncer.setAttribute('role', 'status');
  newThemesAnnouncer.setAttribute('aria-live', 'polite');
  dom.settingsBody.appendChild(newThemesAnnouncer);

  if (typeof navigator.vibrate !== 'function' && dom.vibrationRow) {
    dom.vibrationRow.hidden = true;
  }

  syncFeedbackControls();
  renderThemeLists();
  syncPlayersControls();
  syncTimeControls();
  dom.newThemeInput.maxLength = E.LIMITS.theme.maxLength;
  createGame('fresh', false);

  // PWA: офлайн-кэш и установка на главный экран (только по http/https).
  if ('serviceWorker' in navigator && /^https?:$/.test(window.location.protocol)) {
    window.addEventListener('load', function () {
      navigator.serviceWorker.register('./sw.js').catch(function () {
        /* без service worker игра всё равно работает */
      });
    });
  }
})();
