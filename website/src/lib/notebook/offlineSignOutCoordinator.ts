import { offlineAccountGeneration } from "./offlineEntryCache";

/** Coordinate editors across tabs with Web Locks; never proceed while a writer is active. */
type RecoveryMessage = { accountId: string; type: "pause" | "resume" | "signed-out" };
type Participant = { accountId: string; receive: (message: RecoveryMessage) => void };
const participants = new Set<Participant>();
const channelName = "engen-offline-recovery";
const lockName = (accountId: string) => `engen-offline-recovery:${accountId}`;

function announce(message: RecoveryMessage) {
  for (const participant of participants) {
    if (participant.accountId === message.accountId) participant.receive(message);
  }
  const channel = new BroadcastChannel(channelName);
  channel.postMessage(message);
  channel.close();
}

/** pause must synchronously stop editing before awaiting any pending writes. */
export async function registerRecoveryWriter(
  accountId: string,
  pause: () => Promise<void>,
  resume: () => void,
  signedOut: () => void,
  onError: (error: unknown) => void,
): Promise<() => void> {
  if (!navigator.locks || typeof BroadcastChannel === "undefined") throw new Error("This browser cannot safely coordinate offline editing across tabs");
  const initialGeneration = await offlineAccountGeneration(accountId);
  let release: (() => void) | undefined;
  let disposed = false;
  let paused = false;
  let messages = Promise.resolve();
  const channel = new BroadcastChannel(channelName);
  const acquire = () => new Promise<void>((resolve, reject) => {
    void navigator.locks.request(lockName(accountId), { mode: "shared" }, async () => {
      if (disposed) { resolve(); return; }
      await new Promise<void>((unlock) => { release = unlock; resolve(); });
      release = undefined;
    }).catch(reject);
  });
  const participant: Participant = {
    accountId,
    receive(message) {
      if (disposed || message.accountId !== accountId) return;
      messages = messages.then(async () => {
        if (disposed) return;
        if (message.type === "pause" && !paused) {
          paused = true;
          await pause();
          const unlock = release;
          release = undefined;
          unlock?.();
        } else if (message.type === "resume" && paused) {
          if (!release) await acquire();
          paused = false;
          if (!disposed) resume();
        } else if (message.type === "signed-out") {
          signedOut();
        }
      }).catch(onError);

    },
  };
  channel.onmessage = (event: MessageEvent<RecoveryMessage>) => participant.receive(event.data);
  participants.add(participant);
  try {
    await acquire();
    if (await offlineAccountGeneration(accountId) !== initialGeneration) {
      throw new Error("Local recovery session ended; sign in again before editing");
    }
  } catch (error) {
    disposed = true;
    participants.delete(participant);
    channel.close();
    release?.();
    throw error;
  }
  return () => { disposed = true; participants.delete(participant); channel.close(); release?.(); };
}

/** Abort the signal to cancel if an editor cannot pause; cancellation resumes paused editors. */
export async function coordinateRecoverySignOut<T>(accountId: string, action: () => Promise<T>, signal: AbortSignal): Promise<T> {
  if (!navigator.locks || typeof BroadcastChannel === "undefined") throw new Error("This browser cannot safely coordinate offline editing across tabs");
  let completed = false;
  try {
    const locked = navigator.locks.request(lockName(accountId), { mode: "exclusive", signal }, async () => {
      if (signal.aborted) throw new DOMException("Sign-out cancelled", "AbortError");
      const result = await action();
      completed = true;
      return result;
    });
    announce({ accountId, type: "pause" });
    return await locked;
  } finally {
    announce({ accountId, type: completed ? "signed-out" : "resume" });
  }
}
