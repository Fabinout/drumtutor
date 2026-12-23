/**
 * Libellés des touches de la batterie virtuelle : disposition réelle du clavier
 * via navigator.keyboard.getLayoutMap() quand Chrome l'expose, libellés AZERTY
 * de repli sinon.
 */
import { useEffect, useState } from "preact/hooks";
import { KEYBOARD_KIT } from "@laurent/core";

interface KeyboardLayoutMapLike {
  get(code: string): string | undefined;
}

interface KeyboardLike {
  getLayoutMap?: () => Promise<KeyboardLayoutMapLike>;
}

function fallbackLabels(): Map<string, string> {
  const map = new Map<string, string>();
  for (const key of KEYBOARD_KIT) map.set(key.code, key.fallbackLabel);
  return map;
}

function labelFor(code: string, value: string | undefined, fallback: string): string {
  if (code === "Space") return "Espace";
  if (value === undefined) return fallback;
  const trimmed = value.trim();
  if (trimmed === "") return fallback;
  return trimmed.length === 1 ? trimmed.toUpperCase() : trimmed;
}

function labelsFromLayout(layout: KeyboardLayoutMapLike): Map<string, string> {
  const map = new Map<string, string>();
  for (const key of KEYBOARD_KIT) {
    let value: string | undefined;
    try {
      value = layout.get(key.code);
    } catch {
      value = undefined;
    }
    map.set(key.code, labelFor(key.code, value, key.fallbackLabel));
  }
  return map;
}

export function useKeyLabels(): Map<string, string> {
  const [labels, setLabels] = useState<Map<string, string>>(fallbackLabels);
  useEffect(() => {
    let cancelled = false;
    const keyboard = (navigator as Navigator & { keyboard?: KeyboardLike }).keyboard;
    if (!keyboard?.getLayoutMap) return;
    keyboard
      .getLayoutMap()
      .then((layout) => {
        if (!cancelled) setLabels(labelsFromLayout(layout));
      })
      .catch(() => {
        // disposition indisponible : les libellés de repli restent affichés
      });
    return () => {
      cancelled = true;
    };
  }, []);
  return labels;
}
