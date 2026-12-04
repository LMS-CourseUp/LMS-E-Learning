"use client";

import { useState } from "react";
import { apiRequest } from "@/lib/browser-api";

export function useLogout() {
  const [error, setError] = useState("");

  async function logout() {
    setError("");
    try {
      await apiRequest("/api/v1/auth/logout", { method: "POST" });
      window.location.replace("/login");
    } catch (requestError) {
      setError(requestError instanceof Error ? requestError.message : "Logout gagal. Silakan coba lagi.");
    }
  }

  return { logout, error };
}
