import { describe, it, expect, beforeEach, vi } from "vitest";
import botState from "../src/state/BotState.js";

vi.mock("../src/persistentRoleStore.js", () => ({
  loadPersistentRoles: vi.fn(async () => []),
  savePersistentRoles: vi.fn(async () => {})
}));
vi.mock("../src/userScoreStore.js", () => ({
  loadUserStats: vi.fn(async () => []),
  saveUserStats: vi.fn(async () => {}),
  saveUserStatsSync: vi.fn()
}));

import { savePersistentRoles } from "../src/persistentRoleStore.js";
import { DEFAULT_SPAM_GUARD_CONFIG } from "../src/services/spamGuardService.js";
import {
  trackedRoleIds,
  hydratePersistentRoles,
  getPersistentRoleHolders,
  recordMemberRoles,
  handleMemberUpdate,
  handleMemberAdd,
  rolesToRestore,
  syncPersistentRoles
} from "../src/services/persistentRoles.js";

const MUTED = "111111111111111111";
const VIP = "222222222222222222";
const GUILD = "333333333333333333";
const ALERT = "666666666666666666";

function makeGuild({ canManage = true } = {}) {
  const alertChannel = { isTextBased: () => true, send: vi.fn(async () => {}) };
  const guild = {
    id: GUILD,
    roles: {
      cache: new Map([
        [MUTED, { id: MUTED, name: "Muted", managed: false }],
        [VIP, { id: VIP, name: "VIP", managed: false }]
      ])
    },
    channels: { cache: new Map([[ALERT, alertChannel]]), fetch: vi.fn() },
    members: {
      me: {
        permissions: { has: () => canManage },
        roles: { highest: { comparePositionTo: () => 1 } }
      },
      fetch: vi.fn()
    }
  };
  const client = { guilds: { cache: new Map([[GUILD, guild]]) } };
  return { guild, client, alertChannel };
}

function makeMember(guild, client, id, roleIds = []) {
  return {
    id,
    guild,
    client,
    user: { id, username: `user${id.slice(-2)}`, bot: false },
    roles: { cache: new Map(roleIds.map((r) => [r, {}])), add: vi.fn(async () => {}) }
  };
}

beforeEach(() => {
  process.env.DISCORD_GUILD_ID = GUILD;
  hydratePersistentRoles([]);
  savePersistentRoles.mockClear();
  botState.setSpamGuardConfig({
    ...DEFAULT_SPAM_GUARD_CONFIG,
    mutedRoleId: MUTED,
    alertChannelId: ALERT
  });
});

describe("trackedRoleIds", () => {
  it("includes the muted role unless switched off, plus the extra roles", () => {
    expect([...trackedRoleIds()]).toEqual([MUTED]);
    const cfg = { ...botState.getSpamGuardConfig(), persistMutedRole: false };
    expect([...trackedRoleIds({ ...cfg, persistentRoleIds: [VIP] })]).toEqual([VIP]);
  });
});

describe("remembering holders", () => {
  it("records a member who gets the muted role and forgets them when it is removed", async () => {
    const { guild, client } = makeGuild();
    const id = "444444444444444401";
    handleMemberUpdate(makeMember(guild, client, id, [MUTED]));
    expect(getPersistentRoleHolders()).toMatchObject([{ userId: id, roleIds: [MUTED] }]);
    await vi.waitFor(() => expect(savePersistentRoles).toHaveBeenCalledTimes(1));

    handleMemberUpdate(makeMember(guild, client, id, []));
    expect(getPersistentRoleHolders()).toEqual([]);
  });

  it("ignores roles that are not persistent and other guilds", () => {
    const { guild, client } = makeGuild();
    expect(recordMemberRoles(makeMember(guild, client, "444444444444444402", [VIP]))).toBe(false);
    const other = makeMember({ ...guild, id: "999999999999999999" }, client, "444444444444444403", [
      MUTED
    ]);
    handleMemberUpdate(other);
    expect(getPersistentRoleHolders()).toEqual([]);
  });
});

describe("handleMemberAdd", () => {
  it("re-applies the muted role on rejoin and posts a notice", async () => {
    const { guild, client, alertChannel } = makeGuild();
    const id = "444444444444444404";
    hydratePersistentRoles([{ userId: id, roleIds: [MUTED] }]);
    const member = makeMember(guild, client, id);

    await handleMemberAdd(member);

    expect(member.roles.add).toHaveBeenCalledWith([MUTED], expect.stringContaining("rejoin"));
    expect(alertChannel.send.mock.calls[0][0].content).toContain(`Re-applied <@&${MUTED}>`);
    expect(botState.modActions[0]).toMatchObject({ action: "roles_restored", status: "success" });
  });

  it("does nothing for members it has no record of", async () => {
    const { guild, client, alertChannel } = makeGuild();
    const member = makeMember(guild, client, "444444444444444405");
    await handleMemberAdd(member);
    expect(member.roles.add).not.toHaveBeenCalled();
    expect(alertChannel.send).not.toHaveBeenCalled();
  });

  it("skips roles that are no longer persistent or that the bot cannot assign", async () => {
    const { guild } = makeGuild({ canManage: false });
    hydratePersistentRoles([{ userId: "u1", roleIds: [MUTED, VIP] }]);
    expect(rolesToRestore("u1", guild)).toEqual({
      restore: [],
      skipped: [{ roleId: MUTED, problem: expect.stringContaining("Manage Roles") }]
    });
  });
});

describe("syncPersistentRoles", () => {
  it("adds holders from a member scan, keeps members who left, drops stale roles", async () => {
    const { guild, client } = makeGuild();
    const left = "444444444444444410";
    const stillHere = "444444444444444411";
    const newlyMuted = "444444444444444412";
    hydratePersistentRoles([
      { userId: left, roleIds: [MUTED] },
      { userId: stillHere, roleIds: [MUTED] }
    ]);
    const members = new Map([
      [stillHere, makeMember(guild, client, stillHere, [])],
      [newlyMuted, makeMember(guild, client, newlyMuted, [MUTED])]
    ]);
    guild.members.fetch = vi.fn(async () => members);

    const result = await syncPersistentRoles(client);

    expect(result).toEqual({ holders: 2 });
    expect(
      getPersistentRoleHolders()
        .map((h) => h.userId)
        .sort()
    ).toEqual([left, newlyMuted]);
  });
});
