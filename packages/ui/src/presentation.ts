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

export interface EffectiveProviderThemeInput {
  appearance: UIAppearance;
  preferenceTheme: ThemePreference;
  systemDark: boolean;
  hasSavedPrefs: boolean;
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

// Display defaults follow the OS color preference.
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

export function resolveEffectiveProviderTheme({
  appearance,
  preferenceTheme,
  systemDark,
  hasSavedPrefs,
}: EffectiveProviderThemeInput): ResolvedTheme {
  if (appearance === "reference" && !hasSavedPrefs) return "light";
  return resolveEffectiveTheme(preferenceTheme, systemDark);
}

export function parseDisplayPreferences(raw: unknown): DisplayPreferences {
  let candidate: unknown = raw;
  if (typeof candidate === "string") {
    if (!candidate) return { ...DEFAULT_DISPLAY_PREFERENCES };
    try {
      candidate = JSON.parse(candidate) as unknown;
    } catch {
      return { ...DEFAULT_DISPLAY_PREFERENCES };
    }
  }
  if (!candidate || typeof candidate !== "object" || Array.isArray(candidate)) {
    return { ...DEFAULT_DISPLAY_PREFERENCES };
  }
  const record = candidate as Record<string, unknown>;
  const theme = themePreferenceChoices.some((item) => item === record["theme"])
    ? (record["theme"] as ThemePreference)
    : DEFAULT_DISPLAY_PREFERENCES.theme;
  const fontScale = fontScaleChoices.some(
    (item) => item === record["fontScale"],
  )
    ? (record["fontScale"] as FontScale)
    : DEFAULT_DISPLAY_PREFERENCES.fontScale;
  const highContrast =
    typeof record["highContrast"] === "boolean"
      ? record["highContrast"]
      : DEFAULT_DISPLAY_PREFERENCES.highContrast;
  const reducedMotion =
    typeof record["reducedMotion"] === "boolean"
      ? record["reducedMotion"]
      : DEFAULT_DISPLAY_PREFERENCES.reducedMotion;
  return {
    theme,
    fontScale,
    highContrast,
    reducedMotion,
  };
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
): DisplayPreferences {
  const target = storage === undefined ? getBrowserStorage() : storage;
  if (!target) return { ...DEFAULT_DISPLAY_PREFERENCES };
  try {
    return parseDisplayPreferences(
      target.getItem(DISPLAY_PREFERENCES_STORAGE_KEY),
    );
  } catch {
    return { ...DEFAULT_DISPLAY_PREFERENCES };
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

export function hasSavedDisplayPreferences(
  storage?: Pick<Storage, "getItem"> | null,
): boolean {
  const target = storage === undefined ? getBrowserStorage() : storage;
  if (!target) return false;
  try {
    return target.getItem(DISPLAY_PREFERENCES_STORAGE_KEY) !== null;
  } catch {
    return false;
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
