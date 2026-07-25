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

## Implementiert (Phase 1)

### Obsidian — höchste Priorität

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

### Lokale Dateien

Desktop-only. Indexiert ausdrücklich freigegebene Ordner: PDF, Markdown, Text,
Office, Bilder. Videos und Audios nur mit Metadaten. Freigaben können einzeln
zurückgezogen werden, was auch die Indexeinträge entfernt.

### GitHub

Fine-grained Personal Access Token — keine App-Registrierung, kein Server,
keine Kosten. Ausschließlich lesend.

Genutzte Endpunkte (alle REST v3, dokumentiert):
`GET /user` · `GET /user/repos` · `GET /repos/{o}/{r}/commits` ·
`GET /repos/{o}/{r}/actions/runs` · `GET /search/issues`

### Google Kalender

OAuth 2.0 mit PKCE. Zwei kostenlose Varianten:

1. **Desktop/Installed Client** — PKCE ohne Client Secret, Austausch direkt in
   der App.
2. **Web Client + Edge Function** — das Secret bleibt in der Edge Function.

Lesen: Kalenderliste, Termine, freie Zeitfenster, Konflikte.
Schreiben: anlegen, ändern, absagen — jeweils nur nach Bestätigung mit
Vorschau. Kalender ohne Schreibrecht werden als schreibgeschützt markiert.

### PayPal, Netflix, Yazio — Import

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

## Geplant — mit sichtbarem Manifest

Diese Connectoren sind registriert und zeigen ihre vollständige Karte. Jeder
Aufruf scheitert ausdrücklich mit Phasenangabe, statt Daten zu erfinden.

| Connector | Phase | Ehrliche Einschränkung |
| --- | --- | --- |
| Gmail | 2 | Volltext bleibt lokal; Antworten nur als Entwurf |
| Vercel | 2 | Nur lesend |
| Supabase | 2 | Nur lesend, kein Service-Role-Key |
| Telegram | 2 | Nur der LifeOS-Bot — nicht dein Konto |
| Discord | 2 | Nur eingeladene Kanäle, kein Self-Bot |
| Browser | 2 | Erfasst nichts vor Freigabe der Berechtigung |
| YouTube | 3 | **Keine offizielle API für den vollständigen Wiedergabeverlauf** — dafür Takeout-Import |
| Spotify | 3 | „Zuletzt gehört" liefert max. 50 Titel |
| Steam | 3 | Privates Profil liefert keine Daten; das wird angezeigt |
| OpenAI | 4 | Kostenpflichtig, eigener Schlüssel, hartes Budgetlimit |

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
