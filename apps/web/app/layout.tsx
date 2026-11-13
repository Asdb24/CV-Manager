import type { ReactNode } from "react";
import { headers } from "next/headers";
import "@cv/ui/reference/website.css";
import "./accessibility.css";

export const metadata = {
  title: "Tìm việc làm · Hồ sơ tuyển dụng",
  description: "Vị trí tuyển dụng và hồ sơ ứng tuyển.",
  icons: { icon: "/brand/favicon.svg" },
};
export default async function RootLayout({
  children,
}: {
  children: ReactNode;
}) {
  await headers();
  return (
    <html lang="vi">
      <body>{children}</body>
    </html>
  );
}
