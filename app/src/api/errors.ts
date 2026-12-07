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
