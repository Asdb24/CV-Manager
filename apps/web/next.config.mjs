import { environment } from "../../scripts/config.mjs";
import { createRequire } from "node:module";
import path from "node:path";
const client = environment("web");
const require = createRequire(import.meta.url);
export default {
  agentRules: false,
  poweredByHeader: false,
  transpilePackages: ["@cv/ui", "@cv/api-client"],
  webpack(config) {
    // Next's CSS loader makes the reference's package font URLs relative.
    // Resolve only those two locked packages; keep the shared CSS/font bytes.
    config.resolve.alias = {
      ...config.resolve.alias,
      "./@fontsource-variable/inter": path.dirname(
        require.resolve("@fontsource-variable/inter/package.json"),
      ),
      "./@fontsource-variable/jetbrains-mono": path.dirname(
        require.resolve("@fontsource-variable/jetbrains-mono/package.json"),
      ),
    };
    return config;
  },
  env: {
    NEXT_PUBLIC_REQUEST_TIMEOUT_MS: String(client.request_timeout_ms),
    NEXT_PUBLIC_APP_PROFILE: client.profile,
  },
  async headers() {
    return [
      {
        source: "/:path*",
        headers: [
          { key: "X-Content-Type-Options", value: "nosniff" },
          { key: "Referrer-Policy", value: "no-referrer" },
          { key: "X-Frame-Options", value: "DENY" },
          { key: "Cache-Control", value: "no-store" },
        ],
      },
    ];
  },
};
