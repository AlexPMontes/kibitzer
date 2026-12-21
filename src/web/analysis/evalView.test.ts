import { describe, expect, it } from "vitest";
import type { Evaluation } from "../../shared/classify.ts";
import { areaPath, evalBarLabel, evalText, graphSegments, plyAtX } from "./evalView.ts";

const cp = (value: number): Evaluation => ({ kind: "cp", cp: value });

describe("evaluation bar and graph", () => {
  it("labels the bar at the end of the side that is better", () => {
    expect(evalBarLabel(cp(169))).toEqual({ text: "1.7", side: "white" });
    expect(evalBarLabel(cp(-32))).toEqual({ text: "0.3", side: "black" });
    expect(evalBarLabel({ kind: "mate", moves: -3 })).toEqual({ text: "M3", side: "black" });
    expect(evalBarLabel({ kind: "over", winner: null })).toEqual({ text: "½-½", side: "white" });
    expect(evalText(cp(-169))).toBe("-1.69");
    expect(evalText({ kind: "mate", moves: 4 })).toBe("#4");
  });

  it("draws higher when White is better and splits the curve where analysis is missing", () => {
    const segments = graphSegments([cp(0), cp(300), null, cp(-300), { kind: "over", winner: "black" }], 400, 100);
    expect(segments).toHaveLength(2);
    expect(segments[0]![0]).toEqual({ ply: 0, x: 0, y: 50 });
    expect(segments[0]![1]!.y).toBeLessThan(50);
    expect(segments[1]!.map((point) => point.ply)).toEqual([3, 4]);
    expect(segments[1]![1]).toEqual({ ply: 4, x: 400, y: 100 });
    expect(areaPath(segments[0]!, 100)).toMatch(/^M0\.0,100L0\.0,50\.0L100\.0,\d+\.\dL100\.0,100Z$/);
  });

  it("maps the pointer to the nearest ply", () => {
    expect(plyAtX(0, 300, 60)).toBe(0);
    expect(plyAtX(152, 300, 60)).toBe(30);
    expect(plyAtX(999, 300, 60)).toBe(60);
    expect(plyAtX(-5, 300, 60)).toBe(0);
  });
});
