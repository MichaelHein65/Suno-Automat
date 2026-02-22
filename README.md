# Suno-Automat

Codex-gesteuerter Automations-Workflow für Suno (ohne eigene UI).

## Schnellstart
```bash
npm install
npx playwright install chromium
cp .env.example .env
npm run suno:login
```

## CLI
```bash
node suno-agent.mjs generate --title "01 – Titel" --prompt "..." --style "..." --count 1 --parallel 1 --manual-confirm false --wait-ms 240000
node suno-agent.mjs download --limit 10
```

## Dokumentation
Siehe `ANLEITUNG.md` für den kompletten Produktionsablauf inkl. Datei-Import-Logik (Lyrics ab Zeile 3), Qualitätsregeln und Stabilitätsstrategie.
