import {
  ActionRowBuilder,
  ButtonBuilder,
  ButtonStyle,
  ChannelType,
  PermissionsBitField
} from "discord.js";
import botState from "../state/BotState.js";
import { hasPrivilegedRole } from "../utils/permissions.js";

/**
 * Spam guard: catch Discord accounts that post the same message in several channels in a short
 * time (the usual compromised-account pattern: one image, no text, dropped into every channel the
 * account can see), give them the muted role and post an alert for the moderators.
 *
 * Detection works on a per-user history of recent messages. Each message gets a fingerprint built
 * from its text and its attachments (file name + size) and stickers. A user is flagged once one
 * fingerprint has been seen in `minChannels` different channels within `windowSeconds`.
 *
 * Reading message text and attachments needs the privileged Message Content intent. Without it
 * Discord sends empty messages, so fingerprints are unknown and detection falls back to counting
 * distinct channels the user posted in within the window (still a strong signal for this pattern).
 *
 * Configured from the dashboard (Settings -> Discord Spam Guard), stored in data/config.json under
 * `spamGuard`.
 */

export const DEFAULT_SPAM_GUARD_CONFIG = Object.freeze({
  enabled: false,
  mutedRoleId: null,
  alertChannelId: null,
  minChannels: 3,
  windowSeconds: 60,
  requireIdentical: true,
  exemptRoleIds: [],
  ignoredChannelIds: []
});

export const SPAM_GUARD_ACTOR = "SpamGuard";
export const UNMUTE_BUTTON_PREFIX = "spamguard-unmute:";

const LIMITS = {
  minChannels: { min: 2, max: 20 },
  windowSeconds: { min: 5, max: 3600 }
};
const MAX_HISTORY_PER_USER = 50;
const MAX_TRACKED_USERS = 5000;
// After acting on a user, ignore them for this long so the rest of the burst doesn't re-trigger
const ACTION_COOLDOWN_MS = 10 * 60 * 1000;
const SNOWFLAKE = /^\d{17,20}$/;

/**
 * Fingerprint of a message's visible content: normalized text, attachments (name + size) and
 * stickers. Returns null when nothing is visible (e.g. no Message Content intent).
 * @param {{content?: string, attachments?: Array<{name?: string, size?: number}>, stickers?: Array<{id?: string}>}} msg
 * @returns {string|null}
 */
export function fingerprintMessage(msg) {
  const text = (msg?.content ?? "").toString().toLowerCase().replace(/\s+/g, " ").trim();
  const attachments = (msg?.attachments || [])
    .map((a) => `${(a?.name ?? "").toLowerCase()}:${Number(a?.size) || 0}`)
    .sort();
  const stickers = (msg?.stickers || []).map((s) => s?.id ?? "").sort();
  if (!text && !attachments.length && !stickers.length) return null;
  return JSON.stringify([text, attachments, stickers]);
}

/**
 * Pure decision: given a user's recent messages (including the new one), is this spam?
 * @param {Array<{channelId: string, fingerprint: string|null, timestamp: number}>} history
 * @param {Object} config - Spam guard config
 * @param {number} now
 * @returns {{ matched: Array, channelIds: string[], identical: boolean }|null}
 */
export function evaluateHistory(history, config, now = Date.now()) {
  const windowMs = (config?.windowSeconds ?? DEFAULT_SPAM_GUARD_CONFIG.windowSeconds) * 1000;
  const minChannels = config?.minChannels ?? DEFAULT_SPAM_GUARD_CONFIG.minChannels;
  const recent = (history || []).filter((m) => now - m.timestamp <= windowMs);
  if (!recent.length) return null;

  // Group by fingerprint when identical content is required and visible; otherwise one group
  const groups = new Map();
  for (const m of recent) {
    const key = config?.requireIdentical && m.fingerprint ? m.fingerprint : "*";
    if (!groups.has(key)) groups.set(key, []);
    groups.get(key).push(m);
  }

  for (const [key, matched] of groups) {
    const channelIds = [...new Set(matched.map((m) => m.channelId))];
    if (channelIds.length >= minChannels) {
      return { matched, channelIds, identical: key !== "*" };
    }
  }
  return null;
}

function intInRange(value, field, errors) {
  const { min, max } = LIMITS[field];
  const n = Number(value);
  if (!Number.isInteger(n) || n < min || n > max) {
    errors.push(`${field} must be a whole number between ${min} and ${max}`);
    return null;
  }
  return n;
}

function idList(value, field, errors) {
  if (value === undefined || value === null) return [];
  if (!Array.isArray(value)) {
    errors.push(`${field} must be an array`);
    return [];
  }
  const out = [];
  for (const raw of value) {
    const id = (raw ?? "").toString().trim();
    if (!SNOWFLAKE.test(id)) {
      errors.push(`${field} contains an invalid Discord ID: "${id}"`);
      continue;
    }
    if (!out.includes(id)) out.push(id);
  }
  return out;
}

function optionalId(value, field, errors) {
  if (value === undefined || value === null || value === "") return null;
  const id = value.toString().trim();
  if (!SNOWFLAKE.test(id)) {
    errors.push(`${field} must be a Discord ID`);
    return null;
  }
  return id;
}

/**
 * Validate and normalize a spam guard config coming from the dashboard.
 * @param {Object} input - Untrusted config object
 * @returns {{ config: Object|null, errors: string[] }}
 */
export function validateSpamGuardConfig(input) {
  if (!input || typeof input !== "object" || Array.isArray(input)) {
    return { config: null, errors: ["Config must be an object"] };
  }
  const errors = [];
  const d = DEFAULT_SPAM_GUARD_CONFIG;

  const bool = (field) => {
    const v = input[field] === undefined ? d[field] : input[field];
    if (typeof v !== "boolean") errors.push(`${field} must be a boolean`);
    return v;
  };

  const config = {
    enabled: bool("enabled"),
    mutedRoleId: optionalId(input.mutedRoleId, "mutedRoleId", errors),
    alertChannelId: optionalId(input.alertChannelId, "alertChannelId", errors),
    minChannels: intInRange(input.minChannels ?? d.minChannels, "minChannels", errors),
    windowSeconds: intInRange(input.windowSeconds ?? d.windowSeconds, "windowSeconds", errors),
    requireIdentical: bool("requireIdentical"),
    exemptRoleIds: idList(input.exemptRoleIds, "exemptRoleIds", errors),
    ignoredChannelIds: idList(input.ignoredChannelIds, "ignoredChannelIds", errors)
  };

  if (config.enabled === true && !config.mutedRoleId) {
    errors.push("A muted role is required when the spam guard is enabled");
  }

  return errors.length ? { config: null, errors } : { config, errors: [] };
}

// userId -> [{ channelId, messageId, fingerprint, timestamp, preview, attachmentCount }]
const histories = new Map();
// userId -> timestamp of the last action taken on them
const actedOn = new Map();

/** Tests only: forget all tracked users. */
export function resetSpamGuardState() {
  histories.clear();
  actedOn.clear();
}

/**
 * Add a message to its author's history and decide whether the author is spamming.
 * Mutates the in-memory history; returns the detection (see evaluateHistory) or null.
 * @param {Object} entry - { userId, channelId, messageId, fingerprint, timestamp, ... }
 * @param {Object} config
 */
export function recordMessage(entry, config) {
  const now = entry.timestamp;
  const windowMs = config.windowSeconds * 1000;

  const lastAction = actedOn.get(entry.userId);
  if (lastAction && now - lastAction < ACTION_COOLDOWN_MS) return null;

  const history = (histories.get(entry.userId) || []).filter((m) => now - m.timestamp <= windowMs);
  history.push(entry);
  if (history.length > MAX_HISTORY_PER_USER)
    history.splice(0, history.length - MAX_HISTORY_PER_USER);
  // Re-insert so Map order tracks recency for the size cap below
  histories.delete(entry.userId);
  histories.set(entry.userId, history);
  if (histories.size > MAX_TRACKED_USERS) {
    histories.delete(histories.keys().next().value);
  }

  const detection = evaluateHistory(history, config, now);
  if (detection) {
    actedOn.set(entry.userId, now);
    histories.delete(entry.userId);
    for (const [id, ts] of actedOn) {
      if (now - ts >= ACTION_COOLDOWN_MS) actedOn.delete(id);
    }
  }
  return detection;
}

/**
 * The guild the spam guard watches: DISCORD_GUILD_ID, else the guild of the relay channel,
 * else the bot's only guild.
 */
export function resolveGuild(client = botState.discordClient) {
  if (!client) return null;
  const configured = process.env.DISCORD_GUILD_ID?.trim();
  if (configured) return client.guilds.cache.get(configured) || null;
  const relayGuild = (botState.discordChannels || []).find((ch) => ch?.guild)?.guild;
  if (relayGuild) return relayGuild;
  return client.guilds.cache.size === 1 ? client.guilds.cache.first() : null;
}

function isExempt(member, config) {
  if (!member) return false;
  if (hasPrivilegedRole(member)) return true;
  if (member.permissions?.has?.(PermissionsBitField.Flags.ManageMessages)) return true;
  return config.exemptRoleIds.some((id) => member.roles?.cache?.has(id));
}

function previewOf(message) {
  const text = (message.content || "").replace(/\s+/g, " ").trim();
  return text.length > 200 ? `${text.slice(0, 197)}...` : text;
}

/**
 * Why the bot can't give out the muted role, or null when it can.
 * @param {import("discord.js").Guild} guild
 * @param {string} roleId
 */
export function roleProblem(guild, roleId) {
  const role = guild?.roles?.cache?.get(roleId);
  if (!role) return "The muted role no longer exists";
  const me = guild.members?.me;
  if (!me) return null;
  if (!me.permissions.has(PermissionsBitField.Flags.ManageRoles)) {
    return "The bot is missing the Manage Roles permission";
  }
  if (role.managed) return "The muted role is managed by an integration";
  if (me.roles.highest.comparePositionTo(role) <= 0) {
    return "The muted role is above the bot's highest role (move the bot's role above it)";
  }
  return null;
}

function buildUnmuteRow(userId, disabled = false) {
  return new ActionRowBuilder().addComponents(
    new ButtonBuilder()
      .setCustomId(`${UNMUTE_BUTTON_PREFIX}${userId}`)
      .setLabel("Remove muted role")
      .setStyle(ButtonStyle.Secondary)
      .setDisabled(disabled)
  );
}

/**
 * Build the alert text for a detection. Exported for tests.
 */
export function buildAlertText({ member, detection, config, roleResult }) {
  const user = member.user;
  const channels = detection.channelIds.map((id) => `<#${id}>`).join(", ");
  const sample = detection.matched[detection.matched.length - 1];
  const how = detection.identical ? "the same message" : "messages";
  const lines = [
    `**Spam guard** flagged <@${user.id}> (${user.tag ?? user.username}, \`${user.id}\`)`,
    `Posted ${how} in ${detection.channelIds.length} channels within ${config.windowSeconds}s: ${channels}`
  ];
  if (sample?.attachmentCount) {
    lines.push(`Attachments: ${sample.attachmentCount} (${sample.attachmentNames.join(", ")})`);
  }
  if (sample?.preview) lines.push(`Text: "${sample.preview}"`);
  const links = detection.matched
    .slice(-5)
    .map((m) => `https://discord.com/channels/${member.guild.id}/${m.channelId}/${m.messageId}`);
  lines.push(`Messages: ${links.join(" ")}`);
  lines.push(
    roleResult.ok
      ? `Added muted role <@&${config.mutedRoleId}>.`
      : `Could not add muted role: ${roleResult.error}`
  );
  return lines.join("\n");
}

async function postAlert(guild, config, text, userId, withButton) {
  const channelId = config.alertChannelId;
  if (!channelId) return;
  try {
    const channel = guild.channels.cache.get(channelId) || (await guild.channels.fetch(channelId));
    if (!channel?.isTextBased?.()) {
      console.warn(`[SpamGuard] Alert channel ${channelId} is not a text channel`);
      return;
    }
    await channel.send({
      content: text,
      components: withButton ? [buildUnmuteRow(userId)] : [],
      allowedMentions: { parse: [] }
    });
  } catch (error) {
    console.warn(`[SpamGuard] Failed to post alert to channel ${channelId}:`, error.message);
  }
}

/**
 * messageCreate handler. Safe to call for every message: returns immediately when disabled.
 * @param {import("discord.js").Message} message
 */
export async function handleDiscordMessage(message) {
  const config = botState.getSpamGuardConfig();
  if (!config.enabled || !config.mutedRoleId) return;
  if (!message?.guild || message.author?.bot || message.webhookId || message.system) return;

  const guild = resolveGuild(message.client);
  if (!guild || message.guild.id !== guild.id) return;
  const parentId = message.channel?.isThread?.() ? message.channel.parentId : null;
  if (config.ignoredChannelIds.includes(message.channelId)) return;
  if (parentId && config.ignoredChannelIds.includes(parentId)) return;
  if (config.alertChannelId === message.channelId) return;

  const member = message.member;
  if (!member || isExempt(member, config)) return;
  if (member.roles.cache.has(config.mutedRoleId)) return;

  const attachments = [...(message.attachments?.values?.() ?? [])];
  const detection = recordMessage(
    {
      userId: message.author.id,
      channelId: message.channelId,
      messageId: message.id,
      fingerprint: fingerprintMessage({
        content: message.content,
        attachments,
        stickers: [...(message.stickers?.values?.() ?? [])]
      }),
      timestamp: message.createdTimestamp || Date.now(),
      preview: previewOf(message),
      attachmentCount: attachments.length,
      attachmentNames: attachments.map((a) => a.name).slice(0, 5)
    },
    config
  );
  if (!detection) return;

  await actOnSpammer(member, detection, config);
}

async function actOnSpammer(member, detection, config) {
  const guild = member.guild;
  const username = member.user.tag ?? member.user.username;
  const channelNames = detection.channelIds.map(
    (id) => `#${guild.channels.cache.get(id)?.name ?? id}`
  );
  const reason = `Spam guard: same message in ${detection.channelIds.length} channels within ${config.windowSeconds}s`;

  let roleResult = { ok: true };
  const problem = roleProblem(guild, config.mutedRoleId);
  if (problem) {
    roleResult = { ok: false, error: problem };
  } else {
    try {
      await member.roles.add(config.mutedRoleId, reason);
    } catch (error) {
      roleResult = { ok: false, error: error.message };
    }
  }

  const sample = detection.matched[detection.matched.length - 1];
  const summary =
    sample?.preview ||
    (sample?.attachmentCount
      ? `[${sample.attachmentCount} attachment(s)]`
      : "(content not visible)");

  if (roleResult.ok) {
    console.log(`[SpamGuard] Muted ${username} (${member.id}): ${channelNames.join(", ")}`);
  } else {
    console.error(`[SpamGuard] Failed to mute ${username} (${member.id}): ${roleResult.error}`);
  }

  botState.recordModerationAction(
    "mute",
    SPAM_GUARD_ACTOR,
    username,
    {
      platform: "discord",
      userId: member.id,
      channel: channelNames.join(", "),
      message: summary,
      reason
    },
    "auto",
    roleResult.ok ? "success" : "failed",
    roleResult.ok ? null : roleResult.error
  );

  await postAlert(
    guild,
    config,
    buildAlertText({ member, detection, config, roleResult }),
    member.id,
    roleResult.ok
  );
}

/**
 * Handle the "Remove muted role" button on an alert.
 * @param {import("discord.js").ButtonInteraction} interaction
 */
export async function handleUnmuteButton(interaction) {
  const userId = interaction.customId.slice(UNMUTE_BUTTON_PREFIX.length);
  const guild = interaction.guild;
  if (!guild || !SNOWFLAKE.test(userId)) return;

  let moderator;
  try {
    moderator = await guild.members.fetch(interaction.user.id);
  } catch {
    return;
  }
  if (!hasPrivilegedRole(moderator)) {
    await interaction.reply({ content: "You don't have permission to do that.", ephemeral: true });
    return;
  }

  const { mutedRoleId } = botState.getSpamGuardConfig();
  let target = null;
  let error = null;
  try {
    target = await guild.members.fetch(userId);
    if (mutedRoleId) {
      await target.roles.remove(mutedRoleId, `Spam guard: unmuted by ${interaction.user.username}`);
    }
  } catch (err) {
    error = err.message;
  }

  const targetName = target?.user?.tag ?? target?.user?.username ?? userId;
  botState.recordModerationAction(
    "unmute",
    interaction.user.username,
    targetName,
    { platform: "discord", userId },
    "discord",
    error ? "failed" : "success",
    error
  );

  if (error) {
    await interaction.reply({
      content: `Failed to remove the muted role: ${error}`,
      ephemeral: true
    });
    return;
  }

  try {
    await interaction.update({
      content: `${interaction.message.content}\nMuted role removed by **${interaction.user.username}**.`,
      components: [buildUnmuteRow(userId, true)],
      allowedMentions: { parse: [] }
    });
  } catch (err) {
    console.warn("[SpamGuard] Failed to update alert message:", err.message);
  }
}

/**
 * Roles and text channels of the watched guild, plus whether the setup can work. Used by the
 * dashboard to fill its dropdowns.
 */
export function describeGuild(config = botState.getSpamGuardConfig()) {
  const guild = resolveGuild();
  const status = {
    guildFound: Boolean(guild),
    guildName: guild?.name ?? null,
    messageContentIntent: botState.discordMessageContentIntent === true,
    roleProblem: null
  };
  if (!guild) return { roles: [], channels: [], status };

  const roles = [...guild.roles.cache.values()]
    .filter((r) => r.id !== guild.id && !r.managed)
    .sort((a, b) => b.position - a.position)
    .map((r) => ({ id: r.id, name: r.name }));

  const channels = [...guild.channels.cache.values()]
    .filter((c) => [ChannelType.GuildText, ChannelType.GuildAnnouncement].includes(c.type))
    .sort((a, b) => a.rawPosition - b.rawPosition)
    .map((c) => ({ id: c.id, name: c.name, type: c.type }));

  if (config.mutedRoleId) status.roleProblem = roleProblem(guild, config.mutedRoleId);
  return { roles, channels, status };
}
