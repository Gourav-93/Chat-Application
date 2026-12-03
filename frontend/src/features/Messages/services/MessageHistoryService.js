/**
 * Purpose: Owns the dashboard session's shared authenticated messaging connection.
 * Responsibilities: Validate connection attempts, report recoverable failures to
 * the session owner, and serialize history while safely retiring transports.
 */
import api from "../../../shared/lib/api";
import { clearPrivacy, getPrivacyToken } from "../../../shared/lib/privacyAccess";
import { signalRHubUrl } from "../../../shared/lib/config.js";
import { pendingAttachmentsUnavailable } from "./attachmentService";
import {
  HubConnectionBuilder,
  HubConnectionState,
  LogLevel,
} from "@microsoft/signalr";

// Shared across replacement owners, including React StrictMode cleanup.
let transportBarrier = Promise.resolve();
let cleanupBlocked = false;
const REQUEST_TIMEOUT = 20000;

function describeConnectionFailure(kind, cause, retryable = true) {
  return {
    kind,
    status: cause?.response?.status ?? cause?.statusCode ?? null,
    code: cause?.code ?? null,
    retryable,
  };
}

function describeSessionCheckFailure(cause) {
  const status = cause?.response?.status;
  if (status === 401 || status === 403) {
    return describeConnectionFailure("auth", cause, false);
  }
  if (Number.isInteger(status)) {
    // A gateway response such as 502 is retryable without proving an outage.
    return describeConnectionFailure("http", cause, status === 408 || status === 429 || status >= 500);
  }
  if (cause?.code === "ERR_CANCELED") {
    return describeConnectionFailure("cancelled", cause, false);
  }
  if (cause?.isAxiosError && !cause.response) {
    const kind = navigator.onLine === false ? "offline" : "network";
    return describeConnectionFailure(kind, cause);
  }
  return describeConnectionFailure("session-check", cause, false);
}

async function withConnectionDeadline(task, message) {
  let timer;
  try {
    return await Promise.race([
      task,
      new Promise((_, reject) => {
        timer = window.setTimeout(() => reject(new Error(message)), REQUEST_TIMEOUT);
      }),
    ]);
  } finally {
    window.clearTimeout(timer);
  }
}

async function awaitLatestCleanup() {
  // A different owner may append cleanup while this owner is already waiting.
  while (true) {
    const barrier = transportBarrier;
    await barrier;
    if (barrier === transportBarrier) return;
  }
}

// Keep confirmed receipt timestamps when older/null payloads arrive later.
export function mergeMessageReceipts(previous, incoming) {
  const confirmed = (value) =>
    typeof value === "string" && Number.isFinite(Date.parse(value));
  const pick = (first, second) => {
    if (!confirmed(first)) return confirmed(second) ? second : null;
    return confirmed(second) && Date.parse(second) < Date.parse(first)
      ? second
      : first;
  };
  return {
    deliveredAt: pick(previous?.deliveredAt, incoming?.deliveredAt),
    readAt: pick(previous?.readAt, incoming?.readAt),
  };
}

export function mergeMessageContent(previous, incoming) {
  if (previous?.isDeletedForEveryone || incoming?.isDeletedForEveryone) {
    const deleted = incoming?.isDeletedForEveryone ? incoming : previous;
    return { ...deleted, text: "This message was deleted", location: null,
      attachments: [], reactions: [], editedAt: null, isDeletedForEveryone: true };
  }
  const previousEdit = Date.parse(previous?.editedAt || "");
  const incomingEdit = Date.parse(incoming?.editedAt || "");
  const newer = Number.isFinite(previousEdit) &&
    (!Number.isFinite(incomingEdit) || previousEdit > incomingEdit)
    ? previous : incoming;
  return { ...previous, ...incoming, text: newer?.text ?? incoming?.text,
    editedAt: newer?.editedAt ?? incoming?.editedAt ?? null };
}

export function createMessageHistoryService(
  token,
  expiresAt,
  {
    onMessages,
    onState,
    onReceipt,
    onPresence,
    onPresenceInvalidated,
    onTyping,
    onSessionReplaced,
    onConversationsInvalidated,
    onVisibilityChanged,
    onMessageDeleted,
    onReactionUpdated,
    onUserBlocksChanged,
  } = {},
) {
  if (
    typeof token !== "string" ||
    !token.trim() ||
    !Number.isFinite(expiresAt)
  ) {
    throw new Error("Invalid authenticated history session.");
  }

  let disposed = false;
  let generation = 0;
  let current = null;
  let starting = null;
  let sessionCheck = null;
  let activeOperation = null;
  let queue = Promise.resolve();
  let foregroundWork = 0;

  const publishState = (status, error = "", failure = null) => {
    if (!disposed) onState?.({ status, error, failure });
  };
  const invalidateConversations = (record) => {
    if (!disposed && current === record && !record.retired &&
        record.generation === generation && Date.now() < expiresAt) {
      onConversationsInvalidated?.();
    }
  };
  const validMessage = (message) =>
    message &&
    Number.isInteger(message.id) &&
    message.id > 0 &&
    Number.isInteger(message.conversationId) &&
    message.conversationId > 0 &&
    typeof message.senderId === "string" &&
    message.senderId.length > 0 &&
    typeof message.receiverId === "string" &&
    message.receiverId.length > 0 &&
    typeof message.text === "string" &&
    typeof message.sentAt === "string" &&
    Number.isFinite(Date.parse(message.sentAt)) &&
    (!message.reactions || Array.isArray(message.reactions));

  function checkSession() {
    if (disposed) throw new Error("History session was closed.");
    // AuthProvider supplies epoch milliseconds, not a backend date string.
    if (Date.now() >= expiresAt) {
      throw new Error("Your session has expired. Please sign in again.");
    }
  }

  function stopRecord(record, reason) {
    if (!record) return transportBarrier;
    if (record.stopTask) return record.stopTask;

    record.retired = true;
    record.connection.off("MessageHistory", record.handler);
    record.connection.off("ReceiveMessage", record.receiveHandler);
    record.connection.off("MessageEdited", record.editedHandler);
    record.connection.off("MessageReactionsUpdated", record.reactionHandler);
    record.connection.off("ConversationVisibilityChanged", record.visibilityHandler);
    record.connection.off("MessageDeletedForMe", record.deletedForMeHandler);
    record.connection.off("MessageDeletedForEveryone", record.deletedForEveryoneHandler);
    record.connection.off("ConversationUnreadChanged", record.unreadHandler);
    record.connection.off("PendingMessages", record.pendingHandler);
    record.connection.off("PrivacyStateChanged", record.privacyHandler);
    record.connection.off("UserBlockStateChanged", record.blockHandler);
    record.connection.off("PrivateMessageAvailable", record.privateMessageHandler);
    record.connection.off("MessageStatusUpdated", record.receiptHandler);
    record.connection.off("UserOnline", record.onlineHandler);
    record.connection.off("PresenceRefresh", record.presenceRefreshHandler);
    record.connection.off("UserOffline", record.offlineHandler);
    record.connection.off("UserTyping", record.typingHandler);
    record.connection.off("SessionReplaced", record.replacedHandler);
    record.typingIntent = null;
    record.pending?.reject(reason);
    record.pending = null;

    const previousBarrier = transportBarrier;

    // Initiate stop while startup is pending; never await startup first.
    const stopAttempt = Promise.resolve().then(() => record.connection.stop());

    // Observe stop and startup separately. The barrier never rejects.
    record.stopTask = Promise.allSettled([
      previousBarrier,
      record.startSettled,
      stopAttempt,
    ]).then((outcomes) => {
      if (
        outcomes.some((outcome) => outcome.status === "rejected") ||
        record.connection.state !== HubConnectionState.Disconnected
      ) {
        cleanupBlocked = true;
      }
    });

    transportBarrier = record.stopTask;
    return record.stopTask;
  }

  function invalidateConnection(reason, failure = describeConnectionFailure(current ? "signalr" : "connection", reason)) {
    // Also invalidates startup that has not created a transport yet.
    generation++;
    sessionCheck?.abort();
    const record = current;
    current = null;
    const stopTask = stopRecord(record, reason);
    publishState("disconnected", reason.message, failure);
    return stopTask;
  }

  function checkStartup(startGeneration) {
    checkSession();
    if (startGeneration !== generation) {
      throw new Error("Connection startup was superseded.");
    }
    if (cleanupBlocked) {
      throw new Error("Connection cleanup failed.");
    }
  }

  async function waitForSafeCleanup(barrier) {
    try {
      await withConnectionDeadline(barrier, "Connection cleanup timed out.");
    } catch (error) {
      cleanupBlocked = true;
      throw error;
    }
  }

  function connect() {
    checkSession();

    if (starting?.generation === generation) return starting.promise;
    if (current && !current.retired && current.connection.state === HubConnectionState.Connected) {
      return Promise.resolve(current);
    }
    if (current) {
      void invalidateConnection(new Error("Previous chat connection is no longer usable."));
    }

    publishState("connecting");
    const startGeneration = generation;
    let stage = "cleanup";
    let startupWarning = "";
    const task = (async () => {
      let checkedBarrier = transportBarrier;
      await waitForSafeCleanup(checkedBarrier);
      checkStartup(startGeneration);

      stage = "session-check";
      const controller = new AbortController();
      sessionCheck = controller;
      try {
        await api.get("/auth/session", {
          headers: {
            Authorization: `Bearer ${token}`,
          },
          signal: controller.signal,
        });
      } finally {
        if (sessionCheck === controller) sessionCheck = null;
      }

      stage = "cleanup";
      // Validation can overlap retirement by another owner. Confirm the newest
      // barrier, then build and start the hub without another asynchronous gap.
      while (checkedBarrier !== transportBarrier) {
        checkedBarrier = transportBarrier;
        await waitForSafeCleanup(checkedBarrier);
      }
      checkStartup(startGeneration);

      stage = "signalr-setup";
      let record;
      const connection = new HubConnectionBuilder()
        .withUrl(signalRHubUrl, {
          // Token access belongs to the session/transport, not its first request.
          accessTokenFactory: () => {
            checkSession();
            if (record?.retired || startGeneration !== generation) {
              throw new Error("History transport was retired.");
            }
            return token;
          },
        })
        .configureLogging(import.meta.env.DEV ? LogLevel.Warning : LogLevel.None)
        .build();

      let settleStart;
      const startSettled = new Promise((resolve) => {
        settleStart = resolve;
      });

      record = {
        connection,
        generation: startGeneration,
        retired: false,
        pending: null,
        handler: null,
        startSettled,
        stopTask: null,
        typingIntent: null,
        typingInFlight: false,
      };

      record.handler = (messages) => {
        const pending = record.pending;
        if (
          disposed ||
          record.retired ||
          current !== record ||
          record.generation !== generation ||
          !pending ||
          pending.received
        )
          return;

        pending.received = true;

        // Empty arrays are valid and belong to the single in-flight invocation.
        const valid =
          Array.isArray(messages) &&
          messages.every(
            (message) =>
              message &&
              Number.isInteger(message.id) &&
              message.id > 0 &&
              message.conversationId === pending.conversationId &&
              typeof message.senderId === "string" &&
              message.senderId.length > 0 &&
              typeof message.receiverId === "string" &&
              message.receiverId.length > 0 &&
              typeof message.text === "string" &&
              typeof message.sentAt === "string" &&
              Number.isFinite(Date.parse(message.sentAt)),
          );

        if (valid) {
          // Persist known history receipts in the same session cache as live events.
          for (const message of messages)
            onReceipt?.({ ...message, messageId: message.id });
          pending.resolve(messages);
        } else
          pending.reject(
            new Error(
              "The server returned an unexpected message history response.",
            ),
          );
      };

      // PendingMessages can arrive before start() resolves: subscribe first.
      const receive = (messages) => {
        if (
          disposed ||
          record.retired ||
          current !== record ||
          record.generation !== generation
        )
          return;
        if (!Array.isArray(messages) || !messages.every(validMessage)) {
          const warning = "An unexpected message update was ignored. Reload history to check messages.";
          // Pending messages can arrive before the connection has finished starting.
          if (stage === "connected") publishState("connected", warning);
          else startupWarning = warning;
          return;
        }
        onMessages?.(messages);
      };
      record.receiveHandler = (message) => receive([message]);
      record.editedHandler = (message) => {
        receive([message]);
        invalidateConversations(record);
      };
      record.reactionHandler = (event) => {
        if (!liveRecord() || !Number.isSafeInteger(event?.messageId) || !Number.isSafeInteger(event?.conversationId) || !Array.isArray(event.reactions)) return;
        onReactionUpdated?.(event);
      };
      connection.on("MessageReactionsUpdated", record.reactionHandler);
      record.pendingHandler = receive;
      record.presenceVersions = new Map();
      const liveRecord = () =>
        !disposed &&
        !record.retired &&
        current === record &&
        record.generation === generation;
      record.receiptHandler = (status) => {
        if (
          !liveRecord() ||
          !status ||
          !Number.isInteger(status.messageId) ||
          status.messageId < 1 ||
          !Number.isInteger(status.conversationId) ||
          status.conversationId < 1 ||
          typeof status.senderId !== "string" ||
          typeof status.receiverId !== "string"
        )
          return;
        onReceipt?.(status);
      };
      const presence = (data, isOnline) => {
        if (
          !liveRecord() ||
          !data ||
          typeof data.userId !== "string" ||
          (data.isOnline !== isOnline && !(isOnline === false && data.isOnline === null))
        )
          return;
        const id = data.userId.toLowerCase();
        record.presenceVersions.set(
          id,
          (record.presenceVersions.get(id) || 0) + 1,
        );
        onPresence?.({ ...data, isOnline: data.isOnline });
      };
      record.onlineHandler = (data) => presence(data, true);
      record.offlineHandler = (data) => presence(data, false);
      record.typingHandler = (data) => {
        if (
          !liveRecord() ||
          !data ||
          !Number.isInteger(data.conversationId) ||
          data.conversationId < 1 ||
          typeof data.userId !== "string" ||
          !data.userId.trim() ||
          typeof data.isTyping !== "boolean"
        )
          return;
        onTyping?.({
          conversationId: data.conversationId,
          userId: data.userId,
          isTyping: data.isTyping,
        });
      };
      record.unreadHandler = (event) => {
        if (!liveRecord() || !Number.isSafeInteger(event?.conversationId) ||
            event.conversationId < 1) return;
        invalidateConversations(record);
      };
      connection.on("ConversationUnreadChanged", record.unreadHandler);
      record.replacedHandler = (data) => {
        if (!liveRecord()) return;

        const error = new Error("Your session was replaced.");
        void invalidateConnection(error, describeConnectionFailure("auth", error, false));

        onSessionReplaced?.(
          typeof data?.message === "string"
            ? data.message
            : "Your session was replaced.",
        );
      };

      connection.on("SessionReplaced", record.replacedHandler);
      connection.on("UserTyping", record.typingHandler);
      connection.on("MessageStatusUpdated", record.receiptHandler);
      connection.on("UserOnline", record.onlineHandler);
      record.presenceRefreshHandler = () => {
        if (!liveRecord()) return;
        for (const [id, version] of record.presenceVersions) record.presenceVersions.set(id, version + 1);
        onPresenceInvalidated?.();
      };
      connection.on("PresenceRefresh", record.presenceRefreshHandler);
      connection.on("UserOffline", record.offlineHandler);
      connection.on("ReceiveMessage", record.receiveHandler);
      connection.on("MessageEdited", record.editedHandler);
      record.visibilityHandler = (event) => {
        if (!liveRecord() || !Number.isSafeInteger(event?.conversationId)) return;
        onVisibilityChanged?.(event);
        invalidateConversations(record);
      };
      const deleted = (event) => {
        if (!liveRecord() || !Number.isSafeInteger(event?.conversationId) || !Number.isSafeInteger(event?.messageId)) return;
        onMessageDeleted?.(event);
        invalidateConversations(record);
      };
      record.deletedForMeHandler = (event) => deleted({ ...event, everyone: false });
      record.deletedForEveryoneHandler = (event) => deleted({ ...event, everyone: true });
      connection.on("ConversationVisibilityChanged", record.visibilityHandler);
      connection.on("MessageDeletedForMe", record.deletedForMeHandler);
      connection.on("MessageDeletedForEveryone", record.deletedForEveryoneHandler);
      connection.on("PendingMessages", record.pendingHandler);
      record.privacyHandler = (event) => {
        if (!liveRecord()) return;
        if (event?.revoked) clearPrivacy(typeof event.message === "string" ? event.message : "Privacy access was locked. Enter your PIN again.");
        else invalidateConversations(record);
      };
      connection.on("PrivacyStateChanged", record.privacyHandler);
      record.blockHandler = () => { if (liveRecord()) onUserBlocksChanged?.(); };
      connection.on("UserBlockStateChanged", record.blockHandler);
      record.privateMessageHandler = (event) => {
        if (!liveRecord() || typeof event?.acknowledgement !== "string") return;
        // This capability acknowledges transport delivery only and reveals no chat identity.
        void record.connection.invoke("MarkPrivateDelivered", event.acknowledgement).catch(() => undefined);
      };
      connection.on("PrivateMessageAvailable", record.privateMessageHandler);
      connection.on("MessageHistory", record.handler);
      connection.onclose((cause) => {
        // SignalR has no public offclose API; retired callbacks remain inert.
        if (record.retired || current !== record) return;
        const error = new Error("Chat connection closed. Please try again.", { cause });
        // The owner's next connection attempt will validate the session.
        void invalidateConnection(error, describeConnectionFailure("signalr", cause));
        activeOperation?.cancel(error);
      });

      current = record;

      stage = "signalr-start";
      let rawStart;
      try {
        rawStart = connection.start();

        // Keep cleanup tied to the original start, even after our deadline.
        Promise.resolve(rawStart).then(settleStart, settleStart);
        await withConnectionDeadline(rawStart, "Chat connection startup timed out.");

        checkSession();
        if (
          record.retired ||
          current !== record ||
          startGeneration !== generation
        ) {
          throw new Error("History connection startup was superseded.");
        }
        const privacyToken = getPrivacyToken();
        if (privacyToken) {
          try { await connection.invoke("AuthorizePrivacy", privacyToken); }
          catch { clearPrivacy("Your privacy session ended. Enter your PIN again."); }
        }
        stage = "connected";
        publishState("connected", startupWarning);
        // Events missed during a disconnect are recovered from the list API.
        invalidateConversations(record);
        return record;
      } finally {
        if (!rawStart) settleStart();
      }
    })().catch((cause) => {
      // An old start can settle after retirement or disposal. Its replacement owns state.
      if (disposed || startGeneration !== generation || Date.now() >= expiresAt) throw cause;

      const failure = stage === "session-check"
        ? describeSessionCheckFailure(cause)
        : describeConnectionFailure(stage, cause, stage === "signalr-start" && cause?.statusCode !== 403);
      let message = "Unable to start the chat connection.";
      if (stage === "cleanup") {
        message = "Connection cleanup failed. Please reload before retrying.";
      } else if (failure.kind === "auth") {
        message = "Unable to authorize your chat session.";
      } else if (stage === "session-check") {
        message = "Unable to complete the chat connection check.";
      }
      const error = new Error(message, { cause });
      if (current?.generation === startGeneration) {
        void invalidateConnection(error, failure);
      } else {
        publishState("disconnected", error.message, failure);
      }
      throw error;
    });

    const entry = { generation: startGeneration, promise: task };
    starting = entry;
    const clear = () => {
      if (starting === entry) starting = null;
    };
    task.then(clear, clear);
    return task;
  }

  async function execute(conversationId, page, pageSize, isCurrent) {
    checkSession();
    if (!isCurrent()) throw new Error("History request cancelled.");

    let rejectCancellation;
    const cancellation = new Promise((_, reject) => {
      rejectCancellation = reject;
    });

    let record;
    let invoked = false;
    const operation = {
      cancelled: false,
      cancel(error) {
        if (operation.cancelled) return;
        operation.cancelled = true;
        rejectCancellation(error);
        if (invoked && activeOperation === operation && current === record &&
            record.generation === generation) {
          void invalidateConnection(error);
        }
      },
    };
    activeOperation = operation;

    const timer = window.setTimeout(
      () =>
        operation.cancel(
          new Error("Loading message history timed out. Please try again."),
        ),
      REQUEST_TIMEOUT,
    );

    const work = (async () => {
      record = await connect();
      checkSession();
      if (operation.cancelled) throw new Error("History request cancelled.");

      // A superseded selection leaves healthy startup available to its successor.
      if (!isCurrent()) return [];

      let resolveHistory;
      let rejectHistory;
      const history = new Promise((resolve, reject) => {
        resolveHistory = resolve;
        rejectHistory = reject;
      });
      const pending = {
        conversationId,
        received: false,
        resolve: resolveHistory,
        reject: rejectHistory,
      };
      record.pending = pending;

      try {
        // Attach both observers before invocation runs, including sync failures.
        const invocation = Promise.resolve().then(() => {
          checkSession();
          if (!isCurrent() || operation.cancelled || record.retired || current !== record) {
            throw new Error("History request cancelled.");
          }
          invoked = true;
          return record.connection.invoke(
            "GetMessages",
            conversationId,
            page,
            pageSize,
          );
        });

        // Drain both channels before permitting another request on this hub.
        const [messages] = await Promise.all([history, invocation]);

        checkSession();
        if (operation.cancelled || record.retired || current !== record) {
          throw new Error("History request cancelled.");
        }
        return isCurrent() ? messages : [];
      } finally {
        if (record.pending === pending) record.pending = null;
      }
    })();

    try {
      return await Promise.race([work, cancellation]);
    } catch (error) {
      // A startup failure has already published its state. Retire only a hub
      // with a history invocation that could still emit an unlabelled event.
      if (invoked && current === record) operation.cancel(error);

      if (error.message.includes("Unable to access this conversation")) {
        throw new Error("Unable to access this conversation.", {
          cause: error,
        });
      }
      if (error.message.includes("Invalid message history request")) {
        throw new Error("Invalid message history request.", { cause: error });
      }
      if (error.message.startsWith("Failed to invoke")) {
        throw new Error("Unable to load message history. Please try again.", {
          cause: error,
        });
      }
      throw error;
    } finally {
      window.clearTimeout(timer);
      if (activeOperation === operation) activeOperation = null;
    }
  }

  function typingTransportReady(record) {
    return Boolean(
      record &&
      !disposed &&
      !record.retired &&
      current === record &&
      record.generation === generation &&
      Date.now() < expiresAt &&
      record.connection.state === HubConnectionState.Connected,
    );
  }

  function typingIntentCurrent(intent) {
    try {
      return Boolean(
        intent && Date.now() < intent.deadline && intent.isCurrent(),
      );
    } catch {
      // A caller's obsolete guard must never break messaging.
      return false;
    }
  }

  function flushTyping(record) {
    // Ephemeral typing never enters or holds the history/receipt queue.
    if (
      !typingTransportReady(record) ||
      foregroundWork > 0 ||
      record.typingInFlight
    )
      return;
    const intent = record.typingIntent;
    record.typingIntent = null;
    if (!typingIntentCurrent(intent)) return;
    record.typingInFlight = true;
    const work = Promise.resolve().then(() => {
      // Foreground work can arrive between scheduling and this microtask.
      if (!typingTransportReady(record) || !typingIntentCurrent(intent)) return;
      if (foregroundWork > 0) {
        if (!record.typingIntent) record.typingIntent = intent;
        return;
      }
      return record.connection.invoke(
        "Typing",
        intent.conversationId,
        intent.isTyping,
      );
    });
    const settled = () => {
      record.typingInFlight = false;
      // Failures are observed and dropped: no automatic retry or connection stop.
      flushTyping(record);
    };
    work.then(settled, settled);
  }

  function finishForegroundWork() {
    foregroundWork--;
    flushTyping(current);
  }

  // New activity commands share the existing history queue. Their timers start
  // only after dequeue, so acknowledgement backlog cannot consume a history timeout.
  // Capture the transport at enqueue time; never retarget stale work after reconnect.
  function command(method, args, isCurrent = () => true) {
    const record = current;
    foregroundWork++;
    const request = queue.then(() =>
      executeCommand(record, method, args, isCurrent),
    );
    queue = request.catch(() => undefined);
    return request.finally(finishForegroundWork);
  }

  async function executeCommand(record, method, args, isCurrent) {
    checkSession();
    if (!isCurrent()) throw new Error("Chat activity request was superseded.");
    if (
      !record ||
      record !== current ||
      record.retired ||
      record.connection.state !== HubConnectionState.Connected
    ) {
      throw new Error("Chat is disconnected.");
    }
    let timer;
    let timedOut = false;
    try {
      const invocation = Promise.resolve().then(() => {
        checkSession();
        if (record.retired || current !== record || !isCurrent()) {
          throw new Error("Chat activity request was superseded.");
        }
        return record.connection.invoke(method, ...args);
      });
      const result = await Promise.race([
        invocation,
        new Promise((_, reject) => {
          timer = window.setTimeout(() => {
            timedOut = true;
            const error = new Error("Chat update timed out.");
            if (current === record) void invalidateConnection(error);
            reject(error);
          }, REQUEST_TIMEOUT);
        }),
      ]);
      checkSession();
      if (record.retired || current !== record || !isCurrent()) {
        throw new Error("Chat activity request was superseded.");
      }
      return { record, result };
    } catch (error) {
      // Do not release the queue while a timed-out transport is still stopping.
      // Invocation rejection is observed by Promise.race even if it settles later.
      if (timedOut) await awaitLatestCleanup();
      throw new Error("Unable to update chat activity. Please try again.", {
        cause: error,
      });
    } finally {
      window.clearTimeout(timer);
    }
  }

  return {
    // Returns acceptance only, never a delivery promise. The caller handles
    // 800ms refresh/1100ms inactivity; this layer only keeps one latest intent.
    setTyping(conversationId, isTyping, isCurrent = () => true) {
      const record = current;
      if (
        !Number.isInteger(conversationId) ||
        conversationId < 1 ||
        typeof isTyping !== "boolean" ||
        typeof isCurrent !== "function" ||
        !typingTransportReady(record)
      )
        return false;
      record.typingIntent = {
        conversationId,
        isTyping,
        isCurrent,
        deadline: Date.now() + (isTyping ? 1100 : 3000),
      };
      flushTyping(record);
      return true;
    },
    markDelivered: (id) => command("MarkDelivered", [id]),
    async markRead(id, isCurrent) {
      const response = await command("MarkRead", [id], isCurrent);
      // Refresh the initiating device after the server acknowledges the read.
      invalidateConversations(response.record);
      return response;
    },
    async getUserStatus(userId, isCurrent = () => true) {
      const record = current;
      const id = userId.toLowerCase();
      const version = record?.presenceVersions.get(id) || 0;
      if (record) record.presenceVersions.set(id, version);
      const response = await command("GetUserStatus", [userId], isCurrent);
      const status = response.result;
      // A newer push event wins over a late presence snapshot.
      if (
        !isCurrent() ||
        response.record !== record ||
        (record.presenceVersions.get(id) || 0) !== version
      )
        return;
      if (
        status &&
        typeof status.userId === "string" &&
        status.userId.toLowerCase() === id &&
        (typeof status.isOnline === "boolean" || status.isOnline === null)
      ) {
        onPresence?.(status);
      } else {
        throw new Error("The server returned an unexpected presence response.");
      }
    },
    // The session owner schedules connection retries through the shared start.
    start: connect,

    restartAfterOffline() {
      checkSession();
      if (current) {
        const error = new Error("Chat connection was interrupted while offline.");
        void invalidateConnection(error, describeConnectionFailure("offline", error));
        activeOperation?.cancel(error);
      }
      return connect();
    },

    async send(conversationId, value, attachmentIds = [], clientMessageId = null, location = null, replyToMessageId = null) {
      checkSession();
      const text = value.trim();
      if (
        !Number.isInteger(conversationId) ||
        conversationId < 1 ||
        (!text && !attachmentIds.length && !location) ||
        text.length > 5000
      ) {
        throw new Error("Enter a message containing 1 to 5,000 characters.");
      }
      const record = current;
      if (
        !record ||
        record.retired ||
        record.connection.state !== HubConnectionState.Connected
      ) {
        throw new Error("Chat is disconnected. Connect before sending.");
      }
      foregroundWork++;
      let timer;
      const invocation = Promise.resolve().then(() => {
        checkSession();
        if (record.retired || current !== record) {
          throw new Error("Chat connection changed before sending.");
        }
        return record.connection.invoke("SendMessage", {
          conversationId,
          text,
          attachmentIds,
          clientMessageId,
          ...(replyToMessageId == null ? {} : { replyToMessageId }),
          ...(location ? { location } : {}),
        });
      });
      const timeout = new Promise((_, reject) => {
        timer = window.setTimeout(() => {
          const error = new Error("Sending timed out.");
          if (current === record) void invalidateConnection(error);
          reject(error);
        }, REQUEST_TIMEOUT);
      });
      try {
        await Promise.race([invocation, timeout]);
        checkSession();
        if (record.retired || current !== record)
          throw new Error("Connection changed.");
      } catch (error) {
        // A specific server rejection means the guarded attachment claim did not commit.
        if (attachmentIds.length && error?.message?.endsWith(`HubException: ${pendingAttachmentsUnavailable}`)) {
          throw Object.assign(new Error("Pending files expired or became unavailable. Send again to upload them."), {
            code: pendingAttachmentsUnavailable,
          });
        }
        // Saving can precede a lost response. Never resend automatically.
        throw new Error(
          "Send could not be confirmed. Your draft is kept. Check message history before sending it again.",
          { cause: error },
        );
      } finally {
        window.clearTimeout(timer);
        finishForegroundWork();
      }
    },

    async editMessage(messageId, value) {
      checkSession();
      const text = value.trim();
      if (!Number.isInteger(messageId) || messageId < 1 || text.length < 1 || text.length > 5000)
        throw new Error("Message must contain 1 to 5,000 characters.");
      const record = current;
      if (!record || record.retired || record.connection.state !== HubConnectionState.Connected)
        throw new Error("Chat is disconnected. Connect before editing.");
      foregroundWork++;
      try {
        const message = await record.connection.invoke("EditMessage", messageId, { text });
        checkSession();
        if (record.retired || current !== record) throw new Error("Connection changed.");
        return message;
      } catch (error) {
        throw new Error(error?.message || "Unable to edit this message.", { cause: error });
      } finally {
        finishForegroundWork();
      }
    },

    async reactToMessage(messageId, emoji) {
      checkSession();
      if (!Number.isSafeInteger(messageId) || messageId < 1 || (emoji !== null && typeof emoji !== "string")) throw new Error("Invalid reaction.");
      const record = current;
      if (!record || record.retired || record.connection.state !== HubConnectionState.Connected) throw new Error("Chat is disconnected.");
      foregroundWork++;
      try { return await record.connection.invoke("ReactToMessage", messageId, emoji); }
      catch (error) { throw new Error(error?.message || "Unable to save reaction.", { cause: error }); }
      finally { finishForegroundWork(); }
    },

    async deleteMessageForMe(messageId) {
      checkSession();
      if (!Number.isInteger(messageId) || messageId < 1) throw new Error("Invalid message.");
      return command("DeleteMessageForMe", [messageId]);
    },

    async deleteMessageForEveryone(messageId) {
      checkSession();
      if (!Number.isInteger(messageId) || messageId < 1) throw new Error("Invalid message.");
      return command("DeleteMessageForEveryone", [messageId]);
    },

    request(conversationId, page, pageSize, isCurrent) {
      foregroundWork++;
      const request = queue.then(() =>
        execute(conversationId, page, pageSize, isCurrent),
      );
      queue = request.catch(() => undefined);
      return request.finally(finishForegroundWork);
    },

    dispose() {
      disposed = true;
      const error = new Error("History session was closed.");

      void invalidateConnection(error);
      activeOperation?.cancel(error);

      // Capture cleanup after cancellation, and follow subsequently added barriers.
      return awaitLatestCleanup();
    },
  };
}
