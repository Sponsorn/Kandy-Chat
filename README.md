# Kandy Relay Chat Twitch -> Discord

Minimal Discord bot that relays Twitch chat into a Discord channel, with basic filters.

## Setup

1. Install dependencies

```bash
npm install
```

2. Copy env file

```bash
copy .env.example .env
```

3. Fill out `.env`:

- `DISCORD_TOKEN`: your bot token
- `DISCORD_CHANNEL_ID`: target channel id (comma-separated supported)
- `DISCORD_CLIENT_ID`: application client id
- `DISCORD_GUILD_ID`: guild id for slash commands
- `ADMIN_ROLE_ID`: admin role(s) allowed to use `/klb restart` (comma-separated supported)
- `MOD_ROLE_ID`: mod role(s) allowed to use `/klb restart` (comma-separated supported)
- `TWITCH_USERNAME`: Twitch bot username
- `TWITCH_OAUTH`: IRC oauth token (format: `oauth:xxxx`), or use refresh flow below
- `TWITCH_CHANNEL`: channel(s) to join (no #, comma-separated for multiple channels)
- `TWITCH_CHANNEL_MAPPING`: (optional) map Twitch channels to specific Discord channels (format: `twitchchannel:discordchannelid,...`)

Optional (auto refresh tokens):

- `TWITCH_CLIENT_ID`
- `TWITCH_CLIENT_SECRET`
- `TWITCH_REFRESH_TOKEN`

4. Start

```bash
npm start
```

## Multi-Channel Support

The bot can join multiple Twitch channels simultaneously. Configure this in `.env`:

### Basic Multi-Channel Setup

```env
TWITCH_CHANNEL=channel1,channel2,channel3
```

All messages from all channels will be relayed to all Discord channels. Messages will be prefixed with `[channelname]` to show their origin.

### Selective Relay

You can join multiple channels but only relay specific channels to Discord:

```env
TWITCH_CHANNEL=kandyland,kandylandvods
TWITCH_RELAY_CHANNELS=kandyland
```

With this configuration:

- Bot joins both `kandyland` and `kandylandvods`
- Only messages from `kandyland` are relayed to Discord
- `kandylandvods` messages are not relayed (useful for VOD channels or monitoring without spam)

### Channel Mapping (Advanced)

You can map specific Twitch channels to specific Discord channels:

```env
TWITCH_CHANNEL=channel1,channel2
DISCORD_CHANNEL_ID=123456789,987654321
TWITCH_CHANNEL_MAPPING=channel1:123456789,channel2:987654321
```

With this configuration:

- Messages from `channel1` → Discord channel `123456789`
- Messages from `channel2` → Discord channel `987654321`

If no mapping is found for a channel, messages will be relayed to all Discord channels.

## Filters

Set in `.env`:

- `FILTER_BLOCK_COMMANDS=true` blocks `!commands`
- `FILTER_BLOCKED_WORDS=badword1,badword2` word list for content filter
- `FILTER_ONLY_BLOCKED_WORDS=true` only messages containing a listed word pass
- `SUSPICIOUS_FLAG_ENABLED=true` append a warning when a message matches blacklist words
- `REACTION_DELETE_EMOJI=` restrict reaction-based deletes to a specific emoji

## Twitch Chat Automation

The bot automatically responds to Twitch events:

### Subscription Thank You Messages

When someone subscribes, resubs, or gifts a sub, the bot can automatically send a thank you message in Twitch chat (enabled by default):

- New Sub: "hype Welcome to Kandyland, [Username]! kandyKiss"
- Resub: "hype Welcome back to Kandyland, [Username]! kandyKiss"
- Gift Sub (single): "Thank you for gifting to [recipient], [Gifter]! kandyHype"
- Gift Sub (multiple): "Thank you for gifting to [count] users, [Gifter]! kandyHype"

Configure in `.env`:

```env
SUB_THANK_YOU_ENABLED=true
RESUB_THANK_YOU_ENABLED=true
GIFT_SUB_THANK_YOU_ENABLED=true
```

Set any to `false` to disable that specific thank you message type.

## Reaction deletes (Discord -> Twitch)

When an admin/mod reacts to a relayed Discord message, the bot can delete the
original Twitch message. Requirements:

- Bot account must be a moderator in the Twitch channel.

Optional reaction actions:

- `REACTION_TIMEOUT_EMOJI=` emoji name or ID to timeout the sender
- `REACTION_BAN_EMOJI=` emoji name or ID to ban the sender
- `REACTION_TIMEOUT_SECONDS=60` timeout duration in seconds

## Ban sync (main channel -> other channels)

When the bot moderates more than one channel, it can mirror bans one way: a user banned in the
main channel (for example `kandyland`) is banned in the other channels too (for example
`kandylandvods`), but a ban in those channels is never copied back.

- Configure it in the dashboard under Settings -> Ban Sync (admin): enable, pick the source
  channel, tick the target channels, and edit the ban reason template. Settings live in
  `data/config.json`, no restart needed.
- Every ban in the source channel counts, whoever issued it: a moderator in Twitch chat, a Discord
  reaction or button, the dashboard, or an auto-ban rule. The bot listens for the IRC ban notice.
- The mirrored ban carries a reason built from the template, default
  `Banned in {source} by {moderator}`. Tags: `{source}`, `{target}`, `{moderator}`, `{user}`,
  `{reason}`. For bans clicked in Discord or the dashboard, `{moderator}` is that user; for bans
  done directly in Twitch chat it is the Twitch moderator reported by the EventSub
  `channel.moderate` subscription (see below; without it the reason falls back to "a moderator").
- "Mirror Unbans" lifts the mirrored bans again when the user is unbanned in the source channel.
  Unbans the bot performs itself (the Unban button on auto-ban cards) are mirrored at once. Twitch
  IRC has no unban notice, so for unbans done in Twitch chat the bot subscribes to EventSub
  `channel.moderate` for the source channel as its own moderator account and mirrors the unban as
  soon as the notice arrives. This needs EventSub set up (`EVENTSUB_*`) and the moderator scopes
  listed in `.env.example` on the bot token, which must come from `TWITCH_CLIENT_ID`. (Helix "Get
  Banned Users" is not an option: it only works with the channel owner's own token.) Only bans the
  sync placed are lifted (tracked in `data/ban-sync-state.json`); bans that already existed in a
  target before the sync are left alone.
- "Announce in Discord" posts a `[SYSTEM]` line in the relay channel of the source channel each
  time a ban is mirrored. Mirrored actions also appear in the dashboard Mod Log with source "Bot".

## Discord spam guard

Catches the usual compromised-account pattern in the Discord server: one account drops the same
message (often just an image) into every channel it can see within a minute. The bot gives that
account a muted role and posts an alert.

- Configure it in the dashboard under Settings -> Discord Spam Guard (admin): enable it, pick the
  muted role and the alert channel, and set how many different channels (default 3) within how
  many seconds (default 60) count as spam. Settings live in `data/config.json`, no restart needed.
- "Require identical messages" (default on) only counts messages with the same text and
  attachments (file name and size) and stickers. Turned off, any messages in that many channels
  count.
- Moderators, admins (`MOD_ROLE_ID`, `ADMIN_ROLE_ID`, Administrator), members with Manage Messages,
  bots and members with an exempt role are never flagged. Ignored channels are not counted.
- The alert lists the channels, attachments, text and links to the messages, and has a "Remove
  muted role" button for moderators in case of a false positive. Mutes and unmutes show up in the
  dashboard Mod Log.
- Discord setup: the bot needs Manage Roles, and its own role must sit above the muted role. To
  compare message contents it needs the privileged **Message Content** intent (Developer Portal ->
  Bot -> Privileged Gateway Intents). The bot checks this at startup and only requests the intent
  when it is enabled, so it never fails to connect; without it, detection falls back to counting
  channels. Restart the bot after enabling the intent. The muted role itself must deny Send
  Messages (and Add Reactions etc.) in your channel permissions; the bot only assigns it.
- If the bot is in more than one server, set `DISCORD_GUILD_ID` to choose which one is watched.

### Alert buttons

Every spam guard alert has a row of buttons for moderators (`MOD_ROLE_ID`, `ADMIN_ROLE_ID`,
Administrator):

- **Mute** / **Remove muted role**, depending on whether the user is muted.
- **Delete messages**: removes the user's recent messages (last 100 per channel, newer than 14
  days) in every channel the bot saw them post in during the last 24 hours, plus the channels
  linked in the alert.
- **Kick** and **Ban**: ask for confirmation in a reply only the moderator sees. Ban also deletes
  the user's messages from the last hour by default (Settings -> Discord Spam Guard -> "Ban also
  deletes messages from the last", from nothing to 7 days).

The alert is updated with who did what, and every action lands in the Mod Log. The bot needs
Manage Messages and Read Message History (Delete messages), Kick Members and Ban Members, and its
role must be above the user's highest role.

### Persistent roles

A muted member who leaves and rejoins gets the muted role back automatically, and a notice is
posted in the alert channel. Under Settings -> Discord Spam Guard -> Persistent roles you can
switch this off for the muted role and pick other roles to keep the same way. The bot learns who
holds these roles from role changes and from a full member scan at startup and after every
settings change, and remembers them in `data/persistent-roles.json`. This works even with the spam
guard itself switched off.

### Risk score

On top of the channel rule, every message gets a risk score from 0 to 100, so the bot can react
at the second channel instead of the third. Each signal adds or removes points, and the alerts and
the dashboard show which ones fired:

- Account: account younger than 7 / 30 days, joined the server less than 1 / 7 days ago, default
  avatar, no roles.
- History (kept per user in `data/user-scores.json`): regulars (10+ / 50+ messages over several
  days) lose points; an account that comes back after 30+ days of silence, or was muted by the
  spam guard before, gains points. Members the bot has never seen post only count as "silent"
  once the bot has been collecting for 30 days.
- Behavior: attachments with no text, Discord invite links, other links, `@everyone`/`@here`, the
  same content already posted in another channel within the window, posting in 3+ channels
  within 30 seconds.

The exact points are listed under Settings -> Discord Spam Guard -> Points per signal. With "Use
risk score" on, a message at or above the alert threshold (default 60) posts a "suspicious" alert
with a Mute button (once per user per 10 minutes). With "Auto-mute on high score" on, a message at
or above the mute threshold (default 85) mutes straight away. An image with no text posted in a
second channel scores about 60-75 for an established account, and more for a new one.

The Discord Users page (moderators) lists everyone the bot has seen post, highest score of the
last 7 days first, with the reasons and their activity. "Trust" marks a user as never scored.
Activity is collected whenever the spam guard is enabled, even with the score switched off, so
the history builds up before you turn alerts on.

## Slash commands

Slash commands are registered per guild using a deploy script.

- `/klb addblacklist [word]` adds a word to `data/blacklist.json`.
- `/klb removeblacklist [word]` removes a word from `data/blacklist.json`.
- `/klb listblacklist` lists current blacklist words.
- `/klb restart` restarts the bot (admin only; requires a process manager).

Blacklist entries can be plain text or regex in the form `/pattern/flags`.
Example: `/spam\\d+/i`

Deploy:

```bash
npm run deploy-commands
```

`DISCORD_GUILD_ID` can be a comma-separated list of guild ids.

To hide `/klb`, the command is deployed with no default permissions.
Assign access in Discord: Server Settings -> Integrations -> Bots -> Kandy Chat -> Manage -> Commands.

## EventSub (optional)

EventSub is used for stream online/offline notifications (in addition to IRC chat).

Setup:

1. Set EventSub env vars in `.env`:

- `EVENTSUB_ENABLED=true`
- `EVENTSUB_SECRET=...` (random secret)
- `EVENTSUB_PUBLIC_URL=...` (public HTTPS URL to your machine)
- `EVENTSUB_CALLBACK_PATH=/eventsub`
- `EVENTSUB_PORT=8080`
- `EVENTSUB_BROADCASTER=your_channel_name`
- `STREAM_ALERT_ROLE_ID=...` (optional: role to ping when stream goes offline)

2. Expose your local port (example with ngrok):

```bash
ngrok http 8080
```

3. Deploy subscriptions:

```bash
npm run deploy-eventsub
```

The bot also manages its subscriptions itself: at startup and every `EVENTSUB_RECONCILE_MINUTES`
(default 60) it lists the subscriptions registered for the client id, removes revoked or broken
ones, and creates any that are missing. Twitch revokes a subscription after repeated delivery
failures (for example during a network outage) and sends the revocation notice to the same
unreachable callback, so without this check the bot would silently stop receiving events.

Useful commands:

```bash
npm run deploy-eventsub -- --list      # show every subscription and its status
npm run deploy-eventsub -- --dry-run   # report what would be created/removed
```

As a further safety net the bot polls the Helix streams endpoint every
`STREAM_STATUS_POLL_SECONDS` (default 60). A stream state that differs from what EventSub last
reported, on two consecutive polls, is fed through the same online/offline handler, so the
dashboard, offline alerts and `data/stream-status.json` (read by youtube-relay) recover even if
an event was missed.

## Freeze monitor (optional)

Detects a frozen Twitch stream by sampling frames from the HLS URL.

Requirements:

- `ffmpeg` in PATH
- An HLS URL in `FREEZE_HLS_URL` (m3u8), or set `FREEZE_CHANNEL` to auto-fetch

Env settings:

- `FREEZE_CHECK_ENABLED=true`
- `FREEZE_HLS_URL=...` (optional; if `FREEZE_CHANNEL` is not set)
- `FREEZE_CHANNEL=...` (twitch channel name for auto-fetch)
- `FREEZE_CLIENT_ID=...` (optional; defaults to Twitch web client id)
- `FREEZE_OAUTH_BEARER=...` (Helix OAuth token, without `oauth:` prefix)
- `FREEZE_TOKEN_REFRESH_SECONDS=300` (refresh token/HLS URL)
- `FREEZE_DEBUG=true` (log each sample in terminal)
- `FREEZE_ALERT_ROLE_ID=...` (role mention for freeze alerts)
- `FREEZE_OFFLINE_FAILS=3` (consecutive failures before declaring offline)
- `FREEZE_OFFLINE_BACKOFF_SECONDS=30` (delay between checks when offline)
- `FREEZE_FFMPEG_TIMEOUT_SECONDS=8` (ffmpeg capture timeout)
- `FREEZE_SAMPLE_SECONDS=5` (how often to sample)
- `FREEZE_THRESHOLD_SECONDS=20` (unchanged duration to declare frozen)
- `FILTER_ALLOWED_USERS` allowlist (comma-separated)
- `FILTER_BLOCKED_USERS` blocklist (comma-separated)
- `FILTER_BLOCK_EMOTES=true` blocks emote-only messages
