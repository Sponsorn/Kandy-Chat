/**
 * Application flags that mean the bot may use the privileged Message Content intent
 * (GATEWAY_MESSAGE_CONTENT for verified bots, GATEWAY_MESSAGE_CONTENT_LIMITED for bots in fewer
 * than 100 servers with the toggle on in the Developer Portal).
 */
export const MESSAGE_CONTENT_FLAGS = (1 << 18) | (1 << 19);

/**
 * Ask Discord whether this bot's application has the Message Content intent enabled. Requesting a
 * privileged intent that isn't enabled makes the gateway refuse the connection, so the bot only
 * asks for it when this returns true.
 * @param {string} token - Bot token
 * @param {Function} [fetchImpl]
 * @returns {Promise<boolean|null>} null when the check itself failed
 */
export async function hasMessageContentIntent(token, fetchImpl = globalThis.fetch) {
  if (!token) return null;
  try {
    const response = await fetchImpl("https://discord.com/api/v10/applications/@me", {
      headers: { Authorization: `Bot ${token.replace(/^Bot\s+/i, "")}` }
    });
    if (!response.ok) return null;
    const app = await response.json();
    return (Number(app?.flags) & MESSAGE_CONTENT_FLAGS) !== 0;
  } catch {
    return null;
  }
}
