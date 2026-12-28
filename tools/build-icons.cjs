#!/usr/bin/env node
'use strict';

/* Генерация PNG-иконок PWA из векторного исходника. Требует установленный Chrome. */
const fs = require('node:fs');
const path = require('node:path');
const { chromium } = require('playwright-core');

const ROOT = path.resolve(__dirname, '..');
const ICONS = path.join(ROOT, 'assets', 'icons');
const CHROME = process.env.CHROME_PATH || 'C:/Program Files/Google/Chrome/Application/chrome.exe';

async function main() {
  const source = fs.readFileSync(path.join(__dirname, 'icon-source.svg'), 'utf8');
  const defsStart = source.indexOf('<defs>');
  const defsEnd = source.indexOf('</defs>') + '</defs>'.length;
  const defs = source.slice(defsStart, defsEnd);
  const afterDefs = source.slice(defsEnd, source.lastIndexOf('</svg>')).trim();
  const contentStart = afterDefs.indexOf('<g id="icon-content">');
  const prefix = afterDefs.slice(0, contentStart).trim();
  const content = afterDefs.slice(contentStart);
  const maskable = [
    '<svg xmlns="http://www.w3.org/2000/svg" viewBox="0 0 512 512">',
    defs,
    prefix,
    '<g transform="translate(256 256) scale(.77) translate(-256 -256)">',
    content,
    '</g>',
    '</svg>',
  ].join('\n');

  fs.mkdirSync(ICONS, { recursive: true });
  fs.writeFileSync(path.join(ICONS, 'icon.svg'), source);
  fs.writeFileSync(path.join(ICONS, 'favicon.svg'), source);
  fs.writeFileSync(path.join(ICONS, 'icon-maskable.svg'), maskable);

  const browser = await chromium.launch({
    executablePath: CHROME,
    headless: true,
    args: ['--no-sandbox', '--disable-gpu'],
  });
  try {
    const jobs = [
      { svg: source, size: 512, file: 'icon-512.png' },
      { svg: source, size: 192, file: 'icon-192.png' },
      { svg: source, size: 180, file: 'apple-touch-icon.png' },
      { svg: source, size: 32, file: 'favicon-32.png' },
      { svg: maskable, size: 512, file: 'icon-maskable-512.png' },
    ];
    for (const job of jobs) {
      const page = await browser.newPage({
        viewport: { width: job.size, height: job.size },
        deviceScaleFactor: 1,
      });
      await page.setContent(
        '<!doctype html><html><head><style>html,body{margin:0;padding:0;background:#081017;overflow:hidden}svg{display:block;width:' +
          job.size +
          'px;height:' +
          job.size +
          'px}</style></head><body>' +
          job.svg +
          '</body></html>',
      );
      await page.screenshot({ path: path.join(ICONS, job.file), type: 'png' });
      await page.close();
      console.log('Иконка:', job.file);
    }
  } finally {
    await browser.close();
  }
}

main().catch(function (error) {
  console.error(error);
  process.exit(1);
});
