import { expect, test } from "@playwright/test";

test.use({ serviceWorkers: "block" });

test("CTC calculates before a joining date and discards older responses", async ({ page }) => {
  await page.addInitScript(() => sessionStorage.setItem("senzoft-offers-access", "test-token"));
  let fullPreviews = 0;
  await page.route("**/api/v1/**", async route => {
    const url = route.request().url();
    let data: unknown;
    if (url.includes("/auth/")) data = { data: { role: "SUPER_ADMIN" } };
    else if (url.includes("/offer-compensation/")) {
      const payload = route.request().postDataJSON();
      if (payload.annual_ctc === "450000") await new Promise(resolve => setTimeout(resolve, 900));
      data = { profession_tax_half_year: "1250", wage_basis: "25000", rows: [
        { label: "Annual CTC", monthly: String(Number(payload.annual_ctc) / 12), annual: payload.annual_ctc },
        { label: "Employer provident fund", monthly: payload.pf === "exempt" ? "0" : "3000", annual: payload.pf === "exempt" ? "0" : "36000" },
      ] };
    } else if (url.includes("/offer-document/")) data = { pdf: "", pages: [] };
    else if (url.includes("preview-offer")) { fullPreviews++; data = {}; }
    else if (url.includes("/admin/offers/")) data = { count: 0, results: [] };
    else if (url.includes("/admin/candidates/")) data = { email: "candidate@example.com", phone: "9000000000", aadhaar_number: "", address_line1: "Chennai" };
    else if (url.includes("/admin/jobs/")) data = { title: "Engineer", department: "Engineering", reporting_to: "HR" };
    else data = { id: "APP-TEST", candidate_name: "Example Candidate", candidate_id: "CAN-TEST", job_id: "JOB-TEST" };
    await route.fulfill({ json: data });
  });
  await page.goto("/offer-app/APP-TEST");
  const ctc = page.getByRole("spinbutton", { name: /Annual CTC/ });
  const firstRequest = page.waitForRequest(request => request.url().includes("offer-compensation"));
  await ctc.fill("450000");
  await firstRequest;
  await ctc.fill("600000");
  const totalRow = page.getByRole("row").filter({ has: page.getByRole("rowheader", { name: "Annual CTC", exact: true }) });
  await expect(totalRow).toContainText("6,00,000.00");
  await expect(page.getByLabel("Joining date", { exact: true })).toHaveValue("");
  await expect(page.getByRole("button", { name: "Send email" })).toBeDisabled();
  await page.getByRole("combobox", { name: /PF basis/ }).selectOption("exempt");
  const pfRow = page.getByRole("row").filter({ has: page.getByRole("rowheader", { name: "Employer provident fund" }) });
  await expect(pfRow.getByRole("cell").first()).toHaveText("₹0.00");
  await expect(totalRow).toContainText("6,00,000.00");
  await ctc.fill("");
  await expect(page.getByRole("table")).toHaveCount(0);
  expect(fullPreviews).toBe(0);
});

test("saving a letter lists a private draft and lets HR reopen and download it", async ({ page }) => {
  await page.addInitScript(() => sessionStorage.setItem("senzoft-offers-access", "test-token"));
  const compensation = { rows: [
    { label: "Employee provident fund", monthly: "1410", annual: "16920" },
    { label: "Estimated take-home", monthly: "103456.78", annual: "1241481.36" },
  ], profession_tax_half_year: "1250", wage_basis: "25000" };
  let saved: unknown;
  let issued = false;
  let reviewed = false;
  await page.addInitScript(() => {
    const match = window.matchMedia.bind(window);
    window.matchMedia = query => query === "(display-mode: standalone)" ? match("all") : match(query);
  });
  await page.route("**/api/v1/**", async route => {
    const request = route.request();
    const url = request.url();
    let data: unknown;
    if (url.includes("/auth/")) data = { data: { role: "SUPER_ADMIN" } };
    else if (url.includes("/offer-compensation/")) data = compensation;
    else if (url.includes("/offer-document/")) data = { pdf: "JVBERg==" };
    else if (url.includes("/preview-offer/")) data = { ...request.postDataJSON(), compensation, review_message: reviewed ? undefined : "Review documents before sending." };
    else if (url.includes("/save-offer/")) {
      saved = { id: "OFF-1", application_id: "APP-TEST", status: "DRAFT", created_at: new Date().toISOString(),
        letter_terms: { ...request.postDataJSON().letter_terms, compensation } };
      data = saved;
    } else if (url.includes("/issue-offer/")) issued = true;
    else if (url.includes("/admin/offers/")) data = { count: saved ? 1 : 0, results: saved ? [saved] : [] };
    else if (url.includes("/admin/candidates/")) data = { email: "candidate@example.com", phone: "9000000000", aadhaar_number: "" };
    else if (url.includes("/admin/jobs/")) data = { title: "Engineer", department: "Engineering", reporting_to: "HR" };
    else data = { id: "APP-TEST", candidate_name: "Example Candidate", candidate_id: "CAN-TEST", job_id: "JOB-TEST" };
    await route.fulfill({ json: data });
  });
  await page.goto("/offer-app/APP-TEST");
  await page.getByLabel("Joining date").fill("2027-03-31");
  await page.getByLabel(/Annual CTC/).fill("300000");
  await page.getByPlaceholder("000").fill("123");
  await expect(page.getByText(/Review documents before sending/)).toBeVisible();
  await expect(page.getByRole("button", { name: "Send email" })).toBeDisabled();
  await expect(page.getByText("Install app")).toHaveCount(0);
  for (const [width, height] of [[320, 568], [360, 800], [390, 844], [430, 932], [844, 390], [768, 1024]]) {
    await page.setViewportSize({ width, height });
    await expect(page.getByRole("link", { name: "Open full PDF preview" })).toBeVisible();
    const overflow = await page.evaluate(() => {
      const elements = document.querySelectorAll(".offer-editor, .offer-fields label, .offer-controls button, .offer-pay-table td, .offer-preview-pane, .offer-toolbar");
      return [...elements].filter(node => {
        const box = node.getBoundingClientRect();
        return box.left < 0 || box.right > window.innerWidth + 1 || node.scrollWidth > node.clientWidth + 1;
      }).map(node => node.className || node.textContent?.slice(0, 30));
    });
    expect(overflow, "Overflow at " + width).toEqual([]);
  }
  await page.setViewportSize({ width: 390, height: 844 });
  await page.getByRole("button", { name: "Save offer" }).click();
  await expect(page.getByText(/No email sent/)).toBeVisible();
  await page.getByRole("navigation", { name: "HR workspace" }).getByText("Created Offers").click();
  await expect(page.locator(".created-card")).toContainText("Example Candidate");
  await page.getByRole("link", { name: "Revise" }).click();
  await expect(page.getByPlaceholder("000")).toHaveValue("123");
  const download = page.waitForEvent("download");
  await page.getByRole("button", { name: "Download offer" }).click();
  expect((await download).suggestedFilename()).toMatch(/Example_Candidate.pdf$/);
  reviewed = true;
  await page.getByRole("button", { name: "Recheck status" }).click();
  await expect(page.getByRole("button", { name: "Send email" })).toBeEnabled();
  expect(issued).toBe(false);
});
