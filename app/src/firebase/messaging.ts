import { getMessaging, getToken, isSupported, onMessage, type MessagePayload, type Messaging } from "firebase/messaging";
import { getFirebaseApp } from "@/firebase/app";
import { env } from "@/config/env";
import { rustApi } from "@/api/microservices";

let messagingInstance: Messaging | undefined;

async function getMessagingSafe(): Promise<Messaging | undefined> {
  if (messagingInstance) return messagingInstance;
  if (typeof window === "undefined" || !("Notification" in window)) return undefined;
  try {
    if (await isSupported()) {
      messagingInstance = getMessaging(getFirebaseApp());
      return messagingInstance;
    }
  } catch {
    return undefined;
  }
  return undefined;
}

/**
 * Requests Web Push notification permission if not yet granted, obtains an FCM token,
 * and registers it with the backend (`POST /v1/devices/token`).
 */
export async function registerWebPushToken(): Promise<string | null> {
  if (typeof window === "undefined" || !("Notification" in window)) return null;
  if (Notification.permission === "denied") return null;

  const permission =
    Notification.permission === "granted" ? "granted" : await Notification.requestPermission();
  if (permission !== "granted") return null;

  const messaging = await getMessagingSafe();
  if (!messaging || !env.vapidKey) return null;

  try {
    const token = await getToken(messaging, { vapidKey: env.vapidKey });
    if (token) {
      await rustApi.registerDeviceToken({ token, platform: "web" }).catch(() => {});
      return token;
    }
  } catch {
    return null;
  }
  return null;
}

/** Subscribes to foreground FCM messages; returns an unsubscribe callback. */
export async function subscribeForegroundMessages(
  handler: (payload: MessagePayload) => void,
): Promise<() => void> {
  const messaging = await getMessagingSafe();
  if (!messaging) return () => {};
  return onMessage(messaging, handler);
}
