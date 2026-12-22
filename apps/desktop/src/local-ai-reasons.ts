/** Shared explanations for local AI unavailability (`LOCAL_AI_*`). */
export const LOCAL_AI_UNAVAILABLE_REASONS: Record<string, string> = {
  LOCAL_AI_CHECKING: "Đang kiểm tra tệp mô hình AI; thử lại sau ít phút.",
  LOCAL_AI_RUNTIME_MISSING: "Thiếu chương trình chạy mô hình AI trên máy.",
  LOCAL_AI_MODEL_MISSING: "Chưa cài đặt đầy đủ tệp mô hình AI trên máy.",
  LOCAL_AI_MODEL_CORRUPT: "Tệp mô hình AI bị hỏng hoặc không khớp mã kiểm tra.",
  LOCAL_AI_RUNNER_STOPPED: "Bộ chạy AI chưa sẵn sàng; khởi động lại ứng dụng.",
};
