import { HOME, parentOf, type Route } from "./route";

/** One view's place; history and its arrows belong to Obsidian. */
export class Navigator {
  route = $state.raw<Route>(HOME);

  constructor(private readonly go: (route: Route, replace: boolean) => void) {}

  open(route: Route): void {
    this.go(route, false);
  }

  /** Changes the route without a new history entry, e.g. when stepping through a list. */
  replace(route: Route): void {
    this.go(route, true);
  }

  back(): boolean {
    const parent = parentOf(this.route);
    if (parent) this.open(parent);
    return parent !== null;
  }
}
