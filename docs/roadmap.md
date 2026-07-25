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
| Tests für Kernlogik und kritische Flows | ✅ | 186 Vitest, 37 Cargo, 31 Playwright |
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
4. **Browser-Erweiterung braucht einen Empfänger.** Die Erweiterung ist
   vollständig, aber der `/api/extension/capture`-Endpunkt in der Desktop-App
   gehört zu Phase 2. Bis dahin puffert die Erweiterung lokal.
5. **Sync-Engine ohne Live-Test gegen ein echtes Projekt.** Logik, Migrationen
   und RLS sind vorhanden und getestet, aber ein Durchlauf gegen eine echte
   Supabase-Instanz stand hier nicht zur Verfügung.
6. **Konfliktlösung noch ohne eigene UI.** Konflikte werden erkannt,
   gespeichert und gezählt; das Auflösen ist bislang nur über die API möglich.
7. **Agenten sind Verträge, keine Ausführung.** Berechtigungen, Werkzeuge,
   Kontextaufbau und der kostenlose Zwischenablage-Modus funktionieren. Die
   eigentliche Agenten-Schleife gehört zu Phase 4.

## Phase 2

* Gmail — Kopfdaten synchronisieren, Volltext auf Anfrage, Antworten als Entwurf
* Vercel — Projekte, Deployments, Buildfehler
* Supabase-Management — eigene Projekte und deren Zustand
* Browser-Erweiterung vollständig anbinden (Empfänger in der Desktop-App)
* Telegram-Bot — schnelle Eingaben, Erinnerungen
* Discord-Bot — markierte Nachrichten, Kanalzusammenfassungen
* Daily Briefing als echte Benachrichtigung
* Obsidian-Daily-Note-Ausgabe automatisiert
* UI zur Konfliktlösung

## Phase 3

* PayPal — falls eine kostenlose API-Variante praktikabel wird
* YouTube — Abos, Playlists, Likes über die offizielle Data API
* Spotify — Profil, zuletzt gehört, Playlists
* Steam — Bibliothek, Spielzeit, Achievements
* Yazio-Import ausbauen, experimenteller Adapter hinter dem Flag
* Netflix-Import verfeinern
* Berichte und Analytics: Wochen- und Monatsauswertungen

## Phase 4

* OpenAI-API-Modus mit hartem Budgetlimit (Grundlage steht)
* Die fünfzehn Agenten tatsächlich ausführen
* Semantische Suche als zusätzliches Ranking-Signal — ohne Pflichtkosten
* Korrelationen zwischen Domänen (Schlaf ↔ Produktivität, Training ↔ Stimmung)
* Erweiterte Automatisierungen, KI-gestützt nur nach sichtbarer Freigabe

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
