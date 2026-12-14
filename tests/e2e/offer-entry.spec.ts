import { expect, test } from "@playwright/test";

test.use({ serviceWorkers: "block" });

for (const path of ["/offer-app/", "/offer-app/APP-5436FB932E29"]) {
  test(`offer workspace opens directly at ${path}`, async ({ page }) => {
    await page.goto(path);
    await expect(page.getByRole("heading", { name: "Senzoft Offer Letters" })).toBeVisible();
    await expect(page.getByRole("button", { name: "Sign in", exact: true })).toBeVisible();
    await expect(page).toHaveTitle("Senzoft Offer Letters");
    await expect(page.locator("body")).toHaveCSS("font-family", /system-ui/);
    await expect(page.getByText("This idea took a wrong turn.")).toHaveCount(0);
  });
}

test("offer deep links recover when the host returns the public HTML entry", async ({ page }) => {
  await page.route("**/offer-app/**", async route => {
    if (!route.request().isNavigationRequest()) return route.continue();
    const response = await route.fetch({ url: new URL("/", route.request().url()).href });
    await route.fulfill({ response });
  });
  await page.goto("/offer-app/APP-5436FB932E29");
  await expect(page.getByRole("heading", { name: "Senzoft Offer Letters" })).toBeVisible();
  await expect(page.getByRole("button", { name: "Sign in", exact: true })).toBeVisible();
  await expect(page).toHaveTitle("Senzoft Offer Letters");
  await expect(page.getByText("This idea took a wrong turn.")).toHaveCount(0);
});
