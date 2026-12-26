export type AdminAccess = "ok" | "login" | "denied" | "unavailable";

export async function checkAdminAccess(token: string, signal: AbortSignal): Promise<AdminAccess> {
  try {
    const res = await fetch("/api/check-admin", {
      headers: { Authorization: `Bearer ${token}` },
      cache: "no-store",
      signal,
    });
    if (res.status === 401) return "login";
    if (!res.ok) return "unavailable";
    const data = await res.json();
    if (data?.isAdmin === true) return "ok";
    if (data?.isAdmin === false) return "denied";
    return "unavailable";
  } catch {
    return "unavailable";
  }
}
