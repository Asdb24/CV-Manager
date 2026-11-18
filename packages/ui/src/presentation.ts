export const themeChoices = ["system", "light", "dark"] as const;
export const densityChoices = ["comfortable", "compact"] as const;
export type ThemeChoice = (typeof themeChoices)[number];
export type DensityChoice = (typeof densityChoices)[number];
export interface PresentationPreference {
  theme: ThemeChoice;
  density: DensityChoice;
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
