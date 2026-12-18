import { html } from "htm/preact";
import { useState, useEffect, useCallback } from "preact/hooks";
import { config } from "../api.js";

function formatAgo(ts) {
  if (!ts) return "never";
  const mins = Math.floor((Date.now() - ts) / 60000);
  if (mins < 1) return "just now";
  if (mins < 60) return `${mins}m ago`;
  const hours = Math.floor(mins / 60);
  if (hours < 24) return `${hours}h ago`;
  return `${Math.floor(hours / 24)}d ago`;
}

function scoreColor(score) {
  if (score >= 80) return "var(--error)";
  if (score >= 50) return "var(--warning, #f59e0b)";
  if (score >= 25) return "var(--info)";
  return "var(--text-muted)";
}

function Reasons({ reasons }) {
  const shown = (reasons || []).filter((r) => r.points !== 0 || r.label === "Marked trusted");
  if (!shown.length) return html`<span class="text-muted">No signals</span>`;
  return html`
    <div style="display: flex; flex-wrap: wrap; gap: 0.25rem;">
      ${shown.map(
        (r) => html`
          <span
            class="badge"
            style="font-size: 0.75rem; padding: 0.15rem 0.45rem; color: ${r.points < 0
              ? "var(--success, #22c55e)"
              : "var(--text-primary)"};"
          >
            ${r.label}${r.points ? ` ${r.points > 0 ? "+" : ""}${r.points}` : ""}
          </span>
        `
      )}
    </div>
  `;
}

function UserRow({ user, onTrust, busy }) {
  const shownScore = user.recentPeak || user.lastScore;
  const reasons = user.recentPeak ? user.peakReasons : user.lastReasons;
  return html`
    <tr style="border-bottom: 1px solid var(--border-color); vertical-align: top;">
      <td style="padding: 0.6rem 0.5rem;">
        <div><strong>${user.username || "unknown"}</strong></div>
        <div class="text-muted" style="font-size: 0.75rem;">${user.userId}</div>
      </td>
      <td style="padding: 0.6rem 0.5rem; text-align: center;">
        <span style="font-size: 1.2rem; font-weight: 600; color: ${scoreColor(shownScore)};"
          >${shownScore}</span
        >
        <div class="text-muted" style="font-size: 0.7rem;">
          ${user.recentPeak ? `peak ${formatAgo(user.peakAt)}` : "last"}
        </div>
      </td>
      <td style="padding: 0.6rem 0.5rem;"><${Reasons} reasons=${reasons} /></td>
      <td style="padding: 0.6rem 0.5rem; font-size: 0.85rem; white-space: nowrap;">
        ${user.messages} msg${user.messages === 1 ? "" : "s"}, ${user.activeDays}
        day${user.activeDays === 1 ? "" : "s"}
        ${user.flags > 0 &&
        html`<div style="color: var(--error);">
          ${user.flags} flag${user.flags === 1 ? "" : "s"}
        </div>`}
        <div class="text-muted" style="font-size: 0.75rem;">seen ${formatAgo(user.lastSeen)}</div>
      </td>
      <td style="padding: 0.6rem 0.5rem; text-align: right;">
        <button
          class="btn btn-sm ${user.trusted ? "btn-primary" : "btn-secondary"}"
          disabled=${busy}
          title="Trusted users are never scored or alerted on"
          onClick=${() => onTrust(user, !user.trusted)}
        >
          ${user.trusted ? "Trusted" : "Trust"}
        </button>
      </td>
    </tr>
  `;
}

export function DiscordUsers() {
  const [users, setUsers] = useState([]);
  const [total, setTotal] = useState(0);
  const [search, setSearch] = useState("");
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState(null);
  const [busyId, setBusyId] = useState(null);

  const load = useCallback(async (query = "") => {
    try {
      setLoading(true);
      const result = await config.getSpamGuardUsers(query, 200);
      setUsers(result.users || []);
      setTotal(result.total || 0);
      setError(null);
    } catch (err) {
      setError(err.message);
    } finally {
      setLoading(false);
    }
  }, []);

  useEffect(() => {
    const timer = setTimeout(() => load(search), 250);
    return () => clearTimeout(timer);
  }, [search, load]);

  const onTrust = async (user, trusted) => {
    try {
      setBusyId(user.userId);
      await config.setSpamGuardTrusted(user.userId, trusted);
      await load(search);
    } catch (err) {
      setError(err.message);
    } finally {
      setBusyId(null);
    }
  };

  return html`
    <div class="card">
      <div class="card-header" style="display: flex; align-items: center; gap: 0.75rem;">
        <span class="card-title">Discord users</span>
        <span class="text-muted" style="font-size: 0.85rem;">${total} tracked</span>
        <input
          type="search"
          class="form-input"
          placeholder="Search name or ID"
          value=${search}
          onInput=${(e) => setSearch(e.target.value)}
          style="margin-left: auto; max-width: 240px;"
        />
      </div>
      <div class="card-body">
        <p style="color: var(--text-secondary); font-size: 0.85rem; margin: 0 0 0.75rem 0;">
          Risk scores from the spam guard, highest score in the last 7 days first. The bot only
          knows users it has seen post since the spam guard was enabled.
        </p>
        ${error && html`<p style="color: var(--error-color);">${error}</p>`}
        ${loading && !users.length
          ? html`<p class="text-muted">Loading...</p>`
          : !users.length
            ? html`<p class="text-muted">No users yet.</p>`
            : html`
                <div style="overflow-x: auto;">
                  <table style="width: 100%; border-collapse: collapse;">
                    <thead>
                      <tr style="text-align: left; border-bottom: 1px solid var(--border-color);">
                        <th style="padding: 0.5rem;">User</th>
                        <th style="padding: 0.5rem; text-align: center;">Score</th>
                        <th style="padding: 0.5rem;">Why</th>
                        <th style="padding: 0.5rem;">Activity</th>
                        <th></th>
                      </tr>
                    </thead>
                    <tbody>
                      ${users.map(
                        (u) =>
                          html`<${UserRow}
                            key=${u.userId}
                            user=${u}
                            onTrust=${onTrust}
                            busy=${busyId === u.userId}
                          />`
                      )}
                    </tbody>
                  </table>
                </div>
              `}
      </div>
    </div>
  `;
}
