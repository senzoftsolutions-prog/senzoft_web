import { test, expect } from "@playwright/test";

test("candidate sees locked steps, revised offer and signed PDF receipt", async ({ page }) => {
  await page.addInitScript(() => sessionStorage.setItem("senzoft-admin-access", "test-token"));
  let released = false;
  let uploaded = false;
  const offer = { id: "OFF-1", application_id: "APP-1", job_title: "Engineer", status: "ISSUED",
    letter_terms: { role: "Engineer", name: "Sample Candidate", reference: "SZ/101", revision: 2, compensation: {} } };
  await page.route("**/api/v1/**", async route => {
    const url = route.request().url();
    const current = uploaded ? { ...offer, status: "ACCEPTED", scan_uploaded_at: "2026-12-14T00:00:00Z" } : offer;
    let json: unknown = { results: [] };
    if (url.includes("/auth/")) json = { data: { role: "CANDIDATE", email: "candidate@example.com" } };
    else if (url.includes("/me/applications/")) json = { results: [{ id: "APP-1", job_title: "Engineer", current_status: "SELECTED" }] };
    else if (url.includes("/me/documents/")) json = { results: [{ application_id: "APP-1", upload_status: "UPLOADED" }] };
    else if (url.includes("/offer-document/")) json = { pdf: "JVBERg==" };
    else if (url.includes("/accept/")) {
      expect(route.request().headers()["content-type"]).toContain("multipart/form-data");
      expect(route.request().postDataBuffer()?.toString()).toContain("signed.pdf");
      expect(route.request().postDataBuffer()?.toString()).toContain("Chennai");
      uploaded = true;
      json = current;
    } else if (url.includes("/me/offers/OFF-1/")) json = current;
    else if (url.includes("/me/offers/")) json = { results: released ? [current] : [] };
    await route.fulfill({ json });
  });
  await page.goto("/candidate/offers");
  await expect(page.getByText(/documents were uploaded successfully/)).toBeVisible();
  await expect(page.getByRole("button", { name: "Upload signed offer" })).toBeDisabled();
  released = true;
  await page.reload();
  await page.getByText("Open offer letter").click();
  await expect(page.getByText("Revised offer 2")).toBeVisible();
  await expect(page.getByRole("button", { name: "Download offer PDF" })).toBeEnabled();
  const consent = page.getByRole("button", { name: "Reject optional" });
  if (await consent.isVisible()) await consent.click();
  const signature = page.getByLabel("Type your full legal name");
  await expect(signature).toHaveAttribute("placeholder", "Enter your full legal name");
  await expect(signature).toHaveCSS("border-top-width", "2px");
  await signature.fill("Sample Candidate");
  await expect(signature).toHaveCSS("outline-style", "solid");
  const date = page.getByLabel("Date of signing (IST)");
  await expect(date).not.toBeEditable();
  await expect(date).toHaveValue(/^[0-9]{2} [A-Za-z]+ [0-9]{4}$/);
  const place = page.getByLabel("Place of signing");
  const sign = page.getByRole("button", { name: "Sign and accept offer" });
  await expect(sign).toBeDisabled();
  await place.fill("Chennai");
  await expect(sign).toBeEnabled();
  for (const input of [date, place, signature]) {
    expect(await input.evaluate(el => el.getBoundingClientRect().right <= window.innerWidth)).toBe(true);
  }
  await page.getByLabel("Signed offer PDF").setInputFiles({ name: "signed.pdf", mimeType: "application/pdf", buffer: Buffer.from("%PDF-") });
  await page.getByRole("button", { name: "Upload and accept offer" }).click();
  await expect(page.getByText(/Signed PDF received on/)).toBeVisible();
});

test("HR saves a published revision and downloads a signed scan", async ({ page }) => {
  await page.addInitScript(() => sessionStorage.setItem("senzoft-offers-access", "test-token"));
  const offer = { id: "OFF-1", application_id: "APP-TEST", job_title: "Engineer", status: "ISSUED",
    letter_terms: { role: "Engineer", department: "Engineering", name: "Sample Candidate", reference: "SZ/HR/OL/TEST123",
      compensation: { rows: [] }, annual_ctc: "300000", joining_date: "2027-03-31", offer_date: "2026-12-14", manager: "HR",
      workplace: "Chennai", arrangement: "On-site", address: "", aadhaar_last4: "", notes: "", pf: "uncapped", esi: "outside" } };
  await page.route("**/api/v1/**", async route => {
    const url = route.request().url();
    let json: unknown = {};
    if (url.includes("/auth/")) json = { data: { role: "SUPER_ADMIN" } };
    else if (url.includes("signed-copy") || url.includes("offer-document")) json = { pdf: "JVBERg==" };
    else if (url.includes("admin/offers")) json = { count: 1, results: [url.includes("ACCEPTED") ?
      { ...offer, status: "ACCEPTED", scan_uploaded_at: "2026-12-14T00:00:00Z" } : offer] };
    else if (url.includes("offer-compensation")) json = { rows: [] };
    else if (url.includes("preview-offer")) json = offer.letter_terms;
    else if (url.includes("revise-offer")) {
      expect(route.request().postDataJSON().revise_version).toBe(1);
      json = offer;
    }
    await route.fulfill({ json });
  });
  await page.goto("/offer-app/workflows/created-offers");
  await page.getByRole("link", { name: "Revise" }).click();
  await page.getByLabel(/Annual CTC/).fill("360000");
  page.once("dialog", dialog => dialog.accept());
  await page.getByRole("button", { name: "Save revision" }).click();
  await expect(page.getByText(/Revision published/)).toBeVisible();
  await page.getByRole("link", { name: "Signed Offers" }).click();
  const download = page.waitForEvent("download");
  await page.getByRole("button", { name: /Signed PDF received/ }).click();
  expect((await download).suggestedFilename()).toMatch(/Signed_Offer/);
});

test("Created Offers sends a saved draft in place and retries email without reissuing", async ({ page }) => {
  await page.addInitScript(() => sessionStorage.setItem("senzoft-offers-access", "test-token"));
  const draft = { id: "OFF-1", application_id: "APP-TEST", status: "DRAFT", letter_terms: {
    name: "Example Candidate", email: "test@example.com", compensation: { rows: [] } } };
  let attempts = 0;
  await page.route("**/api/v1/**", async route => {
    const url = route.request().url();
    if (url.includes("/auth/")) return route.fulfill({ json: { data: { role: "SUPER_ADMIN" } } });
    if (url.endsWith("/issue-offer/")) {
      expect(route.request().postDataJSON()).toEqual({ saved_offer_id: draft.id, letter_terms: draft.letter_terms });
      if (++attempts === 1) return route.fulfill({ status: 400, json: { error: { message: "Review documents first." } } });
      return route.fulfill({ json: { ...draft, status: "ISSUED", email_sent: false } });
    }
    if (url.endsWith("/send-notice/")) return route.fulfill({ json: { email_sent: true } });
    return route.fulfill({ json: { count: 1, results: [draft] } });
  });
  page.on("dialog", dialog => dialog.accept());
  await page.goto("/offer-app/workflows/created-offers");
  const send = page.getByRole("button", { name: "Send", exact: true });
  await send.click();
  await expect(page.getByRole("alert")).toContainText("Review documents first.");
  await send.click();
  await expect(page.getByRole("alert")).toContainText("Email failed");
  await page.getByRole("button", { name: "Resend" }).click();
  await expect(page.getByText("Offer details emailed.")).toBeVisible();
  await expect(page).toHaveURL(/workflows\/created-offers$/);
  expect(attempts).toBe(2);
});

test("digitally signed offer allows choosing and uploading a scan without signing again", async ({ page }) => {
  await page.addInitScript(() => sessionStorage.setItem("senzoft-admin-access", "test-token"));
  let received = false;
  await page.route("**/api/v1/**", async route => {
    const url = route.request().url();
    if (url.includes("/accept/")) received = true;
    const json = url.includes("/auth/") ? { data: { role: "CANDIDATE", email: "test@example.com" } } :
      { id: "OFF-1", status: "ACCEPTED", signed_name: "Sample", letter_terms: {}, scan_uploaded_at: received ? "2026-12-14T00:00:00Z" : null };
    await route.fulfill({ json });
  });
  await page.goto("/candidate/offers/OFF-1");
  const picker = page.getByRole("button", { name: "Choose signed PDF" });
  await expect(picker).toBeEnabled();
  const consent = page.getByRole("button", { name: "Reject optional" });
  if (await consent.isVisible()) await consent.click();
  const chooser = page.waitForEvent("filechooser");
  await picker.click();
  await (await chooser).setFiles({ name: "scan.pdf", mimeType: "application/pdf", buffer: Buffer.from("%PDF-") });
  await expect(page.getByText(/scan.pdf/)).toBeVisible();
  await page.getByRole("button", { name: "Upload signed offer" }).click();
  await expect(page.getByText(/Signed PDF received on/)).toBeVisible();
});
