import type { DeviceInUse } from "./models";

const DEFAULT_DEVICE_SENTENCE =
  "Phần mềm tự dùng card đồ họa để chạy AI nhanh hơn nếu máy có card phù hợp. Nếu không, AI chạy bằng bộ xử lý của máy.";

const CPU_DEVICE_SENTENCE =
  "Lần chấm CV gần nhất, AI chạy bằng bộ xử lý của máy. Kết quả vẫn dùng bình thường, chỉ chậm hơn.";

function deviceSentence(device: DeviceInUse | null | undefined): string {
  if (!device) return DEFAULT_DEVICE_SENTENCE;
  if (device.backend === "cpu") return CPU_DEVICE_SENTENCE;
  const name = device.name?.trim();
  if (!name) return DEFAULT_DEVICE_SENTENCE;
  return `Lần chấm CV gần nhất, AI chạy bằng card đồ họa ${name}.`;
}

export function ModelsDevice({
  device,
}: {
  device: DeviceInUse | null | undefined;
}) {
  return (
    <p className="m-0 text-sm leading-relaxed text-muted-foreground">
      {deviceSentence(device)}
    </p>
  );
}
