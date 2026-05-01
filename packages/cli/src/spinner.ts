import ora, { type Ora } from "ora";
import { accent } from "./theme.js";

export function createSpinner(text: string): Ora {
  return ora({
    text: accent(text),
    spinner: "dots",
  });
}

export async function withSpinner<T>(text: string, fn: () => Promise<T>): Promise<T> {
  const spinner = createSpinner(text);
  spinner.start();
  try {
    const result = await fn();
    spinner.succeed();
    return result;
  } catch (err) {
    spinner.fail();
    throw err;
  }
}
