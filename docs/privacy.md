# Datenschutz

## Das Versprechen

Deine Daten liegen standardmäßig auf deinem Gerät. Was die Cloud erreicht,
entscheidest du — pro Datentyp, sichtbar, widerrufbar. Und die Kategorien, die
lokal bleiben sollen, sind nicht nur voreingestellt, sondern gesperrt.

## Die fünf Status

Jeder Datensatz trägt genau einen davon, und die UI zeigt ihn überall.

| Status | Bedeutung |
| --- | --- |
| **Nur lokal** | Bleibt auf diesem Gerät, wird nicht hochgeladen |
| **Mit Cloud synchronisiert** | Normalisierte Kopie liegt in deinem Supabase-Projekt |
| **Externe Quelle** | Daten liegen beim Dienst; LifeOS hält eine Referenz |
| **Sensibel** | Lokal verschlüsselt, niemals automatisch synchronisiert |
| **Schreibgeschützt** | LifeOS schreibt nie in die Quelle zurück |

Die Badges nutzen Farbe **und** Icon **und** Wort — die Bedeutung überlebt
Farbenblindheit und Graustufendruck.

## Dauerhaft gesperrt

Diese Datentypen können nicht synchronisiert werden, unabhängig von jeder
Einstellung:

* Vollständiges Obsidian-Vault (Dateiinhalte)
* Bilder, Videos, andere Mediendateien
* Browserverlauf
* Lokale Dateien
* Vollständige E-Mail-Inhalte
* Rohdaten aus Gesundheitsdiensten
* Vollständige Finanztransaktionen
* KI-Erinnerungen
* OAuth-Tokens und API-Schlüssel
* Rohdaten-Payloads und das Audit-Log

### Wie das durchgesetzt wird

Auf drei Ebenen, weil eine nicht reicht:

1. **Regeltabelle.** `DEFAULT_SYNC_RULES` (`packages/core/src/privacy.ts`)
   markiert diese Entitäten als `locked`. `isSyncable()` gibt für sie immer
   `false` zurück, und die Sync-Engine fragt vor jedem Upload.
2. **Kein Ziel.** Für gesperrte Entitäten existiert in
   `supabase/migrations/` **keine Tabelle**. Es gibt schlicht nichts, wohin
   sie könnten.
3. **Datenbank-Constraint.** `events`, `metric_samples` und `document_index`
   tragen ein `CHECK (privacy_scope <> 'sensitive')`. Ein Client-Bug kann
   sensible Zeilen nicht hochschieben — Postgres lehnt sie ab.

Zusätzlich hat `document_index` gar keine Spalte für Notizinhalte,
Frontmatter oder absolute Pfade. Was keine Spalte hat, kann nicht auslaufen.

## Was synchronisiert werden kann

Nur wenn du Cloud-Sync einschaltest, und nur diese Entitäten:

| Entität | Entfernte Felder |
| --- | --- |
| Aufgaben, Projekte, Gewohnheiten, Ziele | — |
| Timeline-Ereignisse | `metadata` |
| Messwerte | — |
| Termine | `description`, `attendees` |
| Dokument-Index | `absolutePath`, `excerpt`, `frontmatter` |
| Entwicklungsaktivität | — |
| Tageszusammenfassung | `narrative` (die KI-Erzählung bleibt lokal) |
| Automatisierungsregeln | — |

## Zugangsdaten

* Nie in `localStorage` oder `sessionStorage`. Eine ESLint-Regel bricht den
  Build, wenn es jemand versucht.
* Datensätze enthalten nur eine `secretRef`, nie den Wert.
* Desktop: der Schlüsselbund des Betriebssystems (Windows Credential Manager,
  macOS Keychain, Secret Service).
* Browser: nur der Arbeitsspeicher der Sitzung. Beim Neuladen weg — das ist
  der sichere Ausfallmodus, und die UI sagt es.
* LifeOS speichert **keine Passwörter** fremder Dienste. Nur widerrufbare
  Tokens.

## Bestätigungen

Diese Aktionen brauchen immer eine ausdrückliche Zustimmung:

`email.send` · `calendar.write` · `files.write` · `files.delete` ·
`obsidian.overwrite` · `discord.send` · `telegram.send` · `finance.export` ·
`sync.sensitive` · `memory.persist`

Der Dialog zeigt eine **Vorschau** dessen, was passieren wird — Diff, Mailtext,
Dateiliste. Wegklicken zählt als Ablehnung, nie als Zustimmung. Jede
Entscheidung landet im Audit-Log.

**Keine autonomen Finanztransaktionen.** Es gibt kein Werkzeug, das Geld
bewegt; ein Test in `packages/agents/src/agents.test.ts` prüft, dass keines
existiert.

## Telemetrie

Keine. Standardmäßig aus, kein verstecktes Analytics, keine Absender-Domain im
Bundle. Der Schalter existiert, damit die Aussage überprüfbar ist.

## Export und Löschung

**Export** (Datenschutz-Center): vollständiges JSON aller Collections, wahlweise
redigiert — dann laufen alle Werte durch den Token- und PII-Filter aus
`@lifeos/security`.

**Löschen pro Connector:** Beim Trennen kannst du „auch alle importierten Daten
löschen" wählen. Das entfernt jeden Datensatz mit dieser Quelle aus *allen*
Collections — die Funktion iteriert über die vollständige Collection-Liste, statt
über eine handgepflegte Aufzählung, damit eine später hinzugefügte Domäne nicht
still überlebt. Die Zugangsdaten werden in jedem Fall gelöscht.

**Alles löschen:** Ein Knopf im Datenschutz-Center leert jede lokale Collection.
In der Cloud macht `select public.delete_all_my_data();` dasselbe.

## Browser-Erweiterung

Die Erweiterung deklariert ihre Berechtigungen als `optional_permissions` —
Chrome erteilt sie bei der Installation gar nicht erst. Jede Fähigkeit wird
einzeln aktiviert, fordert genau dann ihre Berechtigung an und **gibt sie beim
Ausschalten zurück**. Wer eine Berechtigung in Chrome entzieht, schaltet damit
auch die Fähigkeit in LifeOS ab.

Ziel ist ausschließlich `localhost`. Eine entfernte Adresse im Einstellungsfeld
wird abgelehnt, nicht vertraut.

Zusätzlich braucht die Erweiterung einen **Kopplungstoken**, den die
Desktop-App unter *Integrationen → Browser-Erweiterung* anzeigt. Ohne ihn
nimmt der Empfänger nichts an — eine Erweiterung, die nie gekoppelt wurde,
kann nichts liefern, auch nicht von diesem Gerät aus. Der Token bleibt lokal
und wird nicht synchronisiert.

Browserverlauf ist eine der dauerhaft gesperrten Kategorien: Es gibt in
Supabase keine Tabelle dafür, also kann er auch bei eingeschaltetem Cloud-Sync
nirgendwohin.

## Verifizierbar

* `packages/sync/src/sync.test.ts` — gesperrte Entitäten, Redaction, Scopes
* `packages/agents/src/agents.test.ts` — Berechtigungen, keine Geld-Werkzeuge
* `apps/web/e2e/lifeos.spec.ts` — Datenschutz-Center, Export, deaktivierter
  Sync ohne Projekt
* `apps/desktop/crates/lifeos-indexer` — Pfad-Guard gegen Traversal
* `apps/desktop/src-tauri/src/receiver.rs` — Ablehnung ohne Token, mit falschem
  Token und von einer gewöhnlichen Webseite
* `apps/desktop/src-tauri/src/net.rs` — Host-Allowlist, auch über Umleitungen
* `packages/connectors/src/connectors/connectors.test.ts` — Browserdaten
  ausschließlich `local-only`, Discord ohne User-Token, OAuth-`state`-Prüfung
