import { describe, expect, it } from "vitest";
import { KEYBOARD_KIT, KEYBOARD_VELOCITY, keyboardKeyFor } from "./keyboard-kit.ts";
import { TD4_PADS, padForInputNote } from "./kit.ts";

describe("batterie virtuelle au clavier", () => {
  it("chaque touche donne une note ramenée au bon pad et à la bonne articulation", () => {
    for (const key of KEYBOARD_KIT) {
      expect(padForInputNote(key.note)).toEqual({
        pad: key.pad,
        articulation: key.articulation,
      });
    }
  });

  it("n'utilise pas deux fois le même code physique", () => {
    const codes = KEYBOARD_KIT.map((key) => key.code);
    expect(new Set(codes).size).toBe(codes.length);
  });

  it("couvre tous les pads du TD-4", () => {
    const covered = new Set(KEYBOARD_KIT.map((key) => key.pad));
    for (const pad of TD4_PADS) {
      expect(covered.has(pad.id)).toBe(true);
    }
  });

  it("retrouve une touche à partir de son code physique", () => {
    expect(keyboardKeyFor("Space")?.pad).toBe("kick");
    expect(keyboardKeyFor("Semicolon")).toMatchObject({
      pad: "ride",
      articulation: "bell",
      fallbackLabel: "M",
    });
    expect(keyboardKeyFor("KeyZ")).toBeUndefined();
  });

  it("définit une vélocité normale et une vélocité accentuée", () => {
    expect(KEYBOARD_VELOCITY).toEqual({ normal: 90, accent: 127 });
  });
});
