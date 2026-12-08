import type { ClientConfiguration } from "@cv/api-client/configuration";

/**
 * The client configuration: embedded at build time in development, injected by the desktop
 * shell in a release build. A release page opened without it (in a browser, or a shell that
 * failed to inject it) stops here with a clear message instead of failing later.
 */
export function clientConfiguration(): ClientConfiguration {
  const value = __CLIENT_CONFIGURATION__ as ClientConfiguration | undefined;
  if (!value || typeof value.api_origin !== "string") {
    document.body.textContent =
      "Không đọc được cấu hình của ứng dụng. Đóng ứng dụng rồi mở lại; nếu vẫn lỗi, cài lại ứng dụng.";
    throw new Error("CLIENT_CONFIGURATION_MISSING");
  }
  return value;
}
