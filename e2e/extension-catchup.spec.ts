import type { BrowserContext, Page, Worker } from "@playwright/test";
import { expect, test, toast } from "./support/fixtures";
import { WORDLE_URL } from "./support/games";

/**
 * The warning shown while the extension opens game pages by itself (its
 * catch-up check, in background.js) to collect scores from before it was
 * connected. Needs no test accounts: the check runs signed out too.
 */

/** background.js's own globals, reached through its service worker. */
declare const CATCH_UP: { game: string }[];
declare const CATCH_UP_TITLE: string;
declare const CATCH_UP_BODY: string;
declare const CHECK_TAB_TITLE: string;
declare const CHECK_TAB_BODY: string;
declare function catchUp(): Promise<void>;
declare function showCatchUpNotice(): Promise<void>;

/** The extension's lasting warning (in a shadow root, which locators see into). */
const warning = (page: Page) => page.locator("[data-scrim-catchup]");

async function worker(context: BrowserContext) {
  return context.serviceWorkers()[0] ?? context.waitForEvent("serviceworker");
}

/** The warnings' wording, read from background.js so rewording it doesn't break these tests. */
function wording(sw: Worker) {
  return sw.evaluate(() => ({ title: CATCH_UP_TITLE, body: CATCH_UP_BODY, tabTitle: CHECK_TAB_TITLE, tabBody: CHECK_TAB_BODY }));
}

test("a catch-up warns on the open page and labels the tab it opens", async ({ extContext }) => {
  test.setTimeout(60_000);
  // The page the player is looking at: one the extension may run on.
  const page = extContext.pages()[0] ?? (await extContext.newPage());
  await page.goto("https://krillion.io/");
  await page.bringToFront();

  const sw = await worker(extContext);
  const text = await wording(sw);
  // Only check Wordle (unplayed, so its tab stays open until the visit times out).
  await sw.evaluate(() => {
    CATCH_UP.splice(0, CATCH_UP.length, ...CATCH_UP.filter((g) => g.game === "wordle"));
  });

  const opened = extContext.waitForEvent("page");
  await sw.evaluate(() => {
    void catchUp();
  });
  const checkTab = await opened;
  await expect(checkTab).toHaveURL(WORDLE_URL);

  // The page you're on says what's going on.
  await expect(warning(page)).toContainText(text.title);
  await expect(warning(page)).toContainText(text.body);
  // The opened tab says it'll close by itself.
  await expect(warning(checkTab)).toContainText(text.tabTitle);
  await expect(warning(checkTab)).toContainText(text.tabBody);

  // Once the check is over, the tab closes and the warning goes away.
  await checkTab.waitForEvent("close", { timeout: 30_000 });
  await expect(warning(page)).toHaveCount(0);
});

test("a score notice sits above the warning instead of covering it", async ({ extContext, games }) => {
  const page = extContext.pages()[0] ?? (await extContext.newPage());
  await page.goto(WORDLE_URL);
  await expect(page.locator("#status")).toContainText("not played yet");
  await page.bringToFront();

  const sw = await worker(extContext);
  const text = await wording(sw);
  await sw.evaluate(() => showCatchUpNotice());
  await expect(warning(page)).toContainText(text.title);

  // Wordle gets finished (in another tab of the same site, which saves it
  // where this page reads it), so this page shows a notice too.
  games.wordle = { signedIn: true, status: "WIN" };
  const other = await extContext.newPage();
  await other.goto(WORDLE_URL);
  await expect(toast(page)).toContainText("Not connected", { timeout: 20_000 });

  const w = (await warning(page).boundingBox())!;
  const t = (await toast(page).boundingBox())!;
  expect(t.y + t.height).toBeLessThanOrEqual(w.y);
});
