import type { ExpoConfig } from "expo/config";
const origin = process.env.EXPO_PUBLIC_PROJECT_ORIGIN;
const host = origin ? new URL(origin).hostname : undefined;
if (origin && new URL(origin).protocol !== "https:")
  throw Error("Verified links require HTTPS");
const paths = ["/projects/", "/auth/callback"];
const config: ExpoConfig = {
  name: "Project decisions",
  slug: "project-decisions",
  plugins: ["expo-router", "expo-secure-store", "expo-notifications"],
  ios: {
    bundleIdentifier: process.env.MOBILE_APP_ID ?? "private.preview.decisions",
    associatedDomains: host ? ["applinks:" + host] : [],
  },
  android: {
    package: process.env.MOBILE_APP_ID ?? "private.preview.decisions",
    intentFilters: host
      ? [
          {
            action: "VIEW",
            autoVerify: true,
            category: ["BROWSABLE", "DEFAULT"],
            data: paths.map((pathPrefix) => ({
              scheme: "https",
              host,
              pathPrefix,
            })),
          },
        ]
      : [],
  },
};
export default config;
