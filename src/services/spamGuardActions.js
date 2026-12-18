import { PermissionsBitField } from "discord.js";
import botState from "../state/BotState.js";
import { hasPrivilegedRole } from "../utils/permissions.js";
import { applyMute, markActedOn, getRecentChannelIds } from "./spamGuardService.js";
import { buildActionRow, buildConfirmRow, parseButtonId } from "./spamGuardButtons.js";

/**
 * Handlers for the buttons on spam guard alerts: Mute / Remove muted role, Delete messages,
 * Kick and Ban (the last two ask for confirmation first, in a reply only the moderator sees).
 */

const MAX_CONTENT = 2000;
const PRUNE_FETCH_LIMIT = 100;
const BULK_DELETE_MAX_AGE_MS = 14 * 24 * 60 * 60 * 1000 - 60 * 1000;

function appendLine(content, line) {
  const out = `${content}\n${line}`;
  return out.length > MAX_CONTENT ? out.slice(out.length - MAX_CONTENT) : out;
}

/**
 * Channel IDs linked in an alert ("Messages:" / "Message:" lines), so Delete messages still finds
 * them after a restart.
 */
export function channelIdsFromAlert(content, guildId) {
  const ids = new Set();
  const re = new RegExp(`discord\\.com/channels/${guildId}/(\\d{17,20})/\\d{17,20}`, "g");
  for (const match of (content || "").matchAll(re)) ids.add(match[1]);
  return [...ids];
}

async function fetchMember(guild, userId) {
  try {
    return await guild.members.fetch(userId);
  } catch {
    return null;
  }
}

function nameOf(member, userId) {
  return member?.user?.tag ?? member?.user?.username ?? userId;
}

async function ephemeral(interaction, content) {
  const payload = { content, ephemeral: true };
  try {
    if (interaction.deferred || interaction.replied) await interaction.editReply({ content });
    else await interaction.reply(payload);
  } catch (error) {
    console.warn("[SpamGuard] Failed to reply to button:", error.message);
  }
}

async function updateAlert(message, line, components) {
  if (!message) return;
  try {
    await message.edit({
      content: appendLine(message.content, line),
      components,
      allowedMentions: { parse: [] }
    });
  } catch (error) {
    console.warn("[SpamGuard] Failed to update alert message:", error.message);
  }
}

function record(action, moderator, target, userId, status, error = null, extra = {}) {
  botState.recordModerationAction(
    action,
    moderator,
    target,
    { platform: "discord", userId, ...extra },
    "discord",
    status,
    error
  );
}

async function handleMute(interaction, guild, userId) {
  const config = botState.getSpamGuardConfig();
  if (!config.mutedRoleId) return ephemeral(interaction, "No muted role is configured.");
  const target = await fetchMember(guild, userId);
  if (!target) return ephemeral(interaction, "That user is no longer in the server.");

  const result = await applyMute(target, config, {
    reason: `Spam guard: muted by ${interaction.user.username}`,
    channel: null,
    summary: null,
    moderator: interaction.user.username,
    source: "discord"
  });
  if (!result.ok) return ephemeral(interaction, `Failed to mute: ${result.error}`);
  markActedOn(userId);

  try {
    await interaction.update({
      content: appendLine(
        interaction.message.content,
        `Muted by **${interaction.user.username}**.`
      ),
      components: [buildActionRow(userId, { muted: true })],
      allowedMentions: { parse: [] }
    });
  } catch (error) {
    console.warn("[SpamGuard] Failed to update alert message:", error.message);
  }
}

async function handleUnmute(interaction, guild, userId) {
  const { mutedRoleId } = botState.getSpamGuardConfig();
  const target = await fetchMember(guild, userId);
  let error = target ? null : "That user is no longer in the server";
  if (target && mutedRoleId) {
    try {
      await target.roles.remove(mutedRoleId, `Spam guard: unmuted by ${interaction.user.username}`);
    } catch (err) {
      error = err.message;
    }
  }
  record(
    "unmute",
    interaction.user.username,
    nameOf(target, userId),
    userId,
    error ? "failed" : "success",
    error
  );
  if (error) return ephemeral(interaction, `Failed to remove the muted role: ${error}`);

  try {
    await interaction.update({
      content: appendLine(
        interaction.message.content,
        `Muted role removed by **${interaction.user.username}**.`
      ),
      components: [buildActionRow(userId, { muted: false })],
      allowedMentions: { parse: [] }
    });
  } catch (err) {
    console.warn("[SpamGuard] Failed to update alert message:", err.message);
  }
}

/**
 * Delete the user's recent messages (last 100 per channel, newer than 14 days) in every channel
 * they posted in within the last 24 hours, plus the channels linked in the alert.
 * @returns {Promise<{deleted: number, failed: string[]}>}
 */
export async function pruneUserMessages(guild, userId, extraChannelIds = []) {
  const channelIds = [...new Set([...getRecentChannelIds(userId), ...extraChannelIds])];
  let deleted = 0;
  const failed = [];
  const cutoff = Date.now() - BULK_DELETE_MAX_AGE_MS;

  for (const channelId of channelIds) {
    try {
      const channel =
        guild.channels.cache.get(channelId) || (await guild.channels.fetch(channelId));
      if (!channel?.messages) continue;
      const recent = await channel.messages.fetch({ limit: PRUNE_FETCH_LIMIT });
      const theirs = [...recent.values()].filter(
        (m) => m.author?.id === userId && m.createdTimestamp > cutoff
      );
      if (!theirs.length) continue;
      if (theirs.length === 1) {
        await theirs[0].delete();
        deleted += 1;
      } else {
        const removed = await channel.bulkDelete(theirs, true);
        deleted += removed?.size ?? theirs.length;
      }
    } catch (error) {
      failed.push(`#${guild.channels.cache.get(channelId)?.name ?? channelId}: ${error.message}`);
    }
  }
  return { deleted, failed, channels: channelIds.length };
}

async function handlePrune(interaction, guild, userId) {
  await interaction.deferReply({ ephemeral: true });
  const target = await fetchMember(guild, userId);
  const { deleted, failed, channels } = await pruneUserMessages(
    guild,
    userId,
    channelIdsFromAlert(interaction.message?.content, guild.id)
  );

  record(
    "prune",
    interaction.user.username,
    nameOf(target, userId),
    userId,
    failed.length && !deleted ? "failed" : "success",
    failed.length ? failed.join("; ") : null,
    { message: `${deleted} message(s) in ${channels} channel(s)` }
  );

  const line = `Deleted ${deleted} message(s) by **${interaction.user.username}**.`;
  await updateAlert(interaction.message, line, interaction.message.components);
  await ephemeral(
    interaction,
    channels === 0
      ? "No recent messages from this user are known (the bot only remembers channels from the last 24 hours)."
      : `Deleted ${deleted} message(s) in ${channels} channel(s).${failed.length ? ` Failed: ${failed.join("; ")}` : ""}`
  );
}

function botCan(guild, flag) {
  return Boolean(guild.members?.me?.permissions?.has(flag));
}

async function askConfirm(interaction, guild, userId, action) {
  const flag =
    action === "ban" ? PermissionsBitField.Flags.BanMembers : PermissionsBitField.Flags.KickMembers;
  if (!botCan(guild, flag)) {
    return ephemeral(
      interaction,
      `The bot is missing the ${action === "ban" ? "Ban Members" : "Kick Members"} permission.`
    );
  }
  const target = await fetchMember(guild, userId);
  if (action === "kick" && !target) {
    return ephemeral(interaction, "That user is no longer in the server.");
  }
  if (target && !(action === "ban" ? target.bannable : target.kickable)) {
    return ephemeral(
      interaction,
      `The bot can't ${action} ${nameOf(target, userId)} (their highest role is above the bot's).`
    );
  }
  const config = botState.getSpamGuardConfig();
  const deleteNote =
    action === "ban" && config.banDeleteMessageSeconds
      ? ` Their messages from the last ${formatDuration(config.banDeleteMessageSeconds)} are deleted too.`
      : "";
  await interaction.reply({
    content: `${action === "ban" ? "Ban" : "Kick"} **${nameOf(target, userId)}**?${deleteNote}`,
    components: [buildConfirmRow(action, userId, interaction.message.id)],
    ephemeral: true
  });
}

export function formatDuration(seconds) {
  if (seconds % 86400 === 0) return `${seconds / 86400} day${seconds === 86400 ? "" : "s"}`;
  if (seconds % 3600 === 0) return `${seconds / 3600} hour${seconds === 3600 ? "" : "s"}`;
  return `${seconds} seconds`;
}

async function handleConfirmed(interaction, guild, userId, alertMessageId, action) {
  const config = botState.getSpamGuardConfig();
  const target = await fetchMember(guild, userId);
  const name = nameOf(target, userId);
  const reason = `Spam guard: ${action === "ban" ? "banned" : "kicked"} by ${interaction.user.username}`;

  let error = null;
  try {
    if (action === "ban") {
      await guild.members.ban(userId, {
        reason,
        deleteMessageSeconds: config.banDeleteMessageSeconds || 0
      });
    } else {
      if (!target) throw new Error("That user is no longer in the server");
      await target.kick(reason);
    }
  } catch (err) {
    error = err.message;
  }

  record(action, interaction.user.username, name, userId, error ? "failed" : "success", error);
  if (error) {
    try {
      await interaction.update({ content: `Failed to ${action}: ${error}`, components: [] });
    } catch {
      // ignore
    }
    return;
  }
  markActedOn(userId);

  try {
    await interaction.update({
      content: `${action === "ban" ? "Banned" : "Kicked"} **${name}**.`,
      components: []
    });
  } catch (err) {
    console.warn("[SpamGuard] Failed to update confirm message:", err.message);
  }

  let alert = null;
  try {
    alert = alertMessageId ? await interaction.channel?.messages?.fetch(alertMessageId) : null;
  } catch {
    alert = null;
  }
  await updateAlert(
    alert,
    `${action === "ban" ? "Banned" : "Kicked"} by **${interaction.user.username}**.`,
    [buildActionRow(userId, { disabled: true })]
  );
}

/**
 * Entry point for every spam guard button.
 * @param {import("discord.js").ButtonInteraction} interaction
 * @returns {Promise<boolean>} false when the button is not a spam guard button
 */
export async function handleSpamGuardButton(interaction) {
  const parsed = parseButtonId(interaction.customId);
  if (!parsed) return false;
  const guild = interaction.guild;
  if (!guild) return true;

  const moderator = await fetchMember(guild, interaction.user.id);
  if (!moderator || !hasPrivilegedRole(moderator)) {
    await ephemeral(interaction, "You don't have permission to do that.");
    return true;
  }

  const { action, userId, alertMessageId } = parsed;
  try {
    if (action === "mute") await handleMute(interaction, guild, userId);
    else if (action === "unmute") await handleUnmute(interaction, guild, userId);
    else if (action === "prune") await handlePrune(interaction, guild, userId);
    else if (action === "kick" || action === "ban") {
      await askConfirm(interaction, guild, userId, action);
    } else if (action === "kickConfirm") {
      await handleConfirmed(interaction, guild, userId, alertMessageId, "kick");
    } else if (action === "banConfirm") {
      await handleConfirmed(interaction, guild, userId, alertMessageId, "ban");
    }
  } catch (error) {
    console.error(`[SpamGuard] ${action} button failed:`, error);
    await ephemeral(interaction, `Something went wrong: ${error.message}`);
  }
  return true;
}
