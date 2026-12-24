import { expect, test, type Browser, type Page } from '@playwright/test';
import { mkdirSync, mkdtempSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { sampleJex } from '../server/test/fixtures/joplin';

const USER = 'darb';
const PASSWORD = 'correct horse';

async function signIn(page: Page, password = PASSWORD) {
  await page.goto('/');
  const submit = page.locator('button[type=submit]');
  await expect(submit).toBeEnabled();
  await page.fill('input[name=username]', USER);
  await page.fill('input[name=password]', password);
  await submit.click();
  await expect(page.locator('.shell')).toBeVisible();
}

async function newDevice(browser: Browser, width = 1280, height = 800, userAgent?: string) {
  const context = await browser.newContext({ viewport: { width, height }, userAgent });
  const page = await context.newPage();
  page.on('dialog', (d) => d.accept());
  await signIn(page);
  return { context, page };
}

async function newNote(page: Page, title: string, body: string) {
  await page.click('button[aria-label="New note"]');
  await page.waitForFunction(() => document.querySelector('.ProseMirror-focused .is-empty'));
  await page.keyboard.type(title);
  await page.keyboard.press('Enter');
  await page.keyboard.type(body);
}

test.describe.configure({ mode: 'serial' });

test('first run creates the account, then notes, folders, colors and hashtags work', async ({ page }) => {
  page.on('dialog', (d) => d.accept());
  await page.goto('/');
  await expect(page.getByRole('button', { name: 'Create account' })).toBeVisible();
  await page.fill('input[name=username]', USER);
  await page.fill('input[name=password]', PASSWORD);
  await page.getByRole('button', { name: 'Create account' }).click();
  await expect(page.locator('.sidebar')).toBeVisible();

  await page.click('button[aria-label="New folder"]');
  await page.waitForSelector('input.rename:focus');
  await page.keyboard.type('Home server');
  await page.keyboard.press('Enter');
  await page.locator('.tree-link', { hasText: 'Home server' }).click();

  await newNote(page, 'Switch from Joplin', 'Run both apps side by side. #pi');
  await page.keyboard.press('Enter');
  await page.keyboard.type('[ ] Export notebooks');
  await expect(page.locator('.note-row-title').first()).toHaveText('Switch from Joplin');
  await expect(page.locator('.side-link', { hasText: 'pi' })).toBeVisible();

  await page.click('button[title="Color labels"]');
  await page.locator('.menu-item', { hasText: 'Red' }).click();
  await page.locator('.color-btn[aria-label="Show notes labeled Red"]').click();
  await expect(page.locator('.list-title')).toHaveText('Red');
  await expect(page.locator('.note-row')).toHaveCount(1);
  await expect(page.locator('.sync-status')).toHaveAttribute('data-state', 'synced', { timeout: 10_000 });
  await expect(page.locator('.app-version')).toHaveText(/^HomeJot v\d+\.\d+\.\d+$/);
});

test('a change on one device shows up on another, and offline edits merge', async ({ browser }) => {
  const a = await newDevice(browser);
  const b = await newDevice(browser);
  await a.page.locator('.note-row', { hasText: 'Switch from Joplin' }).click();
  await b.page.locator('.note-row', { hasText: 'Switch from Joplin' }).click();

  await a.page.locator('.ProseMirror p').first().click();
  await a.page.keyboard.press('End');
  await a.page.keyboard.type(' From the Mac.');
  await expect(b.page.locator('.ProseMirror')).toContainText('From the Mac.', { timeout: 10_000 });

  await a.context.setOffline(true);
  await b.context.setOffline(true);
  await a.page.locator('.ProseMirror p').first().click();
  await a.page.keyboard.press('End');
  await a.page.keyboard.type(' Offline on A.');
  await b.page.locator('.ProseMirror h1').click();
  await b.page.keyboard.press('End');
  await b.page.keyboard.type(' (B)');
  await expect(a.page.locator('.sync-status')).toHaveAttribute('data-state', /offline|unreachable/, { timeout: 10_000 });

  await a.context.setOffline(false);
  await b.context.setOffline(false);
  for (const page of [a.page, b.page]) {
    await expect(page.locator('.ProseMirror')).toContainText('Offline on A.', { timeout: 20_000 });
    await expect(page.locator('.ProseMirror h1')).toHaveText('Switch from Joplin (B)', { timeout: 20_000 });
  }
  await a.context.close();
  await b.context.close();
});

test('quick view finds a note and opens it', async ({ browser }) => {
  const { page, context } = await newDevice(browser);
  await page.keyboard.press('Control+k');
  await page.getByRole('combobox', { name: 'Find a note' }).fill('joplin');
  await expect(page.locator('.qv-preview .ProseMirror')).toContainText('Run both apps');
  await page.keyboard.press('Enter');
  await expect(page.locator('.qv')).toHaveCount(0);
  await expect(page.locator('.note .ProseMirror h1')).toContainText('Switch from Joplin');
  await context.close();
});

test('a deleted note can be restored from Recently deleted, or deleted for good', async ({ browser }) => {
  const { page, context } = await newDevice(browser);
  const deleted = page.locator('.side-link', { hasText: 'Recently deleted' });
  const deleteNote = async () => {
    await page.click('button[aria-label="More"]');
    await page.locator('.menu-item', { hasText: 'Delete note' }).click();
  };
  await page.locator('.tree-link', { hasText: 'Home server' }).click();
  await newNote(page, 'Old shopping list', 'Milk, eggs');
  await deleteNote();
  await expect(page.locator('.note-row', { hasText: 'Old shopping list' })).toHaveCount(0);

  await deleted.click();
  await expect(page.locator('.list-title')).toHaveText('Recently deleted');
  await page.locator('.note-row', { hasText: 'Old shopping list' }).click();
  await expect(page.locator('.deleted-banner')).toBeVisible();
  await page.locator('.deleted-banner button', { hasText: 'Restore' }).click();
  await expect(page.locator('.deleted-banner')).toHaveCount(0);
  await page.locator('.tree-link', { hasText: 'Home server' }).click();
  await expect(page.locator('.note-row', { hasText: 'Old shopping list' })).toHaveCount(1);

  await page.locator('.note-row', { hasText: 'Old shopping list' }).click();
  await deleteNote();
  await deleted.click();
  await page.locator('.note-row', { hasText: 'Old shopping list' }).click();
  await page.click('button[aria-label="More"]');
  await page.locator('.menu-item', { hasText: 'Delete now' }).click();
  await expect(page.locator('.note-row')).toHaveCount(0);
  await expect(page.getByText('Nothing in Recently deleted.')).toBeVisible();
  await expect(page.locator('.sync-status')).toHaveAttribute('data-state', 'synced', { timeout: 10_000 });
  await context.close();
});

test('opening a note before it has downloaded does not change it', async ({ browser }) => {
  const context = await browser.newContext({ viewport: { width: 1280, height: 800 } });
  const page = await context.newPage();
  // Hold back the notes' text, but not the list of notes.
  await page.routeWebSocket(/\/sync/, (ws) => {
    const server = ws.connectToServer();
    ws.onMessage((m) => server.send(m));
    server.onMessage((m) => {
      const isNote = Buffer.from(m as Buffer).subarray(0, 120).toString('latin1').includes('/note/');
      setTimeout(() => ws.send(m), isNote ? 1500 : 0);
    });
  });
  await signIn(page);
  await page.locator('.note-row', { hasText: 'Switch from Joplin' }).click();
  await expect(page.getByText('Downloading this note…')).toBeVisible();
  await expect(page.locator('.note .ProseMirror h1')).toHaveText('Switch from Joplin (B)');
  await expect(page.getByText('Downloading this note…')).toHaveCount(0);
  await page.waitForTimeout(1000);
  await expect(page.locator('.note .ProseMirror h1')).toHaveCount(1);
  await expect(page.locator('.note-row', { hasText: 'Switch from Joplin' })).toHaveCount(1);
  await context.close();
});

test('a Joplin export is previewed, imported into folders, and not copied twice', async ({ browser }) => {
  const { page, context } = await newDevice(browser);
  const jex = { name: 'joplin.jex', mimeType: 'application/x-tar', buffer: Buffer.from(sampleJex()) };
  await page.click('button[aria-label="Settings"]');
  await page.getByTestId('import-jex').setInputFiles(jex);
  await expect(page.locator('.dialog [role=status]')).toContainText('4 new notes in 3 new folders, with 2 tags');
  await expect(page.getByText('1 picture or file will show as a placeholder')).toBeVisible();
  await page.getByRole('button', { name: 'Import 4 notes' }).click();
  await expect(page.locator('.dialog [role=status]')).toContainText('Imported 4 notes and 3 folders.');
  await page.click('button[aria-label="Close settings"]');

  await page.locator('.tree-link', { hasText: 'Work' }).click();
  await expect(page.locator('.tree-link', { hasText: 'Projects' })).toBeVisible();
  await page.locator('.tree-link', { hasText: 'Projects' }).click();
  await page.locator('.note-row', { hasText: 'Meeting notes' }).click();
  const editor = page.locator('.note .ProseMirror');
  await expect(editor.locator('h1')).toHaveText('Meeting notes');
  await expect(editor.locator('table')).toBeVisible();
  await expect(editor.locator('ul[data-type="taskList"] li')).toHaveCount(2);
  await expect(editor).toContainText('[Picture not imported: whiteboard.png]');
  await expect(page.locator('.side-link', { hasText: 'important' })).toBeVisible();
  // Opening an imported note is not an edit: it keeps its date from Joplin.
  await page.waitForTimeout(1000);
  await expect(page.locator('.note-row', { hasText: 'Meeting notes' }).locator('.note-row-date')).toContainText('2024');

  await page.click('button[aria-label="Settings"]');
  await page.getByTestId('import-jex').setInputFiles(jex);
  await expect(page.locator('.dialog [role=status]')).toContainText('0 new notes in 0 new folders');
  await expect(page.getByText('4 notes imported before will be left as they are.')).toBeVisible();
  await expect(page.getByRole('button', { name: 'Import 0 notes' })).toBeDisabled();
  await context.close();
});

test('a Joplin Markdown export folder can be imported too', async ({ browser }) => {
  const { page, context } = await newDevice(browser);
  const root = join(mkdtempSync(join(tmpdir(), 'joplin-md-')), 'joplin-export');
  mkdirSync(join(root, 'Recipes', '_resources'), { recursive: true });
  writeFileSync(join(root, 'Recipes', 'Pancakes.md'), '---\ntitle: Pancakes\ntags:\n  - breakfast\n---\n\n# Pancakes\n\n- [ ] Eggs\n- [ ] Flour\n');
  await page.click('button[aria-label="Settings"]');
  await page.getByTestId('import-folder').setInputFiles(root);
  await expect(page.locator('.dialog [role=status]')).toContainText('1 new note in 1 new folder, with 1 tag');
  await page.getByRole('button', { name: 'Import 1 note' }).click();
  await expect(page.locator('.dialog [role=status]')).toContainText('Imported 1 note and 1 folder.');
  await page.click('button[aria-label="Close settings"]');
  await page.locator('.tree-link', { hasText: 'Recipes' }).click();
  await expect(page.locator('.note-row', { hasText: 'Pancakes' })).toHaveCount(1);
  await context.close();
});

for (const [name, width, height] of [
  ['phone', 390, 844],
  ['tablet', 800, 1000],
  ['laptop', 1280, 800],
  ['wide', 1680, 1000],
] as const) {
  test(`${name} layout shows the right panes in light and dark`, async ({ browser }) => {
    const { page, context } = await newDevice(browser, width, height);
    if (name === 'phone') {
      await expect(page.locator('.sidebar')).toBeVisible();
      await page.locator('.tree-link', { hasText: 'Home server' }).click();
      await expect(page.locator('.list')).toBeVisible();
      await expect(page.locator('.sidebar')).toHaveCount(0);
    } else {
      await expect(page.locator('.list')).toBeVisible();
      await expect(page.locator('.sidebar')).toHaveCount(name === 'tablet' ? 0 : 1);
    }
    await page.evaluate(() => (document.documentElement.dataset['theme'] = 'dark'));
    const bg = await page.evaluate(() => getComputedStyle(document.body).backgroundColor);
    expect(bg).toBe('rgb(27, 27, 29)');
    await context.close();
  });
}

// ---- Settings ----------------------------------------------------------------

const WINDOWS_EDGE =
  'Mozilla/5.0 (Windows NT 10.0; Win64; x64) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/140.0.0.0 Safari/537.36 Edg/140.0.0.0';

async function openSettings(page: Page) {
  await page.click('button[aria-label="Settings"]');
  await expect(page.getByRole('dialog', { name: 'Settings' })).toBeVisible();
}

async function expectSignedOut(page: Page) {
  await expect(page.locator('input[name=password]')).toBeVisible({ timeout: 15_000 });
  await expect(page.getByRole('alert')).toHaveText('This device was signed out. Sign in again.');
}

test('appearance switches between light and dark and stays after a reload', async ({ browser }) => {
  const { page, context } = await newDevice(browser);
  const background = () => page.evaluate(() => getComputedStyle(document.body).backgroundColor);
  await openSettings(page);
  const appearance = page.getByRole('radiogroup', { name: 'Appearance' });

  await appearance.getByRole('radio', { name: 'Dark' }).click();
  await expect(page.locator('html')).toHaveAttribute('data-theme', 'dark');
  expect(await background()).toBe('rgb(27, 27, 29)');

  await page.reload();
  await expect(page.locator('.shell')).toBeVisible();
  await expect(page.locator('html')).toHaveAttribute('data-theme', 'dark');

  await openSettings(page);
  await appearance.getByRole('radio', { name: 'Light' }).click();
  await expect(page.locator('html')).toHaveAttribute('data-theme', 'light');
  expect(await background()).not.toBe('rgb(27, 27, 29)');

  await appearance.getByRole('radio', { name: 'System' }).click();
  await expect(appearance.getByRole('radio', { name: 'System' })).toHaveAttribute('aria-checked', 'true');
  await page.reload();
  await expect(page.locator('html')).toHaveAttribute('data-theme', 'system');
  await context.close();
});

test('a renamed color label shows on another device', async ({ browser }) => {
  const a = await newDevice(browser);
  const b = await newDevice(browser);
  await openSettings(a.page);
  const input = a.page.getByLabel('Red label name');
  await input.fill('Urgent');
  await input.press('Tab');
  await expect(b.page.locator('.color-btn[aria-label="Show notes labeled Urgent"]')).toBeVisible({ timeout: 10_000 });

  // Put it back for the other tests, once this device has shown the new name
  // (so the field isn't refilled after it is cleared).
  await expect(a.page.locator('.color-btn[aria-label="Show notes labeled Urgent"]')).toBeVisible();
  await input.fill('');
  await input.press('Tab');
  await expect(a.page.locator('.color-btn[aria-label="Show notes labeled Red"]')).toBeVisible();
  await expect(b.page.locator('.color-btn[aria-label="Show notes labeled Red"]')).toBeVisible({ timeout: 10_000 });
  await a.context.close();
  await b.context.close();
});

test('signing out another device from Settings sends it to the sign-in page', async ({ browser }) => {
  const a = await newDevice(browser);
  const b = await newDevice(browser, 1280, 800, WINDOWS_EDGE);
  await openSettings(a.page);
  const row = a.page.locator('.devices li', { has: a.page.locator('.device-name', { hasText: 'Edge on Windows' }) });
  await expect(row).toHaveCount(1);
  await row.getByRole('button', { name: 'Sign out' }).click();
  await expect(row).toHaveCount(0);
  await expectSignedOut(b.page);
  await a.context.close();
  await b.context.close();
});

test('changing the password signs out the other devices', async ({ browser }) => {
  const NEW_PASSWORD = 'battery staple';
  const changePassword = async (page: Page, from: string, to: string) => {
    await openSettings(page);
    await page.fill('input[name=current]', from);
    await page.fill('input[name=next]', to);
    await page.getByRole('button', { name: 'Change password' }).click();
    await expect(page.locator('.password-form [role=status]')).toHaveText('Password changed. Your other devices were signed out.');
  };

  const a = await newDevice(browser);
  const b = await newDevice(browser);
  await changePassword(a.page, PASSWORD, NEW_PASSWORD);
  await expectSignedOut(b.page);

  await b.page.fill('input[name=username]', USER);
  await b.page.fill('input[name=password]', PASSWORD);
  await b.page.locator('button[type=submit]').click();
  await expect(b.page.getByRole('alert')).toHaveText('Wrong username or password.');
  await signIn(b.page, NEW_PASSWORD);

  // Put the original password back, from the device that signed in again.
  await changePassword(b.page, NEW_PASSWORD, PASSWORD);
  await expectSignedOut(a.page);
  await a.context.close();
  await b.context.close();
});
