# Datenmodell

Alle Verträge liegen in `packages/schemas` — Zod-Schemas, aus denen sowohl die
Laufzeitvalidierung als auch die statischen Typen stammen. Ein Connector kann
dem Store deshalb keine Form geben, die die UI nicht versteht.

## Zwei Ebenen, kein generischer Eimer

1. **Typisierte Domänen.** Jede Domäne hat ihre eigene Form und ihre eigene
   Tabelle. Es gibt bewusst *keine* Einheitstabelle für alles.
2. **Rohdaten daneben.** Der unveränderte Upstream-Datensatz landet zusätzlich
   in `rawPayloads` — für Debugging und für erneute Normalisierung nach einem
   Mapper-Fehler, ohne eine rate-limitierte API nochmals abzufragen.

## Die drei Querschnittstypen

### Event — das Rückgrat der Timeline

Alles, was zu einem Zeitpunkt passiert ist: Training, Mahlzeit, Commit,
Deployment, Termin, gespielter Song, gestartetes Spiel, Browserbesuch,
erstellte Notiz, gesendete Nachricht.

Die typisierten Tabellen halten die reichen Felder; `Event` hält die
domänenübergreifende, einheitlich abfragbare Projektion. Deshalb kann die
Timeline alles darstellen, ohne jede Domäne zu kennen.

```
id · userId · source · sourceAccountId · externalId · eventType · title
description · occurredAt · durationSeconds · tags · privacyScope
privacyFlags · relatedEntity · relatedEntityId · metadata
createdAt · updatedAt
```

Projektionen liegen in `packages/core/src/domain/projection.ts`. Die Event-ID
wird aus der Quell-ID abgeleitet, damit ein erneuter Import den Eintrag
aktualisiert statt zu verdoppeln.

### MetricSample — ein Messwert

```
id · metricType · value · unit · measuredAt · source · externalId
confidence · privacyScope · metadata
```

`confidence` unterscheidet `measured` (selbst eingetragen) von `estimated`
(z. B. geschätzte Netflix-Sehzeit). Die Unterscheidung ist wichtig, weil sonst
eine Schätzung wie eine Messung aussieht.

**Aggregation ist pro Metrik definiert** (`domain/metrics.ts`): Kalorien und
Schritte werden summiert, Körpergewicht und Ruhepuls nicht — die Tagessumme
zweier Gewichtsmessungen wäre Unsinn. Jeder Verbraucher nutzt `dailyValue()`
und entscheidet das nicht selbst.

### DocumentIndex — der Index, nicht das Dokument

```
path · absolutePath · title · kind · mimeType · sizeBytes · tags
frontmatter · checksum · modifiedAt · localOnly · extractedTextAvailable
thumbnailAvailable · excerpt · wordCount · outgoingLinks · backlinks
attachments · privacyScope
```

Das ist der Datensatz, der lokales Wissen durchsuchbar macht, ohne dass die
Datei das Gerät verlässt. `absolutePath`, `excerpt` und `frontmatter` werden
beim Cloud-Sync entfernt; in der Cloud-Tabelle existieren sie gar nicht erst.

## Weitere Domänen

`Task` · `Project` · `Habit` + `HabitEntry` · `Goal` · `CalendarEvent` ·
`EmailReference` · `MessageRef` · `FinancialTransaction` · `MediaActivity` ·
`GameActivity` · `DevelopmentActivity` · `BrowserActivity` · `Memory` ·
`DailySummary` · `Automation` · `ConnectorAccount` · `SyncCursor` · `SyncJob` ·
`OutboxEntry` · `SyncConflict` · `AuditLog` · `AgentRun` ·
`PendingConfirmation` · `RawPayload`

## Provenienz und Idempotenz

Jeder extern stammende Datensatz trägt:

```
source · externalId · importedAt · lastSyncedAt · rawPayloadHash
```

`Repository.upsertExternal()` (`packages/core/src/storage/repository.ts`)
garantiert:

| Situation | Ergebnis |
| --- | --- |
| gleiche `(source, externalId)` | immer derselbe Primärschlüssel |
| identischer Payload-Hash | `unchanged` — kein Schreibvorgang, kein Timeline-Rauschen |
| geänderter Payload | Felder aktualisiert, `createdAt` bleibt erhalten |
| kein `externalId` (z. B. CSV) | Fallback auf den Payload-Hash |

Der Hash läuft über `stableStringify` — sortierte Schlüssel. Ohne das würde
eine API, die ihre JSON-Reihenfolge ändert, bei jedem Abruf wie eine Änderung
aussehen.

Die ID ist deterministisch aus `collection` und `source:externalId` abgeleitet.
Ein erneuter Sync ist deshalb wirklich idempotent, nicht nur „meistens".

## Datenschutz am Datensatz

Jeder Datensatz trägt genau einen `privacyScope`:

`local-only` · `cloud-synced` · `external` · `sensitive` · `read-only`

Dazu optionale `privacyFlags` für die Fälle, die sich überlagern — eine
`local-only`-Notiz kann zusätzlich `read-only` sein. Das Badge zeigt den Scope,
die Flags stehen daneben.

`strictestScope(a, b)` löst Konflikte immer zugunsten der strengeren Einstufung
auf.

## Zeit

Gespeichert wird ISO-8601/UTC. **Tagesgrenzen werden lokal berechnet** — „wie
viele Kalorien hatte ich heute" ist eine Wanduhr-Frage, keine UTC-Frage. Die
Helfer dafür stehen in `packages/core/src/util/time.ts`; niemand rechnet das
selbst nach.
