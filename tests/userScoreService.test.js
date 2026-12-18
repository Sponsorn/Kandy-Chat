import { describe, it, expect, beforeEach, vi } from "vitest";

vi.mock("../src/userScoreStore.js", () => ({
  loadUserStats: vi.fn(async () => []),
  saveUserStats: vi.fn(async () => {}),
  saveUserStatsSync: vi.fn()
}));

import {
  SCORE_WEIGHTS as W,
  scoreMessage,
  describeContent,
  hydrateUserStats,
  recordScoredMessage,
  getUserStats,
  getTrackingSince,
  noteFlag,
  setTrusted,
  listUserStats
} from "../src/services/userScoreService.js";

const DAY = 24 * 60 * 60 * 1000;
const NOW = 1_800_000_000_000;

// An established member: old account, joined long ago, custom avatar, has roles
const base = {
  now: NOW,
  accountCreatedAt: NOW - 1000 * DAY,
  joinedAt: NOW - 400 * DAY,
  hasDefaultAvatar: false,
  roleCount: 2,
  stats: null,
  trackingSince: NOW - 5 * DAY,
  content: describeContent({ content: "hello" }),
  recent: { sameContentChannels: 0, recentChannels: 0 }
};

const labels = (r) => r.reasons.map((x) => x.label);

describe("describeContent", () => {
  it("spots invites, links and @everyone", () => {
    expect(describeContent({ content: "join discord.gg/abc" }).hasInvite).toBe(true);
    expect(describeContent({ content: "https://x.y/z" })).toMatchObject({
      hasLink: true,
      hasInvite: false
    });
    expect(describeContent({ content: "@everyone free nitro" }).mentionsEveryone).toBe(true);
    expect(describeContent({ content: "", attachmentCount: 1 })).toMatchObject({
      hasText: false,
      attachmentCount: 1
    });
  });
});

describe("scoreMessage", () => {
  it("scores a normal message from an established member at 0", () => {
    expect(scoreMessage(base).score).toBe(0);
  });

  it("adds up profile signals for a fresh account", () => {
    const r = scoreMessage({
      ...base,
      accountCreatedAt: NOW - DAY,
      joinedAt: NOW - 60 * 1000,
      hasDefaultAvatar: true,
      roleCount: 0
    });
    expect(r.score).toBe(
      W.accountUnder7Days +
        W.joinedUnder1Day +
        W.defaultAvatar +
        W.noRoles +
        W.firstMessageNewMember
    );
  });

  it("scores the compromised-account pattern: image only, same content in another channel", () => {
    const r = scoreMessage({
      ...base,
      content: describeContent({ content: "", attachmentCount: 1 }),
      recent: { sameContentChannels: 1, recentChannels: 1 }
    });
    expect(r.score).toBe(W.attachmentsOnly + W.sameContentElsewhere);
    expect(r.score).toBeGreaterThanOrEqual(60);
  });

  it("does not penalise members the bot has not seen until tracking has run 30 days", () => {
    expect(labels(scoreMessage(base))).not.toContain("No messages seen in 30+ days");
    const later = scoreMessage({ ...base, trackingSince: NOW - 31 * DAY });
    expect(labels(later)).toContain("No messages seen in 30+ days");
  });

  it("raises the score for an account back after a long silence", () => {
    const stats = { lastSeen: NOW - 40 * DAY, messages: 3, activeDays: 1, flags: 0 };
    expect(scoreMessage({ ...base, stats }).score).toBe(W.unseenFor30Days);
  });

  it("lowers the score for regulars but never below 0", () => {
    const stats = { lastSeen: NOW - DAY, messages: 200, activeDays: 30, flags: 0 };
    const r = scoreMessage({
      ...base,
      stats,
      content: describeContent({ content: "", attachmentCount: 1 })
    });
    expect(labels(r)).toContain("Regular chatter");
    expect(r.score).toBe(0);
  });

  it("counts previous flags, invites, @everyone and channel hopping", () => {
    const stats = { lastSeen: NOW - DAY, messages: 1, activeDays: 1, flags: 2 };
    const r = scoreMessage({
      ...base,
      stats,
      content: describeContent({ content: "@everyone discord.gg/free" }),
      recent: { sameContentChannels: 2, recentChannels: 2 }
    });
    expect(r.score).toBe(100); // clamped
    expect(labels(r)).toEqual(
      expect.arrayContaining([
        "Flagged before (2x)",
        "Discord invite link",
        "Tried @everyone/@here",
        "Same content in 2+ other channels",
        "Posted in 3+ channels within 30 seconds"
      ])
    );
  });

  it("returns 0 for trusted users", () => {
    const r = scoreMessage({ ...base, stats: { trusted: true }, accountCreatedAt: NOW });
    expect(r.score).toBe(0);
  });
});

describe("stored stats", () => {
  beforeEach(() => hydrateUserStats([], NOW));

  const record = (userId, timestamp, score = 0) =>
    recordScoredMessage({ userId, username: "name", timestamp, score, reasons: [] });

  it("counts messages and distinct active days", () => {
    record("u", NOW);
    record("u", NOW + 1000);
    record("u", NOW + DAY);
    expect(getUserStats("u")).toMatchObject({ messages: 3, activeDays: 2, lastSeen: NOW + DAY });
  });

  it("keeps the peak score and lets it expire after 7 days", () => {
    record("u", NOW, 70);
    record("u", NOW + 1000, 10);
    expect(getUserStats("u")).toMatchObject({ peakScore: 70, lastScore: 10 });
    record("u", NOW + 8 * DAY, 5);
    expect(getUserStats("u").peakScore).toBe(5);
  });

  it("takes trackingSince from the oldest stored entry", () => {
    hydrateUserStats([{ userId: "a", firstSeen: NOW - 50 * DAY, lastSeen: NOW }], NOW);
    expect(getTrackingSince()).toBe(NOW - 50 * DAY);
  });

  it("counts flags, trust and lists by recent peak", () => {
    record("low", NOW, 10);
    record("high", NOW, 90);
    noteFlag("high", "name", NOW);
    expect(getUserStats("high").flags).toBe(1);
    expect(setTrusted("low", true).trusted).toBe(true);
    expect(setTrusted("nobody", true)).toBeNull();
    const list = listUserStats({ now: NOW });
    expect(list.map((u) => u.userId)).toEqual(["high", "low"]);
    expect(listUserStats({ search: "hig", now: NOW })).toHaveLength(1);
  });
});
