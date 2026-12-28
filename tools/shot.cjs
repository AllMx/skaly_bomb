#!/usr/bin/env node
'use strict';

const path = require('node:path');
const fs = require('node:fs');
const { chromium } = require('playwright-core');

async function main() {
  const width = Number(process.argv[2] || 412);
  const height = Number(process.argv[3] || 915);
  const name = process.argv[4] || 'screen.png';
  const mode = process.argv[5] || 'initial';
  const outDir = path.resolve(__dirname, '..', 'previews');
  fs.mkdirSync(outDir, { recursive: true });
  const browser = await chromium.launch({
    executablePath: process.env.CHROME_PATH || 'C:/Program Files/Google/Chrome/Application/chrome.exe',
    headless: true,
    args: ['--no-sandbox', '--disable-gpu'],
  });
  const context = await browser.newContext({
    viewport: { width, height },
    deviceScaleFactor: 2,
    isMobile: true,
    hasTouch: true,
    locale: 'ru-RU',
    timezoneId: 'Europe/Moscow',
  });
  const page = await context.newPage();
  const logs = [];
  page.on('console', (message) => {
    if (message.type() === 'error' || message.type() === 'warning') logs.push(message.type() + ': ' + message.text());
  });
  page.on('pageerror', (error) => logs.push('pageerror: ' + error.message));
  await page.goto('http://127.0.0.1:4173/', { waitUntil: 'networkidle' });
  await page.waitForTimeout(300);
  if (mode === 'settings') {
    await page.click('#settingsBtn');
    await page.waitForTimeout(550);
  } else if (mode === 'rules') {
    await page.click('#rulesBtn');
    await page.waitForTimeout(550);
  } else if (mode === 'running') {
    await page.click('#startBtn');
    await page.waitForTimeout(1700);
  } else if (mode === 'settings-themes') {
    await page.click('#settingsBtn');
    await page.waitForTimeout(350);
    await page.locator('#addThemeForm').scrollIntoViewIfNeeded();
    await page.waitForTimeout(350);
  }
  const file = path.join(outDir, name);
  await page.screenshot({ path: file, type: 'png' });
  const metrics = await page.evaluate(() => {
    const rect = (selector) => {
      const el = document.querySelector(selector);
      if (!el) return null;
      const r = el.getBoundingClientRect();
      return { x: Math.round(r.x), y: Math.round(r.y), w: Math.round(r.width), h: Math.round(r.height) };
    };
    const themeEl = document.querySelector('#themeText');
    const style = themeEl ? getComputedStyle(themeEl) : null;
    return {
      viewport: [innerWidth, innerHeight],
      doc: [document.documentElement.scrollWidth, document.documentElement.scrollHeight],
      body: [document.body.scrollWidth, document.body.scrollHeight],
      app: rect('#app'),
      topbar: rect('.topbar'),
      hud: rect('.hud'),
      themeCard: rect('#themeCard'),
      themeText: rect('#themeText'),
      stage: rect('#stage'),
      playfield: rect('#stagePlayfield'),
      status: rect('#statusPill'),
      controls: rect('#controls'),
      startBtn: rect('#startBtn'),
      pauseBtn: rect('#pauseBtn'),
      themeFont: style ? style.fontSize : null,
      themeLineHeight: style ? style.lineHeight : null,
      themeLines: themeEl ? Math.round(themeEl.getBoundingClientRect().height / parseFloat(getComputedStyle(themeEl).lineHeight)) : null,
      fonts: [...document.fonts].filter((f) => f.status === 'loaded').map((f) => f.family + ' ' + f.weight),
      phase: document.querySelector('#app')?.dataset.phase,
      overflowX: document.documentElement.scrollWidth > innerWidth,
    };
  });
  console.log(JSON.stringify({ file, metrics, logs }, null, 2));
  await browser.close();
}

main().catch(function (error) {
  console.error(error);
  process.exit(1);
});
