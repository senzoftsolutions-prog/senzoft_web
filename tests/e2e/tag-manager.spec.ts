import { expect, test } from "@playwright/test";

test("GTM waits for consent, loads once and stays out of private pages", async ({ page }) => {
  const requests: string[] = [];
  await page.route("**/api/v1/consent/**", route => route.fulfill({ json: { version: "1.0", categories: [] } }));
  await page.route("https://www.googletagmanager.com/**", route => {
    requests.push(route.request().url());
    return route.fulfill({ contentType: "application/javascript", body: "" });
  });
  await page.goto("/");
  await page.getByRole("button", { name: "Manage cookies" }).click();
  await page.getByLabel("analytics cookies").check();
  await page.getByRole("button", { name: "Save preferences" }).click();
  expect(requests).toHaveLength(0);
  const settings = page.locator("footer.enterprise-footer").getByRole("button", { name: "Cookie Preferences" });
  await settings.click();
  await page.getByLabel("marketing cookies").check();
  await page.getByRole("button", { name: "Save preferences" }).click();
  await expect.poll(() => requests.length).toBe(1);
  expect(requests[0]).toBe("https://www.googletagmanager.com/gtm.js?id=GTM-WFR84PFL");
  await page.locator("footer.enterprise-footer").getByRole("link", { name: "Privacy" }).click();
  await expect(page).toHaveURL(/privacy-policy$/);
  expect(requests).toHaveLength(1);
  await page.goto("/candidate/login");
  await expect(page.getByLabel("Email", { exact: false }).first()).toBeVisible();
  expect(requests).toHaveLength(1);
  await page.goto("/");
  await expect.poll(() => requests.length).toBe(2);
  await settings.click();
  await Promise.all([page.waitForEvent("load"), page.getByRole("button", { name: "Reject optional" }).click()]);
  await expect(settings).toBeVisible();
  expect(requests).toHaveLength(2);
});
