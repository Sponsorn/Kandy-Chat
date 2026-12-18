import { promises as fs } from "node:fs";
import { join } from "node:path";

/**
 * Persists which members hold a persistent role (data/persistent-roles.json), so the roles can be
 * given back when they rejoin the Discord server.
 */
let storeDir = join(process.cwd(), "data");
const fileName = "persistent-roles.json";

/** Tests only: point the store at another directory. */
export function configurePersistentRoleStore({ dir } = {}) {
  if (dir) storeDir = dir;
}

/**
 * @returns {Promise<Array<{userId: string, username?: string, roleIds: string[], updatedAt?: number}>>}
 */
export async function loadPersistentRoles() {
  try {
    const parsed = JSON.parse(await fs.readFile(join(storeDir, fileName), "utf8"));
    return Array.isArray(parsed?.members) ? parsed.members : [];
  } catch (error) {
    if (error.code !== "ENOENT") {
      console.warn("Failed to read persistent roles file, starting empty:", error.message);
    }
    return [];
  }
}

export async function savePersistentRoles(members) {
  await fs.mkdir(storeDir, { recursive: true });
  const path = join(storeDir, fileName);
  const tmpPath = `${path}.tmp`;
  await fs.writeFile(tmpPath, JSON.stringify({ members }, null, 2), {
    encoding: "utf8",
    mode: 0o600
  });
  await fs.rename(tmpPath, path);
}
