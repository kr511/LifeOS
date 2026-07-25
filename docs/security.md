# Sicherheit

## Bedrohungsmodell

LifeOS ist eine Einzelnutzer-Anwendung, die zu vielen Diensten Zugang hat. Die
realistischen Risiken:

| Risiko | Maßnahme |
| --- | --- |
| Gestohlenes Gerät oder Backup | Sensible Felder AES-256-GCM verschlüsselt; Zugangsdaten im OS-Schlüsselbund |
| Ausgelaufener Token in Logs/Export | Alles, was den Prozess verlässt, läuft durch die Redaction |
| Kompromittiertes Frontend | Strikte CSP, kein `eval`, keine Fremd-Skripte |
| Offener Redirect im OAuth-Flow | Redirect-Ziele gegen Allowlist geprüft, `state` verifiziert |
| Öffentlicher anon-Key | Row Level Security aktiviert **und** erzwungen; `anon` hat keine Tabellenrechte |
| Ungewollter Datenabfluss | Gesperrte Entitäten haben keine Cloud-Tabelle; CHECK-Constraints in Postgres |
| Pfad-Traversal aus dem Vault heraus | Jeder Dateipfad wird gegen die freigegebenen Wurzeln geprüft |
| Versehentliches Überschreiben | Prüfsummen-Vergleich vor jedem Schreibvorgang |

## Keine Secrets im Repository

* `.env.example` enthält ausschließlich leere Platzhalter.
* `.gitignore` schließt `.env*` (außer dem Beispiel), `*.pem`, `*.key`,
  `secrets.json` und lokale Datenbanken aus.
* Client-Secrets existieren nur in der Umgebung der Edge Function.

## Zugangsdaten

**Regeln, die im Code stehen, nicht nur in der Doku:**

1. Nie in `localStorage`/`sessionStorage` — eine ESLint-Regel
   (`no-restricted-properties`) bricht den Build. Die einzige Ausnahme ist der
   kurzlebige PKCE-Handshake, mit begründetem Inline-Disable.
2. Datensätze halten nur eine `secretRef`, nie den Wert.
3. Desktop: OS-Schlüsselbund über die Rust-`keyring`-Crate. LifeOS speichert
   selbst nur die Metadaten (welcher Connector, wann angelegt, vier
   Zeichen Hinweis) — die Keychain-APIs bieten kein verlässliches Auflisten
   eigener Einträge.
4. Browser: nur Arbeitsspeicher der Sitzung. Beim Neuladen weg. Das ist der
   sichere Ausfallmodus, und die UI sagt es.
5. **Keine Passwörter fremder Dienste** — nur widerrufbare Tokens.

## Verschlüsselung

`packages/security/src/crypto.ts`:

* AES-256-GCM, Schlüssel per PBKDF2-HMAC-SHA256 mit **310 000 Iterationen**
  (OWASP-Empfehlung 2023)
* Frischer 16-Byte-Salt und 12-Byte-IV pro Vorgang
* Versionierter Umschlag (`{ v: 1, alg, salt, iv, ciphertext }`), damit das
  Format wechseln kann, ohne alte Datensätze zu brechen
* Feldweise Verschlüsselung: sensible Felder werden geschützt, der Rest bleibt
  abfragbar

Das schützt Daten *at rest*. Es ersetzt nicht den Schlüsselbund — dort gehören
Zugangsdaten hin.

## OAuth

Authorization Code Flow mit **PKCE** (RFC 7636), überall wo passend.

* `code_verifier` per CSPRNG, `S256`-Challenge
* `state` generiert und beim Rücksprung in nahezu konstanter Zeit verglichen
* Redirect-Ziele gegen eine Allowlist geprüft, in der App *und* nochmals in der
  Edge Function
* Kein Client Secret im Bundle. Wo ein Provider eines verlangt, macht die Edge
  Function den Austausch
* Der Verifier steht nie in der Autorisierungs-URL (ein Test prüft das)
* Ein Rücksprung **ohne** gespeicherten Vorgang wird abgelehnt. Den empfangenen
  `state` als seine eigene Erwartung zu nehmen, würde die CSRF-Prüfung genau
  dann aushebeln, wenn sie gebraucht wird — auch das ist ein Test

Die Edge Function verifiziert zusätzlich die Supabase-Sitzung des Aufrufers,
begrenzt die Rate pro Nutzer und gibt **nie** den rohen Fehlertext des
Providers zurück — der kann das Secret reflektieren.

## Supabase Row Level Security

Für jede Tabelle:

* RLS `ENABLE` **und** `FORCE` — auch der Eigentümer unterliegt ihr
* Getrennte Policies pro Kommando, alle auf `auth.uid() = user_id`
* `TO authenticated` — die Rolle `anon` bekommt gar nichts
* `WITH CHECK` bei Insert und Update, damit niemand in einen fremden Namensraum
  schreiben kann
* Alle Rechte für `anon` explizit entzogen, damit eine unauthentifizierte
  Anfrage schon an den Berechtigungen scheitert

Dazu Constraints, die verhindern, was der Client nicht schicken *dürfte*:
`CHECK (privacy_scope <> 'sensitive')` auf `events`, `metric_samples` und
`document_index`, sowie `CHECK (not (enabled and requires_ai and not
ai_approved))` auf `automations`.

Realtime ist auf drei Tabellen begrenzt und nutzt `REPLICA IDENTITY FULL`,
damit RLS auch für Änderungs-Payloads gilt.

## Content Security Policy

Web (`apps/web/index.html`) und Desktop (`tauri.conf.json`):

```
default-src 'self'; script-src 'self'; object-src 'none';
frame-ancestors 'none'; base-uri 'self'; form-action 'self'
```

Kein `unsafe-eval`, keine Fremd-Skript-Hosts. `connect-src` ist bewusst weit —
Connectoren sprechen mit den Diensten, die *du* verbindest —, aber alles, was
ausgeführt wird, ist Same-Origin.

`style-src` erlaubt `'unsafe-inline'`, weil React inline-Styles für
Fortschrittsbalken und Farben setzt. Das ist ein bewusster, dokumentierter
Kompromiss; Skript-Ausführung ist davon nicht betroffen.

## Dateisystem

`apps/desktop/src-tauri`:

* Jeder Pfad wird über `ensure_within_roots()` gegen die ausdrücklich
  freigegebenen Wurzeln geprüft. `../`-Traversal scheitert; ein Test deckt das
  ab.
* Symlinks werden beim Scannen nicht verfolgt.
* Schreibvorgänge sind atomar (Temp-Datei + Rename).
* Vor dem Überschreiben wird die Prüfsumme verglichen. Weicht sie ab, meldet
  LifeOS einen Konflikt statt zu überschreiben.
* Die Tauri-Capabilities enthalten bewusst **nicht** die weitreichenden
  `fs:`- und `shell:`-Berechtigungen. Alles läuft über eigene Commands, die
  prüfen.

## Netzwerk aus der Desktop-App

Der native HTTP-Command (`net.rs`) existiert für APIs ohne CORS-Header. Er ist
kein allgemeiner Proxy:

* feste Host-Allowlist, exakter Hostname-Vergleich — kein Suffix-Matching
* ausschließlich HTTPS
* Umleitungen werden manuell verfolgt und **bei jedem Sprung erneut geprüft**,
  sonst wäre ein 302 auf einen fremden Host ein Weg an der Liste vorbei
* höchstens fünf Umleitungen, höchstens 8 MB Antwort

## Empfänger für die Browser-Erweiterung

Der Listener nimmt eine Erfassung nur an, wenn alle drei Bedingungen gelten:

1. `X-LifeOS-Token` stimmt mit dem angezeigten Kopplungstoken überein,
2. `Origin` beginnt mit `chrome-extension://` oder `moz-extension://`,
3. die Verbindung kam über `127.0.0.1` — der Socket bindet nirgends sonst.

Eine gewöhnliche Webseite mit gestohlenem Token wird an Bedingung 2 abgewiesen;
ein Prozess im lokalen Netz an Bedingung 3. Beide Fälle sind als Rust-Tests
festgehalten.

## KI-Modi und Kosten

* Standard ist der Zwischenablage-Modus: LifeOS baut den Prompt, du kopierst
  ihn. Kein Schlüssel, keine Anfrage, keine Kosten.
* Der API-Modus verlangt einen eigenen Schlüssel, der im Secret Store liegt —
  in den Einstellungen wird nur die *Referenz* gespeichert.
* Vor jeder Anfrage steht eine Kostenschätzung. Reicht das Monatsbudget nicht,
  wird die Anfrage **verweigert**, nicht mit einer Warnung durchgelassen: eine
  Schleife darf kein Geld ausgeben können.
* Der Verbrauchszähler trägt den Monat, zu dem er gehört, und beginnt von
  selbst neu — sonst würde „Monatsbudget" faktisch „seit Aktivierung" heißen.
* Es gibt keinen impliziten Modellaufruf. Jede Anfrage startet der Nutzer.

## Rate Limits und Wiederholungen

* Token-Bucket pro Connector, vor jedem Request
* Exponentielles Backoff mit **Full Jitter**, damit nicht alle Connectoren
  gleichzeitig zurückkommen
* `Retry-After` wird beachtet, wenn der Server einen Wert schickt
* Auth-Fehler werden nie wiederholt — ein falscher Token bleibt falsch
* Die Outbox gibt nach acht Versuchen auf und meldet den Eintrag im Fehlerzentrum

## Audit-Log

Jede privilegierte Aktion hinterlässt eine Zeile: Akteur, Aktion, berührte
Datenquellen, Ziel, ob eine Bestätigung nötig war, ob sie erteilt wurde,
Ergebnis, Zeitpunkt, Dauer. Per Konvention append-only — es gibt `record` und
`complete`, aber kein Update, das nachträglich umschreibt, was eine Aktion war.
Das Log ist `local-only` und hat keine Cloud-Tabelle.

## Agenten

Ein Agent erreicht nichts an der Laufzeit vorbei. Vor jedem Werkzeugaufruf
prüft `checkPermission` drei unabhängige Dinge — Berechtigungsstufe,
Datenbereich, Freigabeliste — und jedes Werkzeug mit Außenwirkung fragt
zusätzlich, mit einer Vorschau des konkreten Inhalts. Wer ablehnt, findet
nichts verändert vor: die Bestätigung liegt vor dem Handler, nicht danach.

Der Kontextaufbau erzwingt dieselbe Grenze schon beim Lesen: ein Agent ohne
`finance`-Bereich kann keine Finanzdaten im Prompt haben, weil sie gar nicht
erst geladen werden.

## Was LifeOS nie tut

* Zahlungen oder Überweisungen auslösen — es existiert kein Werkzeug dafür
* Passwörter fremder Dienste speichern
* Inoffizielle User-Tokens oder Self-Bots verwenden
* Websites scrapen, für die es keine API gibt
* Daten ohne Freigabe in die Cloud übertragen
* Telemetrie senden

## Eine Schwachstelle melden

LifeOS ist eine Einzelnutzer-Anwendung ohne gehostete Instanz. Wenn du ein
Problem findest, öffne ein Issue — oder bei etwas Sensiblem einen privaten
Security Advisory im Repository.
