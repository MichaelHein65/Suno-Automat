# Suno-Automat: Anleitung mit Codex

## Ziel
Dieses Projekt ist ein **Codex-gesteuerter Suno-Automationsablauf** ohne eigene Benutzeroberfläche.
Die Steuerung erfolgt per Chat + CLI (`suno-agent.mjs`).

## Warum ohne UI
Der Ablauf erfordert situative Entscheidungen und ggf. manuelle Eingriffe (z. B. Captcha, Popups, Suno-UI-Änderungen).
Deshalb ist ein Codex-Workflow robuster als eine starre Oberfläche.

## Voraussetzungen
- Node.js 18+
- Suno-Account
- Playwright Chromium installiert

## Setup
```bash
npm install
npx playwright install chromium
cp .env.example .env
```

## Kernbefehle
Login:
```bash
npm run suno:login
```

Ein Lied erzeugen:
```bash
node suno-agent.mjs generate \
  --title "01 – Beispieltitel" \
  --prompt "...Lyrics..." \
  --style "...Musikbeschreibung..." \
  --count 1 --parallel 1 --manual-confirm false --wait-ms 240000
```

Download (Suno-Titel beibehalten):
```bash
SUNO_DOWNLOAD_DIR="Neue Frühlingslieder" node suno-agent.mjs download --limit 10
```

## Empfohlener Produktionsablauf (stabil)
1. Texte vorbereiten (Dateien mit `Titel:` und `Aspekt:` in Zeile 1/2).
2. Für jedes Lied einzeln starten (`count 1`, `parallel 1`).
3. Erst nächstes Lied starten, wenn `Create` im aktuellen Lauf geklickt wurde.
4. Nach allen 5 Läufen: `download --limit 10` in Zielordner ausführen.

## Verarbeitung der Textdateien
Wenn Texte aus Dateien kommen, gilt:
- Zeile 1: Titel-Metadaten
- Zeile 2: Aspekt-Metadaten
- **Gesungener Text ab Zeile 3**

Beispielauslese in Shell:
```bash
f="Texte/01 Frühling/01_Morgenroete.txt"
title_raw=$(sed -n '1s/^Titel:[[:space:]]*//p' "$f")
aspect=$(sed -n '2s/^Aspekt:[[:space:]]*//p' "$f")
lyrics=$(tail -n +3 "$f")
```

## Hinweise
- Umlaute immer korrekt schreiben (`Frühling`, nicht `Fruehling`), weil Suno Text nah aussingt.
- Suno erzeugt üblicherweise 2 Varianten pro Create-Lauf.
- Bei UI-Änderungen müssen Selektoren in `suno-agent.mjs` angepasst werden.
