import { expect, test } from "@playwright/test";

test("registered office and policies are accessible from the homepage", async ({ page }) => {
  await page.route("**/api/v1/consent/**", route => route.fulfill({ json: { version: "1.0", categories: [] } }));
  await page.goto("/");
  await page.getByRole("button", { name: "Reject optional" }).click();
  const footer = page.locator("footer.enterprise-footer");
  await expect(footer).toContainText("U62013TN2026PTC200833");
  await expect(footer).toContainText("MMRD Road");
  await footer.getByRole("link", { name: "Privacy" }).click();
  const article = page.locator("article").filter({ hasText: "Registered office" });
  await expect(article).toContainText("Kanchipuram");
  await expect(article).toContainText("Digital Personal Data Protection Act");
  await article.getByRole("button", { name: "Cookie Preferences" }).click();
  await expect(page.getByRole("dialog", { name: "Cookie preferences" })).toBeVisible();
  await page.getByRole("button", { name: "Close cookie preferences" }).click();
  await article.getByRole("link", { name: "Terms of use" }).click();
  await expect(article).toContainText("Indian Contract Act");
  await expect(article).toContainText("Upload and accept offer");
  await expect(article.getByRole("link", { name: "info@senzoft.com" })).toHaveAttribute("href", "mailto:info@senzoft.com");
  expect(await page.evaluate(() => document.documentElement.scrollWidth <= window.innerWidth + 1)).toBe(true);
});
