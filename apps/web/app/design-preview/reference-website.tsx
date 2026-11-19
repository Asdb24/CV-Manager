"use client";

import dynamic from "next/dynamic";

// The existing development/test-only route owns synthetic reference interactions.
// Disable SSR because the supplied fixture owns browser hash and in-memory receipts.
const Website = dynamic(() => import("@cv/ui/reference/Website"), {
  ssr: false,
});
export function ReferenceWebsite() {
  return <Website />;
}
