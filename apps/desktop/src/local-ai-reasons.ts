/**
 * Shared explanations for local AI unavailability (`LOCAL_AI_*`). `LOCAL_AI_CHECKING` is each
 * screen's own: it passes by itself, and only the screen knows whether it asks again.
 */
export const LOCAL_AI_UNAVAILABLE_REASONS: Record<string, string> = {
  LOCAL_AI_RUNTIME_MISSING:
    "Thiếu trình chạy AI trên máy. Cài lại ứng dụng hoặc báo quản trị viên.",
  LOCAL_AI_MODEL_MISSING:
    "Thiếu tệp mô hình AI. Quản trị viên thêm ở Cài đặt > Mô hình AI.",
  LOCAL_AI_MODEL_CORRUPT:
    "Tệp mô hình AI bị hỏng. Quản trị viên tải lại ở Cài đặt > Mô hình AI.",
  LOCAL_AI_RUNNER_STOPPED: "Bộ chạy AI chưa sẵn sàng. Khởi động lại ứng dụng.",
};
