export const themeChoices = ["system", "light", "dark"] as const;
export const densityChoices = ["comfortable", "compact"] as const;
export const themePreferenceChoices = themeChoices;
export const fontScaleChoices = ["normal", "large", "xlarge"] as const;

export type ThemeChoice = (typeof themeChoices)[number];
export type DensityChoice = (typeof densityChoices)[number];
export type ThemePreference = (typeof themePreferenceChoices)[number];
export type ResolvedTheme = "light" | "dark";
export type FontScale = (typeof fontScaleChoices)[number];
export type UIAppearance = "default" | "reference";

export interface PresentationPreference {
  theme: ThemeChoice;
  density: DensityChoice;
}

export interface DisplayPreferences {
  theme: ThemePreference;
  fontScale: FontScale;
  highContrast: boolean;
  reducedMotion: boolean;
}

export interface DisplayPreferencesDocument {
  documentElement: {
    classList: Pick<DOMTokenList, "toggle">;
    dataset: Record<string, string | undefined>;
    style: { colorScheme: string };
  };
}

export interface DisplayPreferencesWindow {
  matchMedia?:
    | ((query: string) => Pick<MediaQueryList, "matches"> | null | undefined)
    | undefined;
}

const DARK_COLOR_SCHEME_QUERY = "(prefers-color-scheme: dark)";

export const DISPLAY_PREFERENCES_STORAGE_KEY = "cv-manager-display-preferences";

// Display defaults follow the OS color preference; the live desktop uses defaultDisplayPreferences.
export const DEFAULT_DISPLAY_PREFERENCES: DisplayPreferences = {
  theme: "system",
  fontScale: "normal",
  highContrast: false,
  reducedMotion: false,
};

export const themePreferenceLabels: Record<ThemePreference, string> = {
  system: "Theo hệ thống",
  light: "Sáng",
  dark: "Tối",
};

export const fontScaleLabels: Record<FontScale, string> = {
  normal: "Mặc định",
  large: "Lớn",
  xlarge: "Rất lớn",
};

export function resolveEffectiveTheme(
  theme: ThemePreference,
  systemPrefersDark: boolean,
): ResolvedTheme {
  if (theme === "system") return systemPrefersDark ? "dark" : "light";
  return theme;
}

// The live desktop (appearance "reference") starts light and goes back to light on reset. It
// follows Windows dark mode only when the user picks "Tối" or "Theo hệ thống" themselves, so
// changing the font size, high contrast or reduced motion never darkens it.
export function defaultDisplayPreferences(
  appearance: UIAppearance = "default",
): DisplayPreferences {
  return appearance === "reference"
    ? { ...DEFAULT_DISPLAY_PREFERENCES, theme: "light" }
    : { ...DEFAULT_DISPLAY_PREFERENCES };
}

export function parseDisplayPreferences(
  raw: unknown,
  defaults: DisplayPreferences = DEFAULT_DISPLAY_PREFERENCES,
): DisplayPreferences {
  let candidate: unknown = raw;
  if (typeof candidate === "string") {
    if (!candidate) return { ...defaults };
    try {
      candidate = JSON.parse(candidate) as unknown;
    } catch {
      return { ...defaults };
    }
  }
  if (!candidate || typeof candidate !== "object" || Array.isArray(candidate)) {
    return { ...defaults };
  }
  const record = candidate as Record<string, unknown>;
  const theme = themePreferenceChoices.some((item) => item === record["theme"])
    ? (record["theme"] as ThemePreference)
    : defaults.theme;
  const fontScale = fontScaleChoices.some(
    (item) => item === record["fontScale"],
  )
    ? (record["fontScale"] as FontScale)
    : defaults.fontScale;
  const highContrast =
    typeof record["highContrast"] === "boolean"
      ? record["highContrast"]
      : defaults.highContrast;
  const reducedMotion =
    typeof record["reducedMotion"] === "boolean"
      ? record["reducedMotion"]
      : defaults.reducedMotion;
  return {
    theme,
    fontScale,
    highContrast,
    reducedMotion,
  };
}

export type DisplayPreferencesAction =
  | {
      type: "set";
      next:
        DisplayPreferences | ((prev: DisplayPreferences) => DisplayPreferences);
    }
  | {
      type: "update";
      patch:
        | Partial<DisplayPreferences>
        | ((prev: DisplayPreferences) => DisplayPreferences);
    }
  | { type: "reset" };

// UIProvider's setPreferences, updatePreferences and resetPreferences all go through here.
export function nextDisplayPreferences(
  appearance: UIAppearance,
  prev: DisplayPreferences,
  action: DisplayPreferencesAction,
): DisplayPreferences {
  const defaults = defaultDisplayPreferences(appearance);
  switch (action.type) {
    case "reset":
      return defaults;
    case "set":
      return parseDisplayPreferences(
        typeof action.next === "function" ? action.next(prev) : action.next,
        defaults,
      );
    case "update":
      return parseDisplayPreferences(
        typeof action.patch === "function"
          ? action.patch(prev)
          : { ...prev, ...action.patch },
        defaults,
      );
  }
}

function getBrowserStorage(): Storage | null {
  if (typeof window === "undefined") return null;
  try {
    return window.localStorage;
  } catch {
    // Restricted storage contexts keep in-memory preferences without throwing.
    return null;
  }
}

export function loadDisplayPreferences(
  storage?: Pick<Storage, "getItem"> | null,
  defaults: DisplayPreferences = DEFAULT_DISPLAY_PREFERENCES,
): DisplayPreferences {
  const target = storage === undefined ? getBrowserStorage() : storage;
  if (!target) return { ...defaults };
  try {
    return parseDisplayPreferences(
      target.getItem(DISPLAY_PREFERENCES_STORAGE_KEY),
      defaults,
    );
  } catch {
    return { ...defaults };
  }
}

export function saveDisplayPreferences(
  prefs: DisplayPreferences,
  storage?: Pick<Storage, "setItem"> | null,
): void {
  const target = storage === undefined ? getBrowserStorage() : storage;
  if (!target) return;
  try {
    target.setItem(
      DISPLAY_PREFERENCES_STORAGE_KEY,
      JSON.stringify(parseDisplayPreferences(prefs)),
    );
  } catch {
    // Restricted storage contexts keep in-memory preferences without throwing.
  }
}

function readSystemPrefersDark(
  win: DisplayPreferencesWindow | null | undefined,
): boolean {
  try {
    return win?.matchMedia?.(DARK_COLOR_SCHEME_QUERY)?.matches === true;
  } catch {
    return false;
  }
}

export function applyDisplayPreferences(
  prefs: DisplayPreferences,
  doc?: DisplayPreferencesDocument | null,
  win?: DisplayPreferencesWindow | null,
): ResolvedTheme {
  const targetWin =
    win === undefined ? (typeof window === "undefined" ? null : window) : win;
  const systemPrefersDark =
    prefs.theme === "system" && readSystemPrefersDark(targetWin);
  const effectiveTheme = resolveEffectiveTheme(prefs.theme, systemPrefersDark);
  const targetDoc =
    doc === undefined
      ? typeof document === "undefined"
        ? null
        : document
      : doc;
  if (targetDoc) {
    const root = targetDoc.documentElement;
    root.classList.toggle("dark", effectiveTheme === "dark");
    root.classList.toggle("high-contrast", prefs.highContrast);
    root.dataset["theme"] = effectiveTheme;
    root.dataset["fontScale"] = prefs.fontScale;
    root.dataset["reducedMotion"] = prefs.reducedMotion ? "true" : "false";
    root.style.colorScheme = effectiveTheme;
  }
  return effectiveTheme;
}

// Presentation defaults follow OS color preference. They grant no realm or identity.
export const initialPresentation: PresentationPreference = {
  theme: "system",
  density: "comfortable",
};

export function readPresentation(value: unknown): PresentationPreference {
  if (!value || typeof value !== "object" || Array.isArray(value))
    throw new Error("PRESENTATION_PREFERENCE_REQUIRED");
  const record = value as Record<string, unknown>;
  if (
    Object.keys(record).sort().join(",") !== "density,theme" ||
    !themeChoices.some((item) => item === record["theme"]) ||
    !densityChoices.some((item) => item === record["density"])
  )
    throw new Error("PRESENTATION_PREFERENCE_INVALID");
  return {
    theme: record["theme"] as ThemeChoice,
    density: record["density"] as DensityChoice,
  };
}

export const exampleStates = [
  "ready",
  "loading",
  "empty",
  "validation",
  "denied",
  "expired",
  "conflict",
  "unavailable",
  "confirmed",
] as const;
export type ExampleState = (typeof exampleStates)[number];
export function readExampleState(value: unknown): ExampleState {
  if (!exampleStates.some((state) => state === value))
    throw new Error("DESIGN_EXAMPLE_STATE_INVALID");
  return value as ExampleState;
}

export function readPreviewProfile(
  value: unknown,
): "development" | "test" | "server" {
  if (value !== "development" && value !== "test" && value !== "server")
    throw new Error("WEB_PREVIEW_PROFILE_CONFIGURATION_INVALID");
  return value;
}

/**
 * The design preview is a developer surface. Every other profile, including an
 * unknown or missing one, must get 404 rather than a thrown 500.
 */
export function previewAllowed(value: unknown): boolean {
  return value === "development" || value === "test";
}

export const exampleStateLabels: Record<ExampleState, string> = {
  ready: "Nội dung mẫu",
  loading: "Đang tải",
  empty: "Chưa có dữ liệu",
  validation: "Cần sửa biểu mẫu",
  denied: "Không có quyền",
  expired: "Phiên đã hết hạn",
  conflict: "Có thay đổi mới",
  unavailable: "Dịch vụ không khả dụng",
  confirmed: "Thành công đã xác nhận",
};
