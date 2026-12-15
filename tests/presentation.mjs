import assert from "node:assert/strict";
import {
  DEFAULT_DISPLAY_PREFERENCES,
  DISPLAY_PREFERENCES_STORAGE_KEY,
  applyDisplayPreferences,
  fontScaleChoices,
  fontScaleLabels,
  hasSavedDisplayPreferences,
  loadDisplayPreferences,
  parseDisplayPreferences,
  previewAllowed,
  readExampleState,
  readPresentation,
  readPreviewProfile,
  resolveEffectiveProviderTheme,
  resolveEffectiveTheme,
  saveDisplayPreferences,
  themePreferenceChoices,
  themePreferenceLabels,
} from "../packages/ui/src/presentation.ts";

assert.deepEqual(readPresentation({ theme: "light", density: "comfortable" }), {
  theme: "light",
  density: "comfortable",
});
assert.deepEqual(readPresentation({ theme: "dark", density: "compact" }), {
  theme: "dark",
  density: "compact",
});
assert.deepEqual(
  readPresentation({ theme: "system", density: "comfortable" }),
  {
    theme: "system",
    density: "comfortable",
  },
);
for (const invalid of [
  undefined,
  null,
  [],
  {},
  { theme: "light" },
  { density: "compact" },
  { theme: "unknown", density: "comfortable" },
  { theme: "dark", density: "unsafe" },
  { theme: "dark", density: "compact", realm: "server" },
])
  assert.throws(() => readPresentation(invalid));
assert.equal(readExampleState("denied"), "denied");
assert.equal(readExampleState("conflict"), "conflict");
assert.equal(readPreviewProfile("development"), "development");
assert.equal(readPreviewProfile("test"), "test");
assert.equal(readPreviewProfile("server"), "server");
assert.equal(previewAllowed("development"), true);
assert.equal(previewAllowed("test"), true);
for (const disallowed of ["server", undefined, null, "", "standalone", {}])
  assert.equal(previewAllowed(disallowed), false);
for (const invalid of [undefined, "", "standalone", "connected", "unsafe"])
  assert.throws(() => readPreviewProfile(invalid));
for (const invalid of [undefined, null, "forged", {}, 1])
  assert.throws(() => readExampleState(invalid));
console.log(
  "DESIGN_PRESENTATION_CONFIG: PASS; two valid profiles, missing/invalid/extra choices rejected",
);

// DisplayPreferences defaults (4 fields, no sidebarCollapsed), choices, and Vietnamese labels.
assert.equal(DISPLAY_PREFERENCES_STORAGE_KEY, "cv-manager-display-preferences");
assert.deepEqual(DEFAULT_DISPLAY_PREFERENCES, {
  theme: "system",
  fontScale: "normal",
  highContrast: false,
  reducedMotion: false,
});
assert.deepEqual(Object.keys(DEFAULT_DISPLAY_PREFERENCES).sort(), [
  "fontScale",
  "highContrast",
  "reducedMotion",
  "theme",
]);
assert.equal("sidebarCollapsed" in DEFAULT_DISPLAY_PREFERENCES, false);
assert.deepEqual([...themePreferenceChoices], ["system", "light", "dark"]);
assert.deepEqual([...fontScaleChoices], ["normal", "large", "xlarge"]);
assert.equal(themePreferenceLabels.system, "Theo hệ thống");
assert.equal(themePreferenceLabels.light, "Sáng");
assert.equal(themePreferenceLabels.dark, "Tối");
for (const scale of fontScaleChoices) {
  assert.equal(typeof fontScaleLabels[scale], "string");
  assert(fontScaleLabels[scale].length > 0);
}

// resolveEffectiveTheme.
assert.equal(resolveEffectiveTheme("system", false), "light");
assert.equal(resolveEffectiveTheme("system", true), "dark");
assert.equal(resolveEffectiveTheme("light", false), "light");
assert.equal(resolveEffectiveTheme("light", true), "light");
assert.equal(resolveEffectiveTheme("dark", false), "dark");
assert.equal(resolveEffectiveTheme("dark", true), "dark");

// resolveEffectiveProviderTheme (reference appearance stays light until user saves prefs).
assert.equal(
  resolveEffectiveProviderTheme({
    appearance: "reference",
    preferenceTheme: "system",
    systemDark: true,
    hasSavedPrefs: false,
  }),
  "light",
);
assert.equal(
  resolveEffectiveProviderTheme({
    appearance: "reference",
    preferenceTheme: "dark",
    systemDark: true,
    hasSavedPrefs: false,
  }),
  "light",
);
assert.equal(
  resolveEffectiveProviderTheme({
    appearance: "reference",
    preferenceTheme: "system",
    systemDark: true,
    hasSavedPrefs: true,
  }),
  "dark",
);
assert.equal(
  resolveEffectiveProviderTheme({
    appearance: "reference",
    preferenceTheme: "system",
    systemDark: false,
    hasSavedPrefs: true,
  }),
  "light",
);
assert.equal(
  resolveEffectiveProviderTheme({
    appearance: "default",
    preferenceTheme: "system",
    systemDark: true,
    hasSavedPrefs: false,
  }),
  "dark",
);

// parseDisplayPreferences fallback, partial merge, legacy field stripping, and isolation.
for (const invalid of [
  undefined,
  null,
  "",
  "{not-json",
  "[]",
  "null",
  "42",
  '"dark"',
  [],
  42,
  true,
]) {
  const parsed = parseDisplayPreferences(invalid);
  assert.deepEqual(parsed, DEFAULT_DISPLAY_PREFERENCES);
  assert.notEqual(parsed, DEFAULT_DISPLAY_PREFERENCES);
}
assert.deepEqual(
  parseDisplayPreferences({
    theme: "dark",
    highContrast: true,
    sidebarCollapsed: true,
    unknownFlag: "ignored",
  }),
  {
    theme: "dark",
    fontScale: "normal",
    highContrast: true,
    reducedMotion: false,
  },
);
assert.deepEqual(
  parseDisplayPreferences(
    JSON.stringify({
      theme: "sepia",
      fontScale: "xlarge",
      highContrast: "yes",
      reducedMotion: true,
      sidebarCollapsed: true,
    }),
  ),
  {
    theme: "system",
    fontScale: "xlarge",
    highContrast: false,
    reducedMotion: true,
  },
);

// loadDisplayPreferences / saveDisplayPreferences / hasSavedDisplayPreferences.
function createMockStorage(initial = {}) {
  const map = new Map(Object.entries(initial));
  return {
    getItem(key) {
      return map.has(key) ? map.get(key) : null;
    },
    setItem(key, value) {
      map.set(key, String(value));
    },
  };
}

const storage = createMockStorage();
assert.equal(hasSavedDisplayPreferences(storage), false);
assert.deepEqual(loadDisplayPreferences(storage), DEFAULT_DISPLAY_PREFERENCES);

const customPrefs = {
  theme: "dark",
  fontScale: "large",
  highContrast: true,
  reducedMotion: true,
};
saveDisplayPreferences(customPrefs, storage);
assert.equal(hasSavedDisplayPreferences(storage), true);
assert.deepEqual(loadDisplayPreferences(storage), customPrefs);
assert.deepEqual(
  JSON.parse(storage.getItem(DISPLAY_PREFERENCES_STORAGE_KEY)),
  customPrefs,
);

// Corrupt and partial JSON stored directly under the key.
const corruptStorage = createMockStorage({
  [DISPLAY_PREFERENCES_STORAGE_KEY]: "{broken",
});
assert.equal(hasSavedDisplayPreferences(corruptStorage), true);
assert.deepEqual(
  loadDisplayPreferences(corruptStorage),
  DEFAULT_DISPLAY_PREFERENCES,
);

const partialStorage = createMockStorage({
  [DISPLAY_PREFERENCES_STORAGE_KEY]: JSON.stringify({
    fontScale: "xlarge",
    sidebarCollapsed: true,
    theme: "invalid",
  }),
});
assert.equal(hasSavedDisplayPreferences(partialStorage), true);
assert.deepEqual(loadDisplayPreferences(partialStorage), {
  theme: "system",
  fontScale: "xlarge",
  highContrast: false,
  reducedMotion: false,
});

// Disabled (null), omitted (SSR), and throwing storage implementations.
assert.equal(hasSavedDisplayPreferences(null), false);
assert.deepEqual(loadDisplayPreferences(null), DEFAULT_DISPLAY_PREFERENCES);
assert.doesNotThrow(() => saveDisplayPreferences(customPrefs, null));

assert.equal(hasSavedDisplayPreferences(undefined), false);
assert.deepEqual(
  loadDisplayPreferences(undefined),
  DEFAULT_DISPLAY_PREFERENCES,
);
assert.doesNotThrow(() => saveDisplayPreferences(customPrefs, undefined));

const throwingStorage = {
  getItem() {
    throw new Error("STORAGE_DENIED");
  },
  setItem() {
    throw new Error("QUOTA_EXCEEDED");
  },
};
assert.equal(hasSavedDisplayPreferences(throwingStorage), false);
assert.deepEqual(
  loadDisplayPreferences(throwingStorage),
  DEFAULT_DISPLAY_PREFERENCES,
);
assert.doesNotThrow(() => saveDisplayPreferences(customPrefs, throwingStorage));

// applyDisplayPreferences across all preference x OS preference combinations.
function createMockDocument() {
  const classes = new Set();
  return {
    classes,
    documentElement: {
      classList: {
        toggle(token, force) {
          if (force === undefined) {
            if (classes.has(token)) {
              classes.delete(token);
              return false;
            }
            classes.add(token);
            return true;
          }
          if (force) classes.add(token);
          else classes.delete(token);
          return Boolean(force);
        },
        contains(token) {
          return classes.has(token);
        },
      },
      dataset: {},
      style: { colorScheme: "" },
    },
  };
}

function createMockWindow(prefersDark) {
  const queries = [];
  return {
    queries,
    matchMedia(query) {
      queries.push(query);
      return {
        matches: query === "(prefers-color-scheme: dark)" && prefersDark,
      };
    },
  };
}

const sharedDoc = createMockDocument();
let combinationCount = 0;
for (const theme of themePreferenceChoices) {
  for (const systemPrefersDark of [false, true]) {
    for (const fontScale of fontScaleChoices) {
      for (const highContrast of [false, true]) {
        for (const reducedMotion of [false, true]) {
          const win = createMockWindow(systemPrefersDark);
          const expectedTheme = resolveEffectiveTheme(theme, systemPrefersDark);
          const resolved = applyDisplayPreferences(
            {
              theme,
              fontScale,
              highContrast,
              reducedMotion,
            },
            sharedDoc,
            win,
          );
          assert.equal(resolved, expectedTheme);
          assert.equal(sharedDoc.classes.has("dark"), expectedTheme === "dark");
          assert.equal(sharedDoc.classes.has("high-contrast"), highContrast);
          assert.equal(sharedDoc.documentElement.dataset.theme, expectedTheme);
          assert.equal(sharedDoc.documentElement.dataset.fontScale, fontScale);
          assert.equal(
            sharedDoc.documentElement.dataset.reducedMotion,
            reducedMotion ? "true" : "false",
          );
          assert.equal(
            sharedDoc.documentElement.style.colorScheme,
            expectedTheme,
          );
          assert.deepEqual(
            win.queries,
            theme === "system" ? ["(prefers-color-scheme: dark)"] : [],
          );
          combinationCount += 1;
        }
      }
    }
  }
}
assert.equal(combinationCount, 72);

// Guarded null document / missing or throwing matchMedia behavior.
assert.equal(
  applyDisplayPreferences(DEFAULT_DISPLAY_PREFERENCES, null, null),
  "light",
);
assert.equal(
  applyDisplayPreferences(DEFAULT_DISPLAY_PREFERENCES, null, {
    matchMedia: () => {
      throw new Error("MATCH_MEDIA_UNAVAILABLE");
    },
  }),
  "light",
);
assert.equal(
  applyDisplayPreferences(
    { ...DEFAULT_DISPLAY_PREFERENCES, theme: "dark" },
    null,
    {},
  ),
  "dark",
);

console.log(
  `DISPLAY_PREFERENCES_CONTRACT: PASS; defaults, storage round-trip/fallbacks, and ${combinationCount} DOM apply combinations verified`,
);
