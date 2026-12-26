import type { DeviceInUse } from "./models";

const DEFAULT_DEVICE_SENTENCE =
  "AI tự dùng card đồ họa nếu có, không thì chạy bằng bộ xử lý.";

const CPU_DEVICE_SENTENCE =
  "Lần chấm CV gần nhất, AI chạy bằng bộ xử lý nên chậm hơn.";

function deviceSentence(device: DeviceInUse | null): string {
  if (!device) return DEFAULT_DEVICE_SENTENCE;
  if (device.backend === "cpu") return CPU_DEVICE_SENTENCE;
  return `Lần chấm CV gần nhất, AI chạy bằng card đồ họa ${device.name}.`;
}

export function ModelsDevice({ device }: { device: DeviceInUse | null }) {
  return (
    <p className="m-0 text-sm leading-relaxed text-muted-foreground">
      {deviceSentence(device)}
    </p>
  );
}
