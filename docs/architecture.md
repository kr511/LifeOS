# Architektur

## Die zentrale Entscheidung

LifeOS ist **hybrid und lokal-first**. Es gibt zwei Laufzeiten, die dieselbe
React-Anwendung ausführen, sich aber in ihren Fähigkeiten unterscheiden:

| | Desktop (Tauri) | PWA (Browser) |
| --- | --- | --- |
| Rolle | vollständige, vertrauenswürdige Instanz | Fernbedienung |
| Speicher | SQLite (typisierte Tabellen, FTS5) | IndexedDB |
| Dateisystem | ja, nur freigegebene Ordner | nein |
| Schlüsselbund | OS-Credential-Store | nur Arbeitsspeicher der Sitzung |
| Dateiüberwachung | ja | nein |
| Offline | vollständig | App-Shell + lokale Daten |

Die PWA ist bewusst kein Zweitsystem: Dashboard, Tagesübersicht, schnelle
Eingaben, Aufgaben, Termine, ausgewählte Notizen. Alles, was Dateisystem oder
Schlüsselbund braucht, ist dort als `desktopOnly` markiert und wird mit
Begründung deaktiviert dargestellt — nicht versteckt.

## Schichten

```
┌──────────────────────────────────────────────────────────────┐
│ apps/web            React-Routen, Widgets, Shell             │
│ apps/desktop        Tauri-Shell (Rust) um dieselbe Web-App    │
│ apps/browser-ext    MV3, opt-in pro Berechtigung              │
├──────────────────────────────────────────────────────────────┤
│ packages/ui         Designsystem — reine Präsentation         │
├──────────────────────────────────────────────────────────────┤
│ packages/agents     Berechtigungen, Werkzeuge, Audit,         │
│                     Automatisierungen, KI-Provider            │
│ packages/connectors Connector-SDK und Integrationen           │
│ packages/sync       Outbox, Konflikte, Cloud-Sync, Export     │
├──────────────────────────────────────────────────────────────┤
│ packages/core       Domänenlogik, Store, Suche, Demo-Daten    │
│ packages/security   Krypto, Secret-Store-Vertrag, PKCE        │
├──────────────────────────────────────────────────────────────┤
│ packages/schemas    Zod-Verträge — importiert nichts          │
└──────────────────────────────────────────────────────────────┘
```

Die Richtung wird per ESLint erzwungen (`eslint.config.js`):

* `packages/schemas` darf **kein** anderes Workspace-Paket importieren.
* `packages/ui` darf weder `@lifeos/connectors` noch `@lifeos/sync` noch
  `@lifeos/core` importieren und kein `fetch` aufrufen.

Damit ist „UI-Komponenten enthalten keine Connector-Logik" keine Konvention,
sondern ein Buildfehler.

## Speicher

Der Vertrag ist `LifeOsStore` in `packages/core/src/storage/types.ts` — eine
typisierte Collection-Map, kein generischer Bag. Drei Implementierungen:

| Adapter | Wo | Zweck |
| --- | --- | --- |
| `MemoryStore` | überall | Tests, Referenzimplementierung |
| `IndexedDbStore` | Browser | PWA, offline |
| `TauriSqliteStore` | Desktop | echte SQLite-Datenbank über IPC |

**Warum Prädikate statt Query-DSL:** Filter sind normale Funktionen. Bei
Einzelnutzer-Datenmengen (Zehntausende Zeilen) ist Filtern im Speicher schnell
genug, und alle drei Adapter verhalten sich garantiert gleich. Die Pfade, bei
denen das nicht reicht — Sortierung, Paging, Lookup per `externalId` — werden
im SQLite-Adapter an echte indexierte Spalten weitergereicht.

**Warum keine generische Tabelle:** In SQLite bekommt jede Domäne ihre eigene
Tabelle mit echten Spalten für die abfragbaren Felder plus eine `data`-Spalte
mit dem vollständigen Datensatz. Das DDL wird aus denselben Spezifikationen
erzeugt, aus denen der Writer die Spalten projiziert
(`apps/desktop/crates/lifeos-store/src/schema.rs`) — Schema und Mapping können
nicht auseinanderlaufen.

## Plattform-Bridge

`PlatformBridge` (`packages/core/src/platform/bridge.ts`) kapselt alles, was
sich zwischen den Laufzeiten unterscheidet. Entscheidend ist das Feld
`capabilities`: Die UI fragt *vorher*, statt einen Fehler abzufangen.

```ts
if (!platform.capabilities.filesystem) {
  // Button deaktivieren und erklären, warum
}
```

Die Web-Implementierung wirft bei Desktop-Funktionen einen typisierten
`PlatformUnavailableError` statt still nichts zu tun. Eine Funktion, die
lautlos nichts macht, ist schlimmer als eine, die sagt, dass sie fehlt.

## Suche

Die Grundlage ist klassische Volltextsuche — offline, kostenlos, ohne Modell.

* `FullTextIndex` (`packages/core/src/search/fulltext.ts`): invertierter Index
  mit BM25. Titel werden höher gewichtet, der zuletzt getippte Begriff wird
  mit Abschlag als Präfix expandiert, damit Ergebnisse beim Tippen mitwandern.
* Der Tokenizer ist auf einen deutsch-englischen Mischkorpus ausgelegt:
  Unicode-Buchstaben bleiben erhalten (`Ernährung`), CamelCase wird gesplittet,
  Stoppwörter beider Sprachen fliegen raus.
* Auf dem Desktop gibt es zusätzlich SQLite **FTS5** — der Pfad, der auf einem
  großen Vault skaliert.

### Ähnlichkeitssuche

Als *zusätzliches* Ranking-Signal, nie als Voraussetzung, und ohne
Pflichtkosten (`packages/core/src/search/semantic.ts`).

Der lokale Backend-Modus bildet gehashte Zeichen-N-Gramme auf einen
512-dimensionalen Vektor ab. Kein Modell-Download, keine Netzwerkanfrage,
deterministisch. Was er kann: Tippfehler, Beugungen, deutsche Komposita. Was
er nicht kann: Bedeutung. „Auto" findet nicht „Fahrzeug", und ein Test hält
genau das fest, damit die Beschreibung nicht mit der Zeit zur Werbung wird.

Für echte Bedeutungssuche gibt es `ApiEmbeddingProvider` gegen einen
OpenAI-kompatiblen Endpunkt — optional, mit eigenem Schlüssel, kostenpflichtig.

Beide Ranglisten werden per **Reciprocal Rank Fusion** zusammengeführt, nicht
über normalisierte Scores. BM25-Werte und Kosinus-Ähnlichkeiten liegen auf
unvergleichbaren Skalen; sie gegeneinander zu normalisieren würde je nach
Korpusgröße mal die eine, mal die andere Seite dominieren lassen. Ränge zu
fusionieren ist gegen diese Verschiebung immun.

Ohne aufgebauten Vektorindex fällt `searchHybrid` auf reine Stichwortsuche
zurück und trägt das in `skippedSources` ein, statt es zu verschweigen.

## Berichte und Korrelationen

`packages/core/src/domain/reports.ts` — deterministische Aggregation, kein
Modell, kein Netz. Ein Bericht ist damit immer verfügbar und immer
reproduzierbar; eine spätere KI-Erzählung säße darüber, nicht an ihrer Stelle.

`pearson()` liefert `null` statt `0`, wenn eine Reihe keine Varianz hat oder
zu wenige Punkte vorliegen — eine Null würde „gemessen, kein Zusammenhang"
bedeuten, was etwas anderes ist als „nicht berechenbar". `findCorrelations`
verlangt mindestens sieben überlappende Tage und |r| ≥ 0,4, und jede Ausgabe
sagt ausdrücklich, dass sie einen Zusammenhang beschreibt und keine Ursache.

## Agenten-Laufzeit

`packages/agents/src/runtime.ts` ist der einzige Weg, auf dem ein Agent
irgendetwas berührt. Vier Schritte, in dieser Reihenfolge:

1. Werkzeug aus dem Katalog auflösen — unbekannte ID: Ablehnung.
2. `checkPermission` — Stufe, Datenbereich, Freigabeliste.
3. Bestätigung mit Vorschau, bevor der Handler läuft. Wer ablehnt, findet
   nichts verändert vor.
4. Audit-Eintrag in jedem Fall, auch bei Ablehnung und Abbruch.

Die Handler sind gewöhnliche deterministische Funktionen. Ein Sprachmodell
führt nichts aus — es schlägt vor, und der Vorschlag muss durch dieselbe Kette.

Vier deklarierte Werkzeuge haben bewusst keinen Handler (`email.send`,
`calendar.write`, `files.write`, `finance.export`): die Connectoren bieten
noch keinen Schreibpfad an. Die Laufzeit meldet „nicht implementiert", statt
still nichts zu tun.

## Nativer HTTP-Pfad

Steams Web-API und Discords Bot-Endpunkte senden keine CORS-Header — ein
Browser-Tab kommt an sie nicht heran. Statt die Connectoren zu streichen oder
einen Proxy zu betreiben, gibt es in `apps/desktop/src-tauri/src/net.rs` einen
Rust-Command mit fester Host-Allowlist, ausschließlich HTTPS, mit
Umleitungsprüfung bei jedem Sprung und einer Größengrenze. Die Web-Seite
bekommt ihn als `PlatformBridge.nativeFetch`; im Browser ist er `undefined`,
und die betroffenen Connectoren sind `desktopOnly` mit genau dieser Begründung.

## Empfänger für die Browser-Erweiterung

`apps/desktop/src-tauri/src/receiver.rs` — ein handgeschriebener HTTP-Listener
auf `127.0.0.1`, damit kein Web-Framework als Abhängigkeit dazukommt. Drei
Bedingungen müssen gleichzeitig gelten: Kopplungstoken, Extension-Origin,
Loopback-Interface. Sechs Tests decken die Ablehnungsfälle ab, inklusive einer
gewöhnlichen Webseite mit korrektem Token.

## Automatisierungs-Scheduler

Ein Intervall im `LifeOsProvider`, kein Hintergrunddienst. LifeOS hat keinen
Server, also kann eine Automatisierung nur laufen, während die App offen ist.
Das steht so im UI, statt kaschiert zu werden; ein verpasster Zeitpunkt wird
beim nächsten Start nachgeholt.

## Zustand im Frontend

* **TanStack Query** über dem *lokalen* Store. Lesepfade berühren nie das
  Netzwerk, deshalb ist die UI online und offline identisch.
* `LifeOsProvider` (`apps/web/src/lib/lifeos.tsx`) baut alles Zustandsbehaftete
  genau einmal auf: Store, Repository, Registry, Einstellungen, Suchindex,
  Audit-Log, Bestätigungsdialog. Komponenten konstruieren nichts davon selbst.
* Alles, was am Cache vorbei in den Store schreibt (Connector-Pull, Demo-Daten,
  Trennen), invalidiert ihn danach explizit.

## Bestätigungen

Aktionen mit Außenwirkung laufen über `context.confirm(...)`. Der Provider
öffnet einen blockierenden Dialog mit **Vorschau** — Diff, Mailtext,
Dateiliste — und löst das Promise mit `false` auf, wenn der Dialog geschlossen
wird. Wegklicken zählt nie als Zustimmung.

## Warum kein Zustandsmanager, kein Turborepo, kein tRPC

* **Kein Redux/Zustand:** Der Serverzustand ist der lokale Store; TanStack
  Query deckt ihn ab. Echter UI-Zustand ist lokal und klein.
* **Kein Turborepo:** Die Pakete exportieren TypeScript-Quelltext direkt
  (`main: ./src/index.ts`). Es gibt keinen Buildschritt zwischen Paketen, den
  man cachen müsste.
* **Kein tRPC:** Es gibt keinen eigenen Server. Die einzige Serverfunktion
  existiert, um ein OAuth-Client-Secret aufzubewahren.
