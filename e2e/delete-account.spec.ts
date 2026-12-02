import { expect, test } from "@playwright/test";
import { createCrewApi, deleteOwnedCrews, hasAccounts, hasSupabase, loginBrowser, newGuest, NO_ACCOUNTS, signIn } from "./support/accounts";

// Delete my account (/profile/delete, delete_account in 0050). The guest test
// deletes a guest it makes; the crew test only reads the plan and cancels.

test("a guest deletes their account from the profile page", async ({ page, context }) => {
  test.skip(!hasSupabase, "Needs NEXT_PUBLIC_SUPABASE_URL and key in .env.local");
  const guest = await newGuest(`Leaver ${Date.now() % 100000}`);
  await loginBrowser(context, guest);

  await page.goto("/profile");
  await page.getByRole("link", { name: "Delete my account" }).click();
  await expect(page).toHaveURL(/\/profile\/delete$/);
  await expect(page.getByRole("heading", { name: "Delete your account" })).toBeVisible();
  // Guests can't own crews.
  await expect(page.getByText("None.")).toBeVisible();

  // Nothing happens until DELETE is typed.
  const button = page.getByRole("button", { name: "Delete my account" });
  await expect(button).toBeDisabled();
  const confirm = page.getByLabel(/Type DELETE to confirm/);
  await confirm.fill("delete");
  await expect(button).toBeDisabled();
  await confirm.fill("DELETE");
  await expect(button).toBeEnabled();
  await button.click();

  await expect(page.getByRole("heading", { name: "Account deleted" })).toBeVisible();
  // Signed out here, and gone on the server: the old session can't find a profile.
  await page.goto("/profile");
  await expect(page.getByPlaceholder("Your name")).toBeVisible();
  const { data } = await guest.client.from("profiles").select("id").eq("id", guest.userId);
  expect(data ?? []).toEqual([]);
});

test("the page says what happens to each crew you own, and cancelling keeps everything", async ({ page, context }) => {
  test.skip(!hasAccounts, NO_ACCOUNTS);
  const owner = await signIn("owner");
  await deleteOwnedCrews(owner);
  const crew = await createCrewApi(owner, `Alone ${Date.now() % 100000}`);
  try {
    await loginBrowser(context, owner);
    await page.goto("/profile/delete");
    const plan = page.getByRole("list", { name: "What happens to your crews" });
    // Nobody else in it: it would be deleted.
    await expect(plan).toContainText(crew.name);
    await expect(plan).toContainText("is deleted");

    await page.getByRole("link", { name: "← Keep my account" }).click();
    await expect(page).toHaveURL(/\/profile$/);
    const { data } = await owner.client.from("crews").select("id").eq("id", crew.id);
    expect(data).toHaveLength(1);
  } finally {
    await deleteOwnedCrews(owner);
  }
});
