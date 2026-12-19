import { expect, test, type Browser, type Page } from '@playwright/test';

const USER = 'darb';
const PASSWORD = 'correct horse';

async function signIn(page: Page) {
  await page.goto('/');
  const submit = page.locator('button[type=submit]');
  await expect(submit).toBeEnabled();
  await page.fill('input[name=username]', USER);
  await page.fill('input[name=password]', PASSWORD);
  await submit.click();
  await expect(page.locator('.shell')).toBeVisible();
}

async function newDevice(browser: Browser, width = 1280, height = 800) {
  const context = await browser.newContext({ viewport: { width, height } });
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
