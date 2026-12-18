import { Router } from "express";
import botState from "../../state/BotState.js";
import { requireAuth, Permissions } from "../../auth/sessionManager.js";
import { loadBlacklist, addBlacklistWord, removeBlacklistWord } from "../../blacklistStore.js";
import {
  loadEmojiMappings,
  addEmojiMapping,
  removeEmojiMapping,
  loadUnmappedEmojis
} from "../../emojiMappingStore.js";
import { loadConfig, updateConfigSection } from "../../configStore.js";
import {
  DEFAULT_BAN_SYNC_CONFIG,
  REASON_TEMPLATE_TAGS,
  validateBanSyncConfig,
  normalizeChannel,
  getTrackedBanCount
} from "../../services/banSyncService.js";
import {
  validateSpamGuardConfig,
  describeGuild as describeSpamGuardGuild,
  BAN_DELETE_OPTIONS
} from "../../services/spamGuardService.js";
import { getPersistentRoleHolders } from "../../services/persistentRoles.js";
import {
  SCORE_WEIGHTS,
  listUserStats,
  setTrusted,
  getUserCount
} from "../../services/userScoreService.js";
import {
  loadAutoBanRules,
  addAutoBanRule,
  updateAutoBanRule,
  removeAutoBanRule,
  parseRegexInput
} from "../../autoBanStore.js";

/**
 * Create configuration API routes
 * @param {Object} options - Options including updateBlacklistFromEntries callback
 */
export function createConfigRoutes(options = {}) {
  const { updateBlacklistFromEntries } = options;
  const router = Router();

  /**
   * GET /api/config - Get current configuration (requires moderator)
   */
  router.get("/api/config", requireAuth(Permissions.MODERATOR), (req, res) => {
    const snapshot = botState.getSnapshot();
    res.json({
      channels: snapshot.channels,
      filters: {
        suspiciousFlagEnabled: snapshot.config.suspiciousFlagEnabled,
        reactionTimeoutSeconds: snapshot.config.reactionTimeoutSeconds
      },
      alerts: {
        freezeAlertRoleId: snapshot.config.freezeAlertRoleId,
        streamAlertRoleId: snapshot.config.streamAlertRoleId
      }
    });
  });

  /**
   * PUT /api/config - Update configuration (requires admin)
   * Note: Most config changes require a restart to take effect
   */
  router.put("/api/config", requireAuth(Permissions.ADMIN), (req, res) => {
    // For now, runtime config changes are limited
    // Most settings are loaded from env at startup
    res.json({
      success: false,
      message: "Runtime configuration changes not yet implemented. Edit .env and restart."
    });
  });

  /**
   * GET /api/blacklist - Get blacklist entries (requires moderator)
   */
  router.get("/api/blacklist", requireAuth(Permissions.MODERATOR), async (req, res) => {
    try {
      const words = await loadBlacklist();

      // Separate into plain words and regex patterns
      const plain = [];
      const regex = [];
      for (const entry of words) {
        if (entry.startsWith("/")) {
          regex.push(entry);
        } else {
          plain.push(entry);
        }
      }

      res.json({
        words: plain,
        regex,
        total: words.length
      });
    } catch (error) {
      res.status(500).json({ error: "Failed to load blacklist" });
    }
  });

  /**
   * POST /api/blacklist - Add blacklist entry (requires moderator)
   */
  router.post("/api/blacklist", requireAuth(Permissions.MODERATOR), async (req, res) => {
    const { word } = req.body;

    if (!word || typeof word !== "string") {
      return res.status(400).json({ error: "Missing or invalid 'word' field" });
    }

    const trimmed = word.trim();
    if (!trimmed) {
      return res.status(400).json({ error: "Word cannot be empty" });
    }

    try {
      const result = await addBlacklistWord(trimmed);

      if (result.added) {
        // Update runtime filters
        if (updateBlacklistFromEntries) {
          updateBlacklistFromEntries(result.words);
        }

        // Emit event for WebSocket subscribers
        botState.emit("blacklist:updated", { action: "add", word: trimmed });

        // Audit log
        const actor = req.session?.user?.username || "unknown";
        botState.recordAuditEvent(
          "blacklist_add",
          actor,
          {
            word: trimmed,
            total: result.words.length
          },
          "dashboard"
        );

        res.json({
          success: true,
          message: `Added "${trimmed}" to blacklist`,
          total: result.words.length
        });
      } else {
        res.json({
          success: false,
          message: `"${trimmed}" already in blacklist`
        });
      }
    } catch (error) {
      res.status(500).json({ error: "Failed to add blacklist entry" });
    }
  });

  /**
   * DELETE /api/blacklist - Remove blacklist entry (requires moderator)
   */
  router.delete("/api/blacklist", requireAuth(Permissions.MODERATOR), async (req, res) => {
    const { word } = req.body;

    if (!word || typeof word !== "string") {
      return res.status(400).json({ error: "Missing or invalid 'word' field" });
    }

    const trimmed = word.trim();
    if (!trimmed) {
      return res.status(400).json({ error: "Word cannot be empty" });
    }

    try {
      const result = await removeBlacklistWord(trimmed);

      if (result.removed) {
        // Update runtime filters
        if (updateBlacklistFromEntries) {
          updateBlacklistFromEntries(result.words);
        }

        // Emit event for WebSocket subscribers
        botState.emit("blacklist:updated", { action: "remove", word: trimmed });

        // Audit log
        const actor = req.session?.user?.username || "unknown";
        botState.recordAuditEvent(
          "blacklist_remove",
          actor,
          {
            word: trimmed,
            total: result.words.length
          },
          "dashboard"
        );

        res.json({
          success: true,
          message: `Removed "${trimmed}" from blacklist`,
          total: result.words.length
        });
      } else {
        res.json({
          success: false,
          message: `"${trimmed}" not found in blacklist`
        });
      }
    } catch (error) {
      res.status(500).json({ error: "Failed to remove blacklist entry" });
    }
  });

  /**
   * GET /api/channels - Get channel configuration (requires moderator)
   */
  router.get("/api/channels", requireAuth(Permissions.MODERATOR), (req, res) => {
    const snapshot = botState.getSnapshot();
    res.json(snapshot.channels);
  });

  /**
   * PUT /api/channels - Update channel configuration (requires admin)
   * Note: Channel changes require restart
   */
  router.put("/api/channels", requireAuth(Permissions.ADMIN), (req, res) => {
    res.json({
      success: false,
      message: "Runtime channel changes not supported. Edit TWITCH_CHANNEL in .env and restart."
    });
  });

  /**
   * GET /api/filters - Get filter settings (requires moderator)
   */
  router.get("/api/filters", requireAuth(Permissions.MODERATOR), (req, res) => {
    const { filters } = botState;
    res.json({
      blockCommands: filters?.blockCommands ?? true,
      blockEmotes: filters?.blockEmotes ?? false,
      onlyBlockedWords: filters?.onlyBlockedWords ?? false,
      blockedWordsCount: filters?.blockedWords?.length ?? 0,
      blockedRegexCount: filters?.blockedRegexes?.length ?? 0,
      allowedUsersCount: filters?.allowedUsers?.length ?? 0,
      blockedUsersCount: filters?.blockedUsers?.length ?? 0
    });
  });

  /**
   * PUT /api/filters - Update filter settings (requires admin)
   * Supports runtime changes for: blockCommands, blockEmotes, suspiciousFlagEnabled
   */
  router.put("/api/filters", requireAuth(Permissions.ADMIN), async (req, res) => {
    const { blockCommands, blockEmotes, suspiciousFlagEnabled } = req.body;
    const updates = {};
    const changes = [];

    // Validate and collect updates
    if (typeof blockCommands === "boolean") {
      updates.blockCommands = blockCommands;
      changes.push(`blockCommands: ${blockCommands}`);
    }
    if (typeof blockEmotes === "boolean") {
      updates.blockEmotes = blockEmotes;
      changes.push(`blockEmotes: ${blockEmotes}`);
    }
    if (typeof suspiciousFlagEnabled === "boolean") {
      updates.suspiciousFlagEnabled = suspiciousFlagEnabled;
      changes.push(`suspiciousFlagEnabled: ${suspiciousFlagEnabled}`);
    }

    if (Object.keys(updates).length === 0) {
      return res.status(400).json({
        error:
          "No valid filter settings provided. Expected: blockCommands, blockEmotes, or suspiciousFlagEnabled (boolean)"
      });
    }

    try {
      // Persist to config file
      await updateConfigSection("filters", updates);

      // Apply to runtime state
      for (const [key, value] of Object.entries(updates)) {
        botState.updateRuntimeConfig("filters", key, value);
      }

      // Audit log
      const actor = req.session?.user?.username || "unknown";
      botState.recordAuditEvent(
        "config_update",
        actor,
        {
          section: "filters",
          changes: updates
        },
        "dashboard"
      );

      // Emit event for WebSocket subscribers
      botState.emit("runtimeConfig:updated", { section: "filters", updates });

      res.json({
        success: true,
        message: `Updated filter settings: ${changes.join(", ")}`,
        filters: {
          blockCommands: botState.filters?.blockCommands ?? true,
          blockEmotes: botState.filters?.blockEmotes ?? false,
          suspiciousFlagEnabled: botState.config.suspiciousFlagEnabled
        }
      });
    } catch (error) {
      console.error("Failed to update filters:", error);
      res.status(500).json({ error: "Failed to update filter settings" });
    }
  });

  /**
   * GET /api/ban-sync - Get ban sync settings (requires moderator)
   */
  router.get("/api/ban-sync", requireAuth(Permissions.MODERATOR), (req, res) => {
    const current = botState.getBanSyncConfig();
    res.json({
      config: {
        ...DEFAULT_BAN_SYNC_CONFIG,
        ...current,
        reasonTemplate: current.reasonTemplate || DEFAULT_BAN_SYNC_CONFIG.reasonTemplate
      },
      channels: botState.twitchChannels.map(normalizeChannel).filter(Boolean),
      availableTags: [...REASON_TEMPLATE_TAGS],
      trackedCount: getTrackedBanCount()
    });
  });

  /**
   * PUT /api/ban-sync - Update ban sync settings (requires admin)
   * Body: { enabled, sourceChannel, targetChannels, mirrorUnbans, announceInDiscord, reasonTemplate }
   */
  router.put("/api/ban-sync", requireAuth(Permissions.ADMIN), async (req, res) => {
    const { config: validated, errors } = validateBanSyncConfig(req.body, botState.twitchChannels);
    if (errors.length) {
      return res.status(400).json({ error: errors.join("; "), errors });
    }

    try {
      await updateConfigSection("banSync", validated);
      botState.setBanSyncConfig(validated);

      const actor = req.session?.user?.username || "unknown";
      botState.recordAuditEvent(
        "config_update",
        actor,
        { section: "banSync", changes: validated },
        "dashboard"
      );

      const summary = validated.enabled
        ? `enabled, ${validated.sourceChannel} -> ${validated.targetChannels.join(", ")}`
        : "disabled";
      res.json({ success: true, message: `Ban sync ${summary}`, config: validated });
    } catch (error) {
      console.error("Failed to update ban sync settings:", error);
      res.status(500).json({ error: "Failed to update ban sync settings" });
    }
  });

  /**
   * GET /api/spam-guard - Discord spam guard settings plus the guild's roles and channels
   * (requires moderator)
   */
  router.get("/api/spam-guard", requireAuth(Permissions.MODERATOR), (req, res) => {
    const current = botState.getSpamGuardConfig();
    res.json({
      config: current,
      ...describeSpamGuardGuild(current),
      scoreWeights: SCORE_WEIGHTS,
      trackedUsers: getUserCount(),
      banDeleteOptions: BAN_DELETE_OPTIONS,
      persistentRoleHolders: getPersistentRoleHolders().length
    });
  });

  /**
   * GET /api/spam-guard/users?search=&limit= - Discord users with their risk scores, highest
   * recent peak first (requires moderator)
   */
  router.get("/api/spam-guard/users", requireAuth(Permissions.MODERATOR), (req, res) => {
    const search = typeof req.query.search === "string" ? req.query.search.slice(0, 100) : "";
    const limit = Math.min(500, Math.max(1, parseInt(req.query.limit, 10) || 100));
    res.json({ users: listUserStats({ search, limit }), total: getUserCount() });
  });

  /**
   * PUT /api/spam-guard/users/:userId/trusted - Mark a user trusted (never scored) or not
   * (requires moderator). Body: { trusted: boolean }
   */
  router.put(
    "/api/spam-guard/users/:userId/trusted",
    requireAuth(Permissions.MODERATOR),
    (req, res) => {
      if (typeof req.body?.trusted !== "boolean") {
        return res.status(400).json({ error: "trusted must be a boolean" });
      }
      const updated = setTrusted(req.params.userId, req.body.trusted);
      if (!updated) return res.status(404).json({ error: "Unknown user" });

      const actor = req.session?.user?.username || "unknown";
      botState.recordAuditEvent(
        "spam_guard_trust",
        actor,
        { userId: updated.userId, username: updated.username, trusted: updated.trusted },
        "dashboard"
      );
      res.json({ success: true, user: updated });
    }
  );

  /**
   * PUT /api/spam-guard - Update Discord spam guard settings (requires admin)
   * Body: { enabled, mutedRoleId, alertChannelId, minChannels, windowSeconds, requireIdentical,
   *         exemptRoleIds, ignoredChannelIds }
   */
  router.put("/api/spam-guard", requireAuth(Permissions.ADMIN), async (req, res) => {
    const { config: validated, errors } = validateSpamGuardConfig(req.body);
    if (errors.length) {
      return res.status(400).json({ error: errors.join("; "), errors });
    }

    try {
      await updateConfigSection("spamGuard", validated);
      botState.setSpamGuardConfig(validated);

      const actor = req.session?.user?.username || "unknown";
      botState.recordAuditEvent(
        "config_update",
        actor,
        { section: "spamGuard", changes: validated },
        "dashboard"
      );

      const { status } = describeSpamGuardGuild(validated);
      const warning =
        validated.enabled && status.roleProblem ? ` (warning: ${status.roleProblem})` : "";
      res.json({
        success: true,
        message: `Spam guard ${validated.enabled ? "enabled" : "disabled"}${warning}`,
        config: validated
      });
    } catch (error) {
      console.error("Failed to update spam guard settings:", error);
      res.status(500).json({ error: "Failed to update spam guard settings" });
    }
  });

  /**
   * GET /api/subscription-messages - Get subscription message templates (requires moderator)
   */
  router.get("/api/subscription-messages", requireAuth(Permissions.MODERATOR), async (req, res) => {
    try {
      const config = await loadConfig();

      // Helper to get effective enabled state (config value, or env default if null/undefined)
      const getEffectiveEnabled = (configEnabled, envVar) => {
        if (configEnabled !== null && configEnabled !== undefined) {
          return configEnabled;
        }
        // Env vars default to true unless explicitly set to "false"
        return process.env[envVar] !== "false";
      };

      const subConfig = config.subscriptionMessages?.sub;
      const resubConfig = config.subscriptionMessages?.resub;
      const giftSubConfig = config.subscriptionMessages?.giftSub;

      res.json({
        sub: {
          enabled: getEffectiveEnabled(subConfig?.enabled, "SUB_THANK_YOU_ENABLED"),
          message: subConfig?.message || "hype Welcome to Kandyland, {user}! kandyKiss"
        },
        resub: {
          enabled: getEffectiveEnabled(resubConfig?.enabled, "RESUB_THANK_YOU_ENABLED"),
          message: resubConfig?.message || "hype Welcome back to Kandyland, {user}! kandyKiss"
        },
        giftSub: {
          enabled: getEffectiveEnabled(giftSubConfig?.enabled, "GIFT_SUB_THANK_YOU_ENABLED"),
          messageSingle:
            giftSubConfig?.messageSingle ||
            "Thank you for gifting to {recipient}, {user}! kandyHype",
          messageMultiple:
            giftSubConfig?.messageMultiple ||
            "Thank you for gifting to {recipient_count} users, {user}! kandyHype"
        },
        availableTags: {
          all: ["user", "tier", "channel"],
          resub: ["months", "streak_months", "message"],
          giftSub: {
            single: ["recipient"],
            multiple: ["recipient_count"]
          }
        }
      });
    } catch (error) {
      console.error("Failed to load subscription messages:", error);
      res.status(500).json({ error: "Failed to load subscription message templates" });
    }
  });

  /**
   * PUT /api/subscription-messages - Update subscription message templates (requires admin)
   */
  router.put("/api/subscription-messages", requireAuth(Permissions.ADMIN), async (req, res) => {
    const { sub, resub, giftSub } = req.body;
    const updates = {};
    const changes = [];

    // Validate sub config
    if (sub !== undefined) {
      if (typeof sub !== "object") {
        return res.status(400).json({ error: "sub must be an object" });
      }
      updates.sub = {};
      if (typeof sub.enabled === "boolean") {
        updates.sub.enabled = sub.enabled;
        changes.push(`sub.enabled: ${sub.enabled}`);
      }
      if (typeof sub.message === "string") {
        updates.sub.message = sub.message;
        changes.push("sub.message updated");
      }
    }

    // Validate resub config
    if (resub !== undefined) {
      if (typeof resub !== "object") {
        return res.status(400).json({ error: "resub must be an object" });
      }
      updates.resub = {};
      if (typeof resub.enabled === "boolean") {
        updates.resub.enabled = resub.enabled;
        changes.push(`resub.enabled: ${resub.enabled}`);
      }
      if (typeof resub.message === "string") {
        updates.resub.message = resub.message;
        changes.push("resub.message updated");
      }
    }

    // Validate giftSub config
    if (giftSub !== undefined) {
      if (typeof giftSub !== "object") {
        return res.status(400).json({ error: "giftSub must be an object" });
      }
      updates.giftSub = {};
      if (typeof giftSub.enabled === "boolean") {
        updates.giftSub.enabled = giftSub.enabled;
        changes.push(`giftSub.enabled: ${giftSub.enabled}`);
      }
      if (typeof giftSub.messageSingle === "string") {
        updates.giftSub.messageSingle = giftSub.messageSingle;
        changes.push("giftSub.messageSingle updated");
      }
      if (typeof giftSub.messageMultiple === "string") {
        updates.giftSub.messageMultiple = giftSub.messageMultiple;
        changes.push("giftSub.messageMultiple updated");
      }
    }

    if (Object.keys(updates).length === 0) {
      return res.status(400).json({
        error: "No valid subscription message settings provided"
      });
    }

    try {
      // Persist to config file
      const newConfig = await updateConfigSection("subscriptionMessages", updates);

      // Apply to runtime state
      botState.setRuntimeConfig({ subscriptionMessages: newConfig.subscriptionMessages });

      // Audit log
      const actor = req.session?.user?.username || "unknown";
      botState.recordAuditEvent(
        "config_update",
        actor,
        {
          section: "subscriptionMessages",
          changes: changes
        },
        "dashboard"
      );

      // Emit event for WebSocket subscribers
      botState.emit("runtimeConfig:updated", { section: "subscriptionMessages", updates });

      res.json({
        success: true,
        message: `Updated subscription messages: ${changes.join(", ")}`,
        subscriptionMessages: newConfig.subscriptionMessages
      });
    } catch (error) {
      console.error("Failed to update subscription messages:", error);
      res.status(500).json({ error: "Failed to update subscription message templates" });
    }
  });

  /**
   * GET /api/emoji-mappings - Get all emoji mappings (requires moderator)
   */
  router.get("/api/emoji-mappings", requireAuth(Permissions.MODERATOR), async (req, res) => {
    try {
      const mappings = await loadEmojiMappings();
      res.json({ mappings });
    } catch (error) {
      res.status(500).json({ error: "Failed to load emoji mappings" });
    }
  });

  /**
   * GET /api/emoji-mappings/unmapped - Emojis seen in YouTube chat with no mapping (requires moderator)
   */
  router.get(
    "/api/emoji-mappings/unmapped",
    requireAuth(Permissions.MODERATOR),
    async (req, res) => {
      try {
        const unmapped = await loadUnmappedEmojis();
        res.json({ unmapped });
      } catch (error) {
        res.status(500).json({ error: "Failed to load unmapped emojis" });
      }
    }
  );

  /**
   * POST /api/emoji-mappings - Add/update emoji mapping (requires moderator)
   */
  router.post("/api/emoji-mappings", requireAuth(Permissions.MODERATOR), async (req, res) => {
    const { emoji, replacement } = req.body;

    if (!emoji || typeof emoji !== "string") {
      return res.status(400).json({ error: "Missing or invalid 'emoji' field" });
    }

    if (replacement === undefined || typeof replacement !== "string") {
      return res.status(400).json({ error: "Missing or invalid 'replacement' field" });
    }

    try {
      const result = await addEmojiMapping(emoji.trim(), replacement);

      if (result.added) {
        const actor = req.session?.user?.username || "unknown";
        botState.recordAuditEvent(
          "emoji_mapping_add",
          actor,
          { emoji: emoji.trim(), replacement },
          "dashboard"
        );
        botState.emit("emoji-mappings:updated", result.mappings);

        res.json({
          success: true,
          message: `Mapped "${emoji.trim()}" to "${replacement || "(strip)"}"`
        });
      }
    } catch (error) {
      res.status(500).json({ error: "Failed to add emoji mapping" });
    }
  });

  /**
   * DELETE /api/emoji-mappings - Remove emoji mapping (requires moderator)
   */
  router.delete("/api/emoji-mappings", requireAuth(Permissions.MODERATOR), async (req, res) => {
    const { emoji } = req.body;

    if (!emoji || typeof emoji !== "string") {
      return res.status(400).json({ error: "Missing or invalid 'emoji' field" });
    }

    try {
      const result = await removeEmojiMapping(emoji.trim());

      if (result.removed) {
        const actor = req.session?.user?.username || "unknown";
        botState.recordAuditEvent(
          "emoji_mapping_remove",
          actor,
          { emoji: emoji.trim() },
          "dashboard"
        );
        botState.emit("emoji-mappings:updated", result.mappings);

        res.json({ success: true, message: `Removed mapping for "${emoji.trim()}"` });
      } else {
        res.json({ success: false, message: `"${emoji.trim()}" not found in mappings` });
      }
    } catch (error) {
      res.status(500).json({ error: "Failed to remove emoji mapping" });
    }
  });

  /**
   * GET /api/auto-ban-rules - List all auto-ban rules
   */
  router.get("/api/auto-ban-rules", requireAuth(Permissions.MODERATOR), async (req, res) => {
    try {
      const rules = await loadAutoBanRules();
      res.json({ rules });
    } catch (error) {
      res.status(500).json({ error: "Failed to load auto-ban rules" });
    }
  });

  /**
   * POST /api/auto-ban-rules - Add a new auto-ban rule
   */
  router.post("/api/auto-ban-rules", requireAuth(Permissions.ADMIN), async (req, res) => {
    const { pattern, isRegex, flags, enabled, firstMsgOnly } = req.body;

    if (!pattern || typeof pattern !== "string" || !pattern.trim()) {
      return res.status(400).json({ error: "Pattern is required" });
    }

    if (isRegex) {
      // Accept `/pattern/flags` literal syntax; the store strips the delimiters
      const parsed = parseRegexInput(pattern, flags);
      try {
        new RegExp(parsed.pattern, parsed.flags);
      } catch (error) {
        return res.status(400).json({ error: `Invalid regex: ${error.message}` });
      }
    }

    try {
      const rule = await addAutoBanRule({
        pattern: pattern.trim(),
        isRegex: Boolean(isRegex),
        flags: flags || "i",
        enabled: enabled !== false,
        firstMsgOnly: firstMsgOnly !== false
      });

      const rules = await loadAutoBanRules();
      botState.setAutoBanRules(rules);

      const actor = req.session?.user?.username || "unknown";
      botState.recordAuditEvent("auto_ban_rule_added", actor, {
        ruleId: rule.id,
        pattern: rule.pattern
      });

      res.json({ rule });
    } catch (error) {
      res.status(500).json({ error: "Failed to add auto-ban rule" });
    }
  });

  /**
   * PUT /api/auto-ban-rules/:id - Update an auto-ban rule
   */
  router.put("/api/auto-ban-rules/:id", requireAuth(Permissions.ADMIN), async (req, res) => {
    const { id } = req.params;
    const updates = {};

    if ("enabled" in req.body) updates.enabled = Boolean(req.body.enabled);
    if ("firstMsgOnly" in req.body) updates.firstMsgOnly = Boolean(req.body.firstMsgOnly);
    if ("pattern" in req.body) {
      if (typeof req.body.pattern !== "string" || !req.body.pattern.trim()) {
        return res.status(400).json({ error: "Pattern must be a non-empty string" });
      }
      updates.pattern = req.body.pattern.trim();
    }
    if ("isRegex" in req.body) updates.isRegex = Boolean(req.body.isRegex);
    if ("flags" in req.body) updates.flags = req.body.flags;

    if (updates.isRegex || (updates.pattern && req.body.isRegex !== false)) {
      const pattern = updates.pattern || req.body.pattern;
      const flags = updates.flags || req.body.flags || "i";
      if (pattern) {
        const parsed = parseRegexInput(pattern, flags);
        try {
          new RegExp(parsed.pattern, parsed.flags);
        } catch (error) {
          return res.status(400).json({ error: `Invalid regex: ${error.message}` });
        }
      }
    }

    if (Object.keys(updates).length === 0) {
      return res.status(400).json({ error: "No valid updates provided" });
    }

    try {
      const updated = await updateAutoBanRule(id, updates);
      if (!updated) {
        return res.status(404).json({ error: "Rule not found" });
      }

      const rules = await loadAutoBanRules();
      botState.setAutoBanRules(rules);

      const actor = req.session?.user?.username || "unknown";
      botState.recordAuditEvent("auto_ban_rule_updated", actor, {
        ruleId: id,
        updates
      });

      res.json({ rule: updated });
    } catch (error) {
      res.status(500).json({ error: "Failed to update auto-ban rule" });
    }
  });

  /**
   * DELETE /api/auto-ban-rules/:id - Remove an auto-ban rule
   */
  router.delete("/api/auto-ban-rules/:id", requireAuth(Permissions.ADMIN), async (req, res) => {
    const { id } = req.params;

    try {
      const removed = await removeAutoBanRule(id);
      if (!removed) {
        return res.status(404).json({ error: "Rule not found" });
      }

      const rules = await loadAutoBanRules();
      botState.setAutoBanRules(rules);

      const actor = req.session?.user?.username || "unknown";
      botState.recordAuditEvent("auto_ban_rule_removed", actor, {
        ruleId: id
      });

      res.json({ success: true });
    } catch (error) {
      res.status(500).json({ error: "Failed to remove auto-ban rule" });
    }
  });

  return router;
}
