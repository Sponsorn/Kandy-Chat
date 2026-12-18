import { describe, it, expect, beforeEach, vi } from "vitest";
import botState from "../src/state/BotState.js";

vi.mock("../src/userScoreStore.js", () => ({
  loadUserStats: vi.fn(async () => []),
  saveUserStats: vi.fn(async () => {}),
  saveUserStatsSync: vi.fn()
}));

import {
  DEFAULT_SPAM_GUARD_CONFIG,
  resetSpamGuardState,
  handleDiscordMessage
} from "../src/services/spamGuardService.js";
import {
  handleSpamGuardButton,
  channelIdsFromAlert,
  pruneUserMessages,
  formatDuration
} from "../src/services/spamGuardActions.js";
import {
  buildActionRow,
  parseButtonId,
  MUTE_BUTTON_PREFIX,
  UNMUTE_BUTTON_PREFIX,
  PRUNE_BUTTON_PREFIX,
  KICK_BUTTON_PREFIX,
  BAN_BUTTON_PREFIX,
  BAN_CONFIRM_PREFIX,
  KICK_CONFIRM_PREFIX
} from "../src/services/spamGuardButtons.js";

const ROLE = "111111111111111111";
const GUILD = "333333333333333333";
const USER = "444444444444444444";
const ALERT_MSG = "777777777777777777";
const C1 = "888888888888888881";
const C2 = "888888888888888882";
const config = { ...DEFAULT_SPAM_GUARD_CONFIG, enabled: true, mutedRoleId: ROLE };

const ids = (row) => row.components.map((c) => c.data.custom_id);

function makeChannel(messages = []) {
  const map = new Map(messages.map((m) => [m.id, m]));
  return {
    messages: { fetch: vi.fn(async () => map) },
    bulkDelete: vi.fn(async (list) => new Map(list.map((m) => [m.id, m])))
  };
}

function makeGuild({ perms = true } = {}) {
  const target = {
    id: USER,
    user: { id: USER, username: "spammer", tag: "spammer" },
    roles: { cache: new Map(), add: vi.fn(async () => {}), remove: vi.fn(async () => {}) },
    permissions: { has: () => false },
    kickable: true,
    bannable: true,
    kick: vi.fn(async () => {})
  };
  const mod = { permissions: { has: () => true }, roles: { cache: new Map() } };
  const guild = {
    id: GUILD,
    roles: { cache: new Map([[ROLE, { id: ROLE, managed: false }]]) },
    channels: { cache: new Map(), fetch: vi.fn() },
    members: {
      me: {
        permissions: { has: () => perms },
        roles: { highest: { comparePositionTo: () => 1 } }
      },
      fetch: vi.fn(async (id) => (id === "mod" ? mod : target)),
      ban: vi.fn(async () => {})
    }
  };
  target.guild = guild;
  return { guild, target };
}

function makeInteraction(guild, customId, extra = {}) {
  return {
    customId,
    guild,
    user: { id: "mod", username: "modname" },
    message: {
      id: ALERT_MSG,
      content: "alert",
      components: [],
      edit: vi.fn(async () => {})
    },
    reply: vi.fn(async () => {}),
    update: vi.fn(async () => {}),
    deferReply: vi.fn(async function () {
      this.deferred = true;
    }),
    editReply: vi.fn(async () => {}),
    ...extra
  };
}

beforeEach(() => {
  resetSpamGuardState();
  botState.setSpamGuardConfig({ ...config });
});

describe("buttons", () => {
  it("builds the full row, with Mute or Remove muted role", () => {
    expect(ids(buildActionRow(USER))).toEqual([
      `${MUTE_BUTTON_PREFIX}${USER}`,
      `${PRUNE_BUTTON_PREFIX}${USER}`,
      `${KICK_BUTTON_PREFIX}${USER}`,
      `${BAN_BUTTON_PREFIX}${USER}`
    ]);
    expect(ids(buildActionRow(USER, { muted: true }))[0]).toBe(`${UNMUTE_BUTTON_PREFIX}${USER}`);
    expect(buildActionRow(USER, { disabled: true }).components.every((c) => c.data.disabled)).toBe(
      true
    );
  });

  it("parses custom IDs, including confirm buttons", () => {
    expect(parseButtonId(`${BAN_CONFIRM_PREFIX}${USER}:${ALERT_MSG}`)).toEqual({
      action: "banConfirm",
      userId: USER,
      alertMessageId: ALERT_MSG
    });
    expect(parseButtonId(`${KICK_BUTTON_PREFIX}${USER}`).action).toBe("kick");
    expect(parseButtonId("spamguard-kick:notanid")).toBeNull();
    expect(parseButtonId("mod-ban")).toBeNull();
  });

  it("finds channel IDs linked in an alert", () => {
    const content = `Messages: https://discord.com/channels/${GUILD}/${C1}/999999999999999999 https://discord.com/channels/${GUILD}/${C2}/999999999999999998 https://discord.com/channels/${GUILD}/${C1}/999999999999999997`;
    expect(channelIdsFromAlert(content, GUILD)).toEqual([C1, C2]);
  });

  it("formats ban deletion durations", () => {
    expect(formatDuration(3600)).toBe("1 hour");
    expect(formatDuration(7 * 86400)).toBe("7 days");
  });
});

describe("handleSpamGuardButton", () => {
  it("ignores non spam guard buttons", async () => {
    const { guild } = makeGuild();
    expect(await handleSpamGuardButton(makeInteraction(guild, "mod-ban"))).toBe(false);
  });

  it("refuses non-moderators", async () => {
    const { guild } = makeGuild();
    guild.members.fetch = vi.fn(async () => ({
      permissions: { has: () => false },
      roles: { cache: new Map() }
    }));
    const interaction = makeInteraction(guild, `${KICK_BUTTON_PREFIX}${USER}`);
    await handleSpamGuardButton(interaction);
    expect(interaction.reply.mock.calls[0][0].content).toMatch(/permission/);
  });

  it("mutes and swaps in Remove muted role", async () => {
    const { guild, target } = makeGuild();
    const interaction = makeInteraction(guild, `${MUTE_BUTTON_PREFIX}${USER}`);
    await handleSpamGuardButton(interaction);
    expect(target.roles.add).toHaveBeenCalledWith(ROLE, expect.stringContaining("modname"));
    const update = interaction.update.mock.calls[0][0];
    expect(update.content).toContain("Muted by **modname**");
    expect(ids(update.components[0])[0]).toBe(`${UNMUTE_BUTTON_PREFIX}${USER}`);
    expect(botState.modActions[0]).toMatchObject({ action: "mute", moderator: "modname" });
  });

  it("asks for confirmation before banning, then bans and disables the alert", async () => {
    const { guild } = makeGuild();
    botState.setSpamGuardConfig({ ...config, banDeleteMessageSeconds: 86400 });

    const ask = makeInteraction(guild, `${BAN_BUTTON_PREFIX}${USER}`);
    await handleSpamGuardButton(ask);
    expect(guild.members.ban).not.toHaveBeenCalled();
    const prompt = ask.reply.mock.calls[0][0];
    expect(prompt.ephemeral).toBe(true);
    expect(prompt.content).toContain("1 day");
    const confirmId = prompt.components[0].components[0].data.custom_id;
    expect(confirmId).toBe(`${BAN_CONFIRM_PREFIX}${USER}:${ALERT_MSG}`);

    const alert = { content: "alert", edit: vi.fn(async () => {}) };
    const confirm = makeInteraction(guild, confirmId, {
      channel: { messages: { fetch: vi.fn(async () => alert) } }
    });
    await handleSpamGuardButton(confirm);
    expect(guild.members.ban).toHaveBeenCalledWith(USER, {
      reason: expect.stringContaining("modname"),
      deleteMessageSeconds: 86400
    });
    expect(confirm.update.mock.calls[0][0].content).toContain("Banned");
    const edited = alert.edit.mock.calls[0][0];
    expect(edited.content).toContain("Banned by **modname**");
    expect(edited.components[0].components.every((c) => c.data.disabled)).toBe(true);
    expect(botState.modActions[0]).toMatchObject({ action: "ban", status: "success" });
  });

  it("kicks after confirmation", async () => {
    const { guild, target } = makeGuild();
    const confirm = makeInteraction(guild, `${KICK_CONFIRM_PREFIX}${USER}:${ALERT_MSG}`, {
      channel: { messages: { fetch: vi.fn(async () => null) } }
    });
    await handleSpamGuardButton(confirm);
    expect(target.kick).toHaveBeenCalled();
    expect(botState.modActions[0]).toMatchObject({ action: "kick", status: "success" });
  });

  it("tells the moderator when the bot lacks Kick Members", async () => {
    const { guild, target } = makeGuild({ perms: false });
    const ask = makeInteraction(guild, `${KICK_BUTTON_PREFIX}${USER}`);
    await handleSpamGuardButton(ask);
    expect(ask.reply.mock.calls[0][0].content).toMatch(/Kick Members/);
    expect(target.kick).not.toHaveBeenCalled();
  });
});

describe("pruneUserMessages", () => {
  const msg = (id, authorId, ago = 1000) => ({
    id,
    author: { id: authorId },
    createdTimestamp: Date.now() - ago,
    delete: vi.fn(async () => {})
  });

  it("deletes the user's recent messages in channels they posted in", async () => {
    const { guild, target } = makeGuild();
    const ch1 = makeChannel([msg("a", USER), msg("b", "someone"), msg("c", USER)]);
    const ch2 = makeChannel([msg("d", USER)]);
    guild.channels.cache.set(C1, ch1);
    guild.channels.cache.set(C2, ch2);

    // The spam guard learns the channels from the messages it sees
    process.env.DISCORD_GUILD_ID = GUILD;
    target.roles.cache = new Map();
    for (const [i, channelId] of [C1, C2].entries()) {
      await handleDiscordMessage({
        id: `55555555555555555${i}`,
        guild,
        member: target,
        author: { id: USER, bot: false },
        channelId,
        content: `hello ${i}`,
        attachments: new Map(),
        stickers: new Map(),
        createdTimestamp: Date.now(),
        client: { guilds: { cache: new Map([[GUILD, guild]]) } }
      });
    }

    const result = await pruneUserMessages(guild, USER);
    expect(result).toMatchObject({ deleted: 3, channels: 2, failed: [] });
    expect(ch1.bulkDelete.mock.calls[0][0].map((m) => m.id)).toEqual(["a", "c"]);
    expect(ch2.bulkDelete).not.toHaveBeenCalled(); // a single message is deleted directly
  });

  it("uses channels from the alert and skips messages older than 14 days", async () => {
    const { guild } = makeGuild();
    const old = msg("x", USER, 15 * 24 * 60 * 60 * 1000);
    guild.channels.cache.set(C1, makeChannel([old]));
    const result = await pruneUserMessages(guild, USER, [C1]);
    expect(result.deleted).toBe(0);
    expect(old.delete).not.toHaveBeenCalled();
  });
});
