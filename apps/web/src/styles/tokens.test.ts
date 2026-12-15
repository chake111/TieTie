import { expect, it } from "vitest";
import {
  CARD_TONES,
  ZONE_TONES,
  STROKE_TONES,
  FONT_SIZES,
} from "@tietie/shared";
import css from "./tokens.css?raw";

it("renders the shared palette and text sizes with the static CSS classes", () => {
  const style = document.createElement("style");
  style.textContent = css;
  document.head.append(style);
  const sample = document.createElement("div");
  document.body.append(sample);
  function check(name: string, property: string, value: string) {
    sample.className = name;
    expect(
      getComputedStyle(sample).getPropertyValue(property).trim().toLowerCase(),
      name + " " + property,
    ).toBe(value.toLowerCase());
  }
  try {
    for (const tone of Object.values(CARD_TONES))
      check(tone.className, "--card-fill", tone.fill);
    for (const tone of Object.values(ZONE_TONES)) {
      check(tone.className, "--zone-fill", tone.fill);
      check(tone.className, "--zone-border", tone.border);
    }
    for (const [key, tone] of Object.entries(STROKE_TONES))
      check("tone-arrow-" + key, "--card-fill", tone.color);
    for (const size of Object.values(FONT_SIZES)) {
      check(size.className, "font-size", size.pixels + "px");
      check(size.className, "line-height", String(size.lineHeight));
    }
  } finally {
    sample.remove();
    style.remove();
  }
});
