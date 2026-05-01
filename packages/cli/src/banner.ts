import { accent, muted } from "./theme.js";

const BANNER = `
  _____     _     _____ __   __    _
 |_   _|   / \\   |_   _|\\ \\ / /   / \\
   | |    / _ \\    | |   \\ V /   / _ \\
   | |   / ___ \\   | |    | |   / ___ \\
   |_|  /_/   \\_\\  |_|    |_|  /_/   \\_\\
`;

export function showBanner(version: string, provider: string, model: string): void {
  console.log(accent(BANNER));
  console.log(muted(`  v${version}  ${provider}/${model}`));
  console.log("");
}
