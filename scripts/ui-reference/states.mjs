import { readFileSync } from "node:fs";

export const recipes = JSON.parse(
  readFileSync(new URL("./states.json", import.meta.url), "utf8"),
);
export const snapshotEnvironment = Object.freeze({
  browser: "156.0.8078.4",
  deviceScaleFactor: 1,
  locale: "vi-VN",
  colorScheme: "light",
  reducedMotion: "reduce",
});

export function validateManifest(manifest) {
  if (
    !manifest ||
    manifest.snapshotDate !== "2026-10-31" ||
    manifest.browser !== snapshotEnvironment.browser ||
    manifest.locale !== "vi-VN" ||
    manifest.colorScheme !== "light" ||
    manifest.reducedMotion !== "reduce" ||
    !Array.isArray(manifest.entries) ||
    manifest.entries.length !== 64 ||
    recipes.length !== 64
  )
    throw new Error("EXACT_20261031_64_STATE_MANIFEST_REQUIRED");
  const names = new Set();
  manifest.entries.forEach((entry, index) => {
    const recipe = recipes[index];
    if (
      !entry ||
      names.has(entry.file) ||
      entry.file !== recipe.file ||
      entry.dpr !== 1 ||
      entry.viewport?.width !== recipe.viewport.width ||
      entry.viewport?.height !== recipe.viewport.height ||
      typeof recipe.producer?.navigate !== "boolean" ||
      !Array.isArray(recipe.producer.steps) ||
      (index === 0 && !recipe.producer.navigate) ||
      (!recipe.producer.navigate &&
        recipe.producer.previous_file !== recipes[index - 1]?.file) ||
      !/^(software|website)(-mobile)?\/[a-z-]+\.png$/.test(entry.file)
    )
      throw new Error(
        `MANIFEST_STATE_ORDER_OR_GEOMETRY_MISMATCH:${String(index + 1)}`,
      );
    names.add(entry.file);
  });
  return recipes;
}

function byRole(page, step) {
  return page.getByRole(step.role, {
    name: step.name,
    exact: step.exact ?? true,
  });
}

export async function prepareReferenceState(
  page,
  recipe,
  origins,
  { producer = false } = {},
) {
  const workflow = producer
    ? recipe.producer
    : { navigate: true, steps: recipe.steps };
  if (workflow.navigate) {
    const start = new URL(origins[recipe.surface]);
    start.hash = recipe.start_hash;
    await page.goto(start.href, { waitUntil: "load" });
    await page.reload({ waitUntil: "load" });
    await page.locator("main h1").waitFor();
    await page.evaluate(() => document.fonts.ready);
  }
  for (const step of workflow.steps) {
    switch (step.op) {
      case "nav":
        await page
          .getByRole("navigation", { name: "Điều hướng phần mềm", exact: true })
          .getByRole("button", { name: step.name, exact: step.exact ?? false })
          .click();
        break;
      case "click":
        await byRole(page, step).click();
        break;
      case "focus":
        await byRole(page, step).focus();
        break;
      case "fill":
        await (
          step.label
            ? page.getByLabel(step.label, { exact: true })
            : byRole(page, step)
        ).fill(step.value);
        break;
      case "select":
        await page
          .getByLabel(step.label, { exact: step.exact ?? true })
          .selectOption(step.value);
        break;
      case "check":
        await byRole(page, step).setChecked(step.value);
        break;
      case "cssClick":
        await page.locator(step.selector).nth(step.index).click();
        break;
      case "cssCheck":
        await page.locator(step.selector).setChecked(step.value);
        break;
      case "key":
        await page.keyboard.press(step.value);
        break;
      case "file":
        await page.locator(step.selector).setInputFiles({
          name: step.name,
          mimeType: step.mimeType,
          buffer: Buffer.from(step.text),
        });
        break;
      default:
        throw new Error(`UNKNOWN_REFERENCE_OPERATION:${step.op}`);
    }
  }
  if (recipe.file.includes("dialog-")) await page.getByRole("dialog").waitFor();
  await page.evaluate(() => document.fonts.ready);
}

export async function captureReferenceState(page, recipe) {
  await page.mouse.move(0, 0);
  if (!recipe.keep_focus) {
    await page.evaluate(() => {
      if (document.activeElement instanceof HTMLElement)
        document.activeElement.blur();
    });
  }
  // Exact producer's settle delay; reduced motion is enforced by the owning context.
  await page.waitForTimeout(90);
  const observation = await page.evaluate(() => {
    const root = document.documentElement;
    const main = document.querySelector("main");
    const active = document.activeElement;
    const style = main && getComputedStyle(main);
    return {
      url: location.href,
      title: document.title,
      viewport: { width: innerWidth, height: innerHeight },
      dpr: devicePixelRatio,
      locale: navigator.language,
      colorSchemeLight: matchMedia("(prefers-color-scheme: light)").matches,
      reducedMotion: matchMedia("(prefers-reduced-motion: reduce)").matches,
      fontsStatus: document.fonts.status,
      interVietnameseLoaded: document.fonts.check(
        "16px Inter",
        "Nguyễn Minh An Trần Thu Hà Đặng Tuấn Kiệt Đánh giá hồ sơ Trạng thái Ứng tuyển",
      ),
      fontFamily: style?.fontFamily ?? null,
      scroll: {
        x: scrollX,
        y: scrollY,
        width: root.scrollWidth,
        height: root.scrollHeight,
      },
      activeElement: active
        ? {
            tag: active.tagName,
            role: active.getAttribute("role"),
            name:
              active.getAttribute("aria-label") ??
              active.textContent?.trim().slice(0, 120),
          }
        : null,
      skipLink: (() => {
        const link = document.querySelector(".skip-link");
        if (!link) return null;
        const rect = link.getBoundingClientRect();
        return {
          focused: link === active,
          focusVisible: link.matches(":focus-visible"),
          top: rect.top,
          left: rect.left,
          width: rect.width,
          height: rect.height,
          computedTop: getComputedStyle(link).top,
          position: getComputedStyle(link).position,
        };
      })(),
      currentNav:
        document.querySelector('[aria-current="page"]')?.textContent?.trim() ??
        null,
      navigationGeometry: (() => {
        const nav = document.querySelector(".animated-navigation");
        const selected = nav?.querySelector('[aria-current="page"]');
        const marker = nav?.querySelector(".nav-selection");
        if (!selected || !marker) return null;
        const a = selected.getBoundingClientRect();
        const b = marker.getBoundingClientRect();
        return {
          selected: { x: a.x, y: a.y, width: a.width, height: a.height },
          marker: { x: b.x, y: b.y, width: b.width, height: b.height },
          dx: b.x - a.x,
          dy: b.y - a.y,
          widthDifference: b.width - a.width,
          heightDifference: b.height - a.height,
        };
      })(),
      selectedCandidate:
        document.querySelector('select[aria-label="Chọn hồ sơ đánh giá"]')
          ?.value ?? null,
      selectedTabs: [
        ...document.querySelectorAll('[role="tab"][aria-selected="true"]'),
      ].map((node) => node.textContent?.trim()),
      dialogs: [...document.querySelectorAll('[role="dialog"]')].map(
        (node) => ({
          titleId: node.getAttribute("aria-labelledby"),
          descriptionId: node.getAttribute("aria-describedby"),
        }),
      ),
    };
  });
  if (
    observation.dpr !== 1 ||
    observation.locale !== "vi-VN" ||
    !observation.colorSchemeLight ||
    !observation.reducedMotion ||
    observation.fontsStatus !== "loaded" ||
    !observation.interVietnameseLoaded ||
    !observation.fontFamily?.includes("Inter")
  )
    throw new Error("REFERENCE_CAPTURE_ENVIRONMENT_OR_FONT_MISMATCH");
  return { png: await page.screenshot({ fullPage: true }), observation };
}

/** Separate optional behavioral measurement; not a static-baseline capture override. */
export async function inspectNavigation(page) {
  return page.locator(".animated-navigation").evaluate((nav) => {
    const selected = nav.querySelector('[aria-current="page"]');
    const marker = nav.querySelector(".nav-selection");
    if (!selected || !marker)
      throw new Error("SELECTED_NAV_AND_MARKER_REQUIRED");
    const a = selected.getBoundingClientRect(),
      b = marker.getBoundingClientRect();
    return {
      selected: selected.textContent?.trim(),
      dx: b.x - a.x,
      dy: b.y - a.y,
      widthDifference: b.width - a.width,
      heightDifference: b.height - a.height,
      transitionDuration: getComputedStyle(marker).transitionDuration,
      runningAnimations: marker.getAnimations().length,
      pointerEvents: getComputedStyle(marker).pointerEvents,
    };
  });
}
