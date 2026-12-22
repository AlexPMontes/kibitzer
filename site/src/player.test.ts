import { describe, expect, it } from "vitest";
import { PARTS } from "./director.ts";
import { Player } from "./player.ts";
import { LENGTH } from "./timeline.ts";

/** Seconds until it stops, and where. */
function run(player: Player, at: number): { at: number; seconds: number } {
  let seconds = 0;
  while (player.playing) {
    at = player.advance(at, 0.01, false);
    seconds += 0.01;
  }
  return { at, seconds };
}

describe("going through the story by parts", () => {
  it("ends where the page does", () => expect(PARTS.at(-1)!.at).toBe(LENGTH));

  it("stops at the next part, and at the previous one", () => {
    const player = new Player();
    player.next(0);
    expect(run(player, 0).at).toBe(PARTS[1].at);
    player.back(PARTS[1].at);
    expect(run(player, PARTS[1].at).at).toBe(0);
  });

  it("runs fast when asked again, and goes one part further when asked once more", () => {
    const player = new Player();
    player.next(0);
    const normal = run(player, 0).seconds;
    player.next(0);
    player.next(0.1);
    const fast = run(player, 0.1);
    expect(fast.at).toBe(PARTS[1].at);
    expect(fast.seconds).toBeLessThan(normal / 4);
    player.next(0);
    player.next(0.1);
    player.next(0.2);
    expect(run(player, 0.2).at).toBe(PARTS[2].at);
  });

  it("does nothing past the end, and jumps when there is to be no motion", () => {
    const player = new Player();
    player.next(LENGTH);
    expect(player.playing).toBe(false);
    player.next(0);
    expect(player.advance(0, 0.01, true)).toBe(PARTS[1].at);
  });
});
