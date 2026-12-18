import { useEffect } from "react";
import { Stack, useRouter } from "expo-router";
import { useFonts } from "expo-font";
import * as Notifications from "expo-notifications";
import { PhoneNotice } from "@loop/contracts";
import { appName, faces } from "../worlds/look";
export default function Layout() {
  const router = useRouter();
  const [loaded, failed] = useFonts(faces);
  // A font that fails to load falls back to the system face rather than blocking the inbox.
  const ready = loaded || !!failed;
  // Navigation waits for the stack below to mount, which waits for the fonts.
  useEffect(() => {
    if (!ready) return;
    const open = (r: Notifications.NotificationResponse | null) => {
      if (!r || r.actionIdentifier !== Notifications.DEFAULT_ACTION_IDENTIFIER)
        return;
      const data = PhoneNotice.safeParse(r.notification.request.content.data);
      if (!data.success) return;
      const { tenant, project, item } = data.data;
      router.push({
        pathname: "/projects/[id]",
        params: { id: project, tenant, item },
      });
      Notifications.clearLastNotificationResponse();
    };
    open(Notifications.getLastNotificationResponse());
    const sub = Notifications.addNotificationResponseReceivedListener(open);
    return () => sub.remove();
  }, [router, ready]);
  if (!ready) return null;
  return <Stack screenOptions={{ title: appName, headerShown: false }} />;
}
