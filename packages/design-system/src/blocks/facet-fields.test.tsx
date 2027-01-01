import * as React from "react";
import { cleanup, render, screen, within } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import { afterEach, beforeAll, describe, expect, it, vi } from "vitest";

import { ChipFacet, ComboFacet, SwitchFacet } from "./facet-fields";

/**
 * 050 EARS-2, EARS-18 — what a field does on its own, whatever list composes
 * it. How the fields bind to a list and its URL is proved in `@ds/listing`.
 */
beforeAll(() => {
  // jsdom lacks the two layout APIs `cmdk` and the Radix popper call on mount.
  globalThis.ResizeObserver ??= class {
    observe() {}
    unobserve() {}
    disconnect() {}
  } as unknown as typeof ResizeObserver;
  Element.prototype.scrollIntoView ??= vi.fn();
});
afterEach(cleanup);

const CITIES = [
  { id: "kazan", label: "Казань" },
  { id: "omsk", label: "Омск" },
  { id: "tver", label: "Тверь" },
];

function City({ start }: { start: string[] }) {
  const [picked, setPicked] = React.useState(start);
  return (
    <ComboFacet
      facet="city"
      labels={{
        label: "Город",
        hint: "Только для очных событий",
        placeholder: "Любой город",
        addPlaceholder: "Добавить город",
      }}
      shared={{ emptyLabel: "Ничего не найдено", searchLabel: "Найти" }}
      options={CITIES}
      picked={picked.map((id) => ({
        id,
        label: CITIES.find((city) => city.id === id)!.label,
        onRemove: () => setPicked(picked.filter((value) => value !== id)),
      }))}
      onPick={(id) => setPicked([...picked, id])}
      removeFacet="Убрать"
    />
  );
}
const group = () => within(screen.getByRole("group", { name: "Город" }));

describe("ComboFacet", () => {
  it("050 EARS-18: the hint describes the field", () => {
    render(<City start={[]} />);
    expect(group().getByRole("combobox")).toHaveAccessibleDescription(
      "Только для очных событий",
    );
  });

  it("050 EARS-2: a picked value leaves the list and stands as a remove button, never a pressed toggle", async () => {
    render(<City start={["kazan"]} />);
    const chip = group().getByRole("button", { name: "Убрать: Казань" });
    expect(chip).not.toHaveAttribute("aria-pressed");
    await userEvent.click(group().getByRole("combobox"));
    expect(
      (await screen.findAllByRole("option")).map((item) => item.textContent),
    ).toEqual(["Омск", "Тверь"]);
    await userEvent.click(screen.getByRole("option", { name: "Омск" }));
    expect(
      group().getByRole("button", { name: "Убрать: Омск", hidden: true }),
    ).toBeInTheDocument();
  });

  it("050 EARS-18: removing a chip moves focus to the next chip, then to the field, never to the document", async () => {
    render(<City start={["kazan", "omsk"]} />);
    await userEvent.click(
      group().getByRole("button", { name: "Убрать: Казань" }),
    );
    const next = group().getByRole("button", { name: "Убрать: Омск" });
    expect(next).toHaveFocus();
    await userEvent.click(next);
    expect(group().getByRole("combobox")).toHaveFocus();
  });
});

describe("ChipFacet and SwitchFacet", () => {
  it("019 EARS-7: an applied value the facet does not offer stays a selected chip under its name, else its value", async () => {
    const onToggle = vi.fn();
    render(
      <ChipFacet
        label="Вид"
        options={[{ id: "club", label: "Клуб" }]}
        values={["old", "raw"]}
        names={[{ id: "old", label: "Старый вид" }]}
        onToggle={onToggle}
      />,
    );
    expect(
      screen.getAllByRole("button").map((chip) => chip.textContent),
    ).toEqual(["Клуб", "Старый вид", "raw"]);
    await userEvent.click(
      screen.getByRole("button", { name: "Старый вид", pressed: true }),
    );
    expect(onToggle).toHaveBeenCalledWith("old");
  });

  it("050 EARS-2: the switch says on and off", async () => {
    const onChange = vi.fn();
    render(
      <SwitchFacet label="Только с НМО" checked={false} onChange={onChange} />,
    );
    await userEvent.click(screen.getByLabelText("Только с НМО"));
    expect(onChange).toHaveBeenCalledWith(true);
  });
});
