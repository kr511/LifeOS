# LifeOS

Ein persönliches, **lokal-first** Betriebssystem: die zentrale Steuerungs-,
Such-, Analyse- und Automatisierungsschicht über den Diensten, die du ohnehin
nutzt. LifeOS ersetzt sie nicht — es macht sie durchsuchbar, auswertbar und
verknüpfbar, ohne dass deine Daten das Gerät verlassen müssen.

**Läuft ohne laufende Kosten.** Kein Abo, keine Kreditkarte, kein Pflicht-Backend.
Kostenpflichtige Dienste sind ausnahmslos optional und werden mit deinen eigenen
Schlüsseln aktiviert.

---

## Der Kern in drei Sätzen

1. **Alles ist zuerst lokal.** Die Desktop-App ist die vollständige, vertrauens­würdige
   Instanz mit SQLite-Datenbank, Dateisystemzugriff und OS-Schlüsselbund.
2. **Nichts geht heimlich raus.** Jeder Datentyp trägt einen sichtbaren
   Datenschutzstatus, und die Kategorien, die lokal bleiben sollen, sind
   technisch gesperrt — für sie existiert in der Cloud-Datenbank nicht einmal
   eine Tabelle.
3. **Nichts wird behauptet, was nicht geht.** Wo ein Dienst keine nutzbare
   offizielle API hat, gibt es einen klar gekennzeichneten Import — kein
   Scraping, keine inoffiziellen Tokens, keine erfundenen Endpunkte.

## Status

**Alle vier Phasen sind implementiert.** Was das konkret heißt — inklusive der
Abnahmekriterien und der ehrlichen Liste dessen, was noch fehlt — steht in
[docs/roadmap.md](docs/roadmap.md).

| Bereich | Stand |
| --- | --- |
| PWA (installierbar, offline) | ✅ vollständig |
| Windows-Desktop-App (Tauri 2, MSI/NSIS) | ✅ Code + Buildkonfiguration |
| Obsidian-Vault indexieren | ✅ vollständig |
| Lokale Dateien indexieren | ✅ vollständig |
| GitHub, Google Kalender | ✅ echte APIs, OAuth PKCE |
| Gmail | ✅ Kopfdaten synchronisiert, Text nur auf Anfrage, Entwürfe statt Versand |
| Vercel, Supabase-Management | ✅ echte APIs, ausschließlich lesend |
| Telegram, Discord | ✅ offizielle Bot-APIs, keine User-Tokens |
| Browser-Erweiterung | ✅ Loopback-Empfänger mit Kopplungstoken |
| YouTube, Spotify, Steam | ✅ offizielle APIs, mit benannten Grenzen |
| PayPal / Netflix / Yazio | ✅ CSV-Import mit Mapping-UI (es gibt keine nutzbare API) |
| Berichte & Korrelationen | ✅ lokal berechnet, ohne KI |
| Agenten-Laufzeit | ✅ Werkzeuge, Berechtigungen, Bestätigung, Audit |
| KI-Modi | ✅ kostenlos per Zwischenablage; OpenAI-API und lokales Modell optional |
| Ähnlichkeitssuche | ✅ lokal und kostenlos; API-Embeddings optional |

Vier Werkzeuge sind bewusst noch ohne Handler (`email.send`, `calendar.write`,
`files.write`, `finance.export`) — die zugehörigen Schreibpfade fehlen, und die
Laufzeit sagt das, statt still nichts zu tun.

---

## Schnellstart

```bash
pnpm install
pnpm dev            # PWA auf http://localhost:5173
```

Beim ersten Start ist LifeOS leer. Klicke **„Demo-Daten laden“** — die Daten
sind überall als Demo gekennzeichnet (Quelle `demo`) und lassen sich in den
Einstellungen rückstandslos entfernen.

Es ist **keine** Konfiguration nötig. Ohne `.env` läuft alles lokal; jeder
Connector zeigt ehrlich „nicht konfiguriert“ statt zu scheitern.

### Desktop-App

```bash
pnpm dev:desktop            # Entwicklungsmodus
pnpm --filter @lifeos/desktop build:windows   # MSI + NSIS-Installer
```

Voraussetzungen: Rust (stable) und die
[Tauri-Systemabhängigkeiten](https://tauri.app/start/prerequisites/) deiner
Plattform. Nur die Desktop-App kann auf dein Obsidian-Vault, lokale Dateien
und den Schlüsselbund des Betriebssystems zugreifen.

### Browser-Erweiterung

```bash
pnpm build:extension
# chrome://extensions → Entwicklermodus → "Entpackte Erweiterung laden"
# → apps/browser-extension/dist
```

Die Erweiterung erfasst **nichts**, bevor du die jeweilige Berechtigung
einzeln aktivierst, und sendet ausschließlich an `localhost`.

---

## Alle Befehle

```bash
pnpm dev                # PWA
pnpm dev:desktop        # Tauri-Desktop-App
pnpm build              # PWA für Produktion
pnpm build:extension    # Browser-Erweiterung

pnpm verify             # typecheck + lint + tests
pnpm typecheck          # tsc --noEmit in jedem Paket
pnpm lint               # ESLint (inkl. Architektur- und Privacy-Regeln)
pnpm test               # Vitest
pnpm test:e2e           # Playwright
pnpm test:rust          # cargo test für Indexer und SQLite-Store
pnpm format             # Prettier
```

---

## Repository

```
apps/
  web/                 PWA — React 19, Vite 7, Tailwind 4, TanStack Query
  desktop/             Tauri 2
    crates/
      lifeos-indexer/  Verzeichnis-Scan und Markdown-Parsing (testbar, kein Tauri)
      lifeos-store/    SQLite mit typisierten Tabellen und FTS5 (testbar, kein Tauri)
    src-tauri/         Dünne Shell: Commands für Dateien, Store, Secrets
  browser-extension/   Chrome/Edge MV3, einzeln aktivierbare Berechtigungen

packages/
  schemas/             Zod-Verträge — Wurzel des Abhängigkeitsgraphen
  core/                Domänenlogik, lokaler Store, Volltextsuche, Demo-Daten
  security/            Verschlüsselung, Secret-Store-Vertrag, PKCE, Redaction
  sync/                Outbox, Konflikterkennung, Supabase-Sync, Export
  connectors/          Connector-SDK und alle Integrationen
  agents/              Berechtigungen, Werkzeuge, Audit-Log, Automatisierungen
  ui/                  Designsystem — reine Präsentation

supabase/
  migrations/          Schema und Row Level Security
  functions/           OAuth-Token-Austausch (nur wenn ein Client Secret nötig ist)

docs/                  Architektur, Datenmodell, Connectoren, Datenschutz, Sicherheit
```

**Abhängigkeitsrichtung** (per ESLint erzwungen, siehe `eslint.config.js`):

```
schemas → security → core → sync ┐
                          └→ connectors → agents → apps
ui ─────────────────────────────────────────────→ apps
```

`packages/ui` darf weder Connector- noch Sync-Logik importieren und keine
Netzwerkaufrufe machen. `packages/schemas` darf gar nichts aus dem Workspace
importieren. Beides bricht den Build, nicht nur den Review.

---

## Was wo liegt

| Bleibt **immer** auf dem Gerät | Kann synchronisiert werden |
| --- | --- |
| Vollständiges Obsidian-Vault | Aufgaben, Projekte, Gewohnheiten, Ziele |
| Bilder, Videos, Mediendateien | Timeline-Ereignisse (normalisiert) |
| Browserverlauf | Messwerte (nur Zahlen) |
| Vollständige E-Mail-Inhalte | Termine (Titel/Zeit, ohne Beschreibung) |
| Finanztransaktionen | Dokument-**Index** (Pfad, Titel, Tags — kein Inhalt) |
| KI-Erinnerungen | Entwicklungsaktivität |
| OAuth-Tokens und API-Schlüssel | Tages-Headline, Automatisierungsregeln |
| Rohdaten, Audit-Log | |

Die linke Spalte ist nicht nur Voreinstellung, sondern gesperrt. Details und
die Durchsetzung: [docs/privacy.md](docs/privacy.md).

---

## Optionale Konfiguration

Kopiere `.env.example` nach `.env.local`. Jeder Wert ist optional.

| Variable | Wofür |
| --- | --- |
| `VITE_SUPABASE_URL`, `VITE_SUPABASE_ANON_KEY` | Cloud-Auth und Sync zwischen Desktop und Handy (Free Tier) |
| `VITE_GOOGLE_CLIENT_ID` | Google Kalender (kostenlose OAuth-Client-ID) |
| `VITE_FEATURE_FLAGS` | Experimentelles: `yazio-experimental`, `semantic-search`, `ai-api-mode` |

GitHub braucht **keine** Konfiguration — der Personal Access Token wird direkt
in der App hinterlegt und landet im Schlüsselbund.

Vollständige Anleitung: [docs/setup.md](docs/setup.md).

---

## Dokumentation

| Dokument | Inhalt |
| --- | --- |
| [docs/architecture.md](docs/architecture.md) | Schichten, Laufzeiten, Speicheradapter, Entwurfsentscheidungen |
| [docs/data-model.md](docs/data-model.md) | Kerntypen, Idempotenz, Projektionen |
| [docs/connectors.md](docs/connectors.md) | Connector-Vertrag und Status jeder Integration |
| [docs/privacy.md](docs/privacy.md) | Datenschutzmodell, gesperrte Kategorien, Export und Löschung |
| [docs/security.md](docs/security.md) | Bedrohungsmodell, Secrets, OAuth, RLS |
| [docs/roadmap.md](docs/roadmap.md) | Phasen, Abnahmekriterien, bekannte Einschränkungen |

---

## Tests

| Ebene | Umfang |
| --- | --- |
| Vitest | 255 Tests — Idempotenz, Suche, Vektor-Ähnlichkeit, Rank-Fusion, Domänenlogik, Berichte, Korrelationen, Kalender, CSV-Import, Markdown, Connectoren, OAuth/PKCE, Agenten-Laufzeit, Budget, Konflikte, Privacy-Regeln |
| Cargo | 47 Tests — Verzeichnis-Scan, Markdown-Parsing, Pfad-Guard, SQLite-Schema, FTS5, HTTP-Allowlist, Loopback-Empfänger |
| Playwright | 49 Tests auf Desktop- und Mobile-Viewport — Navigation, Demo-Modus, Aufgaben, Suche, Ähnlichkeitssuche, Widgets, Berichte, Agenten-Bestätigung, Integrationen, Datenschutz-Center, Offline-Betrieb, Tastaturbedienung |

Der Markdown-Parser existiert bewusst zweimal (TypeScript und Rust) und beide
Seiten teilen dieselben Testfälle — sonst könnten sich die Tags einer Notiz
danach unterscheiden, wer sie gerade gelesen hat.

---

## Lizenz

MIT — siehe [LICENSE](LICENSE).
