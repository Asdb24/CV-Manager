import { notFound } from "next/navigation";
import { previewAllowed } from "@cv/ui/presentation";
import { ReferenceWebsite } from "./reference-website";

export const metadata = {
  title: "Mẫu giao diện tuyển dụng",
  description: "Thành phần tương tác với dữ liệu tổng hợp. Không nhận hồ sơ.",
  robots: { index: false, follow: false },
};

export default function DesignPreviewPage() {
  // This nonsecret profile is emitted by next.config after the central Python validator.
  // CLI import.meta.dirname is not valid inside a bundled Server Component.
  // Only development and the isolated test profile (Playwright design specs)
  // serve the preview; any other or missing profile is a 404, never a 500.
  if (!previewAllowed(process.env["NEXT_PUBLIC_APP_PROFILE"])) notFound();
  return <ReferenceWebsite />;
}
