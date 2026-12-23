import { mkdir, mkdtemp, readdir, readFile, rm, stat, writeFile } from "node:fs/promises";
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

/** A short game between two named players. */
const game = (white: string, black: string) => `[White "${white}"]\n[Black "${black}"]\n\n1. e4 e5 2. Nf3 Nc6`;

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
      side: null,
      chessComId: null,
      review: null,
    });
    expect(await readFile(join(dir, `${id}.pgn`), "utf8")).toBe(`${GAME}\n`);
    // Windows has no such permissions: there the user's own folder is what keeps it private.
    if (process.platform !== "win32") expect((await stat(join(dir, `${id}.pgn`))).mode & 0o777).toBe(0o600);
  });

  it("recognises a saved game written differently, and only that one", async () => {
    const library = await GameLibrary.load(dir);
    const pgn = (date: string, moves: string) =>
      `[White "Alice"]\n[Black "Bob"]\n[Date "${date}"]\n[Result "1-0"]\n\n${moves} 1-0`;
    const pasted = await library.import(pgn("2026.12.11", "1. e4 e5 2. Nf3 Nc6"));
    const clocks = "1. e4 {[%clk 0:10:00]} 1... e5 {[%clk 0:09:58]} 2. Nf3 {[%clk 0:09:55]} 2... Nc6 {[%clk 0:09:50]}";
    expect(await library.import(pgn("2026.12.12", clocks))).toBe(pasted);
    expect(await library.import(pgn("2026.12.14", clocks))).not.toBe(pasted);
    expect(await library.import(pgn("2026.12.11", "1. e4 e5 2. Nf3 d6"))).not.toBe(pasted);
  });

  it("recognises pasted games in the user's chess.com list, and remembers it with their review", async () => {
    const library = await GameLibrary.load(dir);
    const pasted = await library.import(game("Alice", "Bob"));
    const listing = (id: string, white: string, pgn: string) => ({ id, white, black: "Bob", pgn });
    const listed = [
      listing("other-moves", "alice", game("Alice", "Bob").replace("Nc6", "d6")),
      listing("same", "alice", game("Alice", "Bob")),
      listing("other-player", "Carol", game("Carol", "Bob")),
    ];
    expect(await library.recogniseChessCom(listed)).toBe(true);
    expect(await library.recogniseChessCom(listed)).toBe(false);
    const none = { inaccuracy: 0, mistake: 0, blunder: 0 };
    const review = { accuracy: null, bestChances: null, done: 5, white: { ...none, blunder: 1 }, black: none };
    await library.setReview(pasted, review);

    const reloaded = await GameLibrary.load(dir);
    expect(reloaded.findChessCom("same")).toBe(pasted);
    expect(reloaded.findChessCom("other-moves")).toBeNull();
    expect(reloaded.list().find((saved) => saved.id === pasted)).toMatchObject({ chessComId: "same", review });
    // A game opened from the list is known from the start.
    const carol = await reloaded.importChessCom("other-player", listed[2]!.pgn);
    expect(reloaded.findChessCom("other-player")).toBe(carol);
  });

  it("knows the user's side from their chess.com name, also in games saved before", async () => {
    const library = await GameLibrary.load(dir);
    const before = await library.import(game("Bob", "Alice"));
    expect((await library.open(before)).side).toBeNull();
    library.setUsername("alice");
    expect(await library.open(before)).toMatchObject({ side: "black", orientation: "black" });
    expect(await library.open(await library.import(game("ALICE", "Carol")))).toMatchObject({ side: "white" });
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
  it("learns the user's side from the board and recognises them in the next game", async () => {
    const library = await GameLibrary.load(dir);
    const first = await library.import(game("Rival", "Me"));
    expect((await library.open(first)).side).toBeNull();
    expect(await library.setOrientation(first, "black")).toBe("black");

    // Same name, other colour: the board turns to the user's side by itself.
    const second = await library.import(game("ME ", "Someone"));
    expect(await library.open(second)).toMatchObject({ side: "white", orientation: "white" });
    const third = await library.import(game("Someone", "Rival"));
    expect((await library.open(third)).side).toBeNull();

    const reloaded = await GameLibrary.load(dir);
    expect((await reloaded.open(first)).side).toBe("black");
    expect((await reloaded.open(second)).side).toBe("white");
  });

  it("never counts the sample game as the user's", async () => {
    const library = await GameLibrary.load(dir);
    expect(await library.setOrientation(SAMPLE_GAME_ID, "black")).toBeNull();
    const morphy = await library.import(game("Paul Morphy", "Someone"));
    expect((await library.open(morphy)).side).toBeNull();
  });

  it("takes a board flipped to Black in an older index as the user's side", async () => {
    const library = await GameLibrary.load(dir);
    const black = await library.import(game("Rival", "Me"));
    const white = await library.import(game("Me", "Rival 2"));
    const index = JSON.parse(await readFile(join(dir, "index.json"), "utf8"));
    for (const stored of Object.values(index.games) as Record<string, unknown>[]) delete stored.side;
    index.games[black].orientation = "black";
    await mkdir(dir, { recursive: true });
    await writeFile(join(dir, "index.json"), JSON.stringify(index));

    const reloaded = await GameLibrary.load(dir);
    expect((await reloaded.open(black)).side).toBe("black");
    // Unknown in the old index, but recognised by the name once the game is opened.
    expect((await reloaded.open(white)).side).toBe("white");
  });
});
