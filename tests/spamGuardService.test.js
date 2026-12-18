import { describe, it, expect, beforeEach, vi } from "vitest";
import botState from "../src/state/BotState.js";

// Keep the user score file out of the tests
vi.mock("../src/userScoreStore.js", () => ({
  loadUserStats: vi.fn(async () => []),
  saveUserStats: vi.fn(async () => {}),
  saveUserStatsSync: vi.fn()
}));

import { hydrateUserStats, getUserStats } from "../src/services/userScoreService.js";
import {
  DEFAULT_SPAM_GUARD_CONFIG,
  fingerprintMessage,
  evaluateHistory,
  validateSpamGuardConfig,
  recordMessage,
  resetSpamGuardState,
  handleDiscordMessage,
  handleMuteButton,
  recentContext,
  UNMUTE_BUTTON_PREFIX,
  MUTE_BUTTON_PREFIX
} from "../src/services/spamGuardService.js";
import { hasMessageContentIntent } from "../src/utils/discordIntents.js";

const ROLE = "111111111111111111";
const ALERT = "222222222222222222";
const GUILD = "333333333333333333";
const config = { ...DEFAULT_SPAM_GUARD_CONFIG, enabled: true, mutedRoleId: ROLE };

const image = [{ name: "image.jpg", size: 48213 }];

describe("fingerprintMessage", () => {
  it("is the same for the same image posted twice", () => {
    expect(fingerprintMessage({ attachments: image })).toBe(
      fingerprintMessage({ attachments: [{ name: "IMAGE.jpg", size: 48213 }] })
    );
  });

  it("differs for a different file size", () => {
    expect(fingerprintMessage({ attachments: image })).not.toBe(
      fingerprintMessage({ attachments: [{ name: "image.jpg", size: 1 }] })
    );
  });

  it("ignores attachment order and whitespace/case in text", () => {
    const a = [
      { name: "a.png", size: 1 },
      { name: "b.png", size: 2 }
    ];
    expect(fingerprintMessage({ content: "Free  NITRO", attachments: a })).toBe(
      fingerprintMessage({ content: "free nitro ", attachments: [...a].reverse() })
    );
  });

  it("is null when nothing is visible (no Message Content intent)", () => {
    expect(fingerprintMessage({ content: "", attachments: [] })).toBeNull();
  });
});

describe("evaluateHistory", () => {
  const now = 1_000_000;
  const msg = (channelId, fingerprint, ago = 0) => ({
    channelId,
    fingerprint,
    timestamp: now - ago
  });

  it("flags the same message in minChannels different channels", () => {
    const result = evaluateHistory([msg("a", "x"), msg("b", "x"), msg("c", "x")], config, now);
    expect(result.channelIds).toEqual(["a", "b", "c"]);
    expect(result.identical).toBe(true);
  });

  it("does not flag repeats in the same channel", () => {
    expect(evaluateHistory([msg("a", "x"), msg("a", "x"), msg("a", "x")], config, now)).toBeNull();
  });

  it("does not flag different messages when identical is required", () => {
    expect(evaluateHistory([msg("a", "x"), msg("b", "y"), msg("c", "z")], config, now)).toBeNull();
  });

  it("flags different messages when identical is not required", () => {
    const cfg = { ...config, requireIdentical: false };
    expect(evaluateHistory([msg("a", "x"), msg("b", "y"), msg("c", "z")], cfg, now)).not.toBeNull();
  });

  it("falls back to counting channels when content is not visible", () => {
    const result = evaluateHistory([msg("a", null), msg("b", null), msg("c", null)], config, now);
    expect(result.identical).toBe(false);
  });

  it("ignores messages outside the window", () => {
    const old = (config.windowSeconds + 1) * 1000;
    expect(
      evaluateHistory([msg("a", "x", old), msg("b", "x"), msg("c", "x")], config, now)
    ).toBeNull();
  });
});

describe("validateSpamGuardConfig", () => {
  it("accepts a full config", () => {
    const { config: out, errors } = validateSpamGuardConfig({
      ...config,
      alertChannelId: ALERT,
      exemptRoleIds: [ROLE, ROLE]
    });
    expect(errors).toEqual([]);
    expect(out.exemptRoleIds).toEqual([ROLE]);
  });

  it("requires a muted role when enabled", () => {
    const { errors } = validateSpamGuardConfig({ enabled: true });
    expect(errors.join()).toMatch(/muted role/);
  });

  it("rejects bad ids and out-of-range numbers", () => {
    const { config: out, errors } = validateSpamGuardConfig({
      mutedRoleId: "abc",
      minChannels: 1,
      windowSeconds: 99999,
      ignoredChannelIds: ["x"]
    });
    expect(out).toBeNull();
    expect(errors).toHaveLength(4);
  });

  it("allows saving a disabled, empty config", () => {
    expect(validateSpamGuardConfig({ enabled: false }).errors).toEqual([]);
  });
});

describe("recordMessage", () => {
  beforeEach(() => resetSpamGuardState());

  const entry = (userId, channelId, timestamp) => ({
    userId,
    channelId,
    messageId: `${channelId}-${timestamp}`,
    fingerprint: "x",
    timestamp
  });

  it("flags once and then ignores the rest of the burst", () => {
    expect(recordMessage(entry("u", "a", 1000), config)).toBeNull();
    expect(recordMessage(entry("u", "b", 2000), config)).toBeNull();
    expect(recordMessage(entry("u", "c", 3000), config)).not.toBeNull();
    expect(recordMessage(entry("u", "d", 4000), config)).toBeNull();
  });

  it("keeps users apart", () => {
    recordMessage(entry("u1", "a", 1000), config);
    recordMessage(entry("u2", "b", 1000), config);
    expect(recordMessage(entry("u3", "c", 1000), config)).toBeNull();
  });
});

function makeGuild({ canManage = true } = {}) {
  const role = { id: ROLE, managed: false };
  const alertChannel = { isTextBased: () => true, send: vi.fn(async () => {}) };
  const guild = {
    id: GUILD,
    roles: { cache: new Map([[ROLE, role]]) },
    channels: {
      cache: new Map([
        [ALERT, alertChannel],
        ["c1", { name: "pictures" }],
        ["c2", { name: "rank" }],
        ["c3", { name: "memes" }]
      ]),
      fetch: vi.fn()
    },
    members: {
      me: {
        permissions: { has: () => canManage },
        roles: { highest: { comparePositionTo: () => 1 } }
      }
    }
  };
  return { guild, alertChannel };
}

function makeMember(guild, roleIds = []) {
  return {
    id: "444444444444444444",
    guild,
    user: { id: "444444444444444444", username: "lasa6939", tag: "lasa6939" },
    permissions: { has: () => false },
    roles: { cache: new Map(roleIds.map((id) => [id, {}])), add: vi.fn(async () => {}) }
  };
}

function makeMessage(guild, member, channelId, n) {
  return {
    id: `55555555555555555${n}`,
    guild,
    member,
    author: { id: member.id, bot: false },
    channelId,
    content: "",
    attachments: new Map([["a", { name: "image.jpg", size: 48213 }]]),
    stickers: new Map(),
    createdTimestamp: 1_000_000 + n * 1000,
    client: { guilds: { cache: new Map([[GUILD, guild]]) } }
  };
}

describe("handleDiscordMessage", () => {
  beforeEach(() => {
    resetSpamGuardState();
    hydrateUserStats([]);
    process.env.DISCORD_GUILD_ID = GUILD;
  });

  it("mutes the user and posts an alert after the third channel", async () => {
    const { guild, alertChannel } = makeGuild();
    const member = makeMember(guild);
    botState.setSpamGuardConfig({ ...config, alertChannelId: ALERT });
    botState.discordClient = { guilds: { cache: new Map([[GUILD, guild]]) } };

    await handleDiscordMessage(makeMessage(guild, member, "c1", 1));
    await handleDiscordMessage(makeMessage(guild, member, "c2", 2));
    expect(member.roles.add).not.toHaveBeenCalled();
    await handleDiscordMessage(makeMessage(guild, member, "c3", 3));

    expect(member.roles.add).toHaveBeenCalledWith(ROLE, expect.stringContaining("3 channels"));
    expect(alertChannel.send).toHaveBeenCalledTimes(1);
    const sent = alertChannel.send.mock.calls[0][0];
    expect(sent.content).toContain("<#c1>, <#c2>, <#c3>");
    expect(sent.content).toContain("image.jpg");
    expect(sent.allowedMentions).toEqual({ parse: [] });
    expect(sent.components[0].components[0].data.custom_id).toBe(
      `${UNMUTE_BUTTON_PREFIX}${member.id}`
    );
    expect(botState.modActions[0]).toMatchObject({ action: "mute", status: "success" });
  });

  it("does nothing for exempt members", async () => {
    const exempt = "666666666666666666";
    const { guild } = makeGuild();
    const member = makeMember(guild, [exempt]);
    botState.setSpamGuardConfig({ ...config, exemptRoleIds: [exempt] });
    for (const [i, ch] of ["c1", "c2", "c3"].entries()) {
      await handleDiscordMessage(makeMessage(guild, member, ch, i));
    }
    expect(member.roles.add).not.toHaveBeenCalled();
  });

  it("reports a missing Manage Roles permission instead of throwing", async () => {
    const { guild, alertChannel } = makeGuild({ canManage: false });
    const member = makeMember(guild);
    botState.setSpamGuardConfig({ ...config, alertChannelId: ALERT });
    for (const [i, ch] of ["c1", "c2", "c3"].entries()) {
      await handleDiscordMessage(makeMessage(guild, member, ch, i));
    }
    expect(member.roles.add).not.toHaveBeenCalled();
    expect(alertChannel.send.mock.calls[0][0].content).toMatch(/Manage Roles/);
    expect(alertChannel.send.mock.calls[0][0].components).toEqual([]);
    expect(botState.modActions[0]).toMatchObject({ action: "mute", status: "failed" });
  });

  it("does nothing when disabled", async () => {
    const { guild } = makeGuild();
    const member = makeMember(guild);
    botState.setSpamGuardConfig({ ...config, enabled: false });
    for (const [i, ch] of ["c1", "c2", "c3"].entries()) {
      await handleDiscordMessage(makeMessage(guild, member, ch, i));
    }
    expect(member.roles.add).not.toHaveBeenCalled();
  });
});

describe("hasMessageContentIntent", () => {
  const reply = (body, ok = true) => vi.fn(async () => ({ ok, json: async () => body }));

  it("is true when either message content flag is set", async () => {
    expect(await hasMessageContentIntent("t", reply({ flags: 1 << 19 }))).toBe(true);
    expect(await hasMessageContentIntent("t", reply({ flags: 1 << 18 }))).toBe(true);
  });

  it("is false when neither is set", async () => {
    expect(await hasMessageContentIntent("t", reply({ flags: 1 << 15 }))).toBe(false);
  });

  it("is null when the request fails", async () => {
    expect(await hasMessageContentIntent("t", reply({}, false))).toBeNull();
  });
});

describe("recentContext", () => {
  beforeEach(() => resetSpamGuardState());
  const e = (channelId, fingerprint, timestamp) => ({
    userId: "u",
    channelId,
    messageId: `${channelId}${timestamp}`,
    fingerprint,
    timestamp
  });

  it("counts other channels with the same content and recent channel hops", () => {
    recordMessage(e("a", "x", 1000), config);
    recordMessage(e("b", "y", 2000), config);
    expect(recentContext(e("c", "x", 3000), config)).toEqual({
      sameContentChannels: 1,
      recentChannels: 2
    });
  });

  it("does not count the channel the message is in", () => {
    recordMessage(e("a", "x", 1000), config);
    expect(recentContext(e("a", "x", 2000), config).sameContentChannels).toBe(0);
  });
});

describe("risk score in handleDiscordMessage", () => {
  const scoring = {
    ...config,
    alertChannelId: ALERT,
    scoringEnabled: true,
    scoreAlertThreshold: 60,
    scoreAutoMute: false,
    scoreMuteThreshold: 85
  };

  beforeEach(() => {
    resetSpamGuardState();
    hydrateUserStats([], 1_000_000);
    process.env.DISCORD_GUILD_ID = GUILD;
  });

  it("alerts with a Mute button at the second channel, before the hard rule", async () => {
    const { guild, alertChannel } = makeGuild();
    const member = makeMember(guild);
    botState.setSpamGuardConfig(scoring);

    await handleDiscordMessage(makeMessage(guild, member, "c1", 1));
    expect(alertChannel.send).not.toHaveBeenCalled();
    await handleDiscordMessage(makeMessage(guild, member, "c2", 2));

    expect(member.roles.add).not.toHaveBeenCalled();
    expect(alertChannel.send).toHaveBeenCalledTimes(1);
    const sent = alertChannel.send.mock.calls[0][0];
    expect(sent.content).toMatch(/suspicious/);
    expect(sent.content).toContain("Same content already posted in another channel");
    expect(sent.components[0].components[0].data.custom_id).toBe(
      `${MUTE_BUTTON_PREFIX}${member.id}`
    );
    expect(getUserStats(member.id).messages).toBe(2);
  });

  it("auto-mutes at the mute threshold", async () => {
    const { guild, alertChannel } = makeGuild();
    const member = makeMember(guild);
    // Brand new account that just joined
    member.user.createdTimestamp = 1_000_000;
    member.joinedTimestamp = 1_000_000;
    botState.setSpamGuardConfig({ ...scoring, scoreAutoMute: true });

    await handleDiscordMessage(makeMessage(guild, member, "c1", 1));
    await handleDiscordMessage(makeMessage(guild, member, "c2", 2));

    expect(member.roles.add).toHaveBeenCalledWith(ROLE, expect.stringContaining("risk score"));
    const last = alertChannel.send.mock.calls.at(-1)[0];
    expect(last.content).toMatch(/added muted role/);
    expect(getUserStats(member.id).flags).toBe(1);
  });

  it("stays quiet with the score switched off", async () => {
    const { guild, alertChannel } = makeGuild();
    const member = makeMember(guild);
    botState.setSpamGuardConfig({ ...scoring, scoringEnabled: false });
    await handleDiscordMessage(makeMessage(guild, member, "c1", 1));
    await handleDiscordMessage(makeMessage(guild, member, "c2", 2));
    expect(alertChannel.send).not.toHaveBeenCalled();
    // ...but activity is still collected
    expect(getUserStats(member.id).messages).toBe(2);
  });
});

describe("handleMuteButton", () => {
  it("mutes the member and swaps in the unmute button", async () => {
    const { guild } = makeGuild();
    const target = makeMember(guild);
    const mod = { permissions: { has: () => true }, roles: { cache: new Map() } };
    guild.members.fetch = vi.fn(async (id) => (id === "mod" ? mod : target));
    botState.setSpamGuardConfig({ ...config });

    const interaction = {
      customId: `${MUTE_BUTTON_PREFIX}${target.id}`,
      guild,
      user: { id: "mod", username: "modname" },
      message: { content: "alert" },
      reply: vi.fn(),
      update: vi.fn(async () => {})
    };
    await handleMuteButton(interaction);

    expect(target.roles.add).toHaveBeenCalledWith(ROLE, expect.stringContaining("modname"));
    const update = interaction.update.mock.calls[0][0];
    expect(update.content).toContain("Muted by **modname**");
    expect(update.components[0].components[0].data.custom_id).toBe(
      `${UNMUTE_BUTTON_PREFIX}${target.id}`
    );
    expect(botState.modActions[0]).toMatchObject({ action: "mute", moderator: "modname" });
  });
});
