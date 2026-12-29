import {
  type Box,
  boxOf,
  circleSpot,
  hasRoom,
  type LabelFrame,
  type NameBox,
  placeNames,
  type Point,
  schoolFits,
} from "../scene/framing";
import { PLACE_IDS } from "../model/view";
import type { Layout } from "./measure";

/** The key of a name: a place by its id, the others by their number. */
export const circleKey = (index: number) => `circle-${index}`;
export const schoolKey = (index: number) => `school-${index}`;

/**
 * The names on the stage. They follow every frame of the scene, so they are
 * moved here, past React, which only says which names a view has.
 */
export class NameTags {
  readonly #elements = new Map<string, HTMLElement>();
  readonly #shown = new Set<string>();

  readonly #refs = new Map<string, (element: HTMLElement | null) => void>();

  /** The `ref` of the element of a name, the same one for every render. */
  ref(key: string): (element: HTMLElement | null) => void {
    let ref = this.#refs.get(key);
    if (!ref) {
      ref = (element) => {
        if (element) this.#elements.set(key, element);
        else {
          this.#elements.delete(key);
          this.#shown.delete(key);
        }
      };
      this.#refs.set(key, ref);
    }
    return ref;
  }

  get(key: string): HTMLElement | undefined {
    return this.#elements.get(key);
  }

  place(labels: LabelFrame, { boxes, obstacles }: Layout): void {
    const ids = PLACE_IDS.filter(
      (id) => labels.places[id] && this.#elements.has(id),
    );
    const schoolSize = Math.max(SCHOOL_SIZE, labels.placeSize);
    // Every size is set before the first one is read, and every one is read
    // before a name is moved: one layout for a frame.
    for (const id of ids) this.#resize(id, labels.placeSize);
    labels.circles.forEach((circle, index) => {
      // The second line of a circle has the size of the name of a place.
      if (circle) this.#resize(circleKey(index), circle.size, labels.placeSize);
    });
    labels.schools?.forEach((_, index) =>
      this.#resize(schoolKey(index), schoolSize),
    );

    const names = ids.map((id) => this.#measured(id, labels.places[id]!)!);
    const circles = labels.circles.map(
      (circle, index) => circle && this.#measured(circleKey(index), circle),
    );
    const schools = labels.schools?.map((school, index) =>
      this.#measured(schoolKey(index), school),
    );

    const taken: Box[] = [...obstacles];
    placeNames(names, obstacles, boxes).forEach((point, index) => {
      this.#put(ids[index]!, point).style.opacity = "1";
      taken.push(boxOf({ ...names[index]!, ...point }));
    });

    circles.forEach((circle, index) => {
      const key = circleKey(index);
      const spot =
        circle && circleSpot(circle, taken, boxes, this.#shown.has(key));
      if (spot) taken.push(this.#showName(key, spot));
      else this.#leaveOut(key);
    });
    schools?.forEach((school, index) => {
      const key = schoolKey(index);
      if (
        school &&
        schoolFits(school, school.width, boxes) &&
        hasRoom(school, taken, boxes, this.#shown.has(key))
      )
        taken.push(this.#showName(key, school));
      else this.#leaveOut(key);
    });
  }

  #showName(key: string, name: NameBox): Box {
    this.#shown.add(key);
    this.#put(key, name).style.visibility = "inherit";
    return boxOf(name);
  }

  #leaveOut(key: string): void {
    this.#shown.delete(key);
    const element = this.#elements.get(key);
    if (element) element.style.visibility = "hidden";
  }

  #resize(key: string, size: number, secondLine?: number): void {
    const style = this.#elements.get(key)?.style;
    if (!style) return;
    const font = `${size.toFixed(1)}px`;
    if (style.fontSize !== font) style.fontSize = font;
    if (secondLine === undefined) return;
    const second = `${secondLine.toFixed(1)}px`;
    if (style.getPropertyValue("--second-line") !== second)
      style.setProperty("--second-line", second);
  }

  /**
   * The name as this frame draws it. A size kept from another font size, or in
   * whole pixels, is not the one on the stage, and names then meet (#5154).
   */
  #measured(key: string, { x, y }: Point): NameBox | null {
    const box = this.#elements.get(key)?.getBoundingClientRect();
    return box ? { x, y, width: box.width, height: box.height } : null;
  }

  #put(key: string, { x, y }: Point): HTMLElement {
    const element = this.#elements.get(key)!;
    element.style.transform = `translate(${x.toFixed(1)}px, ${y.toFixed(1)}px) translate(-50%, -50%)`;
    return element;
  }
}

const SCHOOL_SIZE = 14;
