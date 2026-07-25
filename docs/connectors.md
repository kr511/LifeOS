# Connectoren

## Der Vertrag

Jede Integration — echte API, Datei-Import oder manuelle Eingabe —
implementiert dasselbe Interface (`packages/connectors/src/sdk/types.ts`):

```ts
interface Connector {
  id · name · category · status · authenticationType · capabilities · manifest

  connect(context, input)
  disconnect(context, { deleteData })
  testConnection(context)
  pull(context, options)
  push(context, action)
  normalize(raw, entity)
  refreshAuthentication(context)
  getHealth(context)
  getRequiredScopes()
}
```

`BaseConnector` implementiert das Gemeinsame. Was eine Unterklasse **nicht**
überschreibt, scheitert laut mit „in dieser Phase nicht implementiert" statt so
zu tun, als würde es funktionieren.

## Das Manifest ist die Wahrheit

Die Integrationsseite rendert direkt aus dem Manifest. Jede Karte zeigt:

* was gelesen wird, mit Datenschutzstatus und Speicherort pro Datenfluss
* was geschrieben werden kann und ob es eine Bestätigung braucht
* die benötigten Scopes samt Begründung
* die **Einschränkungen** — was der Connector ausdrücklich *nicht* kann
* Status, letzter Sync, Fehler
* Trennen, wahlweise mit vollständiger Datenlöschung

Ein Connector, der das nicht ehrlich ausfüllen kann, wird nicht ausgeliefert.
Ein Test prüft, dass jeder Datenfluss, der zu einem Drittanbieter schreibt,
`requiresConfirmation` gesetzt hat.

## Status

| Wert | Bedeutung |
| --- | --- |
| `official` | Offizielle API, vollständig implementiert |
| `beta` | Offizielle API, Implementierung geplant |
| `experimental` | Instabil, hinter Feature-Flag |
| `import-only` | Keine nutzbare API — Datei-Import |
| `manual` | Manuelle Eingabe |
| `unavailable` | Technisch nicht möglich |

## Implementiert

### Phase 1

#### Obsidian — höchste Priorität

Desktop-only. Indexiert Markdown, Frontmatter, Tags, Wikilinks, Backlinks und
eingebettete Medien; beobachtet Dateiänderungen; erzeugt Daily Notes.

Nicht verhandelbar:

* Der Vault-Ordner wird ausdrücklich gewählt; nichts anderes wird gelesen.
* Binäre Anhänge werden nur als Metadaten erfasst — Dateiname, Größe,
  Prüfsumme. Der Inhalt wird nie gelesen.
* **Neue** Daily Notes dürfen frei angelegt werden. Eine **bestehende** Notiz
  wird nur nach ausdrücklicher Bestätigung verändert — und nie, wenn sich die
  Prüfsumme seit dem letzten Lesen geändert hat. Dann meldet LifeOS einen
  Konflikt statt zu überschreiben.
* Schreibvorgänge sind atomar (Temp-Datei + Rename).

Vault-Struktur:

```
LifeOS/Inbox · Daily · Projects · Knowledge · Goals · Memory · Reports · Attachments
```

KI-Erinnerungen liegen als lesbare Markdown-Dateien unter `LifeOS/Memory`. Die
Datei ist die Wahrheit, der Indexeintrag ist Cache. Jede automatisch erzeugte
Erinnerung ist sichtbar, bearbeitbar und löschbar — und wird erst nach
Bestätigung gespeichert.

#### Lokale Dateien

Desktop-only. Indexiert ausdrücklich freigegebene Ordner: PDF, Markdown, Text,
Office, Bilder. Videos und Audios nur mit Metadaten. Freigaben können einzeln
zurückgezogen werden, was auch die Indexeinträge entfernt.

#### GitHub

Fine-grained Personal Access Token — keine App-Registrierung, kein Server,
keine Kosten. Ausschließlich lesend.

Genutzte Endpunkte (alle REST v3, dokumentiert):
`GET /user` · `GET /user/repos` · `GET /repos/{o}/{r}/commits` ·
`GET /repos/{o}/{r}/actions/runs` · `GET /search/issues`

#### Google Kalender

OAuth 2.0 mit PKCE. Zwei kostenlose Varianten:

1. **Desktop/Installed Client** — PKCE ohne Client Secret, Austausch direkt in
   der App.
2. **Web Client + Edge Function** — das Secret bleibt in der Edge Function.

Lesen: Kalenderliste, Termine, freie Zeitfenster, Konflikte.
Schreiben: anlegen, ändern, absagen — jeweils nur nach Bestätigung mit
Vorschau. Kalender ohne Schreibrecht werden als schreibgeschützt markiert.

#### PayPal, Netflix, Yazio — Import

Für diese Dienste gibt es keine kostenlose, offizielle, AGB-konforme API. Die
ehrliche Antwort ist Import statt Scraping.

Der CSV-Importer (`packages/connectors/src/import/csv.ts`) beherrscht RFC-4180
mit Quoting und eingebetteten Zeilenumbrüchen, erkennt das Trennzeichen,
entfernt das Excel-BOM, liest deutsche wie englische Zahlen- und Datumsformate
und bietet ein Mapping-UI mit Auto-Erkennung — Exportformate ändern sich je
nach Land und Jahr.

* **PayPal** — nur lesend. LifeOS löst niemals Zahlungen aus. Es gibt kein
  Werkzeug dafür; ein Test prüft das.
* **Netflix** — Verlaufsimport. Sehzeiten sind Schätzungen und werden als
  solche gekennzeichnet, auch im UI.
* **Yazio** — manuelle Tageswerte *und* Datei-Import. Das Yazio-Passwort wird
  nie gespeichert oder verarbeitet. Der experimentelle Adapter liegt hinter
  `yazio-experimental`; die App funktioniert vollständig ohne ihn.

### Phase 2

#### Gmail

OAuth 2.0 mit PKCE, dieselbe Google-Client-ID wie der Kalender.

Der Pull ruft `users.messages.get` mit `format=metadata` auf und listet nur die
Header `From`, `To`, `Subject`, `Date`. Der Nachrichtentext kommt dabei gar
nicht erst über die Leitung — er lässt sich einzeln über die Aktion
`load-body` nachladen, die vorher fragt und das Ergebnis zurückgibt, statt es
zu speichern. `create-draft` legt einen Entwurf an; senden kann LifeOS nicht.

E-Mail-Kopfdaten sind als `sensitive` klassifiziert und damit vom Cloud-Sync
ausgeschlossen.

#### Vercel

Personal Access Token, ausschließlich lesend: `/v2/user`, `/v9/projects`,
`/v6/deployments`. Build-Logs werden nur für fehlgeschlagene Deployments
geholt (`/v3/deployments/{id}/events`) und bleiben `local-only` — ein Log kann
Umgebungsvariablen enthalten.

#### Supabase (Management)

Personal Access Token gegen `/v1/projects` und `/v1/projects/{id}/functions`.
Kein Service-Role-Key, kein Datenzugriff auf die Projekte selbst.

#### Telegram

Offizielle Bot-API. Der Token wird gegen `^\d+:[\w-]{30,}$` geprüft, bevor
irgendetwas passiert. `getUpdates` merkt sich den Offset, damit dieselbe
Nachricht nicht zweimal ankommt. `sendMessage` fragt vorher.

Es ist der LifeOS-Bot, nicht dein Konto: LifeOS liest keine fremden Chats.

#### Discord

Nur Bot-Token. Ein User-Token wird ausdrücklich abgelehnt, mit Verweis auf die
Nutzungsbedingungen — Self-Bots sind dort verboten. `watchedChannels` ist
standardmäßig leer, also wird nichts gelesen, bis du einen Kanal benennst.

Desktop-only: Discord sendet keine CORS-Header, ein Browser-Tab kommt an die
API nicht heran. Der Aufruf läuft über den nativen HTTP-Pfad in Rust, der eine
Host-Allowlist erzwingt.

#### Browser-Erweiterung

Die Erweiterung spricht mit keinem Server. Die Desktop-App öffnet einen
Empfänger auf `127.0.0.1:41789` und zeigt einen Kopplungstoken, den du einmal
in die Optionen der Erweiterung kopierst.

Drei Bedingungen müssen gleichzeitig erfüllt sein, damit eine Erfassung
angenommen wird:

1. Header `X-LifeOS-Token` stimmt,
2. `Origin` ist `chrome-extension://` oder `moz-extension://`,
3. die Verbindung kam über das Loopback-Interface.

Die Erweiterung selbst erfasst nichts, bevor die jeweilige Berechtigung
einzeln aktiviert wurde, und gibt die Chrome-Berechtigung beim Abschalten
tatsächlich zurück, statt nur ein Flag umzulegen.

Browserverlauf ist vom Cloud-Sync ausgeschlossen — es gibt für die Kategorie
nicht einmal eine Tabelle in Supabase.

### Phase 3

#### YouTube

Offizielle Data API v3 über dieselbe Google-Anmeldung: Abos, „Gefällt mir",
Playlists.

**Es gibt keine API für den vollständigen Wiedergabeverlauf.** Google hat den
Zugriff darauf eingestellt. Der Connector sagt das bei jedem Pull, statt eine
Teilmenge als Verlauf auszugeben. Wer den echten Verlauf braucht, exportiert
ihn über Google Takeout.

#### Spotify

OAuth mit PKCE, ohne Client Secret. Zuletzt gehört, gespeicherte Titel,
Playlists, aktuelle Wiedergabe.

`recently-played` liefert maximal 50 Einträge — eine Grenze der API, kein
Fehler. Der Connector meldet sie als Hinweis, damit eine Lücke nach längerer
Abwesenheit nicht wie Datenverlust aussieht.

#### Steam

Kostenloser Web-API-Key plus SteamID64, eingegeben als `KEY:STEAMID64`.
Bibliothek, Spielzeit, zuletzt gespielt, Achievements.

Ist das Profil auf privat gestellt, liefert die API leere Listen. Der
Connector erkennt das an `communityvisibilitystate` und meldet „Profil ist
privat", statt Nullen anzuzeigen.

Desktop-only, aus demselben Grund wie Discord: keine CORS-Header.

## Noch Vertrag, noch keine Implementierung

| Connector | Phase | Warum |
| --- | --- | --- |
| OpenAI | 4 | Kostenpflichtig und optional. Erreichbar über die KI-Provider-Abstraktion in `@lifeos/agents`, nicht über einen Connector-Pull. Hinter dem Feature-Flag `ai-api-mode`. |

## Fehlerbehandlung

`requestJson` bildet HTTP-Fehler auf typisierte `ConnectorError`s ab, weil die
richtige Reaktion davon abhängt:

| Antwort | Art | Retry |
| --- | --- | --- |
| 401 / 403 | `auth` | nein — ein falscher Token bleibt falsch |
| 403 mit „rate limit" | `rate-limit` | ja |
| 429 | `rate-limit` | ja, `Retry-After` wird beachtet |
| 5xx | `upstream` | ja |
| 4xx sonst | `upstream` | nein |
| Timeout | `network` | ja |

Dazu ein Token-Bucket pro Connector und exponentielles Backoff mit Jitter —
Full Jitter, damit nicht alle Connectoren gleichzeitig zurückkommen, wenn das
Netz wieder da ist.

## Einen Connector hinzufügen

1. Manifest schreiben — inklusive der Einschränkungen.
2. `BaseConnector` erweitern und nur überschreiben, was wirklich implementiert
   ist.
3. In `createConnectorRegistry()` registrieren.
4. Über `context.repository.upsertExternal()` schreiben, damit Idempotenz
   gratis dabei ist.
5. Für die Timeline eine Projektion in `packages/core/src/domain/projection.ts`
   ergänzen.
6. Jede Schreibaktion durch `context.confirm()` führen.
