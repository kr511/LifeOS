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

Phase 1 ist klassische Volltextsuche — offline, kostenlos, ohne Modell.

* `FullTextIndex` (`packages/core/src/search/fulltext.ts`): invertierter Index
  mit BM25. Titel werden höher gewichtet, der zuletzt getippte Begriff wird
  mit Abschlag als Präfix expandiert, damit Ergebnisse beim Tippen mitwandern.
* Der Tokenizer ist auf einen deutsch-englischen Mischkorpus ausgelegt:
  Unicode-Buchstaben bleiben erhalten (`Ernährung`), CamelCase wird gesplittet,
  Stoppwörter beider Sprachen fliegen raus.
* Auf dem Desktop gibt es zusätzlich SQLite **FTS5** — der Pfad, der auf einem
  großen Vault skaliert.

Semantische Suche ist als *zusätzliches* Ranking-Signal vorgesehen, nie als
Voraussetzung. Sie darf keine Pflichtkosten erzeugen.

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
