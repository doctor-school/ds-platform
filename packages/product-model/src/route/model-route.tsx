import { ProductModelPage } from "../ui";

export interface ModelRouteProps {
  /** Where the app serves the files of `./assets`, without a slash at the end. */
  readonly assetsPath: string;
}

/** The mount of `/model` (053). */
export function ModelRoute({ assetsPath }: ModelRouteProps) {
  return <ProductModelPage assetsPath={assetsPath} />;
}
