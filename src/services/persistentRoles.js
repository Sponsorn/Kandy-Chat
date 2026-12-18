import botState from "../state/BotState.js";
import { loadPersistentRoles, savePersistentRoles } from "../persistentRoleStore.js";
import { resolveGuild, roleProblem } from "./spamGuardService.js";

/**
 * Persistent roles: remember who holds the muted role (and any other roles picked in the
 * dashboard) and give those roles back when the member rejoins the server, so leaving and
 * rejoining doesn't shake off a mute.
 *
 * Who holds what is learned from role changes (guildMemberUpdate / guildMemberAvailable) and from
 * a full member scan at startup and whenever the settings change. Leaving the server doesn't
 * remove anyone from the list, which is the point; it is only updated while the member is in the
 * server. Stored in data/persistent-roles.json.
 *
 * Works independently of the spam guard's enabled switch: it only needs the roles configured.
 */

const ACTOR = "PersistentRoles";
const holders = new Map(); // userId -> { userId, username, roleIds: string[], updatedAt }
let saveQueue = Promise.resolve();

/** Role IDs that are persistent under the current settings. */
export function trackedRoleIds(config = botState.getSpamGuardConfig()) {
  const ids = new Set(config.persistentRoleIds || []);
  if (config.persistMutedRole && config.mutedRoleId) ids.add(config.mutedRoleId);
  return ids;
}

export function hydratePersistentRoles(entries) {
  holders.clear();
  for (const entry of entries || []) {
    if (!entry?.userId || !Array.isArray(entry.roleIds) || !entry.roleIds.length) continue;
    holders.set(entry.userId, { ...entry, roleIds: [...new Set(entry.roleIds)] });
  }
}

export async function loadAndHydratePersistentRoles() {
  hydratePersistentRoles(await loadPersistentRoles());
  return holders.size;
}

export function getPersistentRoleHolders() {
  return [...holders.values()].map((h) => ({ ...h, roleIds: [...h.roleIds] }));
}

function save() {
  const snapshot = getPersistentRoleHolders();
  saveQueue = saveQueue
    .then(() => savePersistentRoles(snapshot))
    .catch((error) => console.warn("[PersistentRoles] Failed to save:", error.message));
  return saveQueue;
}

/**
 * Record which tracked roles a member (currently in the server) holds.
 * @returns {boolean} true when the stored entry changed
 */
export function recordMemberRoles(member, tracked = trackedRoleIds()) {
  if (!member?.id || member.user?.bot) return false;
  const held = [...tracked].filter((id) => member.roles?.cache?.has(id)).sort();
  const existing = holders.get(member.id);
  const before = existing ? [...existing.roleIds].sort() : [];
  if (held.join() === before.join()) return false;

  if (held.length) {
    holders.set(member.id, {
      userId: member.id,
      username: member.user?.tag ?? member.user?.username ?? existing?.username ?? null,
      roleIds: held,
      updatedAt: Date.now()
    });
  } else {
    holders.delete(member.id);
  }
  return true;
}

function inWatchedGuild(member) {
  const guild = resolveGuild(member?.client);
  return Boolean(guild && member?.guild?.id === guild.id);
}

/** guildMemberUpdate / guildMemberAvailable handler. */
export function handleMemberUpdate(member) {
  if (!inWatchedGuild(member)) return;
  const tracked = trackedRoleIds();
  if (!tracked.size) return;
  if (recordMemberRoles(member, tracked)) save();
}

/**
 * Which stored roles to give back to a rejoining member: still persistent, still existing and
 * assignable by the bot.
 */
export function rolesToRestore(userId, guild, tracked = trackedRoleIds()) {
  const entry = holders.get(userId);
  if (!entry) return { restore: [], skipped: [] };
  const restore = [];
  const skipped = [];
  for (const roleId of entry.roleIds) {
    if (!tracked.has(roleId)) continue;
    const problem = roleProblem(guild, roleId);
    if (problem) skipped.push({ roleId, problem });
    else restore.push(roleId);
  }
  return { restore, skipped };
}

async function postNotice(guild, text) {
  const channelId = botState.getSpamGuardConfig().alertChannelId;
  if (!channelId) return;
  try {
    const channel = guild.channels.cache.get(channelId) || (await guild.channels.fetch(channelId));
    if (channel?.isTextBased?.()) {
      await channel.send({ content: text, allowedMentions: { parse: [] } });
    }
  } catch (error) {
    console.warn("[PersistentRoles] Failed to post notice:", error.message);
  }
}

/** guildMemberAdd handler: give persistent roles back. */
export async function handleMemberAdd(member) {
  if (!inWatchedGuild(member) || member.user?.bot) return;
  const { restore, skipped } = rolesToRestore(member.id, member.guild);
  if (!restore.length && !skipped.length) return;

  const name = member.user?.tag ?? member.user?.username ?? member.id;
  let error = null;
  if (restore.length) {
    try {
      await member.roles.add(restore, "Persistent roles: re-applied on rejoin");
      console.log(`[PersistentRoles] Re-applied ${restore.length} role(s) to ${name} on rejoin`);
    } catch (err) {
      error = err.message;
    }
  }
  const skippedText = skipped.map((s) => `<@&${s.roleId}> (${s.problem})`).join(", ");
  const failed = Boolean(error) || !restore.length;

  botState.recordModerationAction(
    "roles_restored",
    ACTOR,
    name,
    {
      platform: "discord",
      userId: member.id,
      message: restore.map((id) => member.guild.roles.cache.get(id)?.name ?? id).join(", ")
    },
    "auto",
    failed ? "failed" : "success",
    error || (skipped.length ? `Skipped: ${skipped.map((s) => s.problem).join("; ")}` : null)
  );

  const roles = restore.map((id) => `<@&${id}>`).join(", ");
  const lines = [`**Persistent roles**: <@${member.id}> (${name}, \`${member.id}\`) rejoined.`];
  if (restore.length) {
    lines.push(error ? `Could not re-apply ${roles}: ${error}` : `Re-applied ${roles}.`);
  }
  if (skipped.length) lines.push(`Could not re-apply ${skippedText}.`);
  await postNotice(member.guild, lines.join("\n"));
}

/**
 * Scan every member of the watched guild and bring the stored list up to date: add holders the
 * bot missed, drop roles that members still in the server no longer have. Members who left are
 * kept.
 * @returns {Promise<{holders: number}|null>}
 */
export async function syncPersistentRoles(client = botState.discordClient) {
  const guild = resolveGuild(client);
  if (!guild) return null;
  const tracked = trackedRoleIds();

  let members;
  try {
    members = await guild.members.fetch();
  } catch (error) {
    console.warn("[PersistentRoles] Could not fetch members:", error.message);
    return null;
  }

  let changed = false;
  for (const member of members.values()) {
    if (recordMemberRoles(member, tracked)) changed = true;
  }
  // Drop roles that are no longer persistent at all
  for (const [userId, entry] of holders) {
    const kept = entry.roleIds.filter((id) => tracked.has(id));
    if (kept.length === entry.roleIds.length) continue;
    changed = true;
    if (kept.length) holders.set(userId, { ...entry, roleIds: kept });
    else holders.delete(userId);
  }
  if (changed) await save();
  return { holders: holders.size };
}
