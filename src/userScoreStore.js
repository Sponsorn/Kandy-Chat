import { promises as fs, mkdirSync, writeFileSync, renameSync } from "node:fs";
import { join } from "node:path";

/**
 * Persists the per-user activity stats the spam guard's risk score uses (data/user-scores.json).
 */
let storeDir = join(process.cwd(), "data");
const fileName = "user-scores.json";

/** Tests only: point the store at another directory. */
export function configureUserScoreStore({ dir } = {}) {
  if (dir) storeDir = dir;
}

/**
 * @returns {Promise<Array<Object>>} Stored user entries (each has `userId`)
 */
export async function loadUserStats() {
  try {
    const parsed = JSON.parse(await fs.readFile(join(storeDir, fileName), "utf8"));
    return Array.isArray(parsed?.users) ? parsed.users : [];
  } catch (error) {
    if (error.code !== "ENOENT") {
      console.warn("Failed to read user score file, starting empty:", error.message);
    }
    return [];
  }
}

/**
 * @param {Array<Object>} users
 */
export async function saveUserStats(users) {
  await fs.mkdir(storeDir, { recursive: true });
  const path = join(storeDir, fileName);
  const tmpPath = `${path}.tmp`;
  await fs.writeFile(tmpPath, JSON.stringify({ users }), { encoding: "utf8", mode: 0o600 });
  await fs.rename(tmpPath, path);
}

/**
 * Synchronous save for process exit handlers.
 * @param {Array<Object>} users
 */
export function saveUserStatsSync(users) {
  mkdirSync(storeDir, { recursive: true });
  const path = join(storeDir, fileName);
  const tmpPath = `${path}.tmp`;
  writeFileSync(tmpPath, JSON.stringify({ users }), { encoding: "utf8", mode: 0o600 });
  renameSync(tmpPath, path);
}
