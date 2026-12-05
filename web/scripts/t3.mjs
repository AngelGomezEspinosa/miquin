import puppeteer from 'puppeteer-core';
import { execFileSync } from 'node:child_process';
const [,, profile, out, ...extra] = process.argv;
const browser = await puppeteer.launch({ executablePath: 'C:/Program Files/Google/Chrome/Application/chrome.exe', headless: false, defaultViewport: null, userDataDir: profile,
  args: ['--no-first-run', '--no-default-browser-check', '--window-size=1000,700', '--window-position=40,40', ...extra] });
const [page] = await browser.pages();
await page.goto('https://newapp.myinvestor.es/', { waitUntil: 'domcontentloaded', timeout: 60000 }).catch((e) => console.log('goto', e.message));
await new Promise((r) => setTimeout(r, 9000));
await page.bringToFront();
await page.screenshot({ path: out + '-page.png' }).catch((e) => console.log('shot', e.message));
// OS-level capture of the window area: what the user actually sees.
execFileSync('powershell', ['-NoProfile', '-Command', `Add-Type -AssemblyName System.Drawing; $b=New-Object System.Drawing.Bitmap 1000,700; $g=[System.Drawing.Graphics]::FromImage($b); $g.CopyFromScreen(40,40,0,0,$b.Size); $b.Save('${out}-screen.png')`]);
const gpu = await browser.newPage(); await gpu.goto('chrome://gpu'); await new Promise((r) => setTimeout(r, 2500));
console.log((await gpu.evaluate(() => document.body.innerText.slice(0, 1200) + '\n...\n' + (document.querySelector('info-view')?.shadowRoot?.textContent || '').replace(/\s+/g, ' ').slice(0, 1800))));
await browser.close();
