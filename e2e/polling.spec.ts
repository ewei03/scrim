import { expect, test, type Page } from "@playwright/test";
import {
  createCrewApi,
  deleteOwnedCrews,
  hasAccounts,
  loginBrowser,
  NO_ACCOUNTS,
  signIn,
  type Signed,
} from "./support/accounts";
import { todaysWordle } from "./support/games";

// An open crew page asks crew_version (0051) every 10 s and re-reads the crew
// and its boards only when that moves (src/lib/versionPoller.ts).

test.skip(!hasAccounts, NO_ACCOUNTS);

let owner: Signed;
let friend: Signed;

test.beforeEach(async () => {
  owner = await signIn("owner");
  friend = await signIn("friend");
});

test.afterEach(async () => {
  await deleteOwnedCrews(owner);
});

/** Counts the page's Supabase calls by name from now on. */
function countCalls(page: Page) {
  const counts = new Map<string, number>();
  page.on("request", (req) => {
    const m = req.url().match(/\/rest\/v1\/(?:rpc\/)?([a-z_]+)/);
    if (m && req.method() !== "OPTIONS") counts.set(m[1], (counts.get(m[1]) ?? 0) + 1);
  });
  return (name: string) => counts.get(name) ?? 0;
}

test("an idle crew page only asks whether anything changed", async ({ page, context }) => {
  const crew = await createCrewApi(owner, "E2E Quiet Crew", ["wordle", "connections", "strands"]);
  await loginBrowser(context, owner);
  await page.goto(`/crew/${crew.invite_code}`);
  await expect(page.locator(".game-card")).toHaveCount(3);

  // Let the first load finish, then watch for 35 s of nothing happening.
  await page.waitForTimeout(3_000);
  const calls = countCalls(page);
  await page.waitForTimeout(35_000);

  // About one version check per 10 s...
  expect(calls("crew_version")).toBeGreaterThanOrEqual(3);
  expect(calls("crew_version")).toBeLessThanOrEqual(5);
  // ...and nothing else: no boards, no full crew reload.
  expect(calls("get_round_board")).toBe(0);
  expect(calls("rounds")).toBe(0);
  expect(calls("crew_members")).toBe(0);
});

test("a friend's score still shows up without reloading", async ({ page, context }) => {
  const crew = await createCrewApi(owner, "E2E Live Crew", ["wordle"]);
  await friend.client.rpc("join_crew", { p_code: crew.invite_code });
  await loginBrowser(context, owner);
  await page.goto(`/crew/${crew.invite_code}`);
  const card = page.locator(".game-card", { hasText: "Wordle" });
  await expect(card).toContainText("0/2 completed");

  const puzzle = String(todaysWordle());
  const { error } = await friend.client.rpc("submit_entry", {
    p_crew: crew.id,
    p_game: "wordle",
    p_result: { puzzle, solved: true, guesses: 3, hard: false, grid: ["g....", "gggy.", "ggggg"] },
    p_raw: `Wordle ${puzzle} 3/6`,
    p_source: "paste",
  });
  expect(error).toBeNull();

  // Within a poll or two.
  await expect(card).toContainText("1/2 completed", { timeout: 25_000 });
});

test("being removed from the crew is noticed by the open page", async ({ page, context }) => {
  const crew = await createCrewApi(owner, "E2E Removal Crew", ["wordle"]);
  await friend.client.rpc("join_crew", { p_code: crew.invite_code });
  await loginBrowser(context, friend);
  await page.goto(`/crew/${crew.invite_code}`);
  await expect(page.locator(".game-card")).toHaveCount(1);

  const { error } = await owner.client.rpc("remove_crew_member", { p_crew: crew.id, p_user: friend.userId });
  expect(error).toBeNull();
  await expect(page.getByText("This crew was deleted, or you're no longer a member.")).toBeVisible({ timeout: 25_000 });
});
