import { devices, expect, test } from "@playwright/test";

// The warning on mobile devices (src/components/MobileNotice.tsx): mobile
// browsers can't run the Chrome extension. These pages have no extension
// loaded, like a phone.

const notice = "Heads up:";

/** A device's settings, minus its browser: every project here runs Chromium. */
function device(name: keyof typeof devices) {
  const rest: Partial<(typeof devices)[string]> = { ...devices[name] };
  delete rest.defaultBrowserType;
  return rest;
}

test.describe("on an Android phone", () => {
  test.use(device("Pixel 7"));

  test("shows the warning", async ({ page }) => {
    await page.goto("/");
    const banner = page.getByRole("status").filter({ hasText: notice });
    await expect(banner).toBeVisible();
    await expect(banner).toContainText("Chrome extension");
  });

  test("dismissing it hides it for the rest of the visit", async ({ page }) => {
    await page.goto("/");
    const banner = page.getByRole("status").filter({ hasText: notice });
    await expect(banner).toBeVisible();
    await banner.getByRole("button", { name: "Dismiss" }).click();
    await expect(banner).toBeHidden();
    await page.reload();
    await page.waitForLoadState("load");
    await expect(page.getByRole("link", { name: "SCRIM home" })).toBeVisible();
    // Rendered after load in the browser: give it the chance to come back.
    await page.waitForTimeout(1000);
    await expect(banner).toBeHidden();
  });
});

test.describe("on an iPhone", () => {
  test.use(device("iPhone 13"));

  test("shows the warning", async ({ page }) => {
    await page.goto("/");
    await expect(page.getByRole("status").filter({ hasText: notice })).toBeVisible();
  });
});

test.describe("on an iPad", () => {
  // iPadOS Safari says it's a Mac; the touch screen gives it away.
  test.use({
    ...device("iPad Pro 11"),
    userAgent:
      "Mozilla/5.0 (Macintosh; Intel Mac OS X 10_15_7) AppleWebKit/605.1.15 (KHTML, like Gecko) Version/17.0 Safari/605.1.15",
  });

  test("shows the warning", async ({ page }) => {
    await page.goto("/");
    await expect(page.getByRole("status").filter({ hasText: notice })).toBeVisible();
  });
});

test("doesn't show on desktop", async ({ page }) => {
  await page.goto("/");
  await expect(page.getByRole("link", { name: "SCRIM home" })).toBeVisible();
  // Rendered after load in the browser: give it the chance to appear.
  await page.waitForTimeout(1000);
  await expect(page.getByText(notice)).toHaveCount(0);
});
