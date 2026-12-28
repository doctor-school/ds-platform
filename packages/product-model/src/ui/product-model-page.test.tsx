import { renderToStaticMarkup } from "react-dom/server";
import { describe, expect, it } from "vitest";

import { POSTER_FILE, POSTER_TALL_FILE, SCENE_BLUE } from "../assets";
import { PAGE_COPY, STEPS, SWITCH_COPY } from "../copy";
import { ProductModelPage } from "./index";

/** 053 V-2: what the HTML of the page carries before any script runs. */
function served(): HTMLElement {
  const root = document.createElement("div");
  root.innerHTML = renderToStaticMarkup(
    <ProductModelPage assetsPath="/model" />,
  );
  return root;
}

describe("053 the page as the server sends it", () => {
  it("EARS-2: the HTML holds the one heading, the lead and the label", () => {
    const page = served();
    const headings = [...page.querySelectorAll("h1")];
    expect(headings.map((h) => h.textContent)).toEqual([PAGE_COPY.heading]);
    expect(page.textContent).toContain(PAGE_COPY.lead);
    expect(page.textContent).toContain(PAGE_COPY.label);
  });

  it("EARS-2: the HTML holds the poster, wide and tall, on the blue of the scene", () => {
    const page = served();
    const image = page.querySelector("picture img");
    expect(image?.getAttribute("src")).toBe(`/model/${POSTER_FILE}`);
    expect(image?.getAttribute("alt")).toBe(PAGE_COPY.posterAlt);
    expect(page.querySelector("picture source")?.getAttribute("srcset")).toBe(
      `/model/${POSTER_TALL_FILE}`,
    );
    expect(page.innerHTML).toContain(SCENE_BLUE);
  });

  it("EARS-2: the HTML holds the eleven steps in order, under the parts of the way", () => {
    const page = served();
    const items = [...page.querySelectorAll("ol > li")];
    expect(items.map((item) => item.querySelector("h3")?.textContent)).toEqual(
      STEPS.map((step) => step.title),
    );
    items.forEach((item, index) => {
      expect(item.textContent).toContain(STEPS[index]?.text);
      expect(item.textContent).toContain(String(index + 1));
    });
    expect(
      [...page.querySelectorAll("h2")].map((part) => part.textContent),
    ).toEqual(["Круг врачей", "Круг партнёров", "Дальше"]);
  });

  it("EARS-2: the HTML has no switch and no other button", () => {
    const page = served();
    expect(page.querySelectorAll("button, [role=group]")).toHaveLength(0);
    expect(page.textContent).not.toContain(SWITCH_COPY.people);
    expect(
      page
        .querySelector("[data-testid=product-model-stage]")
        ?.getAttribute("data-state"),
    ).toBe("text");
  });
});
