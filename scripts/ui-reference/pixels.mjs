/** Exact RGBA comparison. The same pure function runs in Node tests and the browser decoder. */
export function compareRgba(actual, expected) {
  for (const image of [actual, expected]) {
    if (
      !Number.isSafeInteger(image.width) ||
      image.width < 1 ||
      !Number.isSafeInteger(image.height) ||
      image.height < 1 ||
      image.data.length !== image.width * image.height * 4
    )
      throw new Error("INVALID_RGBA_IMAGE");
  }
  const width = Math.max(actual.width, expected.width);
  const height = Math.max(actual.height, expected.height);
  const diff = new Uint8ClampedArray(width * height * 4);
  let differentPixels = 0;
  let overlappingDifferentPixels = 0;
  let missingPixels = 0;
  let left = width,
    top = height,
    right = -1,
    bottom = -1;
  for (let y = 0; y < height; y++) {
    for (let x = 0; x < width; x++) {
      const inActual = x < actual.width && y < actual.height;
      const inExpected = x < expected.width && y < expected.height;
      const index = (y * width + x) * 4;
      if (!inActual && !inExpected) {
        // A crossed-size union can contain pixels outside both images.
        diff.set([235, 235, 235, 255], index);
        continue;
      }
      const a = (y * actual.width + x) * 4;
      const e = (y * expected.width + x) * 4;
      const missing = !inActual || !inExpected;
      const different =
        missing ||
        [0, 1, 2, 3].some(
          (channel) => actual.data[a + channel] !== expected.data[e + channel],
        );
      if (different) {
        differentPixels++;
        if (missing) missingPixels++;
        else overlappingDifferentPixels++;
        left = Math.min(left, x);
        top = Math.min(top, y);
        right = Math.max(right, x);
        bottom = Math.max(bottom, y);
        diff.set(missing ? [255, 0, 255, 255] : [255, 0, 0, 255], index);
      } else {
        diff.set([255, 255, 255, 255], index);
      }
    }
  }
  const dimensionsMatch =
    actual.width === expected.width && actual.height === expected.height;
  return {
    dimensionsMatch,
    actual: { width: actual.width, height: actual.height },
    expected: { width: expected.width, height: expected.height },
    comparisonWidth: width,
    comparisonHeight: height,
    differentPixels,
    overlappingDifferentPixels,
    missingPixels,
    exactMatch: dimensionsMatch && differentPixels === 0,
    differenceBounds: differentPixels ? { left, top, right, bottom } : null,
    diff,
  };
}

/** Decode complete PNGs in an existing blank browser page. No services or network required. */
export async function comparePngBytes(page, actual, expected) {
  return page.evaluate(
    async ({ actual64, expected64, comparisonSource }) => {
      const compare = (0, eval)(`(${comparisonSource})`);
      async function decode(base64) {
        const image = new Image();
        image.src = `data:image/png;base64,${base64}`;
        await image.decode();
        const canvas = document.createElement("canvas");
        canvas.width = image.naturalWidth;
        canvas.height = image.naturalHeight;
        const context = canvas.getContext("2d", { willReadFrequently: true });
        if (!context) throw new Error("PNG_CANVAS_CONTEXT_REQUIRED");
        context.drawImage(image, 0, 0);
        return {
          width: canvas.width,
          height: canvas.height,
          data: context.getImageData(0, 0, canvas.width, canvas.height).data,
        };
      }
      const result = compare(await decode(actual64), await decode(expected64));
      const canvas = document.createElement("canvas");
      canvas.width = result.comparisonWidth;
      canvas.height = result.comparisonHeight;
      const context = canvas.getContext("2d");
      if (!context) throw new Error("DIFF_CANVAS_CONTEXT_REQUIRED");
      context.putImageData(
        new ImageData(result.diff, canvas.width, canvas.height),
        0,
        0,
      );
      const { diff, ...counts } = result;
      return {
        ...counts,
        diffPngBase64: canvas.toDataURL("image/png").split(",")[1],
      };
    },
    {
      actual64: actual.toString("base64"),
      expected64: expected.toString("base64"),
      comparisonSource: compareRgba.toString(),
    },
  );
}
