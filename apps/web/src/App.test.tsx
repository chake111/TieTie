import "@testing-library/jest-dom/vitest";
import { cleanup, render, screen } from "@testing-library/react";
import { afterEach, expect, it } from "vitest";
import { App } from "./App";

afterEach(cleanup);

it("shows the TieTie home link, creation prompt and primary action", () => {
  render(<App />);

  expect(screen.getByRole("link", { name: "贴贴板首页" })).toHaveTextContent(
    "TieTie",
  );
  expect(
    screen.getByRole("heading", { name: /今天，想\s*贴点什么\s*？/, level: 1 }),
  ).toBeVisible();
  expect(screen.getByRole("button", { name: "新建白板" })).toBeEnabled();
  expect(
    screen.getByRole("textbox", {
      name: "白板链接或房间 ID，或最近访问的名称",
    }),
  ).toBeVisible();
});
