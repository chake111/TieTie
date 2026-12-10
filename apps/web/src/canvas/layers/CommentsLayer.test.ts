import { expect, it } from "vitest";
import { splitMentions } from "./CommentsLayer";

it("separates Unicode mentions while preserving HTML characters as plain text", () => {
  const message = "@小王，测试 <img src=x onerror=ignored> @call_me-2。";
  const parts = splitMentions(message);
  expect(
    parts.filter(({ mention }) => mention).map(({ value }) => value),
  ).toEqual(["@小王", "@call_me-2"]);
  expect(parts.map(({ value }) => value).join("")).toBe(message);
});
