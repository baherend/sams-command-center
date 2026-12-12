import { expect, test, type Page } from "@playwright/test";
import { lum, openPublic } from "./public-layout-helpers";

const HREFS = [
  "#about",
  "#requirements",
  "#fees",
  "#steps",
  "#murshid",
  "#journals",
  "#contact",
  "#organizations",
];
const LABELS = {
  ar: [
    "عن المركز",
    "المتطلبات",
    "الرسوم",
    "الخطوات",
    "مُرشِد",
    "المجلات",
    "تواصل",
    "للمؤسسات",
  ],
  en: [
    "About",
    "Requirements",
    "Fees",
    "Steps",
    "Murshid",
    "Journals",
    "Contact",
    "For organizations",
  ],
};
const NAV = { ar: "أقسام الصفحة", en: "Page sections" };
const SIGNIN = { ar: "تسجيل الدخول", en: "Sign in" };
const SIGNUP = { ar: "إنشاء حساب", en: "Create account" };
const MENU = { ar: "فتح القائمة", en: "Open menu" };
const LANGS = ["ar", "en"] as const;

const openMenu = async (page: Page, lang: "ar" | "en") => {
  await page.getByRole("button", { name: MENU[lang] }).click();
  await expect
    .poll(async () => {
      const b = await box(page, ".public-sidebar");
      return lang === "ar" ? b.x + b.width : b.x;
    })
    .toBeCloseTo(lang === "ar" ? 1440 : 0, 0);
};

const box = async (page: Page, sel: string) =>
  (await page.locator(sel).first().boundingBox())!;

test.describe("public home — desktop 1440x900", () => {
  test.use({ viewport: { width: 1440, height: 900 } });

  for (const lang of LANGS) {
    test(`${lang}: opening the menu slides the sidebar in from the inline-start edge (right in Arabic, left in English)`, async ({
      page,
    }) => {
      await openPublic(page, { lang });
      await openMenu(page, lang);
      const sb = await box(page, ".public-sidebar");

      if (lang === "ar") {
        expect(sb.x + sb.width).toBeGreaterThanOrEqual(1440 - 20);
        expect(sb.width).toBeLessThanOrEqual(320);
      } else {
        expect(sb.x).toBeLessThanOrEqual(20);
        expect(sb.width).toBeLessThanOrEqual(320);
      }
    });

    test(`${lang}: one "page sections" nav with the 8 links in order, actions outside the nav`, async ({
      page,
    }) => {
      await openPublic(page, { lang });
      await openMenu(page, lang);
      const nav = page.getByRole("navigation", { name: NAV[lang] });
      await expect(nav).toHaveCount(1);
      const links = nav.getByRole("link");
      await expect(links).toHaveCount(8);
      expect(await links.allTextContents()).toEqual(LABELS[lang]);
      expect(
        await links.evaluateAll((els) =>
          els.map((e) => e.getAttribute("href")),
        ),
      ).toEqual(HREFS);
      // the same contract the existing e2e uses: exactly one visible sign-in link (non-exact name match)
      // Arabic: non-exact name, exactly as e2e/password-profile.spec.ts does. English: exact, because
      // the hero footnote "Sign in to track your requests" legitimately contains "Sign in".
      await expect(
        page.getByRole("link", { name: SIGNIN[lang], exact: lang === "en" }),
      ).toHaveCount(1);
      await expect(
        page.getByRole("link", { name: SIGNUP[lang], exact: true }),
      ).toHaveCount(1);
      await expect(nav.getByRole("link", { name: SIGNIN[lang] })).toHaveCount(
        0,
      );
    });

    test(`${lang}: nav links are stacked vertically and aligned`, async ({
      page,
    }) => {
      await openPublic(page, { lang });
      await openMenu(page, lang);
      const boxes = await page
        .getByRole("navigation", { name: NAV[lang] })
        .getByRole("link")
        .evaluateAll((els) =>
          els.map((e) => {
            const r = e.getBoundingClientRect();
            return { x: r.x, y: r.y, w: r.width };
          }),
        );
      for (let i = 1; i < boxes.length; i++) {
        expect(boxes[i].y).toBeGreaterThan(boxes[i - 1].y + 10);
        expect(Math.abs(boxes[i].x - boxes[0].x)).toBeLessThan(2);
        expect(Math.abs(boxes[i].w - boxes[0].w)).toBeLessThan(2);
      }
    });

    test(`${lang}: choosing a section closes the menu, and the reopened menu highlights it`, async ({
      page,
    }) => {
      await openPublic(page, { lang });
      await openMenu(page, lang);
      const nav = page.getByRole("navigation", { name: NAV[lang] });
      await nav
        .getByRole("link", { name: LABELS[lang][2], exact: true })
        .click();
      await expect(page).toHaveURL(/#fees$/);
      await expect(page.locator(".public-sidebar")).toBeHidden();
      await expect
        .poll(async () =>
          Math.round((await page.locator("#fees").boundingBox())!.y),
        )
        .toBeLessThanOrEqual(100);
      await page.waitForTimeout(600);
      await openMenu(page, lang);
      // the page scrolls smoothly, so wait until the sticky sidebar has settled at the top of the viewport

      await expect
        .poll(async () =>
          nav.locator('[aria-current="location"]').allTextContents(),
        )
        .toEqual([LABELS[lang][2]]);
    });
  }

  for (const lang of LANGS) {
    test(`${lang}: on a short laptop screen the Murshid widget never covers a sidebar link or button`, async ({
      page,
    }) => {
      await page.setViewportSize({ width: 1440, height: 640 });
      await openPublic(page, { lang });
      await openMenu(page, lang);
      await page.waitForTimeout(800);
      const blocked = await page.evaluate(() => {
        const out: string[] = [];
        for (const a of Array.from(
          document.querySelectorAll<HTMLElement>(".public-sidebar a"),
        )) {
          const r = a.getBoundingClientRect();
          const cx = r.x + r.width / 2,
            cy = r.y + r.height / 2;
          if (cy < 0 || cy > window.innerHeight) continue;
          const top = document.elementFromPoint(cx, cy);
          if (top?.closest("a") !== a)
            out.push((a.textContent || a.className).trim().slice(0, 30));
        }
        return out;
      });
      expect(blocked).toEqual([]);
    });
  }

  test("dark mode: sidebar is dark with readable links", async ({ page }) => {
    await openPublic(page, { theme: "dark" });
    await openMenu(page, "ar");
    const bg = await page
      .locator(".public-sidebar")
      .evaluate((e) => getComputedStyle(e).backgroundColor);
    const fg = await page
      .getByRole("navigation", { name: NAV.ar })
      .getByRole("link")
      .first()
      .evaluate((e) => getComputedStyle(e).color);
    expect(lum(bg)).toBeLessThan(0.2);
    expect(lum(fg)).toBeGreaterThan(0.5);
  });

  test("hero: heading is compact (line-height <= 1.4, size <= 60px) and the main call to action is above the fold of a 1440x800 laptop", async ({
    page,
  }) => {
    await page.setViewportSize({ width: 1440, height: 800 });
    await openPublic(page);
    const h1 = await page.getByRole("heading", { level: 1 }).evaluate((e) => {
      const c = getComputedStyle(e);
      return { fs: parseFloat(c.fontSize), lh: parseFloat(c.lineHeight) };
    });
    expect(h1.fs).toBeLessThanOrEqual(60);
    expect(h1.lh / h1.fs).toBeLessThanOrEqual(1.4);
    const cta = await page
      .getByRole("link", { name: "قدّم طلب خدمة" }).first()
      .first()
      .boundingBox();
    expect(cta!.y + cta!.height).toBeLessThanOrEqual(800);
  });

  test("catalog sections render (tabs, estimator, steps, journals, contact) with the synthetic catalog", async ({
    page,
  }) => {
    const { errors } = await openPublic(page);
    await expect(
      page.getByRole("tab", { name: "دكتوراه أكاديمي" }),
    ).toBeVisible();
    await expect(page.locator(".estimator-total strong")).not.toHaveText("—");
    for (const id of [
      "about",
      "requirements",
      "fees",
      "steps",
      "murshid",
      "journals",
      "contact",
    ])
      await expect(page.locator(`#${id}`)).toHaveCount(1);
    expect(errors).toEqual([]);
  });
});

for (const width of [1440, 1024, 768, 390]) {
  test.describe(`public home — no horizontal overflow at ${width}px`, () => {
    test.use({ viewport: { width, height: 900 } });
    for (const lang of LANGS) {
      for (const theme of ["light", "dark"] as const) {
        test(`${lang}/${theme}`, async ({ page }) => {
          await openPublic(page, { lang, theme });
          await expect(page.locator("#journals")).toHaveCount(1);
          const m = await page.evaluate(() => ({
            sw: document.documentElement.scrollWidth,
            iw: window.innerWidth,
          }));
          expect(m.sw).toBeLessThanOrEqual(m.iw);
          const h1 = await page
            .getByRole("heading", { level: 1 })
            .boundingBox();
          expect(h1!.x).toBeGreaterThanOrEqual(0);
          expect(h1!.x + h1!.width).toBeLessThanOrEqual(width);
        });
      }
    }
  });
}

test.describe("public home — mobile drawer 390x844", () => {
  test.use({ viewport: { width: 390, height: 844 } });
  for (const lang of LANGS) {
    const toggle = (page: Page) =>
      page.getByRole("button", { name: MENU[lang] });

    test(`${lang}: menu is closed at first, with one nav landmark and a visible toggle`, async ({
      page,
    }) => {
      await openPublic(page, { lang });
      await expect(toggle(page)).toBeVisible();
      await expect(toggle(page)).toHaveAttribute("aria-expanded", "false");
      await expect(page.locator(".public-sidebar")).toBeHidden();
      await expect(page.locator(`nav[aria-label="${NAV[lang]}"]`)).toHaveCount(
        1,
      );
    });

    test(`${lang}: opening shows nav + sign in + create account, moves focus inside, and sits on the inline-start edge`, async ({
      page,
    }) => {
      await openPublic(page, { lang });
      await toggle(page).click();
      await expect(page.locator(".public-sidebar")).toBeVisible();
      await expect(toggle(page)).toHaveAttribute("aria-expanded", "true");
      await expect(
        page.getByRole("link", { name: SIGNIN[lang], exact: true }),
      ).toBeVisible();
      await expect(
        page.getByRole("link", { name: SIGNUP[lang], exact: true }),
      ).toBeVisible();
      await expect(
        page.getByRole("navigation", { name: NAV[lang] }).getByRole("link"),
      ).toHaveCount(8);
      expect(
        await page.evaluate(
          () => !!document.activeElement?.closest(".public-sidebar"),
        ),
      ).toBe(true);
      expect((await box(page, ".public-sidebar")).width).toBeLessThanOrEqual(
        390 * 0.9,
      );
      // wait for the slide-in to finish, then check the edge it is attached to
      await expect
        .poll(async () => {
          const b = await box(page, ".public-sidebar");
          return lang === "ar" ? b.x + b.width : b.x;
        })
        .toBeCloseTo(lang === "ar" ? 390 : 0, 0);
    });

    test(`${lang}: while open, nothing floats on top of the drawer (language/theme buttons, Murshid widget)`, async ({
      page,
    }) => {
      await openPublic(page, { lang });
      await page.getByRole("button", { name: MENU[lang] }).click();
      await expect
        .poll(async () => {
          const b = await box(page, ".public-sidebar");
          return lang === "ar" ? b.x + b.width : b.x;
        })
        .toBeCloseTo(lang === "ar" ? 390 : 0, 0);
      const covered = await page.evaluate(() => {
        const sb = document
          .querySelector(".public-sidebar")!
          .getBoundingClientRect();
        const cx = sb.x + sb.width / 2;
        return [20, 60, 200, 700, 790].filter(
          (y) => !document.elementFromPoint(cx, y)?.closest(".public-sidebar"),
        );
      });
      expect(covered).toEqual([]);
    });

    test(`${lang}: Escape closes the drawer and returns focus to the toggle`, async ({
      page,
    }) => {
      await openPublic(page, { lang });
      await toggle(page).click();
      await expect(page.locator(".public-sidebar")).toBeVisible();
      await page.keyboard.press("Escape");
      await expect(page.locator(".public-sidebar")).toBeHidden();
      await expect(toggle(page)).toBeFocused();
    });

    test(`${lang}: choosing a section closes the drawer and navigates`, async ({
      page,
    }) => {
      await openPublic(page, { lang });
      await toggle(page).click();
      await page
        .getByRole("navigation", { name: NAV[lang] })
        .getByRole("link", { name: LABELS[lang][2], exact: true })
        .click();
      await expect(page).toHaveURL(/#fees$/);
      await expect(page.locator(".public-sidebar")).toBeHidden();
    });

    test(`${lang}: tapping outside the drawer closes it`, async ({ page }) => {
      await openPublic(page, { lang });
      await toggle(page).click();
      await expect(page.locator(".public-sidebar")).toBeVisible();
      await page.mouse.click(lang === "ar" ? 8 : 382, 420);
      await expect(page.locator(".public-sidebar")).toBeHidden();
    });
  }
});

test.describe("public home — existing flows still work (ported from e2e/public-home.spec.ts, no database needed)", () => {
  test("visitors reach sign-in and sign-up from the home", async ({ page }) => {
    await openPublic(page);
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
    await page
      .getByRole("link", { name: "العودة إلى الصفحة الرئيسية" })
      .click();
    await page.getByRole("link", { name: "قدّم طلب خدمة" }).first().click();
    await expect(page).toHaveURL(/#signup$/);
    await expect(
      page.locator(".form-card form button.primary-button"),
    ).toHaveText(/إنشاء الحساب/);
  });
});
