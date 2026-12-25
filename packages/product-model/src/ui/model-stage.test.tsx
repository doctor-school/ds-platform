import { act, fireEvent, render, screen, within } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";

import { BUTTON_COPY, PAGE_COPY, PEOPLE, PLACES, STEPS } from "../copy";
import type { View } from "../model/view";
import type { Orbit } from "../scene/framing";
import type { WorldOptions } from "../scene/world";
import { ProductModelPage } from "./index";

/**
 * 053 EARS-2, EARS-4…EARS-9, EARS-11: the life of the stage and its input. The
 * scene is a stand-in that notes what it is asked for; the real one, the sizes
 * and the gestures of a real browser are proved by the browser scenarios.
 */
const scene = vi.hoisted(() => ({
  load: vi.fn<(path: string, signal: AbortSignal) => Promise<object>>(),
  worlds: [] as FakeWorld[],
}));

class FakeWorld {
  shown: { view: View; orbit: Orbit | undefined; instant: boolean }[] = [];
  running = false;
  disposed = false;
  flying = false;
  under: string | null = null;
  constructor(readonly options: WorldOptions) {
    scene.worlds.push(this);
  }
  show(
    view: View,
    _boxes: object,
    { orbit, instant }: { orbit?: Orbit; instant?: boolean },
  ) {
    this.shown.push({ view, orbit, instant: instant ?? false });
  }
  start() {
    this.running = true;
  }
  stop() {
    this.running = false;
  }
  dispose() {
    this.disposed = true;
    this.running = false;
  }
  placeAt() {
    return this.under;
  }
  setPointer() {}
  setPixelRatio() {}
  setReducedMotion() {}
}

vi.mock("../scene/world", () => ({
  loadSceneAssets: scene.load,
  World: FakeWorld,
}));

/** Lets the test say what is in view. */
let seen: ((inView: boolean) => void)[] = [];
let storyTop = 768;
let webgl = true;

beforeEach(() => {
  scene.worlds.length = 0;
  scene.load.mockReset().mockResolvedValue({});
  seen = [];
  storyTop = window.innerHeight;
  webgl = true;
  vi.stubGlobal("DecompressionStream", class {});
  vi.stubGlobal("matchMedia", () => ({
    matches: false,
    addEventListener() {},
    removeEventListener() {},
  }));
  vi.stubGlobal(
    "ResizeObserver",
    class {
      observe() {}
      disconnect() {}
    },
  );
  vi.stubGlobal(
    "IntersectionObserver",
    class {
      constructor(callback: IntersectionObserverCallback) {
        seen.push((isIntersecting) =>
          callback(
            [{ isIntersecting } as IntersectionObserverEntry],
            {} as IntersectionObserver,
          ),
        );
      }
      observe() {}
      disconnect() {}
    },
  );
  vi.spyOn(HTMLCanvasElement.prototype, "getContext").mockImplementation(
    () => (webgl ? { getExtension: () => null } : null) as never,
  );
  vi.spyOn(Element.prototype, "getBoundingClientRect").mockImplementation(
    function (this: Element) {
      const top = this.querySelector("ol") ? storyTop : 0;
      return new DOMRect(0, top, 100, 20);
    },
  );
  vi.spyOn(console, "warn").mockImplementation(() => {});
  window.history.replaceState(null, "", "/model");
});
afterEach(() => {
  vi.restoreAllMocks();
  vi.unstubAllGlobals();
});

const stage = () => screen.getByTestId("product-model-stage");
const world = () => scene.worlds.at(-1)!;
const lastShown = () => world().shown.at(-1)!;
const button = (name: string) => screen.getByRole("button", { name });
const switcher = () =>
  within(screen.getByRole("group", { name: PAGE_COPY.switchLabel }));
const story = () => screen.queryByText(STEPS[5]!.title);

/** The page with its scene built; the first frame comes with `drawFirst`. */
async function open(address = "/model") {
  window.history.replaceState(null, "", address);
  render(<ProductModelPage assetsPath="/model" />);
  await act(async () => {
    await vi.waitFor(() => expect(scene.worlds).toHaveLength(1));
  });
  act(() => seen.at(-1)?.(true));
}
const drawFirst = () => act(() => world().options.onFirstFrame?.());
async function openModel(address?: string) {
  await open(address);
  drawFirst();
  expect(stage()).toHaveAttribute("data-state", "model");
}

describe("053 the life of the stage", () => {
  it("EARS-2: the model takes the place of the poster and the story at its first frame", async () => {
    await open();
    expect(stage()).toHaveAttribute("data-state", "text");
    expect(story()).toBeInTheDocument();
    drawFirst();
    expect(stage()).toHaveAttribute("data-state", "model");
    expect(story()).toBeNull();
    expect(screen.queryByAltText(PAGE_COPY.posterAlt)).not.toBeVisible();
    expect(
      screen.getByRole("img", { name: PAGE_COPY.modelAlt }),
    ).toBeInTheDocument();
    expect(screen.getAllByRole("heading", { level: 1 })).toHaveLength(1);
  });

  it("EARS-2: a story in view keeps its place until the stage alone is in view", async () => {
    storyTop = window.innerHeight - 40;
    await open();
    drawFirst();
    expect(story()).toBeInTheDocument();
    expect(world().running).toBe(false);
    storyTop = window.innerHeight;
    fireEvent.scroll(window);
    expect(story()).toBeNull();
  });

  it("EARS-2: a story that holds the selection keeps its place", async () => {
    await open();
    const range = document.createRange();
    range.selectNodeContents(story()!);
    document.getSelection()?.addRange(range);
    drawFirst();
    expect(story()).toBeInTheDocument();
    document.getSelection()?.removeAllRanges();
    fireEvent(document, new Event("selectionchange"));
    expect(story()).toBeNull();
  });

  it.each([
    ["WebGL", () => void (webgl = false)],
    [
      "DecompressionStream",
      () => vi.stubGlobal("DecompressionStream", undefined),
    ],
  ])(
    "EARS-2: without %s nothing is loaded and the text stays",
    async (_, lose) => {
      lose();
      render(<ProductModelPage assetsPath="/model" />);
      await act(async () => {});
      expect(scene.load).not.toHaveBeenCalled();
      expect(story()).toBeInTheDocument();
      expect(screen.queryAllByRole("button")).toHaveLength(0);
    },
  );

  it("EARS-2: a refused model file leaves the text, with no message and no button", async () => {
    scene.load.mockRejectedValue(new Error("the model file answered 404"));
    render(<ProductModelPage assetsPath="/model" />);
    await act(async () => {
      await vi.waitFor(() => expect(console.warn).toHaveBeenCalled());
    });
    expect(story()).toBeInTheDocument();
    expect(screen.queryAllByRole("button")).toHaveLength(0);
    expect(screen.queryByRole("alert")).toBeNull();
    expect(stage()).toHaveAttribute("data-state", "text");
  });

  it("EARS-2: the first file that fails ends the loading of the others", async () => {
    scene.load.mockRejectedValue(new Error("a shadow picture is refused"));
    render(<ProductModelPage assetsPath="/model" />);
    await act(async () => {
      await vi.waitFor(() => expect(console.warn).toHaveBeenCalledOnce());
    });
    expect(scene.load.mock.calls[0]?.[1].aborted).toBe(true);
  });

  it("EARS-2/9: a lost context brings the text back, and the focus of the stage goes to the heading", async () => {
    await openModel("/model?view=case-3");
    button(BUTTON_COPY.next).focus();
    act(() => world().options.onContextLost?.());
    expect(stage()).toHaveAttribute("data-state", "text");
    expect(story()).toBeInTheDocument();
    expect(screen.getByAltText(PAGE_COPY.posterAlt)).toBeVisible();
    expect(screen.queryAllByRole("button")).toHaveLength(0);
    expect(screen.getByRole("heading", { level: 1 })).toHaveFocus();
    expect(world().disposed).toBe(true);
  });

  it("EARS-11: frames are drawn only for a stage in view on a visible page", async () => {
    await openModel();
    act(() => seen.at(-1)?.(true));
    expect(world().running).toBe(true);
    act(() => seen.at(-1)?.(false));
    expect(world().running).toBe(false);
    act(() => seen.at(-1)?.(true));
    const hidden = vi
      .spyOn(document, "visibilityState", "get")
      .mockReturnValue("hidden");
    fireEvent(document, new Event("visibilitychange"));
    expect(world().running).toBe(false);
    hidden.mockReturnValue("visible");
    fireEvent(document, new Event("visibilitychange"));
    expect(world().running).toBe(true);
  });
});

describe("053 the ways to look", () => {
  it("EARS-4: the case goes from step 1 to step 11 and back to the whole picture", async () => {
    const user = userEvent.setup();
    await openModel();
    await user.click(button("Один случай"));
    expect(button(BUTTON_COPY.back)).toBeDisabled();
    for (const [index, step] of STEPS.entries()) {
      const card = within(screen.getByTestId("product-model-card"));
      expect(card.getByRole("heading", { level: 2 })).toHaveTextContent(
        step.title.replace("\u00a0", " "),
      );
      expect(card.getByText(step.part)).toBeInTheDocument();
      expect(card.getByRole("progressbar")).toHaveAttribute(
        "aria-valuenow",
        String(index + 1),
      );
      expect(window.location.search).toBe(`?view=case-${index + 1}`);
      const last = index === STEPS.length - 1;
      await user.click(
        card.getByRole("button", {
          name: last ? BUTTON_COPY.whole : BUTTON_COPY.next,
        }),
      );
    }
    expect(screen.queryByTestId("product-model-card")).toBeNull();
    expect(window.location.search).toBe("");
    expect(switcher().getByRole("button", { pressed: true })).toHaveFocus();
  });

  it("EARS-5: «Чьими глазами» opens the doctor, then keeps the last person", async () => {
    const user = userEvent.setup();
    await openModel();
    await user.click(button("Чьими глазами"));
    const people = within(
      within(screen.getByTestId("product-model-card")).getByRole("group"),
    );
    expect(people.getByRole("button", { pressed: true })).toHaveTextContent(
      "Врач",
    );
    await user.click(people.getByRole("button", { name: "Команда" }));
    for (const answer of PEOPLE.team.answers)
      expect(screen.getByText(answer)).toBeInTheDocument();
    expect(
      [...stage().querySelectorAll("[data-place]")].map((name) =>
        name.getAttribute("data-place"),
      ),
    ).toEqual(["book", "club", "council", "fund", "workshop"]);
    await user.click(switcher().getByRole("button", { name: "Вся картина" }));
    await user.click(button("Чьими глазами"));
    expect(window.location.search).toBe("?view=team");
  });

  it("EARS-6/9: the name of a place opens its card, and closing it gives the focus back", async () => {
    const user = userEvent.setup();
    await openModel();
    await user.click(button(PLACES.fund.name));
    expect(screen.getByText(PLACES.fund.text)).toBeInTheDocument();
    expect(
      screen.getByRole("heading", { level: 2, name: PLACES.fund.name }),
    ).toHaveFocus();
    expect(switcher().getByRole("button", { pressed: true })).toHaveTextContent(
      "Вся картина",
    );
    await user.click(
      within(screen.getByTestId("product-model-card")).getByRole("button"),
    );
    expect(button(PLACES.fund.name)).toHaveFocus();
  });

  it("EARS-6: a press on the scene opens the place under it, a press that moved the model opens nothing", async () => {
    await openModel();
    world().under = "clinic";
    const scenery = screen.getByRole("img", { name: PAGE_COPY.modelAlt });
    stage().setPointerCapture = vi.fn();
    const press = {
      pointerId: 1,
      pointerType: "mouse",
      button: 0,
      buttons: 1,
    };
    fireEvent.pointerDown(scenery, { ...press, clientX: 50, clientY: 50 });
    fireEvent.pointerMove(scenery, { ...press, clientX: 90, clientY: 50 });
    fireEvent.pointerUp(scenery, { ...press, clientX: 90, clientY: 50 });
    fireEvent.click(scenery, { detail: 1 });
    expect(lastShown().orbit?.az).toBeCloseTo(-8.8);
    expect(screen.queryByTestId("product-model-card")).toBeNull();

    fireEvent.pointerDown(scenery, { ...press, clientX: 50, clientY: 50 });
    fireEvent.pointerMove(scenery, { ...press, clientX: 53, clientY: 50 });
    fireEvent.pointerUp(scenery, { ...press, clientX: 53, clientY: 50 });
    fireEvent.click(scenery, { detail: 1 });
    expect(screen.getByText(PLACES.clinic.text)).toBeInTheDocument();
    expect(lastShown().orbit?.az).toBe(0);
  });

  it("EARS-7: an opened link shows its view at once and leaves the focus alone", async () => {
    await openModel("/model?utm_source=letter&view=place-phone#top");
    expect(world().shown[0]).toMatchObject({
      view: { kind: "place", place: "phone" },
      instant: true,
    });
    expect(document.body).toHaveFocus();
    fireEvent.keyDown(stage(), { key: "Escape" });
    expect(window.location.search + window.location.hash).toBe(
      "?utm_source=letter#top",
    );
    expect(lastShown()).toMatchObject({
      view: { kind: "whole" },
      instant: false,
    });
  });

  it("EARS-7: a change of view adds nothing to the history", async () => {
    const user = userEvent.setup();
    const before = window.history.length;
    await openModel();
    await user.click(button("Один случай"));
    await user.click(button(BUTTON_COPY.next));
    expect(window.history.length).toBe(before);
  });
});

describe("053 the input", () => {
  it("EARS-8: a plain wheel is left to the page, Ctrl + wheel zooms the model, and none over the card", async () => {
    await openModel("/model?view=place-book");
    const shown = () => world().shown.length;
    const before = shown();
    const card = screen.getByTestId("product-model-card");
    expect(fireEvent.wheel(stage(), { deltaY: 100 })).toBe(true);
    expect(fireEvent.wheel(card, { deltaY: 100, ctrlKey: true })).toBe(true);
    expect(shown()).toBe(before);
    expect(fireEvent.wheel(stage(), { deltaY: -100, ctrlKey: true })).toBe(
      false,
    );
    expect(lastShown().orbit?.zoom).toBeGreaterThan(1);
  });

  it("EARS-8: a finger turns the model to the sides only, and two of them zoom it", async () => {
    await openModel();
    stage().setPointerCapture = vi.fn();
    const touch = (id: number, clientX: number, clientY: number) => ({
      pointerId: id,
      pointerType: "touch",
      buttons: 1,
      clientX,
      clientY,
    });
    fireEvent.pointerDown(stage(), touch(1, 100, 100));
    fireEvent.pointerMove(stage(), touch(1, 140, 130));
    expect(lastShown().orbit).toMatchObject({ el: 0, zoom: 1 });
    expect(lastShown().orbit?.az).toBeCloseTo(-8.8);
    fireEvent.pointerDown(stage(), touch(2, 240, 130));
    fireEvent.pointerMove(stage(), touch(2, 340, 130));
    expect(lastShown().orbit?.zoom).toBeCloseTo(2);
  });

  it("EARS-8: a mouse released outside the stage before it turned the model turns nothing on its return", async () => {
    await openModel();
    stage().setPointerCapture = vi.fn();
    const mouse = (buttons: number, clientX: number) => ({
      pointerId: 1,
      pointerType: "mouse",
      buttons,
      clientX,
      clientY: 50,
    });
    fireEvent.pointerDown(stage(), mouse(1, 2));
    const before = world().shown.length;
    fireEvent.pointerMove(stage(), mouse(0, 40));
    fireEvent.pointerMove(stage(), mouse(0, 80));
    // Nor with a button pressed elsewhere: this press is over.
    fireEvent.pointerMove(stage(), mouse(1, 90));
    expect(world().shown).toHaveLength(before);
    expect(stage().setPointerCapture).not.toHaveBeenCalled();

    fireEvent.pointerDown(stage(), mouse(1, 50));
    fireEvent.pointerMove(stage(), mouse(1, 90));
    expect(lastShown().orbit?.az).toBeCloseTo(-8.8);
  });

  it("EARS-9: the arrows and Escape act inside the stage, and other keys stay with the page", async () => {
    await openModel();
    const key = (name: string) =>
      fireEvent.keyDown(switcher().getAllByRole("button")[0]!, { key: name });
    expect(key("ArrowLeft")).toBe(true);
    expect(key("ArrowDown")).toBe(true);
    expect(key("ArrowRight")).toBe(false);
    expect(window.location.search).toBe("?view=case-1");
    expect(key("ArrowLeft")).toBe(true);
    fireEvent.keyDown(document.body, { key: "ArrowRight" });
    expect(window.location.search).toBe("?view=case-1");
    expect(key("Escape")).toBe(false);
    expect(window.location.search).toBe("");
  });

  it("EARS-9: on step 1 the focus of «Назад» goes to «Дальше»", async () => {
    const user = userEvent.setup();
    await openModel("/model?view=case-2");
    await user.click(button(BUTTON_COPY.back));
    expect(button(BUTTON_COPY.next)).toHaveFocus();
  });

  it("EARS-9: the focus of a control that is gone goes to what has come", async () => {
    await openModel();
    button(PLACES.practice.name).focus();
    fireEvent.keyDown(button(PLACES.practice.name), { key: "ArrowRight" });
    expect(stage()).toContainElement(document.activeElement as HTMLElement);
    expect(button(BUTTON_COPY.next)).toHaveFocus();
  });

  it("EARS-9: a changed card is announced", async () => {
    await openModel("/model?view=case-1");
    const card = screen.getByTestId("product-model-card");
    expect(card.closest("[aria-live=polite]")).not.toBeNull();
    expect(button(BUTTON_COPY.next).closest("[aria-live]")).toHaveAttribute(
      "aria-live",
      "off",
    );
  });
});
