import { html } from "htm/preact";
import { useState, useEffect, useCallback } from "preact/hooks";
import { config, autoBan } from "../api.js";
import { canAdmin } from "../state.js";

function ConfigSection({ title, children, badge = null }) {
  return html`
    <div class="card" style="margin-bottom: 1rem;">
      <div class="card-header" style="display: flex; align-items: center; gap: 0.5rem;">
        <span class="card-title">${title}</span>
        ${badge &&
        html`<span class="badge" style="font-size: 0.7rem; padding: 0.2rem 0.5rem;"
          >${badge}</span
        >`}
      </div>
      <div class="card-body">${children}</div>
    </div>
  `;
}

function ConfigItem({ label, value }) {
  const displayValue = () => {
    if (value === null || value === undefined) return "Not set";
    if (typeof value === "boolean") return value ? "Enabled" : "Disabled";
    if (Array.isArray(value)) return value.length ? value.join(", ") : "None";
    return String(value);
  };

  return html`
    <div
      style="display: flex; justify-content: space-between; padding: 0.5rem 0; border-bottom: 1px solid var(--border-color);"
    >
      <span style="color: var(--text-secondary);">${label}</span>
      <span style="font-family: monospace;">${displayValue()}</span>
    </div>
  `;
}

function ToggleSwitch({ label, checked, onChange, disabled = false, description = null }) {
  // When disabled, always show toggle in "off" position with muted styling
  const effectiveChecked = disabled ? false : checked;

  return html`
    <div
      style="display: flex; justify-content: space-between; align-items: center; padding: 0.75rem 0; border-bottom: 1px solid var(--border-color);"
    >
      <div>
        <span style=${{ color: disabled ? "var(--text-muted)" : "var(--text-primary)" }}
          >${label}</span
        >
        ${description &&
        html`<p style="color: var(--text-secondary); font-size: 0.85rem; margin: 0.25rem 0 0 0;">
          ${description}
        </p>`}
      </div>
      <label
        class="toggle-switch"
        style="position: relative; display: inline-block; width: 48px; height: 26px;"
      >
        <input
          type="checkbox"
          checked=${checked}
          onChange=${(e) => onChange(e.target.checked)}
          disabled=${disabled}
          style="opacity: 0; width: 0; height: 0;"
        />
        <span
          style=${{
            position: "absolute",
            cursor: disabled ? "not-allowed" : "pointer",
            top: 0,
            left: 0,
            right: 0,
            bottom: 0,
            backgroundColor: disabled
              ? "var(--bg-tertiary)"
              : effectiveChecked
                ? "var(--accent-primary)"
                : "var(--bg-hover)",
            border: disabled
              ? "1px solid var(--border-color)"
              : effectiveChecked
                ? "none"
                : "2px solid var(--border-color)",
            transition: "0.3s",
            borderRadius: "26px"
          }}
        >
          <span
            style=${{
              position: "absolute",
              content: "",
              height: "20px",
              width: "20px",
              left: effectiveChecked ? "25px" : "3px",
              bottom: disabled ? "2px" : "3px",
              backgroundColor: disabled ? "var(--text-muted)" : "white",
              transition: "0.3s",
              borderRadius: "50%"
            }}
          ></span>
        </span>
      </label>
    </div>
  `;
}

function TemplateEditor({ label, value, onChange, tags = [], placeholder = "" }) {
  const insertTag = (tag) => {
    const newValue = value + `{${tag}}`;
    onChange(newValue);
  };

  return html`
    <div style="margin-bottom: 1rem;">
      <label
        style="display: block; color: var(--text-secondary); margin-bottom: 0.5rem; font-size: 0.9rem;"
      >
        ${label}
      </label>
      <textarea
        value=${value}
        onInput=${(e) => onChange(e.target.value)}
        placeholder=${placeholder}
        style=${{
          width: "100%",
          minHeight: "80px",
          padding: "0.75rem",
          backgroundColor: "var(--bg-secondary)",
          border: "1px solid var(--border-color)",
          borderRadius: "4px",
          color: "var(--text-primary)",
          fontFamily: "monospace",
          fontSize: "0.9rem",
          resize: "vertical"
        }}
      />
      ${tags.length > 0 &&
      html`
        <div style="margin-top: 0.5rem; display: flex; flex-wrap: wrap; gap: 0.25rem;">
          <span style="color: var(--text-secondary); font-size: 0.8rem; margin-right: 0.5rem;"
            >Insert tag:</span
          >
          ${tags.map(
            (tag) => html`
              <button
                type="button"
                onClick=${() => insertTag(tag)}
                style=${{
                  padding: "0.2rem 0.5rem",
                  fontSize: "0.75rem",
                  backgroundColor: "var(--bg-tertiary)",
                  border: "1px solid var(--border-color)",
                  borderRadius: "3px",
                  color: "var(--text-secondary)",
                  cursor: "pointer"
                }}
              >
                {${tag}}
              </button>
            `
          )}
        </div>
      `}
    </div>
  `;
}

function AutoBanSection() {
  const [rules, setRules] = useState([]);
  const [loading, setLoading] = useState(true);
  const [showAddForm, setShowAddForm] = useState(false);
  const [newPattern, setNewPattern] = useState("");
  const [newIsRegex, setNewIsRegex] = useState(true);
  const [newFirstMsgOnly, setNewFirstMsgOnly] = useState(true);
  const [error, setError] = useState(null);
  const isAdmin = canAdmin.value;

  const loadRules = useCallback(async () => {
    try {
      const data = await autoBan.getRules();
      setRules(data.rules || []);
    } catch (err) {
      console.error("Failed to load auto-ban rules:", err);
    } finally {
      setLoading(false);
    }
  }, []);

  useEffect(() => {
    loadRules();
    const handler = () => loadRules();
    window.addEventListener("app:config-update", handler);
    return () => window.removeEventListener("app:config-update", handler);
  }, [loadRules]);

  const handleToggle = async (id, field, value) => {
    try {
      setError(null);
      await autoBan.updateRule(id, { [field]: value });
      setRules((prev) => prev.map((r) => (r.id === id ? { ...r, [field]: value } : r)));
    } catch (err) {
      setError(err.message);
    }
  };

  const handleAdd = async () => {
    if (!newPattern.trim()) return;
    try {
      setError(null);
      const data = await autoBan.addRule({
        pattern: newPattern.trim(),
        isRegex: newIsRegex,
        flags: "i",
        enabled: true,
        firstMsgOnly: newFirstMsgOnly
      });
      setRules((prev) => [...prev, data.rule]);
      setNewPattern("");
      setShowAddForm(false);
    } catch (err) {
      setError(err.message);
    }
  };

  const handleRemove = async (id) => {
    try {
      setError(null);
      await autoBan.removeRule(id);
      setRules((prev) => prev.filter((r) => r.id !== id));
    } catch (err) {
      setError(err.message);
    }
  };

  if (loading) {
    return html`<${ConfigSection} title="Auto Ban Rules" badge="Loading...">
      <p style="color: var(--text-secondary);">Loading...</p>
    </${ConfigSection}>`;
  }

  return html`
    <${ConfigSection} title="Auto Ban Rules" badge=${isAdmin ? "Editable" : "View only"}>
      ${error && html`<p style="color: var(--error-color); margin-bottom: 0.5rem;">${error}</p>`}
      ${
        rules.length === 0
          ? html`<p style="color: var(--text-secondary); padding: 0.5rem 0;">
              No auto-ban rules configured.
            </p>`
          : html`
              <div style="overflow-x: auto;">
                <table style="width: 100%; border-collapse: collapse; font-size: 0.9rem;">
                  <thead>
                    <tr style="border-bottom: 2px solid var(--border-color);">
                      <th style="text-align: left; padding: 0.5rem; color: var(--text-secondary);">
                        Pattern
                      </th>
                      <th
                        style="text-align: center; padding: 0.5rem; color: var(--text-secondary);"
                      >
                        First-msg
                      </th>
                      <th
                        style="text-align: center; padding: 0.5rem; color: var(--text-secondary);"
                      >
                        Enabled
                      </th>
                      ${isAdmin &&
                      html`<th
                        style="text-align: center; padding: 0.5rem; color: var(--text-secondary);"
                      ></th>`}
                    </tr>
                  </thead>
                  <tbody>
                    ${rules.map(
                      (rule) => html`
                        <tr style="border-bottom: 1px solid var(--border-color);">
                          <td
                            style="padding: 0.5rem; font-family: monospace; font-size: 0.85rem; word-break: break-all;"
                          >
                            ${rule.isRegex
                              ? html`<span style="color: var(--accent-primary);"
                                  >/${rule.pattern}/${rule.flags || "i"}</span
                                >`
                              : rule.pattern}
                          </td>
                          <td style="text-align: center; padding: 0.5rem;">
                            <input
                              type="checkbox"
                              checked=${rule.firstMsgOnly}
                              onChange=${(e) =>
                                handleToggle(rule.id, "firstMsgOnly", e.target.checked)}
                              disabled=${!isAdmin}
                              style="cursor: ${isAdmin ? "pointer" : "not-allowed"};"
                            />
                          </td>
                          <td style="text-align: center; padding: 0.5rem;">
                            <input
                              type="checkbox"
                              checked=${rule.enabled}
                              onChange=${(e) => handleToggle(rule.id, "enabled", e.target.checked)}
                              disabled=${!isAdmin}
                              style="cursor: ${isAdmin ? "pointer" : "not-allowed"};"
                            />
                          </td>
                          ${isAdmin &&
                          html`
                            <td style="text-align: center; padding: 0.5rem;">
                              <button
                                onClick=${() => handleRemove(rule.id)}
                                style="background: none; border: none; color: var(--error-color); cursor: pointer; font-size: 1rem;"
                                title="Remove rule"
                              >
                                ✕
                              </button>
                            </td>
                          `}
                        </tr>
                      `
                    )}
                  </tbody>
                </table>
              </div>
            `
      }
      ${
        isAdmin &&
        !showAddForm &&
        html`
          <button
            onClick=${() => setShowAddForm(true)}
            class="btn btn-sm"
            style="margin-top: 0.75rem;"
          >
            + Add Rule
          </button>
        `
      }
      ${
        isAdmin &&
        showAddForm &&
        html`
          <div
            style="margin-top: 0.75rem; padding: 0.75rem; border: 1px solid var(--border-color); border-radius: 6px;"
          >
            <div style="margin-bottom: 0.5rem;">
              <input
                type="text"
                value=${newPattern}
                onInput=${(e) => setNewPattern(e.target.value)}
                placeholder=${newIsRegex ? "Regex pattern (e.g. \\w+\\s+\\.com)" : "Text to match"}
                style="width: 100%; padding: 0.5rem; background: var(--bg-secondary); color: var(--text-primary); border: 1px solid var(--border-color); border-radius: 4px; font-family: monospace;"
              />
            </div>
            <div style="display: flex; gap: 1rem; align-items: center; margin-bottom: 0.5rem;">
              <label style="display: flex; align-items: center; gap: 0.25rem; cursor: pointer;">
                <input
                  type="checkbox"
                  checked=${newIsRegex}
                  onChange=${(e) => setNewIsRegex(e.target.checked)}
                />
                Regex
              </label>
              <label style="display: flex; align-items: center; gap: 0.25rem; cursor: pointer;">
                <input
                  type="checkbox"
                  checked=${newFirstMsgOnly}
                  onChange=${(e) => setNewFirstMsgOnly(e.target.checked)}
                />
                First-msg only
              </label>
            </div>
            <div style="display: flex; gap: 0.5rem;">
              <button
                onClick=${handleAdd}
                class="btn btn-sm"
                style="background: var(--accent-primary);"
              >
                Add
              </button>
              <button
                onClick=${() => {
                  setShowAddForm(false);
                  setNewPattern("");
                  setError(null);
                }}
                class="btn btn-sm"
              >
                Cancel
              </button>
            </div>
          </div>
        `
      }
    </${ConfigSection}>
  `;
}

function SelectRow({ label, description, value, onChange, options, disabled, emptyLabel }) {
  return html`
    <div
      style="display: flex; justify-content: space-between; align-items: center; padding: 0.75rem 0; border-bottom: 1px solid var(--border-color); gap: 1rem;"
    >
      <div>
        <span>${label}</span>
        <p style="color: var(--text-secondary); font-size: 0.85rem; margin: 0.25rem 0 0 0;">
          ${description}
        </p>
      </div>
      <select
        value=${value || ""}
        onChange=${(e) => onChange(e.target.value || null)}
        disabled=${disabled}
        class="form-input"
        style="min-width: 180px;"
      >
        <option value="">${emptyLabel}</option>
        ${options.map((o) => html`<option value=${o.id}>${o.name}</option>`)}
        ${value &&
        !options.some((o) => o.id === value) &&
        html`<option value=${value}>Unknown (${value})</option>`}
      </select>
    </div>
  `;
}

function NumberRow({ label, description, value, onChange, min, max, disabled }) {
  return html`
    <div
      style="display: flex; justify-content: space-between; align-items: center; padding: 0.75rem 0; border-bottom: 1px solid var(--border-color); gap: 1rem;"
    >
      <div>
        <span>${label}</span>
        <p style="color: var(--text-secondary); font-size: 0.85rem; margin: 0.25rem 0 0 0;">
          ${description}
        </p>
      </div>
      <input
        type="number"
        class="form-input"
        style="width: 90px;"
        min=${min}
        max=${max}
        value=${value}
        onInput=${(e) => onChange(parseInt(e.target.value, 10))}
        disabled=${disabled}
      />
    </div>
  `;
}

function CheckboxList({ label, description, options, selected, onChange, disabled, prefix = "" }) {
  const toggle = (id, checked) => {
    const next = checked ? [...selected, id] : selected.filter((s) => s !== id);
    onChange([...new Set(next)]);
  };
  return html`
    <details style="padding: 0.75rem 0; border-bottom: 1px solid var(--border-color);">
      <summary style="cursor: pointer;">
        ${label} <span class="text-muted">(${selected.length} selected)</span>
      </summary>
      <p style="color: var(--text-secondary); font-size: 0.85rem; margin: 0.25rem 0 0.5rem 0;">
        ${description}
      </p>
      <div style="max-height: 220px; overflow-y: auto;">
        ${options.map(
          (o) => html`
            <label
              style="display: flex; align-items: center; gap: 0.5rem; margin: 0.25rem 0; cursor: ${disabled
                ? "not-allowed"
                : "pointer"};"
            >
              <input
                type="checkbox"
                checked=${selected.includes(o.id)}
                onChange=${(e) => toggle(o.id, e.target.checked)}
                disabled=${disabled}
              />
              ${prefix}${o.name}
            </label>
          `
        )}
      </div>
    </details>
  `;
}

function formatSeconds(sec) {
  if (sec % 86400 === 0) return `${sec / 86400} day${sec === 86400 ? "" : "s"}`;
  return `${sec / 3600} hour${sec === 3600 ? "" : "s"}`;
}

const SIGNAL_LABELS = {
  accountUnder7Days: "Account less than 7 days old",
  accountUnder30Days: "Account less than 30 days old",
  joinedUnder1Day: "Joined the server less than a day ago",
  joinedUnder7Days: "Joined the server less than 7 days ago",
  defaultAvatar: "Default avatar",
  noRoles: "No roles",
  firstMessageNewMember: "First message seen from a member who joined within 30 days",
  unseenFor30Days: "Back after 30+ days of silence",
  regular: "Regular (50+ messages on 5+ days)",
  occasional: "Occasional (10+ messages on 2+ days)",
  attachmentsOnly: "Attachments with no text",
  inviteLink: "Discord invite link",
  link: "Other link",
  everyoneMention: "Tried @everyone/@here",
  sameContentElsewhere: "Same content already in another channel",
  sameContentTwoMoreChannels: "Same content in 2+ other channels (extra)",
  channelHopping: "Posted in 3+ channels within 30 seconds",
  previouslyFlagged: "Muted by the spam guard before"
};

function SpamGuardSection() {
  const [data, setData] = useState(null);
  const [edited, setEdited] = useState(null);
  const [hasChanges, setHasChanges] = useState(false);
  const [saving, setSaving] = useState(false);
  const [message, setMessage] = useState(null);
  const isAdmin = canAdmin.value;

  const load = useCallback(async () => {
    try {
      const result = await config.getSpamGuard();
      setData(result);
      setEdited({ ...result.config });
      setHasChanges(false);
    } catch (err) {
      setMessage({ type: "error", text: `Failed to load spam guard settings: ${err.message}` });
    }
  }, []);

  useEffect(() => {
    load();
    const handler = () => load();
    window.addEventListener("app:config-update", handler);
    return () => window.removeEventListener("app:config-update", handler);
  }, [load]);

  const update = (patch) => {
    setEdited((prev) => ({ ...prev, ...patch }));
    setHasChanges(true);
    setMessage(null);
  };

  const save = async () => {
    if (!isAdmin || !hasChanges) return;
    try {
      setSaving(true);
      setMessage(null);
      const result = await config.updateSpamGuard(edited);
      setMessage({ type: "success", text: result.message || "Spam guard settings saved" });
      await load();
    } catch (err) {
      setMessage({ type: "error", text: `Failed to save: ${err.message}` });
    } finally {
      setSaving(false);
    }
  };

  if (!data || !edited) {
    return html`<${ConfigSection} title="Discord Spam Guard" badge="Loading...">
      <p style="color: var(--text-secondary);">${message?.text || "Loading..."}</p>
    </${ConfigSection}>`;
  }

  const { roles = [], channels = [], status = {} } = data;
  const warnings = [];
  if (!status.guildFound) {
    warnings.push(
      "The bot could not find its Discord server. Set DISCORD_GUILD_ID in .env if the bot is in more than one server."
    );
  }
  if (!status.messageContentIntent) {
    warnings.push(
      "The Message Content intent is not enabled for the bot (Discord Developer Portal -> Bot -> Privileged Gateway Intents). Without it the bot cannot see message text or attachments, so it can only count how many channels a user posted in. Enable it and restart the bot."
    );
  }
  if (status.roleProblem) warnings.push(status.roleProblem);

  const summary = data.config.enabled
    ? `Active in ${status.guildName || "unknown server"}: ${data.config.minChannels}+ channels within ${data.config.windowSeconds}s`
    : "Inactive";

  return html`
    <${ConfigSection} title="Discord Spam Guard" badge=${isAdmin ? "Editable" : "View only"}>
      <p style="color: var(--text-secondary); font-size: 0.9rem; margin: 0 0 0.5rem 0;">
        Watches the Discord server for a user posting the same message (text, images, stickers) in
        several channels in a short time, gives them the muted role and posts an alert.
        Moderators, admins and members with Manage Messages are never flagged.
      </p>
      <p style="color: var(--text-muted); font-size: 0.8rem; margin: 0 0 0.5rem 0;">${summary}</p>
      ${warnings.map(
        (w) =>
          html`<p style="color: var(--warning, #f59e0b); font-size: 0.85rem; margin: 0 0 0.5rem 0;">
            ${w}
          </p>`
      )}
      ${
        message &&
        html`<p
          style="color: ${message.type === "error"
            ? "var(--error-color)"
            : "var(--success, #22c55e)"}; margin-bottom: 0.5rem;"
        >
          ${message.text}
        </p>`
      }

      <${ToggleSwitch}
        label="Enable Spam Guard"
        description="Mute users who post the same message across channels"
        checked=${edited.enabled}
        onChange=${(v) => update({ enabled: v })}
        disabled=${!isAdmin}
      />
      <${SelectRow}
        label="Muted role"
        description="Role given to a flagged user. It must be below the bot's highest role."
        value=${edited.mutedRoleId}
        onChange=${(v) => update({ mutedRoleId: v })}
        options=${roles}
        disabled=${!isAdmin}
        emptyLabel="Not set"
      />
      <${SelectRow}
        label="Alert channel"
        description="Where the bot posts what it found, with a button to remove the role"
        value=${edited.alertChannelId}
        onChange=${(v) => update({ alertChannelId: v })}
        options=${channels.map((c) => ({ id: c.id, name: `#${c.name}` }))}
        disabled=${!isAdmin}
        emptyLabel="No alert"
      />
      <${NumberRow}
        label="Channels"
        description="Flag a user once they post in this many different channels..."
        value=${edited.minChannels}
        onChange=${(v) => update({ minChannels: v })}
        min=${2}
        max=${20}
        disabled=${!isAdmin}
      />
      <${NumberRow}
        label="Time window (seconds)"
        description="...within this many seconds"
        value=${edited.windowSeconds}
        onChange=${(v) => update({ windowSeconds: v })}
        min=${5}
        max=${3600}
        disabled=${!isAdmin}
      />
      <${ToggleSwitch}
        label="Require identical messages"
        description="Only count messages with the same text and attachments (file name and size). Off: any messages in that many channels count."
        checked=${edited.requireIdentical}
        onChange=${(v) => update({ requireIdentical: v })}
        disabled=${!isAdmin}
      />
      <div style="padding: 0.75rem 0 0 0;">
        <h4 style="color: var(--text-primary); margin: 0; font-size: 1rem;">Risk score</h4>
        <p style="color: var(--text-secondary); font-size: 0.85rem; margin: 0.25rem 0 0 0;">
          Scores every message 0-100 from the account (age, join date, avatar, roles), what the
          bot has seen from it before (regulars score lower, accounts back after a long silence
          higher) and what it is doing (image with no text, invite links, @everyone, the same
          content in another channel, channel hopping). Lets the bot react before the channel
          limit above is reached. Scores are listed on the Discord Users page; activity is
          collected while the spam guard is on, even with the score switched off.
          ${data.trackedUsers ? ` ${data.trackedUsers} users tracked so far.` : ""}
        </p>
      </div>
      <${ToggleSwitch}
        label="Use risk score"
        description="Post a suspicious-user alert (with a Mute button) when a message scores high"
        checked=${edited.scoringEnabled}
        onChange=${(v) => update({ scoringEnabled: v })}
        disabled=${!isAdmin}
      />
      <${NumberRow}
        label="Alert threshold"
        description="Post an alert at this score or higher (once per user per 10 minutes)"
        value=${edited.scoreAlertThreshold}
        onChange=${(v) => update({ scoreAlertThreshold: v })}
        min=${10}
        max=${100}
        disabled=${!isAdmin}
      />
      <${ToggleSwitch}
        label="Auto-mute on high score"
        description="Give the muted role straight away when a message reaches the mute threshold"
        checked=${edited.scoreAutoMute}
        onChange=${(v) => update({ scoreAutoMute: v })}
        disabled=${!isAdmin}
      />
      <${NumberRow}
        label="Mute threshold"
        description="Score that triggers the auto-mute (must be at least the alert threshold)"
        value=${edited.scoreMuteThreshold}
        onChange=${(v) => update({ scoreMuteThreshold: v })}
        min=${10}
        max=${100}
        disabled=${!isAdmin}
      />
      ${
        data.scoreWeights &&
        html`
          <details style="padding: 0.75rem 0; border-bottom: 1px solid var(--border-color);">
            <summary style="cursor: pointer;">Points per signal</summary>
            <div
              style="display: grid; grid-template-columns: 1fr auto; gap: 0.2rem 1rem; font-size: 0.85rem; margin-top: 0.5rem;"
            >
              ${Object.entries(data.scoreWeights).map(
                ([key, points]) => html`
                  <span class="text-muted">${SIGNAL_LABELS[key] || key}</span>
                  <span>${points > 0 ? "+" : ""}${points}</span>
                `
              )}
            </div>
          </details>
        `
      }

      <div style="padding: 0.75rem 0 0 0;">
        <h4 style="color: var(--text-primary); margin: 0; font-size: 1rem;">Alert buttons</h4>
        <p style="color: var(--text-secondary); font-size: 0.85rem; margin: 0.25rem 0 0 0;">
          Every alert has Mute / Remove muted role, Delete messages (the user's recent messages in
          the channels they posted in during the last 24 hours), Kick and Ban. Kick and Ban ask
          for confirmation. The bot needs Manage Messages, Kick Members and Ban Members.
        </p>
      </div>
      <${SelectRow}
        label="Ban also deletes messages from the last"
        description="How much of the user's message history Discord removes when banning"
        value=${String(edited.banDeleteMessageSeconds ?? 3600)}
        onChange=${(v) => update({ banDeleteMessageSeconds: Number(v || 0) })}
        options=${(data.banDeleteOptions || [0, 3600, 86400, 604800])
          .filter((sec) => sec > 0)
          .map((sec) => ({ id: String(sec), name: formatSeconds(sec) }))}
        disabled=${!isAdmin}
        emptyLabel="Nothing"
      />

      <div style="padding: 0.75rem 0 0 0;">
        <h4 style="color: var(--text-primary); margin: 0; font-size: 1rem;">Persistent roles</h4>
        <p style="color: var(--text-secondary); font-size: 0.85rem; margin: 0.25rem 0 0 0;">
          Members who leave while holding one of these roles get it back when they rejoin, so
          leaving doesn't remove a mute. Works even with the spam guard switched off. Rejoins are
          posted in the alert channel.
          ${` ${data.persistentRoleHolders || 0} member(s) currently remembered.`}
        </p>
      </div>
      <${ToggleSwitch}
        label="Keep the muted role on rejoin"
        description="Give the muted role back to muted members who leave and rejoin"
        checked=${edited.persistMutedRole}
        onChange=${(v) => update({ persistMutedRole: v })}
        disabled=${!isAdmin}
      />
      <${CheckboxList}
        label="Other persistent roles"
        description="Also give these roles back on rejoin (the bot's role must be above them)"
        options=${roles.filter((r) => r.id !== edited.mutedRoleId)}
        selected=${edited.persistentRoleIds || []}
        onChange=${(v) => update({ persistentRoleIds: v })}
        disabled=${!isAdmin}
      />

      <${CheckboxList}
        label="Exempt roles"
        description="Members with any of these roles are never flagged"
        options=${roles}
        selected=${edited.exemptRoleIds || []}
        onChange=${(v) => update({ exemptRoleIds: v })}
        disabled=${!isAdmin}
      />
      <${CheckboxList}
        label="Ignored channels"
        description="Messages in these channels are not counted"
        options=${channels}
        selected=${edited.ignoredChannelIds || []}
        onChange=${(v) => update({ ignoredChannelIds: v })}
        disabled=${!isAdmin}
        prefix="#"
      />

      ${
        isAdmin &&
        hasChanges &&
        html`
          <div style="margin-top: 1rem; display: flex; gap: 0.5rem;">
            <button
              onClick=${save}
              disabled=${saving}
              style=${{
                padding: "0.5rem 1rem",
                backgroundColor: "var(--accent-primary)",
                color: "white",
                border: "none",
                borderRadius: "4px",
                cursor: saving ? "not-allowed" : "pointer",
                opacity: saving ? 0.7 : 1
              }}
            >
              ${saving ? "Saving..." : "Save Spam Guard Settings"}
            </button>
            <button
              onClick=${load}
              disabled=${saving}
              style=${{
                padding: "0.5rem 1rem",
                backgroundColor: "var(--bg-tertiary)",
                color: "var(--text-primary)",
                border: "1px solid var(--border-color)",
                borderRadius: "4px",
                cursor: saving ? "not-allowed" : "pointer"
              }}
            >
              Cancel
            </button>
          </div>
        `
      }
    </${ConfigSection}>
  `;
}

function BanSyncSection() {
  const [data, setData] = useState(null);
  const [edited, setEdited] = useState(null);
  const [hasChanges, setHasChanges] = useState(false);
  const [saving, setSaving] = useState(false);
  const [message, setMessage] = useState(null);
  const isAdmin = canAdmin.value;

  const load = useCallback(async () => {
    try {
      const result = await config.getBanSync();
      setData(result);
      setEdited({ ...result.config });
      setHasChanges(false);
    } catch (err) {
      setMessage({ type: "error", text: `Failed to load ban sync settings: ${err.message}` });
    }
  }, []);

  useEffect(() => {
    load();
    const handler = () => load();
    window.addEventListener("app:config-update", handler);
    return () => window.removeEventListener("app:config-update", handler);
  }, [load]);

  const update = (patch) => {
    setEdited((prev) => ({ ...prev, ...patch }));
    setHasChanges(true);
    setMessage(null);
  };

  const channels = data?.channels || [];
  const source = edited?.sourceChannel || "";
  const targets = edited?.targetChannels || [];
  const targetOptions = channels.filter((ch) => ch !== source);

  const toggleTarget = (channel, checked) => {
    const next = checked ? [...targets, channel] : targets.filter((t) => t !== channel);
    update({ targetChannels: [...new Set(next)] });
  };

  const handleSourceChange = (value) => {
    // A channel cannot be both source and target
    update({ sourceChannel: value || null, targetChannels: targets.filter((t) => t !== value) });
  };

  const save = async () => {
    if (!isAdmin || !hasChanges) return;
    try {
      setSaving(true);
      setMessage(null);
      const result = await config.updateBanSync(edited);
      setMessage({ type: "success", text: result.message || "Ban sync settings saved" });
      await load();
    } catch (err) {
      setMessage({ type: "error", text: `Failed to save: ${err.message}` });
    } finally {
      setSaving(false);
    }
  };

  if (!data || !edited) {
    return html`<${ConfigSection} title="Ban Sync" badge="Loading...">
      <p style="color: var(--text-secondary);">Loading...</p>
    </${ConfigSection}>`;
  }

  const tracked = data.trackedCount || 0;
  const summary = data.config.enabled
    ? `Active: ${data.config.sourceChannel} → ${data.config.targetChannels.join(", ")} (${tracked} mirrored ban${tracked === 1 ? "" : "s"} tracked)`
    : "Inactive";

  return html`
    <${ConfigSection} title="Ban Sync" badge=${isAdmin ? "Editable" : "View only"}>
      <p style="color: var(--text-secondary); font-size: 0.9rem; margin: 0 0 0.5rem 0;">
        When a user is banned in the source channel (by any moderator, from Twitch chat, Discord or
        this dashboard), the bot bans them in the target channels too. Bans in a target channel are
        never mirrored back.
      </p>
      <p style="color: var(--text-muted); font-size: 0.8rem; margin: 0 0 0.5rem 0;">${summary}</p>
      ${
        message &&
        html`<p
          style="color: ${message.type === "error"
            ? "var(--error-color)"
            : "var(--success, #22c55e)"}; margin-bottom: 0.5rem;"
        >
          ${message.text}
        </p>`
      }

      <${ToggleSwitch}
        label="Enable Ban Sync"
        description="Mirror bans from the source channel to the target channels"
        checked=${edited.enabled}
        onChange=${(v) => update({ enabled: v })}
        disabled=${!isAdmin}
      />

      <div
        style="display: flex; justify-content: space-between; align-items: center; padding: 0.75rem 0; border-bottom: 1px solid var(--border-color); gap: 1rem;"
      >
        <div>
          <span>Source channel</span>
          <p style="color: var(--text-secondary); font-size: 0.85rem; margin: 0.25rem 0 0 0;">
            Bans issued here are copied to the targets
          </p>
        </div>
        <select
          value=${source}
          onChange=${(e) => handleSourceChange(e.target.value)}
          disabled=${!isAdmin}
          class="form-input"
          style="min-width: 160px;"
        >
          <option value="">Not set</option>
          ${channels.map((ch) => html`<option value=${ch}>${ch}</option>`)}
        </select>
      </div>

      <div style="padding: 0.75rem 0; border-bottom: 1px solid var(--border-color);">
        <span>Target channels</span>
        <p style="color: var(--text-secondary); font-size: 0.85rem; margin: 0.25rem 0 0.5rem 0;">
          Channels that receive the mirrored ban
        </p>
        ${
          targetOptions.length === 0
            ? html`<p style="color: var(--text-muted); font-size: 0.85rem; margin: 0;">
                No other channels available. Add more channels to TWITCH_CHANNEL in .env.
              </p>`
            : targetOptions.map(
                (ch) => html`
                  <label
                    style="display: flex; align-items: center; gap: 0.5rem; cursor: ${isAdmin
                      ? "pointer"
                      : "not-allowed"}; margin: 0.25rem 0;"
                  >
                    <input
                      type="checkbox"
                      checked=${targets.includes(ch)}
                      onChange=${(e) => toggleTarget(ch, e.target.checked)}
                      disabled=${!isAdmin}
                    />
                    ${ch}
                  </label>
                `
              )
        }
      </div>

      ${
        isAdmin
          ? html`
              <div style="padding-top: 0.75rem;">
                <${TemplateEditor}
                  label="Ban reason on the target channel"
                  value=${edited.reasonTemplate || ""}
                  onChange=${(v) => update({ reasonTemplate: v })}
                  tags=${data.availableTags || []}
                  placeholder="Banned in {source} by {moderator}"
                />
                <p style="color: var(--text-muted); font-size: 0.8rem; margin: -0.5rem 0 0.5rem 0;">
                  {moderator} is the Discord or dashboard user who clicked ban, or the Twitch
                  moderator who banned in chat (reported by the EventSub channel.moderate
                  subscription). {reason} is the original ban reason when Twitch reports one.
                </p>
              </div>
            `
          : html`<${ConfigItem} label="Ban reason" value=${edited.reasonTemplate} />`
      }

      <${ToggleSwitch}
        label="Mirror Unbans"
        description="When a mirrored user is unbanned in the source channel, unban them in the targets too. Only bans the sync placed are lifted. Unbans done in Twitch chat arrive through the EventSub channel.moderate subscription (needs EventSub set up and the moderator scopes listed in .env.example on the bot token)."
        checked=${edited.mirrorUnbans}
        onChange=${(v) => update({ mirrorUnbans: v })}
        disabled=${!isAdmin}
      />
      <${ToggleSwitch}
        label="Announce in Discord"
        description="Post a [SYSTEM] note in the relay channel when a ban is mirrored"
        checked=${edited.announceInDiscord}
        onChange=${(v) => update({ announceInDiscord: v })}
        disabled=${!isAdmin}
      />

      ${
        isAdmin &&
        hasChanges &&
        html`
          <div style="margin-top: 1rem; display: flex; gap: 0.5rem;">
            <button
              onClick=${save}
              disabled=${saving}
              style=${{
                padding: "0.5rem 1rem",
                backgroundColor: "var(--accent-primary)",
                color: "white",
                border: "none",
                borderRadius: "4px",
                cursor: saving ? "not-allowed" : "pointer",
                opacity: saving ? 0.7 : 1
              }}
            >
              ${saving ? "Saving..." : "Save Ban Sync Settings"}
            </button>
            <button
              onClick=${load}
              disabled=${saving}
              style=${{
                padding: "0.5rem 1rem",
                backgroundColor: "var(--bg-tertiary)",
                color: "var(--text-primary)",
                border: "1px solid var(--border-color)",
                borderRadius: "4px",
                cursor: saving ? "not-allowed" : "pointer"
              }}
            >
              Cancel
            </button>
          </div>
        `
      }
    </${ConfigSection}>
  `;
}

export function ConfigPanel() {
  const [configData, setConfigData] = useState(null);
  const [channels, setChannels] = useState(null);
  const [filters, setFilters] = useState(null);
  const [subMessages, setSubMessages] = useState(null);
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState(null);
  const [saving, setSaving] = useState(false);
  const [saveMessage, setSaveMessage] = useState(null);

  // Editable state
  const [editedFilters, setEditedFilters] = useState({});
  const [editedSubMessages, setEditedSubMessages] = useState({});
  const [hasFilterChanges, setHasFilterChanges] = useState(false);
  const [hasSubMessageChanges, setHasSubMessageChanges] = useState(false);

  const isAdmin = canAdmin.value;

  const loadAllConfig = useCallback(async () => {
    try {
      setLoading(true);
      const [configResult, channelsResult, filtersResult, subMessagesResult] = await Promise.all([
        config.get(),
        config.getChannels(),
        config.getFilters(),
        config.getSubscriptionMessages()
      ]);
      setConfigData(configResult);
      setChannels(channelsResult);
      setFilters(filtersResult);
      setSubMessages(subMessagesResult);

      // Initialize editable state from loaded data
      setEditedFilters({
        blockCommands: filtersResult.blockCommands,
        blockEmotes: filtersResult.blockEmotes,
        suspiciousFlagEnabled: configResult?.filters?.suspiciousFlagEnabled ?? true
      });
      setEditedSubMessages({
        sub: { ...subMessagesResult.sub },
        resub: { ...subMessagesResult.resub },
        giftSub: { ...subMessagesResult.giftSub }
      });
      setHasFilterChanges(false);
      setHasSubMessageChanges(false);
    } catch (err) {
      setError(err.message);
    } finally {
      setLoading(false);
    }
  }, []);

  useEffect(() => {
    let mounted = true;

    const doLoad = async () => {
      if (mounted) {
        await loadAllConfig();
      }
    };
    doLoad();

    return () => {
      mounted = false;
    };
  }, [loadAllConfig]);

  // Handle WebSocket config updates
  useEffect(() => {
    let mounted = true;

    const handleConfigUpdate = () => {
      if (mounted) {
        loadAllConfig();
      }
    };
    window.addEventListener("app:config-update", handleConfigUpdate);
    return () => {
      mounted = false;
      window.removeEventListener("app:config-update", handleConfigUpdate);
    };
  }, [loadAllConfig]);

  const handleFilterChange = (key, value) => {
    setEditedFilters((prev) => ({ ...prev, [key]: value }));
    setHasFilterChanges(true);
  };

  const handleSubMessageChange = (type, key, value) => {
    setEditedSubMessages((prev) => ({
      ...prev,
      [type]: { ...prev[type], [key]: value }
    }));
    setHasSubMessageChanges(true);
  };

  const saveFilters = async () => {
    if (!isAdmin || !hasFilterChanges) return;

    try {
      setSaving(true);
      setSaveMessage(null);
      await config.updateFilters(editedFilters);
      setHasFilterChanges(false);
      setSaveMessage({ type: "success", text: "Filter settings saved successfully" });
      // Reload to get fresh data
      await loadAllConfig();
    } catch (err) {
      setSaveMessage({ type: "error", text: `Failed to save: ${err.message}` });
    } finally {
      setSaving(false);
    }
  };

  const saveSubMessages = async () => {
    if (!isAdmin || !hasSubMessageChanges) return;

    try {
      setSaving(true);
      setSaveMessage(null);
      await config.updateSubscriptionMessages(editedSubMessages);
      setHasSubMessageChanges(false);
      setSaveMessage({ type: "success", text: "Subscription messages saved successfully" });
      // Reload to get fresh data
      await loadAllConfig();
    } catch (err) {
      setSaveMessage({ type: "error", text: `Failed to save: ${err.message}` });
    } finally {
      setSaving(false);
    }
  };

  if (loading) {
    return html`
      <div class="loading">
        <div class="loading-spinner"></div>
        <p>Loading configuration...</p>
      </div>
    `;
  }

  if (error) {
    return html` <div class="alert alert-error">Failed to load configuration: ${error}</div> `;
  }

  const allTags = subMessages?.availableTags?.all || ["user", "tier", "channel"];
  const resubTags = [
    ...allTags,
    ...(subMessages?.availableTags?.resub || ["months", "streak_months", "message"])
  ];
  const giftSingleTags = [
    ...allTags,
    ...(subMessages?.availableTags?.giftSub?.single || ["recipient"])
  ];
  const giftMultipleTags = [
    ...allTags,
    ...(subMessages?.availableTags?.giftSub?.multiple || ["recipient_count"])
  ];

  return html`
    <div>
      ${saveMessage &&
      html`
        <div
          class="alert ${saveMessage.type === "error" ? "alert-error" : "alert-success"}"
          style="margin-bottom: 1rem;"
        >
          ${saveMessage.text}
        </div>
      `}

      <${ConfigSection} title="Channels" badge="Read-only">
        <${ConfigItem} label="Twitch Channels" value=${channels?.twitch} />
        <${ConfigItem} label="Relay Filter" value=${channels?.relayFilter || "All channels"} />
        <${ConfigItem}
          label="Channel Mapping"
          value=${Object.keys(channels?.mapping || {}).length > 0
            ? Object.entries(channels.mapping)
                .map(([t, d]) => `${t} → ${d}`)
                .join(", ")
            : "No mapping configured"}
        />
        <p
          style="color: var(--text-secondary); font-size: 0.85rem; margin-top: 0.75rem; padding: 0.5rem; background: var(--bg-tertiary); border-radius: 4px;"
        >
          Channel configuration requires editing .env and restarting the bot.
        </p>
      <//>

      <${ConfigSection} title="Message Filters" badge=${isAdmin ? "Editable" : "View only"}>
        <${ToggleSwitch}
          label="Block Commands"
          description="Filter out messages starting with ! (Twitch commands)"
          checked=${editedFilters.blockCommands}
          onChange=${(v) => handleFilterChange("blockCommands", v)}
          disabled=${!isAdmin}
        />
        <${ToggleSwitch}
          label="Block Emote-Only Messages"
          description="Filter out messages containing only emotes"
          checked=${editedFilters.blockEmotes}
          onChange=${(v) => handleFilterChange("blockEmotes", v)}
          disabled=${!isAdmin}
        />
        <${ToggleSwitch}
          label="Suspicious Flag"
          description="Add warning emoji to messages matching blacklist patterns"
          checked=${editedFilters.suspiciousFlagEnabled}
          onChange=${(v) => handleFilterChange("suspiciousFlagEnabled", v)}
          disabled=${!isAdmin}
        />
        <${ConfigItem} label="Blocked Words Count" value=${filters?.blockedWordsCount} />
        <${ConfigItem} label="Blocked Regex Count" value=${filters?.blockedRegexCount} />

        ${isAdmin &&
        hasFilterChanges &&
        html`
          <div style="margin-top: 1rem; display: flex; gap: 0.5rem;">
            <button
              onClick=${saveFilters}
              disabled=${saving}
              style=${{
                padding: "0.5rem 1rem",
                backgroundColor: "var(--accent-primary)",
                color: "white",
                border: "none",
                borderRadius: "4px",
                cursor: saving ? "not-allowed" : "pointer",
                opacity: saving ? 0.7 : 1
              }}
            >
              ${saving ? "Saving..." : "Save Filter Settings"}
            </button>
            <button
              onClick=${loadAllConfig}
              disabled=${saving}
              style=${{
                padding: "0.5rem 1rem",
                backgroundColor: "var(--bg-tertiary)",
                color: "var(--text-primary)",
                border: "1px solid var(--border-color)",
                borderRadius: "4px",
                cursor: saving ? "not-allowed" : "pointer"
              }}
            >
              Cancel
            </button>
          </div>
        `}
      <//>

      <${AutoBanSection} />

      <${BanSyncSection} />

      <${SpamGuardSection} />

      <${ConfigSection} title="Subscription Messages" badge=${isAdmin ? "Editable" : "View only"}>
        <h4 style="color: var(--text-primary); margin: 0 0 0.75rem 0; font-size: 1rem;">
          New Subscription
        </h4>
        <${ToggleSwitch}
          label="Enable Thank You Message"
          checked=${editedSubMessages.sub?.enabled !== false}
          onChange=${(v) => handleSubMessageChange("sub", "enabled", v)}
          disabled=${!isAdmin}
        />
        ${isAdmin
          ? html`
              <${TemplateEditor}
                label="Message Template"
                value=${editedSubMessages.sub?.message || ""}
                onChange=${(v) => handleSubMessageChange("sub", "message", v)}
                tags=${allTags}
                placeholder="hype Welcome to Kandyland, {user}! kandyKiss"
              />
            `
          : html` <${ConfigItem} label="Message" value=${editedSubMessages.sub?.message} /> `}

        <h4 style="color: var(--text-primary); margin: 1.5rem 0 0.75rem 0; font-size: 1rem;">
          Resub
        </h4>
        <${ToggleSwitch}
          label="Enable Thank You Message"
          checked=${editedSubMessages.resub?.enabled !== false}
          onChange=${(v) => handleSubMessageChange("resub", "enabled", v)}
          disabled=${!isAdmin}
        />
        ${isAdmin
          ? html`
              <${TemplateEditor}
                label="Message Template"
                value=${editedSubMessages.resub?.message || ""}
                onChange=${(v) => handleSubMessageChange("resub", "message", v)}
                tags=${resubTags}
                placeholder="hype Welcome back, {user}! {months} months! kandyKiss"
              />
            `
          : html` <${ConfigItem} label="Message" value=${editedSubMessages.resub?.message} /> `}

        <h4 style="color: var(--text-primary); margin: 1.5rem 0 0.75rem 0; font-size: 1rem;">
          Gift Subscription
        </h4>
        <${ToggleSwitch}
          label="Enable Thank You Message"
          checked=${editedSubMessages.giftSub?.enabled !== false}
          onChange=${(v) => handleSubMessageChange("giftSub", "enabled", v)}
          disabled=${!isAdmin}
        />
        ${isAdmin
          ? html`
              <${TemplateEditor}
                label="Single Gift Template"
                value=${editedSubMessages.giftSub?.messageSingle || ""}
                onChange=${(v) => handleSubMessageChange("giftSub", "messageSingle", v)}
                tags=${giftSingleTags}
                placeholder="Thank you for gifting to {recipient}, {user}! kandyHype"
              />
              <${TemplateEditor}
                label="Multiple Gifts Template"
                value=${editedSubMessages.giftSub?.messageMultiple || ""}
                onChange=${(v) => handleSubMessageChange("giftSub", "messageMultiple", v)}
                tags=${giftMultipleTags}
                placeholder="Thank you for gifting to {recipient_count} users, {user}! kandyHype"
              />
            `
          : html`
              <${ConfigItem}
                label="Single Gift"
                value=${editedSubMessages.giftSub?.messageSingle}
              />
              <${ConfigItem}
                label="Multiple Gifts"
                value=${editedSubMessages.giftSub?.messageMultiple}
              />
            `}
        ${isAdmin &&
        hasSubMessageChanges &&
        html`
          <div style="margin-top: 1rem; display: flex; gap: 0.5rem;">
            <button
              onClick=${saveSubMessages}
              disabled=${saving}
              style=${{
                padding: "0.5rem 1rem",
                backgroundColor: "var(--accent-primary)",
                color: "white",
                border: "none",
                borderRadius: "4px",
                cursor: saving ? "not-allowed" : "pointer",
                opacity: saving ? 0.7 : 1
              }}
            >
              ${saving ? "Saving..." : "Save Subscription Messages"}
            </button>
            <button
              onClick=${loadAllConfig}
              disabled=${saving}
              style=${{
                padding: "0.5rem 1rem",
                backgroundColor: "var(--bg-tertiary)",
                color: "var(--text-primary)",
                border: "1px solid var(--border-color)",
                borderRadius: "4px",
                cursor: saving ? "not-allowed" : "pointer"
              }}
            >
              Cancel
            </button>
          </div>
        `}
      <//>

      <${ConfigSection} title="Alert Roles" badge="Read-only">
        <${ConfigItem}
          label="Reaction Timeout"
          value=${`${configData?.filters?.reactionTimeoutSeconds}s`}
        />
        <${ConfigItem}
          label="Freeze Alert Role"
          value=${configData?.alerts?.freezeAlertRoleId || "Not set"}
        />
        <${ConfigItem}
          label="Stream Alert Role"
          value=${configData?.alerts?.streamAlertRoleId || "Not set"}
        />
        <p
          style="color: var(--text-secondary); font-size: 0.85rem; margin-top: 0.75rem; padding: 0.5rem; background: var(--bg-tertiary); border-radius: 4px;"
        >
          Alert role configuration requires editing .env and restarting the bot.
        </p>
      <//>
    </div>
  `;
}
