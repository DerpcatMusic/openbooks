// Svelte ambient types (runes, *.svelte modules) for plain tsc/oxlint, which do not read SvelteKit's generated tsconfig.
/// <reference types="svelte" />
// svelte-check blanks svelte's own copy of this declaration in node_modules, so tsc and oxlint failed after it had run once.
declare module "*.svelte" {
  import type { SvelteComponent } from "svelte";
  import type { LegacyComponentType } from "svelte/legacy";
  const Comp: LegacyComponentType;
  type Comp = SvelteComponent;
  export default Comp;
}
