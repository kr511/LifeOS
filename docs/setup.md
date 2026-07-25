# Einrichtung

## Voraussetzungen

| | Version | Wofür |
| --- | --- | --- |
| Node.js | ≥ 20.11 | Web-App und Werkzeuge |
| pnpm | ≥ 9 | Workspace |
| Rust | stable | nur für die Desktop-App |

Für die Desktop-App zusätzlich die
[Tauri-Systemabhängigkeiten](https://tauri.app/start/prerequisites/):

* **Windows** — Microsoft C++ Build Tools und WebView2 (auf Windows 11 bereits
  vorhanden)
* **macOS** — Xcode Command Line Tools
* **Linux** — `libwebkit2gtk-4.1-dev`, `libgtk-3-dev`, `librsvg2-dev`

## Erster Start

```bash
pnpm install
pnpm dev
```

Öffne <http://localhost:5173>. Es ist **keine** Konfiguration nötig — LifeOS
läuft vollständig lokal. Klicke „Demo-Daten laden", um alle Ansichten mit klar
gekennzeichneten Beispieldaten auszuprobieren.

## PWA installieren

Im Browser über „App installieren" (Chrome/Edge) bzw. „Zum Home-Bildschirm"
(Safari/iOS). Danach läuft LifeOS im eigenen Fenster und startet offline; die
App-Shell ist über den Service Worker vorgeladen.

## Desktop-App

```bash
pnpm dev:desktop                              # Entwicklungsmodus
pnpm --filter @lifeos/desktop build           # Plattform-Standard
pnpm --filter @lifeos/desktop build:windows   # MSI + NSIS
```

Die Installer landen in
`apps/desktop/src-tauri/target/release/bundle/`.

> Die Windows-Artefakte müssen **auf Windows** gebaut werden. Cross-Compiling
> von Linux aus wird von Tauri nicht unterstützt.

Nur die Desktop-App kann:

* ein Obsidian-Vault auswählen und indexieren
* lokale Ordner indexieren
* Dateiänderungen beobachten
* Zugangsdaten im OS-Schlüsselbund ablegen
* SQLite statt IndexedDB nutzen

## Browser-Erweiterung

```bash
pnpm build:extension
```

Dann in Chrome/Edge: `chrome://extensions` → Entwicklermodus einschalten →
„Entpackte Erweiterung laden" → `apps/browser-extension/dist`.

Nach der Installation ist **keine** Berechtigung aktiv. Öffne die Optionen und
schalte einzeln frei, was du möchtest.

## Optionale Konfiguration

```bash
cp .env.example .env.local
```

### Supabase — Cloud-Auth und Sync

Nur nötig, wenn Desktop und Handy synchron sein sollen. Free Tier reicht, keine
Kreditkarte.

1. Projekt auf <https://supabase.com/dashboard> anlegen.
2. URL und **anon/publishable**-Key eintragen:

   ```
   VITE_SUPABASE_URL=https://<ref>.supabase.co
   VITE_SUPABASE_ANON_KEY=<anon key>
   ```

   Der anon-Key ist öffentlich — das ist so vorgesehen. Row Level Security
   schützt die Daten. Ein Service-Role-Key gehört **nie** in die App.

3. Migrationen anwenden:

   ```bash
   supabase link --project-ref <ref>
   supabase db push
   ```

4. In LifeOS unter **Datenschutz** den Cloud-Sync einschalten und pro Datentyp
   entscheiden.

### Google Kalender

1. In der [Google Cloud Console](https://console.cloud.google.com/apis/credentials)
   ein Projekt anlegen und die **Google Calendar API** aktivieren.
2. OAuth-Client erstellen:
   * **Desktop-App** — PKCE ohne Client Secret, nichts weiter nötig.
   * **Webanwendung** — Redirect-URI
     `http://localhost:5173/oauth/callback/google`. Diese Variante braucht ein
     Client Secret und damit die Edge Function.
3. Client-ID eintragen:

   ```
   VITE_GOOGLE_CLIENT_ID=<client-id>.apps.googleusercontent.com
   VITE_GOOGLE_REDIRECT_URI=http://localhost:5173/oauth/callback/google
   ```

4. Nur für die Webanwendungs-Variante:

   ```bash
   supabase functions deploy oauth-exchange
   supabase secrets set \
     GOOGLE_CLIENT_ID=... \
     GOOGLE_CLIENT_SECRET=... \
     ALLOWED_ORIGINS=http://localhost:5173
   ```

5. In LifeOS unter **Integrationen** auf „Verbinden" klicken.

### GitHub

Keine Konfiguration nötig.

1. [Fine-grained Token erstellen](https://github.com/settings/personal-access-tokens/new)
   mit *Contents: Read-only* (optional *Pull requests* und *Actions*).
2. In LifeOS unter **Integrationen** → GitHub → „Verbinden" einfügen.

Der Token landet im Schlüsselbund (Desktop) bzw. im Sitzungsspeicher (Web) —
nie in `localStorage`.

### Feature-Flags

```
VITE_FEATURE_FLAGS=yazio-experimental,semantic-search,ai-api-mode
```

Alternativ zur Laufzeit in den Einstellungen umschaltbar.

## Deployment der PWA auf Vercel

```bash
pnpm build         # Ausgabe: apps/web/dist
```

Vercel-Projekteinstellungen:

| Feld | Wert |
| --- | --- |
| Framework | Vite |
| Build Command | `pnpm build` |
| Output Directory | `apps/web/dist` |
| Install Command | `pnpm install` |

Danach die `VITE_`-Variablen in den Projekt-Einstellungen hinterlegen und die
Produktions-Redirect-URI bei Google nachtragen. Das Free-Hobby-Tier reicht.

## Obsidian-Vault verbinden

Nur in der Desktop-App:

1. **Second Brain** → „Vault auswählen"
2. Vault-Ordner wählen — das ist die Freigabe. LifeOS liest nichts außerhalb.
3. Der erste Index läuft sofort; danach werden Änderungen beobachtet.

LifeOS legt seine eigenen Ordner unter `LifeOS/` an und lässt den Rest des
Vaults unangetastet. Bestehende Notizen werden nur nach Bestätigung verändert.

## Fehlersuche

**„Nur in der Desktop-App verfügbar"** — korrekt: Ein Browser-Tab hat keinen
Dateisystemzugriff.

**Suche findet nichts** — Index neu aufbauen (Befehlspalette `Strg/Cmd+K` →
„Suchindex neu aufbauen"). Der Index wird beim Start und nach jedem Sync
gebaut.

**GitHub „Nicht autorisiert"** — Token abgelaufen oder ohne die nötigen
Rechte. Trennen und mit neuem Token verbinden.

**Cloud-Sync-Schalter deaktiviert** — es ist kein Supabase-Projekt
konfiguriert. Siehe oben.

**Desktop-Build scheitert** — meist fehlende Systemabhängigkeiten. Prüfe die
Tauri-Voraussetzungen für deine Plattform.
