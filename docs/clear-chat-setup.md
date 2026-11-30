# Clear messages and Clear media

This guide explains how **Clear messages** and **Clear media** work and how a teammate can configure, migrate, run, and verify them on a local development machine. Both actions change visibility for the authenticated user only. They do not delete message rows or change message timestamps.

## Behavior

| Action | Requester's view | Other participant's view |
| --- | --- | --- |
| Clear messages | Hides messages up to the saved cutoff, including text, locations, and attachments. Messages sent after the cutoff remain visible. | No change. Their history and attachments remain visible. |
| Clear media | Hides attachments on messages up to the saved cutoff. Text, captions, and locations remain visible; media sent after the cutoff remains visible. | No change. Their history and attachments remain visible. |

The server saves a cutoff timestamp and message ID in the requesting user's `UserConversationSettings` row. Comparing both values handles multiple messages with the same timestamp. The cutoff is reused by message history, conversation previews, real-time message delivery, and attachment access checks. Refreshing the page does not remove the cutoff. A subsequent clear advances the cutoff. New messages after the cutoff appear normally.

The frontend sends an authenticated HTTP `POST` to one of these endpoints:

```text
POST /api/conversations/{conversationId}/clear-messages
POST /api/conversations/{conversationId}/clear-media
```

On success the API returns HTTP `200` with `conversationId`, `mediaOnly`, `clearedAt`, and `throughMessageId`. The server emits `ConversationVisibilityChanged` to the requesting user's active connections. The other participant is not sent a visibility-change event. Locked conversations require the existing privacy authorization token. An unavailable conversation returns HTTP `404`.

The confirmation dialog disables the action while the request is pending. On success the open chat applies the returned cutoff and the conversation list refreshes. On failure the dialog remains available and an error is displayed, so the user can retry. These behaviors are part of the implementation; run the verification below on the teammate's local setup.

## Teammate setup

Use a local SQL Server database owned by the teammate, or a development database they are explicitly authorized to update. Do not use production or staging. This project reads the development connection from .NET User Secrets; it does not load `.env` for the backend. Follow the [root local setup](../README.md#local-setup) for .NET, Node, secrets, and frontend configuration.

1. Pull the feature branch or checkout containing this guide and open PowerShell at the repository root.
2. Install the pinned EF command-line tool if needed:

   ```powershell
   dotnet tool install --global dotnet-ef --version 10.0.14
   ```

3. Configure `ConnectionStrings:DefaultConnection` in this machine's User Secrets for the approved SQL Server development database. Keep the connection value private. For a new backend setup, configure the JWT, OTP, and privacy secrets as described in the [root setup](../README.md#2-configure-backend-user-secrets). For an existing machine, preserve its current secrets and connection string.
4. Ensure the database has a backup if it contains data you need. Confirm the effective server and database, including any environment-variable or command-line overrides. The EF tools and app use the same startup project/configuration.
5. Restore the backend dependencies and ensure the EF tool is available:

   ```powershell
   dotnet restore Two-Way-Com.csproj
   dotnet ef --version
   ```

6. Inspect the target's applied and pending migrations as described below. Review the current migration stage before applying anything.
7. Configure the frontend and run both applications using the [root local setup](../README.md#local-setup). Startup does not apply migrations automatically.
8. Sign in with two local test accounts in separate browser sessions and use their existing shared conversation to run the checks below.

## Inspect applied and pending migrations

Run from the repository root with the intended Development configuration and User Secrets available. This command connects to the configured database and shows applied and pending migrations:

```powershell
dotnet ef migrations list --project Two-Way-Com.csproj --startup-project Two-Way-Com.csproj --context ChatDbContext
```

The source-only command below does **not** connect to the database and cannot report applied/pending status:

```powershell
dotnet ef migrations list --no-connect --project Two-Way-Com.csproj --startup-project Two-Way-Com.csproj --context ChatDbContext
```

Clear messages and Clear media require migration `20261125170159_AddPerUserConversationClearCutoffs`, which adds `MessagesClearedAt`, `MessagesClearedThroughMessageId`, `MediaClearedAt`, and `MediaClearedThroughMessageId` to `UserConversationSettings`. The full current migration sequence also includes later changes for protected data and message deletion. Do not assume that reaching the clear-cutoff migration is sufficient to run the current application; review the complete sequence and [database protection procedure](database-protection.md).

If the connected listing reports older migration IDs missing on an existing database, or the schema and migration history disagree, stop and have the database owner review the target. Do not apply the initial migration to an existing database blindly, edit `__EFMigrationsHistory` manually, or drop columns to resolve an error.

## Apply migrations

Only apply migrations to a verified local/development SQL Server database you own or are authorized to update. Follow the staged procedure in [database protection](database-protection.md), including the required encryption keys and data verification. That procedure can require a pinned migration target and explicit backfill/verification before the later contract migration. Do not use an unqualified update-to-latest command until that procedure confirms it is the correct stage for this database.

After confirming the target and the applicable stage, the generic EF command to apply pending forward migrations is:

```powershell
dotnet ef database update --project Two-Way-Com.csproj --startup-project Two-Way-Com.csproj --context ChatDbContext
```

Use this only when the staged database procedure authorizes updating to the latest checked-in migration. If it instructs you to stop at a specific migration, pin the target explicitly, for example:

```powershell
dotnet ef database update 20261125170159_AddPerUserConversationClearCutoffs --project Two-Way-Com.csproj --startup-project Two-Way-Com.csproj --context ChatDbContext
```

That pinned command is appropriate only when the database is known to be at a compatible earlier stage and the owner has selected that target. It may request a downgrade if the database is already at a later migration. Never use it as a shortcut around the staged database protection sequence.

After the update, rerun the connected migration listing command and confirm the expected IDs are applied. Do not generate a new migration for these existing fields.

## Local verification with two accounts

Use a conversation with known test messages. Include text-only, attachment, and (if enabled) location messages. Record each endpoint's response and event, and check both browser sessions before and after refresh.

### Clear messages

1. Confirm both accounts can see the same pre-existing text and attachment messages.
2. From account A, open the conversation actions menu, select **Clear messages**, and confirm.
3. Confirm the request is `POST /api/conversations/{id}/clear-messages`, returns `200`, and includes `mediaOnly: false`, `clearedAt`, and `throughMessageId`.
4. Confirm account A receives `ConversationVisibilityChanged`; earlier messages, locations, and attachments disappear from its open history and preview.
5. Confirm account B receives no clear event and still sees the existing history and attachments.
6. Send a new message. Confirm it appears for both accounts and remains visible for A after refresh.
7. Refresh both pages. Confirm A's cleared history remains hidden and B's history remains intact.

### Clear media

1. Send or select an older attachment message with visible text/caption and a newer attachment message after it.
2. From account A, select **Clear media** and confirm.
3. Confirm the request is `POST /api/conversations/{id}/clear-media`, returns `200`, and includes `mediaOnly: true`, `clearedAt`, and `throughMessageId`.
4. Confirm account A receives `ConversationVisibilityChanged`. Attachments through the cutoff are hidden and unavailable through attachment access; text, captions, and locations remain. Media after the cutoff remains visible.
5. Confirm account B's older and newer attachments remain visible.
6. Refresh both pages and repeat the visibility checks.

Also verify cancelling each dialog sends no request, a failed/unauthorized request displays an error without claiming success, and a locked chat requires valid privacy access. Keep test accounts and data local; do not reset a shared database to prepare the test.

## Related documentation

- [Root local setup](../README.md#local-setup)
- [Database setup and migration safety](database-setup.md)
- [Staged database protection](database-protection.md)
- [Message editing, chat clearing, and location sharing](message-editing-and-chat-clearing.md)
