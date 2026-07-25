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

### Mit der Desktop-App koppeln

Die Erweiterung sendet an keinen Server, sondern an einen Empfänger in der
Desktop-App. Beides muss einmal verbunden werden:

1. Desktop-App öffnen → **Integrationen** → *Browser-Erweiterung* →
   „Verbinden", dann „Starten".
2. Den angezeigten **Kopplungstoken** kopieren.
3. In den Optionen der Erweiterung als Adresse `http://127.0.0.1:41789`
   eintragen, den Token einfügen, speichern und die angefragte
   Host-Berechtigung erteilen.
4. „Verbindung testen" drücken — die Antwort unterscheidet „LifeOS läuft nicht"
   von „Token stimmt nicht".

Ohne Token nimmt der Empfänger nichts an, und Anfragen, die nicht von einer
Browser-Erweiterung kommen, werden abgewiesen. Die PWA im Browser-Tab kann
keinen lokalen Port öffnen; dieser Teil läuft nur in der Desktop-App.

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

### Spotify

1. App im [Spotify Developer Dashboard](https://developer.spotify.com/dashboard)
   anlegen (kostenlos).
2. Als Redirect-URI `http://localhost:5173/oauth/callback/spotify` eintragen.
3. Client-ID nach `VITE_SPOTIFY_CLIENT_ID` — ein Client Secret wird nicht
   gebraucht, LifeOS nutzt PKCE.

### Gmail und YouTube

Beide laufen über dieselbe Google-Client-ID wie der Kalender. Im
OAuth-Zustimmungsbildschirm zusätzlich freigeben:
`gmail.readonly`, `gmail.compose`, `youtube.readonly`.

Gmail lädt standardmäßig nur Kopfdaten. Den Text einer Nachricht holt LifeOS
erst, wenn du es einzeln anforderst — und speichert ihn dabei nicht.

### Vercel, Supabase-Management, Telegram, Discord, Steam

Keine `.env`-Konfiguration. Token bzw. API-Key werden direkt in der App
hinterlegt und landen im Schlüsselbund (Desktop) bzw. im Sitzungsspeicher
(Web).

* **Vercel** — Token unter <https://vercel.com/account/tokens>
* **Supabase** — Token unter <https://supabase.com/dashboard/account/tokens>
* **Telegram** — Bot bei [@BotFather](https://t.me/botfather) anlegen
* **Discord** — Bot-Anwendung im
  [Developer Portal](https://discord.com/developers/applications); ein
  User-Token wird ausdrücklich abgelehnt. Danach die zu beobachtenden Kanäle
  benennen — vorher wird nichts gelesen.
* **Steam** — [Web-API-Key](https://steamcommunity.com/dev/apikey) und
  SteamID64, eingegeben als `KEY:STEAMID64`. Bei privatem Profil liefert die
  API keine Daten; LifeOS zeigt das an, statt Nullen darzustellen.

Discord und Steam brauchen die Desktop-App: Beide APIs senden keine
CORS-Header, ein Browser-Tab kommt nicht an sie heran.

### KI-Modi

Standardmäßig läuft LifeOS im **Zwischenablage-Modus**: die App baut den
Prompt, du kopierst ihn in ChatGPT und fügst die Antwort zurück ein. Kein
Schlüssel, keine Kosten.

Optional in den **Einstellungen → KI**:

* **OpenAI API** — eigener Schlüssel, wird im Schlüsselbund abgelegt. Setze ein
  Monatsbudget; ist es erschöpft, wird die Anfrage verweigert, nicht nur
  gewarnt. Der Zähler beginnt jeden Monat von selbst neu.
* **Lokales Modell** — jeder OpenAI-kompatible Endpunkt (Ollama, LM Studio,
  llama.cpp), z. B. `http://localhost:11434/v1`. Kostenlos und offline.

### Ähnlichkeitssuche

Flag `semantic-search` einschalten, dann unter **Suche** auf
„Ähnlichkeitssuche aktivieren". Der Index wird lokal berechnet, kostet nichts
und braucht kein Netz. Er findet ähnliche Schreibweisen — Tippfehler,
Beugungen, Komposita — aber keine Bedeutung: „Auto" findet nicht „Fahrzeug".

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
