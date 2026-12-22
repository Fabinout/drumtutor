/** Aides de routage par hash : query dans le hash et fabrication de liens. */
import { useEffect, useState } from "preact/hooks";

/** Lit les paramètres de query contenus dans le hash courant (après « ? »). */
function readHashParams(): URLSearchParams {
  const hash = location.hash;
  const index = hash.indexOf("?");
  return new URLSearchParams(index === -1 ? "" : hash.slice(index + 1));
}

/** Paramètres de query du hash courant, mis à jour à chaque hashchange. */
export function useHashParams(): URLSearchParams {
  const [params, setParams] = useState(readHashParams);
  useEffect(() => {
    const onChange = () => setParams(readHashParams());
    window.addEventListener("hashchange", onChange);
    return () => window.removeEventListener("hashchange", onChange);
  }, []);
  return params;
}

/** Construit un lien de hash avec ses paramètres, ex. hrefTo("#/exercice", { id }). */
export function hrefTo(route: string, params?: Record<string, string>): string {
  if (!params) return route;
  const query = new URLSearchParams(params).toString();
  return query === "" ? route : `${route}?${query}`;
}
