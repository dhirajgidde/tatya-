import { exec } from "node:child_process";
import { platform } from "node:os";
import { truncateOutput } from "./system-tools.js";

// --- Types ---

export interface PackageManagerOptions {
  /** Privilege escalation method: "sudo" | "doas" | "pkexec" (default: "sudo") */
  sudoMethod?: string;
  /** Package names that must never be installed/removed */
  blockedPackages?: string[];
  /** Restrict detection to specific managers (e.g. ["apt", "brew"]) */
  allowedManagers?: string[];
}

interface PackageManager {
  name: string;
  search: (pkg: string) => string;
  info: (pkg: string) => string;
  install: (pkg: string, sudo: string) => string;
  remove: (pkg: string, sudo: string) => string;
  update: (pkg: string | undefined, sudo: string) => string;
  list: (filter?: string) => string;
}

// --- Package manager definitions ---

const MANAGERS: Record<string, PackageManager> = {
  apt: {
    name: "apt",
    search: (pkg) => `apt search ${pkg}`,
    info: (pkg) => `apt show ${pkg}`,
    install: (pkg, sudo) => `${sudo} apt install -y ${pkg}`,
    remove: (pkg, sudo) => `${sudo} apt remove -y ${pkg}`,
    update: (pkg, sudo) =>
      pkg
        ? `${sudo} apt install --only-upgrade -y ${pkg}`
        : `${sudo} apt update && ${sudo} apt upgrade -y`,
    list: (filter) =>
      filter ? `apt list --installed 2>/dev/null | grep -i ${filter}` : `apt list --installed 2>/dev/null`,
  },
  dnf: {
    name: "dnf",
    search: (pkg) => `dnf search ${pkg}`,
    info: (pkg) => `dnf info ${pkg}`,
    install: (pkg, sudo) => `${sudo} dnf install -y ${pkg}`,
    remove: (pkg, sudo) => `${sudo} dnf remove -y ${pkg}`,
    update: (pkg, sudo) =>
      pkg ? `${sudo} dnf upgrade -y ${pkg}` : `${sudo} dnf upgrade -y`,
    list: (filter) =>
      filter ? `dnf list installed | grep -i ${filter}` : `dnf list installed`,
  },
  pacman: {
    name: "pacman",
    search: (pkg) => `pacman -Ss ${pkg}`,
    info: (pkg) => `pacman -Si ${pkg}`,
    install: (pkg, sudo) => `${sudo} pacman -S --noconfirm ${pkg}`,
    remove: (pkg, sudo) => `${sudo} pacman -R --noconfirm ${pkg}`,
    update: (pkg, sudo) =>
      pkg ? `${sudo} pacman -S --noconfirm ${pkg}` : `${sudo} pacman -Syu --noconfirm`,
    list: (filter) =>
      filter ? `pacman -Q | grep -i ${filter}` : `pacman -Q`,
  },
  zypper: {
    name: "zypper",
    search: (pkg) => `zypper search ${pkg}`,
    info: (pkg) => `zypper info ${pkg}`,
    install: (pkg, sudo) => `${sudo} zypper install -y ${pkg}`,
    remove: (pkg, sudo) => `${sudo} zypper remove -y ${pkg}`,
    update: (pkg, sudo) =>
      pkg ? `${sudo} zypper update -y ${pkg}` : `${sudo} zypper update -y`,
    list: (filter) =>
      filter
        ? `zypper packages --installed | grep -i ${filter}`
        : `zypper packages --installed`,
  },
  apk: {
    name: "apk",
    search: (pkg) => `apk search ${pkg}`,
    info: (pkg) => `apk info ${pkg}`,
    install: (pkg, sudo) => `${sudo} apk add ${pkg}`,
    remove: (pkg, sudo) => `${sudo} apk del ${pkg}`,
    update: (pkg, sudo) =>
      pkg ? `${sudo} apk upgrade ${pkg}` : `${sudo} apk upgrade`,
    list: (filter) =>
      filter ? `apk list --installed | grep -i ${filter}` : `apk list --installed`,
  },
  brew: {
    name: "brew",
    search: (pkg) => `brew search ${pkg}`,
    info: (pkg) => `brew info ${pkg}`,
    install: (pkg) => `brew install ${pkg}`,
    remove: (pkg) => `brew uninstall ${pkg}`,
    update: (pkg) =>
      pkg ? `brew upgrade ${pkg}` : `brew update && brew upgrade`,
    list: (filter) =>
      filter ? `brew list | grep -i ${filter}` : `brew list`,
  },
  snap: {
    name: "snap",
    search: (pkg) => `snap find ${pkg}`,
    info: (pkg) => `snap info ${pkg}`,
    install: (pkg, sudo) => `${sudo} snap install ${pkg}`,
    remove: (pkg, sudo) => `${sudo} snap remove ${pkg}`,
    update: (pkg, sudo) =>
      pkg ? `${sudo} snap refresh ${pkg}` : `${sudo} snap refresh`,
    list: (filter) =>
      filter ? `snap list | grep -i ${filter}` : `snap list`,
  },
  flatpak: {
    name: "flatpak",
    search: (pkg) => `flatpak search ${pkg}`,
    info: (pkg) => `flatpak info ${pkg}`,
    install: (pkg) => `flatpak install -y ${pkg}`,
    remove: (pkg) => `flatpak uninstall -y ${pkg}`,
    update: (pkg) =>
      pkg ? `flatpak update -y ${pkg}` : `flatpak update -y`,
    list: (filter) =>
      filter ? `flatpak list | grep -i ${filter}` : `flatpak list`,
  },
};

// --- Detection ---

/** Detection order by platform */
const LINUX_ORDER = ["apt", "dnf", "pacman", "zypper", "apk", "snap", "flatpak"];
const MACOS_ORDER = ["brew"];

let cachedManager: PackageManager | null | undefined;

function whichSync(bin: string): Promise<boolean> {
  return new Promise((resolve) => {
    exec(`which ${bin}`, { timeout: 5000 }, (err) => {
      resolve(!err);
    });
  });
}

export async function detectPackageManager(
  allowedManagers?: string[],
): Promise<PackageManager> {
  if (cachedManager !== undefined) {
    if (cachedManager === null) {
      throw new Error("No supported package manager found on this system");
    }
    return cachedManager;
  }

  const os = platform();
  const order = os === "darwin" ? MACOS_ORDER : LINUX_ORDER;

  for (const name of order) {
    if (allowedManagers && !allowedManagers.includes(name)) continue;
    if (await whichSync(name)) {
      cachedManager = MANAGERS[name];
      return cachedManager;
    }
  }

  cachedManager = null;
  throw new Error(
    `No supported package manager found. Checked: ${order.join(", ")}` +
      (allowedManagers ? ` (restricted to: ${allowedManagers.join(", ")})` : ""),
  );
}

/** Reset the cached manager (for testing) */
export function resetPackageManagerCache(): void {
  cachedManager = undefined;
}

// --- Validation ---

const VALID_PKG_NAME = /^[a-zA-Z0-9][a-zA-Z0-9._+\-]*$/;

function validatePackageName(name: string): void {
  if (!name || typeof name !== "string") {
    throw new Error("Package name is required");
  }
  if (name.length > 200) {
    throw new Error("Package name too long (max 200 characters)");
  }
  if (!VALID_PKG_NAME.test(name)) {
    throw new Error(
      `Invalid package name: "${name}". Only alphanumeric characters, dots, hyphens, underscores, and plus signs are allowed.`,
    );
  }
}

function checkBlocked(name: string, blockedPackages?: string[]): void {
  if (blockedPackages?.includes(name)) {
    throw new Error(`Package "${name}" is blocked by configuration`);
  }
}

// --- Command execution ---

function execCommand(command: string, timeout: number): Promise<string> {
  return new Promise((resolve) => {
    exec(command, { timeout, maxBuffer: 1024 * 1024 }, (error, stdout, stderr) => {
      const output: string[] = [];
      if (stdout) output.push(stdout);
      if (stderr) output.push(`[stderr] ${stderr}`);
      if (error && !stdout && !stderr) {
        output.push(`Error: ${error.message}`);
      }
      resolve(truncateOutput(output.join("\n")));
    });
  });
}

function getSudo(options?: PackageManagerOptions): string {
  // brew on macOS doesn't need sudo
  const method = options?.sudoMethod ?? "sudo";
  return method;
}

// --- Tool handlers ---

export async function pkgSearchTool(
  args: Record<string, unknown>,
  options?: PackageManagerOptions,
): Promise<string> {
  const query = args.query as string;
  if (!query) throw new Error("query is required");
  validatePackageName(query);

  const mgr = await detectPackageManager(options?.allowedManagers);
  const cmd = mgr.search(query);
  return execCommand(cmd, 30000);
}

export async function pkgInfoTool(
  args: Record<string, unknown>,
  options?: PackageManagerOptions,
): Promise<string> {
  const name = args.name as string;
  if (!name) throw new Error("name is required");
  validatePackageName(name);

  const mgr = await detectPackageManager(options?.allowedManagers);
  const cmd = mgr.info(name);
  return execCommand(cmd, 30000);
}

export async function pkgListTool(
  args: Record<string, unknown>,
  options?: PackageManagerOptions,
): Promise<string> {
  const filter = args.filter as string | undefined;
  if (filter) validatePackageName(filter);

  const mgr = await detectPackageManager(options?.allowedManagers);
  const cmd = mgr.list(filter);
  return execCommand(cmd, 30000);
}

export async function pkgInstallTool(
  args: Record<string, unknown>,
  options?: PackageManagerOptions,
): Promise<string> {
  const name = args.name as string;
  if (!name) throw new Error("name is required");
  validatePackageName(name);
  checkBlocked(name, options?.blockedPackages);

  const mgr = await detectPackageManager(options?.allowedManagers);
  const sudo = getSudo(options);
  const cmd = mgr.install(name, sudo);
  return execCommand(cmd, 60000);
}

export async function pkgRemoveTool(
  args: Record<string, unknown>,
  options?: PackageManagerOptions,
): Promise<string> {
  const name = args.name as string;
  if (!name) throw new Error("name is required");
  validatePackageName(name);
  checkBlocked(name, options?.blockedPackages);

  const mgr = await detectPackageManager(options?.allowedManagers);
  const sudo = getSudo(options);
  const cmd = mgr.remove(name, sudo);
  return execCommand(cmd, 60000);
}

export async function pkgUpdateTool(
  args: Record<string, unknown>,
  options?: PackageManagerOptions,
): Promise<string> {
  const name = args.name as string | undefined;
  if (name) {
    validatePackageName(name);
    checkBlocked(name, options?.blockedPackages);
  }

  const mgr = await detectPackageManager(options?.allowedManagers);
  const sudo = getSudo(options);
  const cmd = mgr.update(name, sudo);
  return execCommand(cmd, 120000);
}
