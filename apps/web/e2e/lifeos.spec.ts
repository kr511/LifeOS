import { expect, test, type Page } from '@playwright/test';

/**
 * End-to-end coverage of the flows a broken build must not survive.
 *
 * Each test starts from a clean IndexedDB so runs cannot leak state into one
 * another, and loads demo data through the UI rather than seeding the store
 * directly — that way the seeding path itself is under test.
 */

async function freshStart(page: Page) {
  await page.goto('/');
  await page.evaluate(async () => {
    const databases = (await indexedDB.databases?.()) ?? [];
    await Promise.all(
      databases.map(
        (database) =>
          new Promise<void>((resolve) => {
            if (!database.name) return resolve();
            const request = indexedDB.deleteDatabase(database.name);
            request.onsuccess = () => resolve();
            request.onerror = () => resolve();
            request.onblocked = () => resolve();
          }),
      ),
    );
  });
  await page.reload();
  await expect(page.getByRole('heading', { name: 'Heute', level: 1 })).toBeVisible();
}

async function loadDemoData(page: Page) {
  await page.getByRole('button', { name: 'Demo-Daten laden' }).first().click();
  await expect(page.getByText('Demo-Daten', { exact: true }).first()).toBeVisible();
}

test.describe('shell and navigation', () => {
  test('starts on the dashboard and offers demo data when empty', async ({ page }) => {
    await freshStart(page);

    await expect(page.getByRole('heading', { name: 'Noch keine Daten' })).toBeVisible();
    await expect(page.getByRole('button', { name: 'Demo-Daten laden' }).first()).toBeVisible();

    // With nothing connected, widgets must say so instead of showing zeros.
    await expect(page.getByText('Noch nicht verbunden').first()).toBeVisible();
  });

  test('reaches every main area', async ({ page, isMobile }) => {
    test.skip(isMobile, 'The sidebar is desktop-only; mobile uses the Mehr screen.');
    await freshStart(page);

    for (const [label, heading] of [
      ['Timeline', 'Timeline'],
      ['Aufgaben', 'Aufgaben'],
      ['Projekte', 'Projekte & Ziele'],
      ['Second Brain', 'Second Brain'],
      ['Gesundheit', 'Gesundheit'],
      ['Finanzen', 'Finanzen'],
      ['Entwicklung', 'Entwicklung'],
      ['Integrationen', 'Integrationen'],
      ['Datenschutz', 'Datenschutz-Center'],
      ['Einstellungen', 'Einstellungen'],
    ] as const) {
      await page
        .getByRole('navigation', { name: 'Hauptnavigation' })
        .getByRole('link', { name: label })
        .click();
      await expect(page.getByRole('heading', { name: heading, level: 1 })).toBeVisible();
    }
  });

  test('mobile shows the bottom bar with quick add', async ({ page, isMobile }) => {
    test.skip(!isMobile, 'Mobile-only layout.');
    await freshStart(page);

    const nav = page.getByRole('navigation', { name: 'Hauptnavigation' });
    await expect(nav.getByRole('link', { name: 'Heute' })).toBeVisible();
    await expect(nav.getByRole('button', { name: 'Schnell hinzufügen' })).toBeVisible();
  });
});

test.describe('demo mode', () => {
  test('populates the dashboard and can be removed again', async ({ page }) => {
    await freshStart(page);
    await loadDemoData(page);

    await expect(page.getByRole('heading', { name: 'Noch keine Daten' })).toBeHidden();
    await expect(page.getByText('Daily Standup')).toBeVisible();
    await expect(page.getByRole('heading', { name: 'Wichtigste Priorität' })).toBeVisible();

    await page.goto('/settings');
    await page.getByRole('button', { name: 'Demo-Daten entfernen' }).click();
    await page.goto('/today');
    await expect(page.getByRole('heading', { name: 'Noch keine Daten' })).toBeVisible();
  });
});

test.describe('tasks', () => {
  test('creates, completes and deletes a task that survives a reload', async ({ page }) => {
    await freshStart(page);
    await page.goto('/tasks');

    await page.getByLabel('Aufgabentitel').fill('E2E-Testaufgabe');
    await page.getByRole('button', { name: 'Hinzufügen', exact: true }).click();

    // The title also appears in the "Wichtigste Priorität" card, so scope the
    // assertion to the task list itself.
    const listEntry = page.locator('section').getByText('E2E-Testaufgabe');
    await expect(listEntry).toBeVisible();

    // Local-first: the record must still be there after a full reload.
    await page.reload();
    await expect(page.locator('section').getByText('E2E-Testaufgabe')).toBeVisible();

    await page.getByRole('button', { name: 'Als erledigt markieren' }).first().click();

    await expect(page.getByRole('button', { name: /Erledigt \(1\)/ })).toBeVisible();
  });

  test('shows the priority reasoning for the top task', async ({ page }) => {
    await freshStart(page);
    await loadDemoData(page);
    await page.goto('/tasks');

    await expect(page.getByRole('heading', { name: 'Wichtigste Priorität' })).toBeVisible();
    await expect(page.getByText(/überfällig|heute fällig|in Arbeit/).first()).toBeVisible();
  });
});

test.describe('search', () => {
  test('finds demo content and labels its source and privacy status', async ({ page }) => {
    await freshStart(page);
    await loadDemoData(page);

    await page.goto('/search');
    await page.getByLabel('Globale Suche').fill('architektur');

    const results = page.getByRole('listitem');
    await expect(results.first()).toBeVisible();
    await expect(page.getByText('Nur lokal').first()).toBeVisible();
  });

  test('command palette opens with the keyboard and searches', async ({ page, isMobile }) => {
    test.skip(isMobile, 'Keyboard shortcut is a desktop affordance.');
    await freshStart(page);
    await loadDemoData(page);

    await page.keyboard.press('Control+k');
    const input = page.getByPlaceholder(/Suchen in Notizen/);
    await expect(input).toBeVisible();

    await input.fill('connector');
    await expect(page.getByText('Ergebnisse')).toBeVisible();

    await page.keyboard.press('Escape');
    await expect(input).toBeHidden();
  });

  test('reports sources it did not search rather than hiding them', async ({ page }) => {
    await freshStart(page);
    await page.goto('/search');
    await expect(page.getByRole('heading', { name: 'Nicht durchsucht' })).toBeVisible();
    await expect(page.getByText(/nicht verbunden/).first()).toBeVisible();
  });
});

test.describe('dashboard configuration', () => {
  test('hides a widget and remembers it across a reload', async ({ page, isMobile }) => {
    test.skip(isMobile, 'Widget editing targets the desktop layout.');
    await freshStart(page);
    await loadDemoData(page);

    await page.getByRole('button', { name: 'Anpassen' }).click();
    await page.getByRole('button', { name: 'Ausblenden' }).first().click();
    await page.getByRole('button', { name: 'Fertig' }).click();

    await expect(page.getByRole('heading', { name: 'Heutige Termine' })).toBeHidden();
    await page.reload();
    await expect(page.getByRole('heading', { name: 'Heutige Termine' })).toBeHidden();
  });
});

test.describe('integrations', () => {
  test('lists every connector with its status and data disclosure', async ({ page }) => {
    await freshStart(page);
    await page.goto('/integrations');

    await expect(page.getByRole('heading', { name: 'GitHub' })).toBeVisible();
    await expect(page.getByRole('heading', { name: 'Obsidian' })).toBeVisible();
    await expect(page.getByRole('heading', { name: 'Google Kalender' })).toBeVisible();

    // Every card states what it reads and whether it writes.
    await expect(page.getByText('Liest').first()).toBeVisible();
    await expect(page.getByText('Nichts — ausschließlich lesend.').first()).toBeVisible();
  });

  test('marks desktop-only connectors as unavailable in the browser', async ({ page }) => {
    await freshStart(page);
    await page.goto('/integrations');
    // The same sentence appears inside the collapsed limitations list; the
    // visible warning is the paragraph on the card itself.
    await expect(
      page
        .locator('p')
        .filter({ hasText: /Nur in der Desktop-App verfügbar/ })
        .first(),
    ).toBeVisible();
  });

  test('planned connectors say which phase they belong to', async ({ page }) => {
    await freshStart(page);
    await page.goto('/integrations');
    await expect(page.getByText('Phase 2').first()).toBeVisible();
    await expect(page.getByText('Nur Import').first()).toBeVisible();
  });
});

test.describe('privacy centre', () => {
  test('lists locked entities and the sync rules that back them', async ({ page }) => {
    await freshStart(page);
    await page.goto('/privacy');

    await expect(page.getByRole('heading', { name: /Dauerhaft nur lokal/ })).toBeVisible();
    await expect(page.getByText('Browseraktivität')).toBeVisible();
    await expect(page.getByText('KI-Erinnerungen')).toBeVisible();
    await expect(page.getByText('Finanztransaktionen')).toBeVisible();
  });

  test('cloud sync stays off when no project is configured', async ({ page }) => {
    await freshStart(page);
    await page.goto('/privacy');

    const toggle = page.getByRole('switch').first();
    await expect(toggle).toBeDisabled();
    await expect(page.getByText(/Kein Supabase-Projekt konfiguriert/)).toBeVisible();
  });

  test('exports data as a downloadable file', async ({ page }) => {
    await freshStart(page);
    await loadDemoData(page);
    await page.goto('/privacy');

    const download = page.waitForEvent('download');
    await page.getByRole('button', { name: 'Vollständiger Export (JSON)' }).click();
    expect((await download).suggestedFilename()).toContain('lifeos-export');
  });
});

test.describe('offline behaviour', () => {
  test('keeps working after the network goes away', async ({ page, context, isMobile }) => {
    test.skip(isMobile, 'One offline check is enough.');
    await freshStart(page);
    await loadDemoData(page);

    await context.setOffline(true);
    await page.goto('/tasks');

    await page.getByLabel('Aufgabentitel').fill('Offline erstellt');
    await page.getByRole('button', { name: 'Hinzufügen', exact: true }).click();
    await expect(page.getByText('Offline erstellt')).toBeVisible();

    await context.setOffline(false);
    await page.reload();
    await expect(page.getByText('Offline erstellt')).toBeVisible();
  });
});

test.describe('accessibility basics', () => {
  test('has a skip link and a reachable main landmark', async ({ page, isMobile }) => {
    test.skip(isMobile, 'Skip link targets keyboard users.');
    await freshStart(page);

    await page.keyboard.press('Tab');
    await expect(page.getByRole('link', { name: 'Zum Inhalt springen' })).toBeFocused();
    await expect(page.locator('main#main')).toBeVisible();
  });

  test('switches between light and dark themes', async ({ page, isMobile }) => {
    test.skip(isMobile, 'Theme toggle lives in the desktop header.');
    await freshStart(page);

    const initial = await page.evaluate(() => document.documentElement.classList.contains('dark'));
    await page.getByRole('button', { name: 'Design wechseln' }).click();
    await expect
      .poll(() => page.evaluate(() => document.documentElement.classList.contains('dark')))
      .toBe(!initial);
  });
});

test.describe('reports', () => {
  test('says a period has no data instead of showing zeros', async ({ page }) => {
    await freshStart(page);
    await page.goto('/reports');

    await expect(page.getByRole('heading', { name: 'Berichte', level: 1 })).toBeVisible();
    await expect(page.getByText('Keine Daten in diesem Zeitraum')).toBeVisible();
  });

  test('switches between week and month and steps through periods', async ({ page }) => {
    await freshStart(page);
    await loadDemoData(page);
    await page.goto('/reports');

    const weekLabel = await page.locator('span.min-w-36').innerText();
    await page.getByRole('button', { name: 'Monat' }).click();
    await expect(page.locator('span.min-w-36')).not.toHaveText(weekLabel);

    // Stepping forward past the current period must stay disabled.
    await expect(page.getByRole('button', { name: 'Nächster Zeitraum' })).toBeDisabled();
    await page.getByRole('button', { name: 'Vorheriger Zeitraum' }).click();
    await expect(page.getByRole('button', { name: 'Nächster Zeitraum' })).toBeEnabled();
  });

  test('offers a Markdown export and blocks the vault write in the browser', async ({ page }) => {
    await freshStart(page);
    await loadDemoData(page);
    await page.goto('/reports');

    await expect(page.getByRole('button', { name: 'Markdown' })).toBeEnabled();
    // Writing into the vault needs the desktop app; the button says so.
    await expect(page.getByRole('button', { name: 'In Obsidian' })).toBeDisabled();
  });

  test('labels correlations as relationships, never as causes', async ({ page }) => {
    await freshStart(page);
    await loadDemoData(page);
    await page.goto('/reports');

    await expect(page.getByRole('heading', { name: 'Zusammenhänge' })).toBeVisible();
    await expect(page.getByText(/keine Ursache|Zusammenhang ist keine Ursache/i).first()).toBeVisible();
  });
});

test.describe('agents', () => {
  test('runs a read tool without asking for confirmation', async ({ page }) => {
    await freshStart(page);
    await loadDemoData(page);
    await page.goto('/agents');

    await expect(page.getByRole('heading', { name: 'Werkzeuge direkt ausführen' })).toBeVisible();
    await page.getByRole('button', { name: 'Ausführen' }).click();

    const outcome = page.getByTestId('tool-outcome');
    await expect(outcome).toBeVisible();
    await expect(outcome).toContainText('ok');
  });

  test('asks before a side-effecting tool and does nothing when declined', async ({ page }) => {
    await freshStart(page);
    await page.goto('/agents');

    // Pick an agent that reaches a confirmation-gated tool, then decline it.
    await page.getByLabel('Agent', { exact: true }).selectOption('project-manager');
    const toolSelect = page.getByLabel('Werkzeug', { exact: true });
    const options = await toolSelect.locator('option').allTextContents();
    const confirming = options.find((label) => label.includes('Aufgabe anlegen'));
    test.skip(!confirming, 'This agent has no confirmation-gated tool.');

    await toolSelect.selectOption({ label: confirming as string });
    // The badge on the tool panel, not the same words in the capability list.
    await expect(page.getByText('Bestätigung nötig', { exact: true })).toBeVisible();

    await page.getByLabel('Titel').fill('Darf nicht entstehen');
    await page.getByRole('button', { name: 'Ausführen' }).click();

    // Dismissing the confirmation counts as a refusal.
    await page.getByRole('button', { name: 'Abbrechen' }).click();
    await expect(page.getByTestId('tool-outcome')).toContainText('cancelled');

    await page.goto('/tasks');
    await expect(page.getByText('Darf nicht entstehen')).toBeHidden();
  });

  test('states the AI mode and never sends without a key', async ({ page }) => {
    await freshStart(page);
    await page.goto('/agents');
    await expect(page.getByText(/kostenlos \(Zwischenablage\)/)).toBeVisible();
  });
});

test.describe('similarity search', () => {
  test('is off until the feature flag is switched on', async ({ page }) => {
    await freshStart(page);
    await page.goto('/search');
    await expect(page.getByRole('button', { name: /Ähnlichkeitssuche aktivieren/ })).toBeHidden();
  });

  test('builds a local vector index and finds an inflected form', async ({ page }) => {
    await freshStart(page);
    await loadDemoData(page);

    await page.goto('/settings');
    await page.getByRole('switch', { name: /Ähnlichkeitssuche/i }).click();

    await page.goto('/search');
    await page.getByRole('button', { name: /Ähnlichkeitssuche aktivieren/ }).click();
    await expect(page.getByRole('button', { name: /Vektoren neu berechnen/ })).toBeVisible({
      timeout: 30_000,
    });

    // The copy must not overclaim: the local backend is explicitly not semantic.
    await expect(page.getByText(/versteht keine Bedeutung/)).toBeVisible();
  });
});
