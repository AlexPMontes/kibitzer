import { mkdtemp, readFile, rm } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { afterEach, beforeEach, expect, test, vi } from "vitest";
import type { GameReview } from "../../shared/protocol.ts";
import { QuickReviews } from "./quickReviews.ts";

const MATE = "1. e4 e5 2. Bc4 Nc6 3. Qh5 Nf6 4. Qxf7# 1-0";
const NODES = 2_000;
let dir: string;

beforeEach(async () => {
  dir = await mkdtemp(join(tmpdir(), "kibitzer-quick-"));
});
afterEach(() => rm(dir, { recursive: true, force: true, maxRetries: 5 }));

const load = (onReview: (id: string, review: GameReview) => void, paused = () => false) =>
  QuickReviews.load({ file: join(dir, "quick.json"), nodes: NODES, paused, onReview });

test("looks at each game once, in order, and skips the ones it cannot read", { timeout: 30_000 }, async () => {
  const seen: string[] = [];
  const quick = await load((id) => seen.push(id));
  quick.request([
    { id: "a", pgn: MATE },
    { id: "broken", pgn: "1. e9" },
    { id: "b", pgn: "1. e4 e5 *" },
  ]);
  await quick.finished();
  expect(seen).toEqual(["a", "b"]);
  const { a } = quick.of(["a", "broken"]);
  expect(a).toMatchObject({ done: 8, black: { blunder: 1 } });
  expect(a!.accuracy!.white).toBeGreaterThan(a!.accuracy!.black!);
  expect(quick.of(["broken"])).toEqual({});

  // Another run finds them saved.
  const again = vi.fn();
  const next = await load(again);
  next.request([{ id: "a", pgn: MATE }]);
  await next.finished();
  expect(again).not.toHaveBeenCalled();
  expect(next.of(["a"])).toEqual({ a });
  expect(JSON.parse(await readFile(join(dir, "quick.json"), "utf8"))).toMatchObject({ nodes: NODES });
});

test("waits while the user needs the processor, and stops at once", async () => {
  const onReview = vi.fn();
  const quick = await load(onReview, () => true);
  quick.request([{ id: "a", pgn: MATE }]);
  await new Promise((resolve) => setTimeout(resolve, 200));
  await quick.stop();
  expect(onReview).not.toHaveBeenCalled();
});
