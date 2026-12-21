import { describe, expect, it } from "vitest";
import { modelLabel } from "./Chat.tsx";

describe("modelLabel", () => {
  it("turns model ids into short names", () => {
    expect(modelLabel("claude-opus-5-5")).toBe("Opus 5.5");
    expect(modelLabel("claude-sonnet-5-5-20261001")).toBe("Sonnet 5.5");
    expect(modelLabel("claude-fable-5")).toBe("Fable 5");
    expect(modelLabel("some-custom-model")).toBe("some-custom-model");
    expect(modelLabel(null)).toBeNull();
  });
});
