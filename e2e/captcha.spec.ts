import { expect, test } from "@playwright/test";

// Guest sign-in carries a Cloudflare Turnstile token (src/components/Turnstile.tsx),
// which Supabase checks when CAPTCHA is on. Needs a site key for the dev
// server: E2E_TURNSTILE_SITE_KEY=1x00000000000000000000AA, Cloudflare's
// always-pass test key (see e2e/README.md).
//
// The sign-in request is answered by the test, so no account is made.

const SITE_KEY = process.env.E2E_TURNSTILE_SITE_KEY ?? process.env.NEXT_PUBLIC_TURNSTILE_SITE_KEY;
const DUMMY_TOKEN = "XXXX.DUMMY.TOKEN.XXXX";

test.skip(!SITE_KEY, "Set E2E_TURNSTILE_SITE_KEY to Turnstile's test key to run these");

test("guest sign-in sends the Turnstile token to Supabase", async ({ page }) => {
  let body: { gotrue_meta_security?: { captcha_token?: string } } | null = null;
  await page.route("**/auth/v1/signup**", async (route) => {
    body = route.request().postDataJSON();
    await route.fulfill({
      status: 400,
      contentType: "application/json",
      body: JSON.stringify({ code: 400, error_code: "captcha_failed", msg: "stopped by the test" }),
    });
  });

  await page.goto("/");
  await page.getByPlaceholder("Your name").fill("Captcha Check");
  await page.getByRole("button", { name: "Sign in as guest" }).click();

  await expect.poll(() => body).not.toBeNull();
  const token = body!.gotrue_meta_security?.captcha_token;
  if (SITE_KEY!.startsWith("1x0000")) expect(token).toBe(DUMMY_TOKEN);
  else expect(token).toBeTruthy();
  // The request failed (here, on purpose), so the error shows and the form stays.
  await expect(page.getByText("stopped by the test")).toBeVisible();
});

test("a second try gets a fresh token", async ({ page }) => {
  const tokens: (string | undefined)[] = [];
  await page.route("**/auth/v1/signup**", async (route) => {
    tokens.push(route.request().postDataJSON()?.gotrue_meta_security?.captcha_token);
    await route.fulfill({ status: 400, contentType: "application/json", body: JSON.stringify({ msg: "try again" }) });
  });

  await page.goto("/");
  await page.getByPlaceholder("Your name").fill("Captcha Check");
  const button = page.getByRole("button", { name: "Sign in as guest" });
  await button.click();
  await expect.poll(() => tokens.length).toBe(1);
  await expect(button).toBeEnabled();
  await button.click();
  await expect.poll(() => tokens.length).toBe(2);
  expect(tokens.every(Boolean)).toBe(true);
});

test("the page allows Turnstile and reports no CSP violations", async ({ page, request }) => {
  const csp = (await request.get("/")).headers()["content-security-policy"];
  expect(csp).toMatch(/script-src [^;]*https:\/\/challenges\.cloudflare\.com/);
  expect(csp).toMatch(/frame-src [^;]*https:\/\/challenges\.cloudflare\.com/);

  const violations: string[] = [];
  await page.addInitScript(() =>
    document.addEventListener("securitypolicyviolation", (e) =>
      console.log(`csp-violation ${e.violatedDirective} ${e.blockedURI}`),
    ),
  );
  page.on("console", (m) => {
    if (m.text().startsWith("csp-violation")) violations.push(m.text());
  });
  // Turnstile's script loads, and it gets as far as handing out a token
  // (its widget sits in a shadow root, so the frame itself isn't checked).
  const script = page.waitForResponse((r) => r.url().startsWith("https://challenges.cloudflare.com/turnstile/"));
  await page.goto("/");
  // (Cloudflare may redirect the first request to a versioned script.)
  expect((await script).status()).toBeLessThan(400);
  await expect.poll(() => page.evaluate(() => typeof window.turnstile)).toBe("object");
  await page.waitForTimeout(2000);
  expect(violations).toEqual([]);
});
