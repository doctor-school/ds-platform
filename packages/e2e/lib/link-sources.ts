/**
 * The pages the link walk reads links from (staging/regression-contour tech spec
 * §6.3): exactly the ones the route walk and the navigation walk open, so a new
 * route or menu item brings its links along with no edit to any list.
 */
import type { HostId } from "../hosts.js";
import {
  itemsFor,
  type NavigationModel,
  type Visitor,
} from "../navigation-model.js";
import { directVisitAnswer, resolveRoute } from "../route-params.js";
import { isDynamic } from "./routes.js";

export interface LinkSource {
  /** The route pattern or the menu address: the stable name of the test. */
  readonly name: string;
  readonly address: string;
  /** What the address answers: 200, or the status its route declares. */
  readonly status: number;
}

/**
 * One source per address. A dynamic route with no `route-params.ts` entry has no
 * address to read; it is already a failing test of the route walk, by name.
 */
export function linkSources(
  host: HostId,
  routes: readonly string[],
  model: NavigationModel,
  visitor: Visitor,
): LinkSource[] {
  const sources = new Map<string, LinkSource>();
  for (const pattern of routes) {
    const address = isDynamic(pattern) ? resolveRoute(host, pattern) : pattern;
    if (address === undefined || sources.has(address)) continue;
    const status = directVisitAnswer(host, pattern)?.status ?? 200;
    sources.set(address, { name: pattern, address, status });
  }
  for (const { href } of itemsFor(model, visitor))
    if (!sources.has(href))
      sources.set(href, { name: href, address: href, status: 200 });
  return [...sources.values()];
}
