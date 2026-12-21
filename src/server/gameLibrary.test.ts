import { mkdtemp, readdir, readFile, rm, stat } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { afterEach, beforeEach, describe, expect, it } from "vitest";
import { GameLibrary, SAMPLE_GAME_ID } from "./gameLibrary.ts";
import { PgnImportError } from "./pgnImport.ts";

const GAME = `[White "Alice"]
[Black "?"]
[Date "2024.03.15"]
[Result "*"]

1. e4 e5 2. Bc4 Nc6 3. Qh5 Nf6 4. Qxf7#`;

let dir: string;

beforeEach(async () => {
  dir = join(await mkdtemp(join(tmpdir(), "kibitzer-games-")), "games");
});

afterEach(async () => {
  await rm(join(dir, ".."), { recursive: true, force: true });
});

describe("GameLibrary", () => {
  it("starts with the sample game, without writing anything", async () => {
    const library = await GameLibrary.load(dir);
    expect(library.list().map((game) => game.id)).toEqual([SAMPLE_GAME_ID]);
    expect(library.lastOpenedId).toBe(SAMPLE_GAME_ID);
    const sample = await library.open(SAMPLE_GAME_ID, 1);
    expect(sample.game.plies).toHaveLength(33);
    expect(await readdir(dir)).toEqual(["index.json"]);
  });

  it("saves a pasted game privately and lists it with readable details", async () => {
    const library = await GameLibrary.load(dir);
    const id = await library.import(GAME, 10);
    expect(library.list().find((game) => game.id === id)).toEqual({
      id,
      white: "Alice",
      black: "Black",
      result: "",
      date: "2024.03.15",
      event: "",
      plies: 7,
      openedAt: 0,
    });
    expect(await readFile(join(dir, `${id}.pgn`), "utf8")).toBe(`${GAME}\n`);
    expect((await stat(join(dir, `${id}.pgn`))).mode & 0o777).toBe(0o600);
  });

  it("does not save the same game twice", async () => {
    const library = await GameLibrary.load(dir);
    const first = await library.import(GAME);
    const second = await library.import(`  ${GAME.replace(/\n1\./, "\n\n1.")}  `);
    expect(second).toBe(first);
    expect(library.list()).toHaveLength(2);
  });

  it("refuses an unreadable PGN without saving anything", async () => {
    const library = await GameLibrary.load(dir);
    await expect(library.import("1. e4 e5 2. Ke3")).rejects.toBeInstanceOf(PgnImportError);
    expect(library.list()).toHaveLength(1);
  });

  it("remembers the last opened game and each game's orientation across restarts", async () => {
    const library = await GameLibrary.load(dir);
    const id = await library.import(GAME);
    await library.open(SAMPLE_GAME_ID, 100);
    await library.open(id, 200);
    await library.setOrientation(id, "black");

    const reloaded = await GameLibrary.load(dir);
    expect(reloaded.lastOpenedId).toBe(id);
    expect(reloaded.list().map((game) => game.id)).toEqual([id, SAMPLE_GAME_ID]);
    expect((await reloaded.open(id)).orientation).toBe("black");
    expect((await reloaded.open(SAMPLE_GAME_ID)).orientation).toBe("white");
  });
});
