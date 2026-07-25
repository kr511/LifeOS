# Phasen und Stand

## Phase 1 — abgeschlossen

### Abnahmekriterien

| Kriterium | Stand | Nachweis |
| --- | --- | --- |
| PWA lokal und auf Vercel startbar | ✅ | `pnpm build` erzeugt `apps/web/dist`; Deployment-Anleitung in `docs/setup.md` |
| Windows-App baubar | ✅ | Tauri-2-Konfiguration mit NSIS- und MSI-Targets; der Rust-Code kompiliert |
| Anmeldung und Demo-Modus funktionieren | ✅ | Demo-Modus per Klick, e2e-getestet; Supabase-Auth optional |
| Obsidian-Vault auswählbar und indexierbar | ✅ | `ObsidianConnector` + `lifeos-indexer`, 23 Rust-Tests |
| Markdown-Dateien erscheinen in der Suche | ✅ | e2e-Test „finds demo content" |
| Lokale Daten bleiben offline erhalten | ✅ | e2e-Test „keeps working after the network goes away" |
| Ausgewählte Daten mit Supabase synchronisierbar | ✅ | Sync-Engine + Migrationen mit RLS |
| GitHub verbindbar, Aktivität sichtbar | ✅ | Echte REST-v3-Aufrufe, Entwicklungsansicht |
| Google Kalender verbindbar, Termine sichtbar | ✅ | Echte Calendar-v3-Aufrufe, OAuth PKCE |
| Dashboard mit konfigurierbaren Widgets | ✅ | Verschieben, Größe, Ein-/Ausblenden, Quellenfilter — e2e-getestet |
| Jeder Datensatz zeigt seinen Datenschutzstatus | ✅ | `PrivacyBadge` überall; Datenschutz-Center |
| Connectoren testbar und trennbar | ✅ | „Verbindung testen" und „Trennen" mit optionaler Datenlöschung |
| Keine Secrets im Repository | ✅ | `.env.example` leer; `.gitignore`; ESLint-Regel gegen Storage |
| Tests für Kernlogik und kritische Flows | ✅ | 255 Vitest, 47 Cargo, 49 Playwright |
| README und Setup-Anleitung vollständig | ✅ | `README.md` und `docs/` |

### Was in Phase 1 wirklich funktioniert

* Monorepo mit strikten Architekturgrenzen (per Lint erzwungen)
* Vollständiges Domänenmodell mit Idempotenz und Datenschutzklassifikation
* Lokaler Store in drei Austauschbarkeiten: Memory, IndexedDB, SQLite
* BM25-Volltextsuche über alle lokalen Domänen, plus FTS5 auf dem Desktop
* Connector-SDK mit ehrlichen Manifesten, Rate Limits und Backoff
* Obsidian, lokale Dateien, GitHub, Google Kalender — echte Implementierungen
* CSV-Import mit Mapping-UI für PayPal, Netflix, Yazio
* Alle Routen: Heute, Timeline, Aufgaben, Projekte & Ziele, Second Brain,
  Gesundheit, Finanzen, Entwicklung, Medien, Gaming, Agenten,
  Automatisierungen, Integrationen, Datenschutz, Einstellungen
* Regelbasierte Automatisierungen, alle standardmäßig aus
* Berechtigungsmodell, Audit-Log und Bestätigungsdialog — die Grundlage, die
  vor den Agenten da sein muss


## Phase 2 — abgeschlossen

| Vorhaben | Stand | Nachweis |
| --- | --- | --- |
| Gmail: Kopfdaten synchronisieren, Volltext auf Anfrage, Antwort als Entwurf | ✅ | `GmailConnector`, Pull mit `format=metadata`, `load-body` und `create-draft` nur nach Bestätigung |
| Vercel: Projekte, Deployments, Buildfehler | ✅ | `VercelConnector` gegen `/v9/projects`, `/v6/deployments`, Build-Logs nur bei Fehlern |
| Supabase-Management: eigene Projekte und Zustand | ✅ | `SupabaseConnector` gegen die Management-API |
| Telegram-Bot | ✅ | `TelegramConnector` über die offizielle Bot-API, `sendMessage` nur nach Bestätigung |
| Discord-Bot | ✅ | `DiscordConnector`, ausschließlich Bot-Token, keine Kanäle bis sie benannt werden |
| Browser-Erweiterung vollständig angebunden | ✅ | Loopback-Empfänger in Rust, Kopplungstoken, Ingest über den Connector |
| Daily Briefing als echte Benachrichtigung | ✅ | Automatisierungs-Scheduler in `LifeOsProvider`, Systembenachrichtigung nach Freigabe |
| Obsidian-Daily-Note automatisiert | ✅ | `write-daily-note` über `runConnectorAction`, überschreibt nie eine bestehende Datei |

**Was der Empfänger tatsächlich prüft** — drei Schichten, alle drei müssen
zutreffen, bevor eine Erfassung angenommen wird:

1. der Kopplungstoken im Header `X-LifeOS-Token`,
2. ein `Origin` aus `chrome-extension://` oder `moz-extension://`,
3. eine Bindung ausschließlich an `127.0.0.1`.

Sechs Rust-Tests decken genau diese Fälle ab, inklusive der Ablehnung einer
gewöhnlichen Webseite mit korrektem Token.

## Phase 3 — abgeschlossen

| Vorhaben | Stand | Nachweis |
| --- | --- | --- |
| YouTube über die offizielle Data API | ✅ | Abos, Likes, Playlists — mit dem ausdrücklichen Hinweis, dass es keine Wiedergabeverlauf-API gibt |
| Spotify: Profil, zuletzt gehört, Playlists | ✅ | PKCE ohne Client Secret; „zuletzt gehört" ist bei 50 Titeln gedeckelt und sagt das |
| Steam: Bibliothek, Spielzeit, Achievements | ✅ | Erkennt ein privates Profil und meldet es, statt Nullen zu zeigen |
| PayPal | ⚠️ Import | Es gibt keine kostenlose Lese-API für Privatkonten; der CSV-Import des eigenen Aktivitätsberichts ist der ehrliche Weg |
| Netflix | ⚠️ Import | Kein offizieller API-Zugang; nur der eigene Verlaufsexport |
| Yazio | ⚠️ Import | CSV-Import plus experimenteller Adapter hinter dem Feature-Flag; das Passwort wird nie gespeichert |
| Berichte: Wochen- und Monatsauswertung | ✅ | Route `/reports`, `buildPeriodReport`, Markdown-Export in den Vault |

## Phase 4 — abgeschlossen

| Vorhaben | Stand | Nachweis |
| --- | --- | --- |
| Agenten-Laufzeit mit echter Werkzeugausführung | ✅ | `AgentRuntime`: Berechtigung → Bestätigung → Ausführung → Audit, in dieser Reihenfolge |
| OpenAI-API-Modus mit hartem Budgetlimit | ✅ | Schlüssel im Secret Store, Vorabschätzung, Verweigerung statt Warnung bei erschöpftem Budget, monatliche Zurücksetzung |
| Ähnlichkeitssuche ohne Pflichtkosten | ✅ | Lokale Hash-N-Gramm-Vektoren, hybrides Ranking per Reciprocal Rank Fusion |
| Korrelationen zwischen Domänen | ✅ | `findCorrelations`, Widget auf „Heute" und Panel im Bericht |
| KI-Automatisierungen nur nach sichtbarer Freigabe | ✅ | `requiresAi` + `aiApproved`; ohne Freigabe lässt sich die Regel nicht einmal einschalten |

### Was die Agenten-Laufzeit wirklich tut

Ausgeführt wird immer über `AgentRuntime.execute`. Vier Schritte, keiner
überspringbar:

1. Werkzeug aus dem Katalog auflösen — eine unbekannte ID wird abgelehnt.
2. `checkPermission` prüft Stufe, Datenbereich und Freigabeliste.
3. Alles mit Außenwirkung fragt vorher, mit einer Vorschau des konkreten Inhalts.
4. Ein Audit-Eintrag entsteht in jedem Fall — auch bei Ablehnung und Abbruch.

Ein Sprachmodell führt nichts aus. Es kann vorschlagen; der Vorschlag muss
durch dieselbe Kette, um irgendeine Wirkung zu haben.

### Was die Ähnlichkeitssuche kann und was nicht

Der kostenlose Modus vergleicht gehashte Zeichen-N-Gramme. Er findet
Tippfehler, Beugungen und Komposita: „Ernährungsplan" findet „Ernährung",
„Kalorein" findet „Kalorien". Bedeutung versteht er nicht — „Auto" findet
nicht „Fahrzeug". Das ist im UI so formuliert und in `semantic.test.ts` als
Zusicherung festgehalten, damit die Beschreibung nicht später zur Werbung
wird. Echte Bedeutungssuche bräuchte einen Embedding-Dienst; die Schnittstelle
dafür existiert (`ApiEmbeddingProvider`), ist aber optional und kostet Geld.

## Bekannte Einschränkungen

Ehrlich benannt, statt in Release Notes zu verschwinden:

1. **Windows-Installer muss auf Windows gebaut werden.** Tauri unterstützt kein
   Cross-Compiling. Der Code kompiliert; die `.msi`/`.exe` entstehen auf einer
   Windows-Maschine oder in einer Windows-CI.
2. **Store-Filter laufen im Speicher.** Prädikate sind Funktionen und können
   die IPC-Grenze nicht überqueren. Für Einzelnutzer-Mengen ist das schnell
   genug; Sortierung, Paging und Zählen werden bereits in SQL erledigt. Ein
   sehr großer Vault (> 100 000 Dateien) würde ein Query-DSL rechtfertigen.
3. **Kein Live-Push aus der Cloud.** Realtime ist in der Datenbank
   vorbereitet, aber die App zieht bislang beim Sync. Für zwei Geräte ist das
   ausreichend.
4. **Automatisierungen laufen nur, solange die App offen ist.** LifeOS hat
   keinen Server. Der Scheduler prüft jede Minute; ein verpasster Zeitpunkt
   wird beim nächsten Start nachgeholt. Das steht so auch im UI.
5. **Sync-Engine ohne Live-Test gegen ein echtes Projekt.** Logik, Migrationen
   und RLS sind vorhanden und getestet, aber ein Durchlauf gegen eine echte
   Supabase-Instanz stand hier nicht zur Verfügung.
6. **Konfliktlösung noch ohne eigene UI.** Konflikte werden erkannt,
   gespeichert und gezählt; das Auflösen ist bislang nur über die API möglich.
7. **Vier Werkzeuge sind deklariert, aber nicht implementiert.**
   `email.send`, `calendar.write`, `files.write` und `finance.export` haben
   keinen Handler, weil die zugehörigen Connectoren noch keinen Schreibpfad
   anbieten. Die Laufzeit meldet „nicht implementiert" und das UI schaltet den
   Knopf ab — ein Handler, der still nichts tut, wäre schlechter als keiner.
8. **Kein Connector wurde gegen echte Zugangsdaten getestet.** Alle Aufrufe
   folgen der dokumentierten API, die Antwortformen sind aus den offiziellen
   Referenzen übernommen, und Fehler werden sichtbar gemeldet. Ein Durchlauf
   mit echten Konten stand hier nicht zur Verfügung.
9. **Vektorindex lebt im Arbeitsspeicher.** Er wird auf Knopfdruck gebaut und
   ist nach einem Neuladen wieder weg. Für einige tausend Objekte dauert das
   unter einer Sekunde; Persistenz wäre eine Optimierung, keine Voraussetzung.

## Was danach sinnvoll wäre

* Konfliktlösungs-UI, damit Punkt 6 verschwindet
* Realtime-Push statt Pull beim Sync
* Schreibpfade für Kalender und E-Mail, damit die vier fehlenden Werkzeuge
  echte Handler bekommen
* Persistenter Vektorindex im SQLite-Store
* Windows-CI, die den Installer tatsächlich baut und signiert

## Leitplanken für jede weitere Phase

Diese Zusagen gelten unverändert und sind teilweise durch Tests abgesichert:

* Keine erfundenen API-Endpunkte. Fehlt eine API, gibt es einen gekennzeichneten
  Import.
* Keine inoffiziellen Tokens, keine Self-Bots, kein Scraping.
* Keine autonomen Finanztransaktionen.
* Keine versteckten KI-Aufrufe und keine versteckten Kosten.
* Keine Telemetrie ohne Opt-in.
* Gesperrte Datenkategorien bleiben gesperrt.
* Jede Funktion, die noch nicht funktioniert, sagt das — sichtbar, im UI.
