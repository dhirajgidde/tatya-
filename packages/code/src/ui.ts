import { createInterface } from "node:readline";

/**
 * Ask user to confirm a dangerous tool call. Returns true if approved.
 */
export async function confirmAction(toolName: string, description: string): Promise<boolean> {
  console.log("");
  console.log(`  \x1b[33m\u{1F527} ${toolName}\x1b[0m`);
  console.log(`  \x1b[90m${description}\x1b[0m`);

  return new Promise((resolve) => {
    const rl = createInterface({ input: process.stdin, output: process.stdout });
    rl.question("  \x1b[33mAllow? [y/N] \x1b[0m", (answer) => {
      rl.close();
      const normalized = answer.trim().toLowerCase();
      const approved = normalized === "y" || normalized === "yes";
      if (approved) {
        console.log("  \x1b[90m\u2713 Approved\x1b[0m");
      } else {
        console.log("  \x1b[90m\u2717 Denied\x1b[0m");
      }
      resolve(approved);
    });
  });
}

/**
 * Show diff preview and ask for confirmation.
 */
export async function confirmDiff(diffOutput: string): Promise<boolean> {
  console.log("");
  console.log(diffOutput);
  return confirmAction("write_file_with_diff", "Apply these changes?");
}

/**
 * Display tool execution output.
 */
export function showToolOutput(toolName: string, output: string, isError: boolean): void {
  const maxLines = 30;
  const lines = output.split("\n");
  const truncated = lines.length > maxLines;
  const display = truncated ? lines.slice(0, maxLines).join("\n") + `\n  ... (${lines.length - maxLines} more lines)` : output;

  if (isError) {
    console.log(`  \x1b[31m\u2717 ${toolName} error:\x1b[0m`);
  } else {
    console.log(`  \x1b[90m\u2713 ${toolName}\x1b[0m`);
  }
  if (display.trim()) {
    // Indent output
    const indented = display.split("\n").map(l => `    ${l}`).join("\n");
    console.log(`\x1b[90m${indented}\x1b[0m`);
  }
}
