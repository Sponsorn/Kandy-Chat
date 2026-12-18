import { ActionRowBuilder, ButtonBuilder, ButtonStyle } from "discord.js";

/**
 * Buttons on spam guard alerts. Custom IDs carry the target user's ID; the confirm buttons for
 * kick and ban also carry the alert message ID so the alert can be updated afterwards.
 */
export const BUTTON_PREFIX = "spamguard-";
export const MUTE_BUTTON_PREFIX = "spamguard-mute:";
export const UNMUTE_BUTTON_PREFIX = "spamguard-unmute:";
export const PRUNE_BUTTON_PREFIX = "spamguard-prune:";
export const KICK_BUTTON_PREFIX = "spamguard-kick:";
export const BAN_BUTTON_PREFIX = "spamguard-ban:";
export const KICK_CONFIRM_PREFIX = "spamguard-kickok:";
export const BAN_CONFIRM_PREFIX = "spamguard-banok:";

/**
 * The action row on an alert.
 * @param {string} userId
 * @param {{ muted?: boolean, disabled?: boolean }} [state] - muted: show "Remove muted role"
 *   instead of "Mute"; disabled: grey out everything (after a kick or ban)
 */
export function buildActionRow(userId, { muted = false, disabled = false } = {}) {
  return new ActionRowBuilder().addComponents(
    muted
      ? new ButtonBuilder()
          .setCustomId(`${UNMUTE_BUTTON_PREFIX}${userId}`)
          .setLabel("Remove muted role")
          .setStyle(ButtonStyle.Secondary)
          .setDisabled(disabled)
      : new ButtonBuilder()
          .setCustomId(`${MUTE_BUTTON_PREFIX}${userId}`)
          .setLabel("Mute")
          .setStyle(ButtonStyle.Primary)
          .setDisabled(disabled),
    new ButtonBuilder()
      .setCustomId(`${PRUNE_BUTTON_PREFIX}${userId}`)
      .setLabel("Delete messages")
      .setStyle(ButtonStyle.Secondary)
      .setDisabled(disabled),
    new ButtonBuilder()
      .setCustomId(`${KICK_BUTTON_PREFIX}${userId}`)
      .setLabel("Kick")
      .setStyle(ButtonStyle.Danger)
      .setDisabled(disabled),
    new ButtonBuilder()
      .setCustomId(`${BAN_BUTTON_PREFIX}${userId}`)
      .setLabel("Ban")
      .setStyle(ButtonStyle.Danger)
      .setDisabled(disabled)
  );
}

/**
 * The confirm button shown (ephemerally) after Kick or Ban.
 * @param {"kick"|"ban"} action
 */
export function buildConfirmRow(action, userId, alertMessageId) {
  const prefix = action === "ban" ? BAN_CONFIRM_PREFIX : KICK_CONFIRM_PREFIX;
  return new ActionRowBuilder().addComponents(
    new ButtonBuilder()
      .setCustomId(`${prefix}${userId}:${alertMessageId}`)
      .setLabel(action === "ban" ? "Yes, ban" : "Yes, kick")
      .setStyle(ButtonStyle.Danger)
  );
}

/**
 * Split a spam guard custom ID into its action and arguments.
 * @returns {{ action: string, userId: string, alertMessageId: string|null }|null}
 */
export function parseButtonId(customId) {
  const prefixes = {
    [MUTE_BUTTON_PREFIX]: "mute",
    [UNMUTE_BUTTON_PREFIX]: "unmute",
    [PRUNE_BUTTON_PREFIX]: "prune",
    [KICK_BUTTON_PREFIX]: "kick",
    [BAN_BUTTON_PREFIX]: "ban",
    [KICK_CONFIRM_PREFIX]: "kickConfirm",
    [BAN_CONFIRM_PREFIX]: "banConfirm"
  };
  for (const [prefix, action] of Object.entries(prefixes)) {
    if (!customId?.startsWith(prefix)) continue;
    const [userId, alertMessageId = null] = customId.slice(prefix.length).split(":");
    if (!/^\d{17,20}$/.test(userId)) return null;
    return { action, userId, alertMessageId };
  }
  return null;
}
