import "@testing-library/jest-dom/vitest";
import { cleanup, render, screen } from "@testing-library/react";
import { afterEach, expect, it } from "vitest";
import { App } from "./App";

afterEach(cleanup);

it("renders the TieTie heading in the browser DOM", () => {
  render(<App />);

  expect(screen.getByRole("heading", { name: "贴贴板" })).toBeVisible();
});
