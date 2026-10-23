import type { Page } from "@playwright/test";

export async function observeContrast(page: Page) {
  return page.evaluate(() => {
    const rgba = (value: string) => {
      const channels = value.match(/[\d.]+/g)?.map(Number);
      if (!channels || channels.length < 3)
        throw new Error("COMPUTED_RGB_REQUIRED");
      return [
        channels[0] ?? 0,
        channels[1] ?? 0,
        channels[2] ?? 0,
        channels[3] ?? 1,
      ];
    };
    const composite = (front: number[], back: number[]) =>
      [0, 1, 2].map(
        (i) =>
          (front[i] ?? 0) * (front[3] ?? 1) +
          (back[i] ?? 0) * (1 - (front[3] ?? 1)),
      );
    const luminance = (color: number[]) =>
      color.reduce((sum, channel, i) => {
        const c = channel / 255;
        return (
          sum +
          (c <= 0.04045 ? c / 12.92 : ((c + 0.055) / 1.055) ** 2.4) *
            ([0.2126, 0.7152, 0.0722][i] ?? 0)
        );
      }, 0);
    const observations = [];
    const selector =
      'button:not(:disabled), label, input:not(:disabled):not([type="checkbox"]):not([type="file"]), select:not(:disabled), textarea:not(:disabled), .fui-Field__hint, .fui-Field__validationMessage';
    for (const node of document.querySelectorAll(selector)) {
      const rect = node.getBoundingClientRect();
      if (
        !rect.width ||
        !rect.height ||
        getComputedStyle(node).visibility === "hidden"
      )
        continue;
      // Fluent slots can paint text with a different color from the button
      // root. Inspect each visible text run, not its unpainted parent color.
      const runs: { element: Element; text: string }[] = [];
      if (node.matches("input,select,textarea")) {
        runs.push({
          element: node,
          text: node.getAttribute("aria-label") ?? node.textContent.trim(),
        });
      } else {
        const walker = document.createTreeWalker(node, NodeFilter.SHOW_TEXT);
        for (let leaf = walker.nextNode(); leaf; leaf = walker.nextNode()) {
          const text = leaf.textContent?.trim();
          const element = leaf.parentElement;
          if (!text || !element) continue;
          const range = document.createRange();
          range.selectNodeContents(leaf);
          if (!range.getBoundingClientRect().width) continue;
          runs.push({ element, text });
        }
      }
      for (const run of runs) {
        const chain: Element[] = [];
        for (
          let ancestor: Element | null = run.element;
          ancestor;
          ancestor = ancestor.parentElement
        )
          chain.push(ancestor);
        if (
          chain.some((ancestor) => {
            const style = getComputedStyle(ancestor);
            return style.visibility === "hidden" || Number(style.opacity) === 0;
          })
        )
          continue;
        let background = [255, 255, 255];
        for (const ancestor of chain.reverse())
          background = composite(
            rgba(getComputedStyle(ancestor).backgroundColor),
            background,
          );
        const style = getComputedStyle(run.element);
        const foreground = composite(rgba(style.color), background);
        const f = luminance(foreground),
          b = luminance(background);
        observations.push({
          tag: node.tagName,
          text: run.text,
          foreground: style.color,
          background,
          ratio: (Math.max(f, b) + 0.05) / (Math.min(f, b) + 0.05),
          font: style.fontFamily,
        });
      }
    }
    return observations;
  });
}
