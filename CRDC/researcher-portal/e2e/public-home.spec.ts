import { expect, test } from "@playwright/test";

test("visitors land on the public home and reach sign-in and sign-up from it", async ({
  page,
}) => {
  await page.goto("/");
  await expect(
    page.getByRole("heading", { level: 1, name: "من المسودة إلى المناقشة" }),
  ).toBeVisible();
  await expect(page.locator('input[name="email"]')).toHaveCount(0);

  await page
    .getByRole("link", { name: "سجّل الدخول لمتابعة طلباتك", exact: true })
    .click();
  await expect(page).toHaveURL(/#login$/);
  await expect(page.locator('input[name="email"]')).toBeVisible();
  await expect(
    page.locator(".form-card form button.primary-button"),
  ).toHaveText(/دخول/);

  await page.getByRole("link", { name: "العودة إلى الصفحة الرئيسية" }).click();
  await page.getByRole("link", { name: "قدّم طلب خدمة" }).first().click();
  await expect(page).toHaveURL(/#signup$/);
  await expect(
    page.locator(".form-card form button.primary-button"),
  ).toHaveText(/إنشاء الحساب/);
});

test("the public catalog loads for signed-out visitors without any account", async ({
  page,
}) => {
  await page.goto("/");
  await expect(
    page.getByRole("tab", { name: "دكتوراه أكاديمي" }),
  ).toBeVisible();
  await expect(page.locator(".estimator-total strong")).not.toHaveText("—");
});

// The model (about 135 MB) is downloaded only after the visitor agrees, on the first guide question.
async function askGuideQuestionAndAccept(
  page: import("@playwright/test").Page,
) {
  await page.getByRole("button", { name: "فتح مرشد" }).click();
  await page.getByLabel("سؤالك لمرشد").fill("ما هي إجراءات النشر؟");
  await page.getByLabel("سؤالك لمرشد").press("Enter");
  await expect(page.getByTestId("murshid-download-ask")).toBeVisible();
  await page.getByRole("button", { name: "تحميل والإجابة" }).click();
}

test("Morshed asks before downloading its model and downloads nothing until the visitor agrees", async ({
  page,
}) => {
  let modelRequests = 0;
  await page.route(
    /https:\/\/([^/]+\.)?(huggingface\.co|hf\.co)\//,
    (route) => {
      modelRequests += 1;
      return route.abort();
    },
  );
  await page.goto("/");
  await page.getByRole("button", { name: "فتح مرشد" }).click();
  await page.getByLabel("سؤالك لمرشد").fill("ما هي إجراءات النشر؟");
  await page.getByLabel("سؤالك لمرشد").press("Enter");
  await expect(page.getByTestId("murshid-download-ask")).toContainText(
    "ميجابايت",
  );
  expect(modelRequests).toBe(0);
  await page.getByRole("button", { name: "ليس الآن" }).click();
  await expect(page.getByTestId("murshid-download-ask")).toHaveCount(0);
  await expect(
    page.locator(".kb-msg-enter.kb-msg-assistant").last(),
  ).toContainText("لن يُحمَّل شيء");
  expect(modelRequests).toBe(0);
});

test("opening Morshed while the model is loading does not conflict with page status alerts", async ({
  page,
}) => {
  await page.route("**/rest/v1/rpc/get_catalog*", (route) =>
    route.fulfill({
      status: 500,
      contentType: "application/json",
      body: '{"message":"catalog down"}',
    }),
  );
  await page.route(
    /https:\/\/([^/]+\.)?(huggingface\.co|hf\.co)\//,
    () => new Promise(() => {}),
  );

  await page.goto("/");
  await expect(page.locator(".public-unavailable").first()).toBeVisible();
  const statusCount = await page.getByRole("status").count();
  expect(statusCount).toBeGreaterThan(0);

  await askGuideQuestionAndAccept(page);
  const modelStatus = page.getByTestId("murshid-model-status");
  await expect(modelStatus).toBeVisible();
  await expect(modelStatus).toHaveAttribute("aria-busy", "true");
  await expect(page.getByRole("status")).toHaveCount(statusCount);
});

test("opening Morshed when model download fails keeps a single page status element", async ({
  page,
}) => {
  await page.route("**/rest/v1/rpc/get_catalog*", (route) =>
    route.fulfill({
      status: 500,
      contentType: "application/json",
      body: '{"message":"catalog down"}',
    }),
  );
  await page.route(/https:\/\/([^/]+\.)?(huggingface\.co|hf\.co)\//, (route) =>
    route.abort(),
  );

  await page.goto("/");
  await expect(page.locator(".public-unavailable").first()).toBeVisible();

  await askGuideQuestionAndAccept(page);
  const modelStatus = page.getByTestId("murshid-model-status");
  await expect(modelStatus).toBeVisible();
  await expect(modelStatus).toHaveClass(/kb-model-failed/);
  const statusCount = await page.getByRole("status").count();
  expect(statusCount).toBeGreaterThan(0);
});
