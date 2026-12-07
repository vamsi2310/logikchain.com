import type { Locale } from "@/i18n/strings";

const LOCALE_TO_BCP47: Record<Locale, string> = {
  en: "en-IN",
  te: "te-IN",
  hi: "hi-IN",
  kn: "kn-IN",
  ta: "ta-IN",
  mr: "mr-IN",
};

const VOICE_KEY = "lc_voice_enabled";

export function isVoiceEnabled(): boolean {
  if (typeof localStorage === "undefined") return true;
  const saved = localStorage.getItem(VOICE_KEY);
  return saved === null ? true : saved === "true";
}

export function setVoiceEnabled(enabled: boolean): void {
  if (typeof localStorage === "undefined") return;
  localStorage.setItem(VOICE_KEY, enabled ? "true" : "false");
  if (!enabled && typeof window !== "undefined" && "speechSynthesis" in window) {
    try {
      window.speechSynthesis.cancel();
    } catch {
      // ignore speech cancellation failure in headless environments
    }
  }
}

export function speakCue(text: string, locale: Locale = "en", force = false): boolean {
  if (!force && !isVoiceEnabled()) return false;
  if (typeof window === "undefined" || !("speechSynthesis" in window)) return false;
  if (typeof SpeechSynthesisUtterance === "undefined") return false;
  try {
    window.speechSynthesis.cancel();
    const utterance = new SpeechSynthesisUtterance(text);
    utterance.lang = LOCALE_TO_BCP47[locale] || "en-IN";
    utterance.rate = 0.94;
    utterance.pitch = 1.0;
    window.speechSynthesis.speak(utterance);
    return true;
  } catch {
    return false;
  }
}

export function stopSpeaking(): void {
  if (typeof window !== "undefined" && "speechSynthesis" in window) {
    try {
      window.speechSynthesis.cancel();
    } catch {
      // ignore
    }
  }
}
