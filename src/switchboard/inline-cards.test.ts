import { mkdtemp, rm } from "node:fs/promises";
import { tmpdir } from "node:os";
import path from "node:path";
import { DatabaseSync } from "node:sqlite";
import { afterEach, beforeEach, describe, expect, it } from "vitest";
import { MessageStore } from "./store.js";

describe("inline cards in the store", () => {
  let dir: string;
  let file: string;
  beforeEach(async () => {
    dir = await mkdtemp(path.join(tmpdir(), "teleclaude-inline-cards-"));
    file = path.join(dir, "bot.sqlite");
  });
  afterEach(async () => {
    await rm(dir, { recursive: true, force: true });
  });

  const meaning = { command: "rps", label: "rock", text: "Rock", poster: 5, result: "g1" };

  it("mints opaque tokens, the same one for the same meaning, and looks them up", () => {
    const store = MessageStore.open(file);
    const token = store.inlineCards.mint(meaning, 100);
    expect(token).toMatch(/^ic:[A-Za-z0-9_-]{22}$/);
    expect(token).not.toContain("rps");
    expect(store.inlineCards.mint(meaning, 200)).toBe(token);
    // Another poster, label, toast or result: another token.
    const others = [
      { ...meaning, poster: 6 },
      { ...meaning, label: "paper" },
      { ...meaning, toast: "Rock!" },
      { ...meaning, result: "g2" },
    ].map((other) => store.inlineCards.mint(other, 100));
    expect(new Set([token, ...others]).size).toBe(5);
    expect(store.inlineCards.button(token)).toEqual({
      token: token.slice(3),
      command: "rps",
      label: "rock",
      text: "Rock",
      poster: 5,
      result: "g1",
    });
    for (const made of ["ic:AAAAAAAAAAAAAAAAAAAAAA", token.slice(3), `b:${token.slice(3)}`, ""]) {
      expect(store.inlineCards.button(made)).toBeUndefined();
    }
    store.close();
  });

  it("ties a card to its first command and poster, and forgets what nobody used", () => {
    const store = MessageStore.open(file);
    const token = store.inlineCards.mint(meaning, 100);
    const card = { inlineMessageId: "im", command: "rps", poster: 5, result: "g1" };
    expect(store.inlineCards.bind(card, 100)).toEqual(card);
    expect(store.inlineCards.bind({ ...card, command: "other", poster: 9 }, 150)).toEqual(card);
    store.inlineCards.pruneBefore(120);
    // Both were used at 150 or later (the card) or at 100 (the token).
    expect(store.inlineCards.card("im")).toEqual(card);
    expect(store.inlineCards.button(token)).toBeUndefined();
    store.inlineCards.pruneBefore(200);
    expect(store.inlineCards.card("im")).toBeUndefined();
    store.close();
  });

  it("upgrades a schema 86 store: it gains the tables, empty", () => {
    MessageStore.open(file).close();
    const db = new DatabaseSync(file);
    db.exec("DROP TABLE inline_buttons; DROP TABLE inline_cards; PRAGMA user_version = 86;");
    db.close();

    const store = MessageStore.open(file);
    expect(store.inlineCards.card("im")).toBeUndefined();
    const token = store.inlineCards.mint(meaning);
    expect(store.inlineCards.button(token)).toMatchObject({ command: "rps", poster: 5 });
    store.close();
    const check = new DatabaseSync(file, { readOnly: true });
    expect(check.prepare("PRAGMA user_version").get()).toEqual({ user_version: 87 });
    check.close();
  });
});
