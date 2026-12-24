/**
 * Shared explanations for local AI unavailability (`LOCAL_AI_*`). `LOCAL_AI_CHECKING` is each
 * screen's own: it passes by itself, and only the screen knows whether it asks again.
 */
export const LOCAL_AI_UNAVAILABLE_REASONS: Record<string, string> = {
  LOCAL_AI_RUNTIME_MISSING:
    "Thiếu chương trình chạy mô hình AI trên máy. Cài lại bản cài đặt hoặc báo quản trị viên.",
  LOCAL_AI_MODEL_MISSING:
    "Chưa cài đặt đầy đủ tệp mô hình AI trên máy. Quản trị viên thêm ở Cài đặt > Mô hình AI.",
  LOCAL_AI_MODEL_CORRUPT:
    "Tệp mô hình AI bị hỏng hoặc không khớp mã kiểm tra. Quản trị viên tải hoặc nhập lại ở Cài đặt > Mô hình AI.",
  LOCAL_AI_RUNNER_STOPPED: "Bộ chạy AI chưa sẵn sàng; khởi động lại ứng dụng.",
};
