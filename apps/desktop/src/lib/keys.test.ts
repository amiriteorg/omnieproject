import { describe, expect, it } from "vitest";
import { type KeyPress, keyAction } from "./keys.ts";

const press = (over: Partial<KeyPress>): KeyPress => ({
  key: "",
  code: "",
  metaKey: false,
  ctrlKey: false,
  altKey: false,
  shiftKey: false,
  repeat: false,
  ...over,
});
const mac = (key: string, code: string, over: Partial<KeyPress> = {}) => keyAction(press({ key, code, metaKey: true, ...over }), true, 4);

describe("keyAction", () => {
  it("⌘K is Gå til, ⌘F find, ⌘1–⌘4 the places", () => {
    expect(mac("k", "KeyK")).toEqual({ kind: "goto" });
    expect(mac("f", "KeyF")).toEqual({ kind: "find" });
    expect(mac("1", "Digit1")).toEqual({ kind: "place", index: 0 });
    expect(mac("4", "Digit4")).toEqual({ kind: "place", index: 3 });
    expect(mac("5", "Digit5")).toBeNull();
  });

  it("⌘, is Indstillinger, by the comma or by the comma key's place", () => {
    expect(mac(",", "Comma")).toEqual({ kind: "settings" });
    expect(mac(";", "Comma")).toEqual({ kind: "settings" });
    expect(mac(",", "Comma", { shiftKey: true })).toBeNull();
    expect(keyAction(press({ key: ",", code: "Comma", ctrlKey: true }), false, 4)).toEqual({ kind: "settings" });
  });

  it("finds a place by the key's place: a layout's other character, or the keypad", () => {
    expect(mac("é", "Digit2")).toEqual({ kind: "place", index: 1 });
    expect(mac("3", "Numpad3")).toEqual({ kind: "place", index: 2 });
  });

  it("finds a letter where the layout's isn't Latin", () => {
    expect(mac("л", "KeyK")).toEqual({ kind: "goto" });
    expect(mac("φ", "KeyF")).toEqual({ kind: "find" });
  });

  it("leaves a key alone with Shift, Alt (AltGr), Ctrl on a Mac, held down, or without ⌘", () => {
    expect(mac("K", "KeyK", { shiftKey: true })).toBeNull();
    expect(mac("k", "KeyK", { altKey: true })).toBeNull();
    expect(mac("f", "KeyF", { ctrlKey: true })).toBeNull();
    expect(mac("k", "KeyK", { repeat: true })).toBeNull();
    expect(keyAction(press({ key: "f", code: "KeyF", ctrlKey: true }), true, 4)).toBeNull();
  });

  it("uses Ctrl off a Mac, and not ⌘ there", () => {
    expect(keyAction(press({ key: "1", code: "Digit1", ctrlKey: true }), false, 4)).toEqual({ kind: "place", index: 0 });
    expect(keyAction(press({ key: "1", code: "Digit1", metaKey: true }), false, 4)).toBeNull();
  });
  it("prints the page with ⌘P, and with Ctrl P off a Mac", () => {
    expect(keyAction(press({ key: "p", code: "KeyP", metaKey: true }), true, 4)).toEqual({ kind: "print" });
    expect(keyAction(press({ key: "p", code: "KeyP", ctrlKey: true }), false, 4)).toEqual({ kind: "print" });
    expect(keyAction(press({ key: "p", code: "KeyP", metaKey: true, shiftKey: true }), true, 4)).toBeNull();
  });
});
