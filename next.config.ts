import type { NextConfig } from "next";

const nextConfig: NextConfig = {
  // DB drivers must not be bundled (PGlite ships WASM; pg is native-ish)
  async rewrites() {
    return [{source:"/pro",destination:"/walky-pro/index.html"}];
  },
  async headers() {
    return [{source:"/pro",headers:[{key:"X-Robots-Tag",value:"noindex, nofollow"}]}];
  },
  serverExternalPackages: ["@electric-sql/pglite", "pg"],
};

export default nextConfig;
