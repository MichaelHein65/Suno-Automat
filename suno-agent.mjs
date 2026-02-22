#!/usr/bin/env node
import fs from "node:fs";
import path from "node:path";
import readline from "node:readline/promises";
import { stdin as input, stdout as output } from "node:process";
import "dotenv/config";
import { chromium } from "playwright";

const AUTH_FILE = process.env.SUNO_AUTH_FILE || ".suno-auth.json";
const DOWNLOAD_DIR = process.env.SUNO_DOWNLOAD_DIR || "downloads";
const BASE_URL = process.env.SUNO_BASE_URL || "https://suno.com";
const STUDIO_API_BASE =
  process.env.SUNO_STUDIO_API_BASE || "https://studio-api.prod.suno.com";

function usage() {
  console.log(`
Suno Agent (Playwright)

Commands:
  node suno-agent.mjs login
  node suno-agent.mjs generate --prompt "lyrics text" [--style "sound description"] [--title "Songtitel"] [--title-base "Serie"] [--count 3] [--parallel 3] [--manual-confirm true] [--wait-ms 180000]
  node suno-agent.mjs download [--limit 5] [--songs 3] [--title-base "Tibet Ritual"] [--start-index 1]

Environment variables:
  SUNO_AUTH_FILE=.suno-auth.json
  SUNO_DOWNLOAD_DIR=downloads
  SUNO_BASE_URL=https://suno.com
  SUNO_STUDIO_API_BASE=https://studio-api.prod.suno.com
`.trim());
}

function getArg(name, fallback = undefined) {
  const idx = process.argv.findIndex((arg) => arg === `--${name}`);
  if (idx === -1) return fallback;
  return process.argv[idx + 1] ?? fallback;
}

function hasArg(name) {
  return process.argv.includes(`--${name}`);
}

async function waitForUser(message) {
  const rl = readline.createInterface({ input, output });
  await rl.question(message);
  rl.close();
}

async function withBrowser(callback) {
  const browser = await chromium.launch({ headless: false });
  try {
    return await callback(browser);
  } finally {
    await browser.close();
  }
}

async function commandLogin() {
  await withBrowser(async (browser) => {
    const context = await browser.newContext();
    const page = await context.newPage();
    await page.goto(BASE_URL, { waitUntil: "domcontentloaded" });
    console.log("Bitte im geöffneten Browser bei Suno einloggen.");
    await waitForUser("Wenn du eingeloggt bist: Enter drücken ... ");
    await context.storageState({ path: AUTH_FILE });
    console.log(`Session gespeichert in ${AUTH_FILE}`);
  });
}

async function loadAuthenticatedContext(browser) {
  if (!fs.existsSync(AUTH_FILE)) {
    throw new Error(
      `${AUTH_FILE} nicht gefunden. Bitte zuerst "node suno-agent.mjs login" ausführen.`,
    );
  }
  return browser.newContext({ storageState: AUTH_FILE, acceptDownloads: true });
}

async function findAndFill(page, selectors, value) {
  for (const selector of selectors) {
    const fields = page.locator(selector);
    const count = await fields.count();
    if (count > 0) {
      for (let i = 0; i < count; i += 1) {
        const field = fields.nth(i);
        try {
          if (!(await field.isVisible())) continue;
          await field.click({ timeout: 3000, force: true });
          try {
            await field.fill(value);
          } catch {
            await field.evaluate((el, v) => {
              if ("value" in el) {
                el.value = v;
                el.dispatchEvent(new Event("input", { bubbles: true }));
                el.dispatchEvent(new Event("change", { bubbles: true }));
              } else {
                el.textContent = v;
              }
            }, value);
          }
          return true;
        } catch {
          // Try next matching field.
        }
      }
    }
  }
  return false;
}

async function fillCustomLyrics(page, lyrics) {
  const primary = await findAndFill(
    page,
    [
      'textarea[placeholder*="Write some lyrics"]',
      'textarea[placeholder*="lyrics or a prompt"]',
      'textarea[placeholder*="lyrics"]',
    ],
    lyrics,
  );
  if (primary) return true;

  const textareas = page.locator("textarea:visible");
  const count = await textareas.count();
  for (let i = 0; i < count; i += 1) {
    const ta = textareas.nth(i);
    const ph = (await ta.getAttribute("placeholder")) || "";
    if (/captcha/i.test(ph)) continue;
    await ta.click({ force: true });
    await ta.fill(lyrics);
    return true;
  }
  return false;
}

async function fillCustomStyles(page, style) {
  const direct = await findAndFill(
    page,
    [
      'textarea[placeholder*="Describe the sound you want"]',
      'textarea[placeholder*="sound you want"]',
      'textarea[placeholder*="Style"]',
    ],
    style,
  );
  if (direct) return true;

  const textareas = page.locator("textarea:visible");
  const count = await textareas.count();
  if (count >= 2) {
    const styleField = textareas.nth(1);
    await styleField.click({ force: true });
    await styleField.fill(style);
    return true;
  }
  return false;
}

async function prepareGenerationPage(context, lyrics, style, title) {
  const page = await context.newPage();
  await page.goto(`${BASE_URL}/create`, { waitUntil: "domcontentloaded" });
  await page.waitForTimeout(5000);
  await page.waitForFunction(() => {
    const areas = Array.from(document.querySelectorAll("textarea"));
    return areas.some((el) => {
      const rect = el.getBoundingClientRect();
      const visible = rect.width > 0 && rect.height > 0;
      const isCaptcha =
        el.name === "g-recaptcha-response" ||
        el.name === "h-captcha-response" ||
        (el.id || "").includes("captcha");
      return visible && !isCaptcha;
    });
  }, { timeout: 20000 });

  // Ensure the editor is in Custom mode so full lyrics text can be entered.
  const customButton = page.getByRole("button", { name: /^custom$/i }).first();
  if (await customButton.count()) {
    try {
      await customButton.click({ timeout: 3000 });
      await page.waitForTimeout(500);
    } catch {
      // Continue if toggle is already active or temporarily obstructed.
    }
  } else {
    const fallbackCustom = page.locator("button:has-text('Custom')").first();
    if (await fallbackCustom.count()) {
      try {
        await fallbackCustom.click({ timeout: 3000 });
        await page.waitForTimeout(500);
      } catch {
        // Continue if toggle is already active or temporarily obstructed.
      }
    }
  }

  const lyricsFilled = await fillCustomLyrics(page, lyrics);
  if (!lyricsFilled) {
    throw new Error(
      "Lyrics-Feld nicht gefunden. Bitte die Seite prüfen und ggf. Selektoren anpassen.",
    );
  }

  if (style) {
    const styleFilled = await fillCustomStyles(page, style);
    if (!styleFilled) {
      console.log("Warnung: Styles-Feld wurde nicht automatisch befüllt.");
    }
  }

  if (title) {
    const titleFilled = await findAndFill(
      page,
      [
        'input[placeholder*="Song Title"]',
        'input[placeholder*="Title"]',
        'textarea[placeholder*="Title"]',
        'input[aria-label*="title" i]',
        'textarea[aria-label*="title" i]',
      ],
      title,
    );
    if (!titleFilled) {
      console.log("Warnung: Titel-Feld wurde nicht automatisch befüllt.");
    }
  }
  return page;
}

async function clickCreateIfPossible(page) {
  const buttons = [
    page.getByRole("button", { name: /create song/i }).first(),
    page.getByRole("button", { name: /create/i }).first(),
    page.getByRole("button", { name: /generate/i }).first(),
    page.locator("button:has-text('Create')").first(),
    page.locator("button:has-text('Generate')").first(),
  ];
  for (const btn of buttons) {
    if ((await btn.count()) === 0) continue;
    await btn.waitFor({ state: "visible", timeout: 10000 });
    await page.waitForTimeout(500);
    if (await btn.isDisabled()) {
      return false;
    }
    try {
      await btn.click({ timeout: 5000 });
      return true;
    } catch {
      return false;
    }
  }
  return false;
}

async function runParallel(tasks, limit) {
  const running = new Set();
  for (const task of tasks) {
    const p = Promise.resolve().then(task);
    running.add(p);
    const done = () => running.delete(p);
    p.then(done).catch(done);
    if (running.size >= limit) {
      await Promise.race(running);
    }
  }
  await Promise.all(running);
}

async function commandGenerate() {
  const prompt = getArg("prompt");
  if (!prompt) throw new Error('Bitte --prompt "..." angeben (wird in Lyrics eingetragen).');
  const style = getArg("style");
  const title = getArg("title");
  const titleBase = getArg("title-base");
  const waitMs = Number(getArg("wait-ms", "120000"));
  const count = Math.max(1, Number(getArg("count", "1")));
  const parallel = Math.max(1, Number(getArg("parallel", "1")));
  const manualConfirm = String(getArg("manual-confirm", "true")).toLowerCase() !== "false";

  await withBrowser(async (browser) => {
    const context = await loadAuthenticatedContext(browser);
    const pages = [];
    const tasks = Array.from({ length: count }, (_, idx) => async () => {
      const currentTitle = titleBase
        ? `${titleBase} ${idx + 1}`
        : title;
      const page = await prepareGenerationPage(context, prompt, style, currentTitle);
      pages.push(page);
      const clicked = await clickCreateIfPossible(page);
      const status = clicked ? "Create geklickt" : "Create manuell nötig";
      console.log(`Job ${idx + 1}/${count}: ${status}`);
    });
    await runParallel(tasks, parallel);

    if (manualConfirm) {
      await waitForUser(
        "Captcha/Ads pruefen, ggf. Create manuell klicken. Danach Enter druecken ... ",
      );
    }

    console.log(`Generierung(en) angestoßen. Warte ${waitMs} ms ...`);
    await Promise.all(pages.map((p) => p.waitForTimeout(waitMs)));
    console.log("Fertig. Bitte Ergebnis im Browser prüfen.");

    await context.storageState({ path: AUTH_FILE });
  });
}

async function safeFilename(name) {
  return name.replace(/[<>:"/\\|?*\x00-\x1F]/g, "_").slice(0, 120);
}

function padIndex(n) {
  return String(n).padStart(3, "0");
}

async function downloadWithLimit(limit, options = {}) {
  const { titleBase, startIndex = 1 } = options;
  fs.mkdirSync(DOWNLOAD_DIR, { recursive: true });

  await withBrowser(async (browser) => {
    const context = await loadAuthenticatedContext(browser);
    const page = await context.newPage();
    const allClips = [];
    page.on("response", async (res) => {
      const url = res.url();
      const isRelevant =
        url.includes("/api/project/default") || url.includes("/api/feed/v3");
      if (!isRelevant) return;
      const ct = res.headers()["content-type"] || "";
      if (!ct.includes("application/json")) return;
      try {
        const data = await res.json();
        if (Array.isArray(data?.project_clips)) {
          for (const item of data.project_clips) {
            if (item?.clip?.audio_url) allClips.push(item.clip);
          }
        }
        if (Array.isArray(data?.clips)) {
          for (const clip of data.clips) {
            if (clip?.audio_url) allClips.push(clip);
          }
        }
      } catch {
        // Ignore parse failures.
      }
    });

    await page.goto(`${BASE_URL}/create`, { waitUntil: "domcontentloaded" });
    await page.waitForTimeout(15000);

    // Fallback try with direct API calls in case network listeners were too early/late.
    const apiCandidates = [
      `${STUDIO_API_BASE}/api/project/default`,
      `${STUDIO_API_BASE}/api/feed/v3`,
    ];
    const fallbackClips = await page.evaluate(async (urls) => {
      const clips = [];
      for (const apiUrl of urls) {
        try {
          const res = await fetch(apiUrl, { credentials: "include" });
          if (!res.ok) continue;
          const data = await res.json();
          if (Array.isArray(data?.project_clips)) {
            for (const item of data.project_clips) {
              if (item?.clip?.audio_url) clips.push(item.clip);
            }
          }
          if (Array.isArray(data?.clips)) {
            for (const clip of data.clips) {
              if (clip?.audio_url) clips.push(clip);
            }
          }
        } catch {
          // Keep trying next endpoint.
        }
      }
      return clips;
    }, apiCandidates);
    for (const clip of fallbackClips) allClips.push(clip);

    const unique = [];
    const seen = new Set();
    for (const clip of allClips) {
      if (!clip?.id || !clip?.audio_url || seen.has(clip.id)) continue;
      seen.add(clip.id);
      unique.push(clip);
    }

    if (unique.length === 0) {
      throw new Error(
        "Keine herunterladbaren Clips per API gefunden. Bitte erneut einloggen oder später probieren.",
      );
    }

    const max = Math.min(limit, unique.length);
    console.log(`Gefundene Clips: ${unique.length}. Lade ${max} Datei(en).`);

    for (let i = 0; i < max; i += 1) {
      const clip = unique[i];
      const ext = clip.audio_url.includes(".wav") ? "wav" : "mp3";
      let name;
      if (titleBase) {
        const base = await safeFilename(titleBase);
        const number = padIndex(startIndex + i);
        name = `${base}-${number}.${ext}`;
      } else {
        const title = await safeFilename(clip.title || `clip-${clip.id}`);
        name = `${title}-${clip.id}.${ext}`;
      }
      const filePath = path.join(DOWNLOAD_DIR, name);

      const audioRes = await fetch(clip.audio_url);
      if (!audioRes.ok) {
        throw new Error(`Audio-Download fehlgeschlagen (${audioRes.status}).`);
      }
      const bytes = Buffer.from(await audioRes.arrayBuffer());
      fs.writeFileSync(filePath, bytes);
      console.log(`Gespeichert: ${filePath}`);
    }

    await context.storageState({ path: AUTH_FILE });
  });
}

async function commandDownload() {
  const songs = Number(getArg("songs", "0"));
  const limit = Number(getArg("limit", "5"));
  const titleBase = getArg("title-base");
  const startIndex = Math.max(1, Number(getArg("start-index", "1")));
  const effectiveLimit = songs > 0 ? songs * 2 : limit;
  await downloadWithLimit(effectiveLimit, { titleBase, startIndex });
}

async function main() {
  const command = process.argv[2];
  if (!command || hasArg("help") || hasArg("h")) {
    usage();
    return;
  }

  if (command === "login") {
    await commandLogin();
    return;
  }
  if (command === "generate") {
    await commandGenerate();
    return;
  }
  if (command === "download") {
    await commandDownload();
    return;
  }

  throw new Error(`Unbekannter Command: ${command}`);
}

main().catch((error) => {
  console.error(`Fehler: ${error.message}`);
  process.exit(1);
});
