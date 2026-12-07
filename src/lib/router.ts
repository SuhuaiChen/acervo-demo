// Minimal hash router: works on any static host without rewrite rules.
import { useEffect, useState } from "react";

export interface Route {
  path: string; // e.g. "/livro/R006"
  params: URLSearchParams;
}

export function parseHash(hash: string): Route {
  const raw = hash.replace(/^#/, "") || "/";
  const [path, qs = ""] = raw.split("?");
  return { path: path || "/", params: new URLSearchParams(qs) };
}

export function useRoute(): Route {
  const [route, setRoute] = useState(() => parseHash(window.location.hash));
  useEffect(() => {
    const onChange = () => setRoute(parseHash(window.location.hash));
    window.addEventListener("hashchange", onChange);
    return () => window.removeEventListener("hashchange", onChange);
  }, []);
  return route;
}

export function href(path: string, params?: Record<string, string | string[] | undefined>): string {
  const qs = new URLSearchParams();
  for (const [k, v] of Object.entries(params ?? {})) {
    if (Array.isArray(v)) {
      if (v.length) qs.set(k, v.join(","));
    } else if (v) qs.set(k, v);
  }
  const s = qs.toString();
  return `#${path}${s ? `?${s}` : ""}`;
}

/** Update the URL without adding a history entry (used while typing / filtering). */
export function replaceHash(target: string) {
  const url = new URL(window.location.href);
  url.hash = target;
  window.history.replaceState(null, "", url);
  window.dispatchEvent(new HashChangeEvent("hashchange"));
}

export const listParam = (p: URLSearchParams, key: string) => (p.get(key) ?? "").split(",").filter(Boolean);
