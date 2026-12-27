import { ApiError } from "@/types/domain";

export interface FormattedError {
  title: string;
  message: string;
  code?: string;
  hint?: string;
}

/**
 * Normalize API, network, timeout, and validation errors into clear, actionable messages.
 */
export function formatAppError(err: unknown, context?: string): FormattedError {
  if (err instanceof ApiError) {
    if (err.status === 401 || err.code === "UNAUTHENTICATED") {
      return {
        title: "Authentication required",
        code: err.code,
        message: err.message || "Your session token is missing or expired.",
        hint: "Sign in again or choose a role in /login.",
      };
    }
    if (err.status === 403) {
      return {
        title: "Action not permitted",
        code: err.code,
        message: err.message || "Your current role cannot perform this action.",
        hint: "Check role permissions or supplier context.",
      };
    }
    if (err.status === 409) {
      return {
        title: "Account already exists",
        code: err.code || "ALREADY_EXISTS",
        message: err.message || "This phone number is already registered with Logikchain.",
        hint: "Please use Sign In to access your existing account, or call Support for help.",
      };
    }
    if (err.status === 422) {
      return {
        title: "Invalid request data",
        code: err.code,
        message: err.message || "One or more required fields failed validation.",
      };
    }
    if (err.status === 429) {
      return {
        title: "Rate limit exceeded",
        code: err.code,
        message: err.message || "Too many requests sent to the API Gateway.",
        hint: "Wait a few seconds and retry.",
      };
    }
    if (err.status === 502 || err.status === 503 || err.code === "BAD_GATEWAY") {
      return {
        title: context ? `${context} unavailable` : "Downstream microservice unavailable",
        code: err.code,
        message: err.message || "The API Gateway could not reach the target Rust microservice.",
        hint: "Verify the Rust containers are healthy via /status or docker compose ps.",
      };
    }
    return {
      title: context ? `${context} failed` : "Request failed",
      code: err.code,
      message: err.message || `Server returned HTTP ${err.status}.`,
    };
  }

  if (err instanceof DOMException && err.name === "AbortError") {
    return {
      title: context ? `${context} timed out` : "Request timed out",
      code: "TIMEOUT",
      message: "The API Gateway did not respond within 8 seconds.",
      hint: "Ensure Docker Desktop and the gateway container (:8080) are running.",
    };
  }

  if (err instanceof TypeError) {
    return {
      title: context ? `${context} unreachable` : "Network or gateway unreachable",
      code: "NETWORK_ERROR",
      message: "Could not connect to the Logikchain API Gateway.",
      hint: "Start local microservices (`docker compose up -d` in microservices/) or check your connection.",
    };
  }

  if (err instanceof Error) {
    const firebaseCode =
      (err as { code?: string }).code ||
      err.message.match(/\((auth\/[a-z0-9-]+)\)/i)?.[1] ||
      "";
    if (firebaseCode === "auth/invalid-app-credential") {
      return {
        title: "Unable to send OTP right now",
        code: firebaseCode,
        message: "We could not verify this request to send an OTP to that phone number.",
        hint: "If this phone number is already registered, please Sign In instead. Otherwise refresh the page and try again, or verify the domain is authorized in Firebase Auth.",
      };
    }
    if (firebaseCode === "auth/captcha-check-failed") {
      return {
        title: "Security check failed",
        code: firebaseCode,
        message: "The reCAPTCHA verification did not succeed.",
        hint: "Refresh the page and try sending the OTP again.",
      };
    }
    if (firebaseCode === "auth/invalid-phone-number") {
      return {
        title: "Invalid phone number",
        code: firebaseCode,
        message: "Please enter a valid 10-digit Indian mobile number.",
      };
    }
    if (firebaseCode === "auth/too-many-requests") {
      return {
        title: "Too many OTP attempts",
        code: firebaseCode,
        message: "Too many verification requests were sent from this device or number.",
        hint: "Please wait a few minutes before trying again.",
      };
    }
    if (firebaseCode === "auth/quota-exceeded") {
      return {
        title: "OTP limit reached",
        code: firebaseCode,
        message: "SMS verification quota has been temporarily reached.",
        hint: "Please try again later or call Onboarding Support (1800-123-4567).",
      };
    }
    if (firebaseCode === "auth/invalid-verification-code") {
      return {
        title: "Incorrect OTP code",
        code: firebaseCode,
        message: "The 6-digit code you entered does not match. Please check and try again.",
      };
    }
    if (firebaseCode === "auth/code-expired") {
      return {
        title: "OTP code expired",
        code: firebaseCode,
        message: "This verification code has expired.",
        hint: "Tap Resend OTP to get a new 6-digit code.",
      };
    }
    if (
      firebaseCode === "auth/credential-already-in-use" ||
      firebaseCode === "auth/account-exists-with-different-credential"
    ) {
      return {
        title: "Phone number already registered",
        code: firebaseCode,
        message: "An account already exists for this phone number.",
        hint: "Please Sign In with your existing account instead.",
      };
    }
    return {
      title: context ? `${context} failed` : "Unexpected error",
      message: err.message || "An unexpected error occurred.",
    };
  }

  return {
    title: context ? `${context} failed` : "Unexpected error",
    message: "An unknown error occurred. Please retry.",
  };
}
