import { notFound } from "next/navigation";
import { readPreviewProfile } from "@cv/ui/presentation";
import { ReferenceWebsite } from "./reference-website";

export const metadata = {
  title: "Mẫu giao diện tuyển dụng",
  description: "Thành phần tương tác với dữ liệu tổng hợp. Không nhận hồ sơ.",
  robots: { index: false, follow: false },
};

export default function DesignPreviewPage() {
  // This nonsecret profile is emitted by next.config after the central Python validator.
  // CLI import.meta.dirname is not valid inside a bundled Server Component.
  const profile = readPreviewProfile(process.env["NEXT_PUBLIC_APP_PROFILE"]);
  if (profile === "server") notFound();
  return <ReferenceWebsite />;
}
