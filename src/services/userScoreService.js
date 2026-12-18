import { loadUserStats, saveUserStats, saveUserStatsSync } from "../userScoreStore.js";

/**
 * User risk score for the Discord spam guard.
 *
 * Every message from a watched member gets a score from 0 to 100, built from three groups of
 * signals: who the account is (age, how recently it joined, avatar, roles), what the bot has
 * seen from it before (a regular lowers the score, coming back after a long silence raises it)
 * and what it is doing right now (image with no text, invite links, @everyone, the same content
 * already posted in another channel, hopping between channels). Each signal that fires adds a
 * reason, so the dashboard and the alerts can say why a user scored what they did.
 *
 * The activity history is kept per user in data/user-scores.json.
 */

const DAY = 24 * 60 * 60 * 1000;

/** Points per signal. Exported so the dashboard can show them. */
export const SCORE_WEIGHTS = Object.freeze({
  accountUnder7Days: 25,
  accountUnder30Days: 10,
  joinedUnder1Day: 20,
  joinedUnder7Days: 10,
  defaultAvatar: 10,
  noRoles: 5,
  firstMessageNewMember: 10,
  unseenFor30Days: 15,
  regular: -25,
  occasional: -10,
  attachmentsOnly: 15,
  inviteLink: 25,
  link: 5,
  everyoneMention: 20,
  sameContentElsewhere: 45,
  sameContentTwoMoreChannels: 15,
  channelHopping: 15,
  previouslyFlagged: 20
});

const W = SCORE_WEIGHTS;
const INVITE = /(discord\.gg|discord(app)?\.com\/invite)\/\S+/i;
const LINK = /https?:\/\/\S+/i;
const EVERYONE = /@(everyone|here)\b/i;

/**
 * Describe a message's content for scoring.
 * @param {{content?: string, attachmentCount?: number}} msg
 */
export function describeContent({ content = "", attachmentCount = 0 } = {}) {
  const text = (content || "").trim();
  return {
    hasText: text.length > 0,
    attachmentCount,
    hasInvite: INVITE.test(text),
    hasLink: LINK.test(text),
    mentionsEveryone: EVERYONE.test(text)
  };
}

/**
 * Pure scoring function.
 * @param {Object} input
 * @param {number} input.now
 * @param {number|null} input.accountCreatedAt
 * @param {number|null} input.joinedAt
 * @param {boolean} input.hasDefaultAvatar
 * @param {number} input.roleCount - Roles other than @everyone
 * @param {Object|null} input.stats - What the bot has stored about this user before this message
 * @param {number} input.trackingSince - When the bot started keeping stats
 * @param {Object} input.content - From describeContent()
 * @param {{sameContentChannels: number, recentChannels: number}} input.recent - Other channels
 *   with the same content within the spam guard window / other channels posted in within 30s
 * @returns {{ score: number, reasons: Array<{label: string, points: number}> }}
 */
export function scoreMessage(input) {
  const { now, stats, content = {}, recent = {} } = input;
  if (stats?.trusted) return { score: 0, reasons: [{ label: "Marked trusted", points: 0 }] };

  const reasons = [];
  const add = (label, points) => reasons.push({ label, points });

  if (input.accountCreatedAt) {
    const age = now - input.accountCreatedAt;
    if (age < 7 * DAY) add("Account less than 7 days old", W.accountUnder7Days);
    else if (age < 30 * DAY) add("Account less than 30 days old", W.accountUnder30Days);
  }
  const joinedAgo = input.joinedAt ? now - input.joinedAt : null;
  if (joinedAgo !== null) {
    if (joinedAgo < DAY) add("Joined the server less than a day ago", W.joinedUnder1Day);
    else if (joinedAgo < 7 * DAY) add("Joined the server less than 7 days ago", W.joinedUnder7Days);
  }
  if (input.hasDefaultAvatar) add("Default avatar", W.defaultAvatar);
  if (input.roleCount === 0) add("No roles", W.noRoles);

  if (!stats) {
    if (joinedAgo !== null && joinedAgo < 30 * DAY) {
      add("First message the bot has seen", W.firstMessageNewMember);
    } else if (now - input.trackingSince >= 30 * DAY) {
      add("No messages seen in 30+ days", W.unseenFor30Days);
    }
  } else {
    if (now - stats.lastSeen >= 30 * DAY) add("Back after 30+ days of silence", W.unseenFor30Days);
    if (stats.messages >= 50 && stats.activeDays >= 5) add("Regular chatter", W.regular);
    else if (stats.messages >= 10 && stats.activeDays >= 2) add("Occasional chatter", W.occasional);
    if (stats.flags > 0) add(`Flagged before (${stats.flags}x)`, W.previouslyFlagged);
  }

  if (!content.hasText && content.attachmentCount > 0) {
    add("Attachments with no text", W.attachmentsOnly);
  }
  if (content.hasInvite) add("Discord invite link", W.inviteLink);
  else if (content.hasLink) add("Link", W.link);
  if (content.mentionsEveryone) add("Tried @everyone/@here", W.everyoneMention);

  const same = recent.sameContentChannels || 0;
  if (same >= 1) add("Same content already posted in another channel", W.sameContentElsewhere);
  if (same >= 2) add("Same content in 2+ other channels", W.sameContentTwoMoreChannels);
  if ((recent.recentChannels || 0) >= 2) {
    add("Posted in 3+ channels within 30 seconds", W.channelHopping);
  }

  const total = reasons.reduce((sum, r) => sum + r.points, 0);
  return { score: Math.max(0, Math.min(100, total)), reasons };
}

// ---- Stored activity per user ---------------------------------------------------------------

const MAX_USERS = 20000;
const SAVE_DEBOUNCE_MS = 10000;
const users = new Map(); // userId -> stats
let trackingSince = Date.now();
let saveTimer = null;
let savePromise = Promise.resolve();

function dayKey(ts) {
  return new Date(ts).toISOString().slice(0, 10);
}

/**
 * Load stored stats into memory. `trackingSince` becomes the oldest firstSeen on file.
 * @param {Array<Object>} entries
 * @param {number} [now]
 */
export function hydrateUserStats(entries, now = Date.now()) {
  users.clear();
  trackingSince = now;
  for (const entry of entries || []) {
    if (!entry?.userId) continue;
    users.set(entry.userId, { ...entry });
    if (entry.firstSeen && entry.firstSeen < trackingSince) trackingSince = entry.firstSeen;
  }
}

export async function loadAndHydrateUserStats() {
  hydrateUserStats(await loadUserStats());
  return users.size;
}

export function getTrackingSince() {
  return trackingSince;
}

export function getUserStats(userId) {
  return users.get(userId) || null;
}

function scheduleSave() {
  dirty = true;
  if (saveTimer) return;
  saveTimer = setTimeout(() => {
    saveTimer = null;
    flushUserStats();
  }, SAVE_DEBOUNCE_MS);
  saveTimer.unref?.();
}

/** Write the stats file now (also called on exit). */
export function flushUserStats() {
  if (saveTimer) {
    clearTimeout(saveTimer);
    saveTimer = null;
  }
  const snapshot = [...users.values()];
  dirty = false;
  savePromise = savePromise
    .then(() => saveUserStats(snapshot))
    .catch((error) => console.warn("[SpamGuard] Failed to save user scores:", error.message));
  return savePromise;
}

let dirty = false;

/** Save synchronously if anything changed since the last write (process exit). */
export function flushUserStatsSync() {
  if (!dirty) return;
  try {
    saveUserStatsSync([...users.values()]);
    dirty = false;
  } catch (error) {
    console.warn("[SpamGuard] Failed to save user scores on exit:", error.message);
  }
}

function upsert(userId, username, now) {
  let entry = users.get(userId);
  if (!entry) {
    entry = {
      userId,
      username,
      firstSeen: now,
      lastSeen: now,
      messages: 0,
      activeDays: 0,
      lastDay: null,
      flags: 0,
      trusted: false,
      lastScore: 0,
      lastReasons: [],
      peakScore: 0,
      peakAt: null,
      peakReasons: []
    };
    users.set(userId, entry);
    if (users.size > MAX_USERS) {
      const oldest = [...users.values()].sort((a, b) => a.lastSeen - b.lastSeen)[0];
      if (oldest) users.delete(oldest.userId);
    }
  }
  if (username) entry.username = username;
  return entry;
}

/**
 * Count a message and remember its score.
 * @param {{userId: string, username: string, timestamp: number, score: number, reasons: Array}} m
 */
export function recordScoredMessage({ userId, username, timestamp, score, reasons }) {
  const entry = upsert(userId, username, timestamp);
  entry.messages += 1;
  entry.lastSeen = timestamp;
  const day = dayKey(timestamp);
  if (entry.lastDay !== day) {
    entry.activeDays += 1;
    entry.lastDay = day;
  }
  entry.lastScore = score;
  entry.lastReasons = reasons;
  // The peak is kept for 7 days so the dashboard shows who looked risky lately
  if (score >= entry.peakScore || !entry.peakAt || timestamp - entry.peakAt > 7 * DAY) {
    entry.peakScore = score;
    entry.peakAt = timestamp;
    entry.peakReasons = reasons;
  }
  scheduleSave();
  return entry;
}

/** Count a spam guard flag (mute) against a user. */
export function noteFlag(userId, username, now = Date.now()) {
  const entry = upsert(userId, username, now);
  entry.flags += 1;
  scheduleSave();
}

/**
 * Mark a user trusted (never scored) or not.
 * @returns {Object|null} Updated entry, null when the user is unknown
 */
export function setTrusted(userId, trusted) {
  const entry = users.get(userId);
  if (!entry) return null;
  entry.trusted = Boolean(trusted);
  scheduleSave();
  return { ...entry };
}

/**
 * Users for the dashboard, highest recent peak first.
 * @param {{search?: string, limit?: number, now?: number}} [options]
 */
export function listUserStats({ search = "", limit = 100, now = Date.now() } = {}) {
  const q = search.trim().toLowerCase();
  const recentPeak = (u) => (u.peakAt && now - u.peakAt <= 7 * DAY ? u.peakScore : 0);
  return [...users.values()]
    .filter((u) => !q || u.userId.includes(q) || (u.username || "").toLowerCase().includes(q))
    .map((u) => ({ ...u, recentPeak: recentPeak(u) }))
    .sort((a, b) => b.recentPeak - a.recentPeak || b.lastSeen - a.lastSeen)
    .slice(0, limit);
}

export function getUserCount() {
  return users.size;
}
