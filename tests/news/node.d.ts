declare module "node:child_process" {
  export function execFileSync(file: string, args: readonly string[]): unknown;
}
