/**
 * Deletes files that are no longer wanted: uploads that were never sent within a day, and the
 * files of a deleted bot. `deleteAfter` on the row says which and when.
 *
 * Runs with or without Redis. Several workers may run it at once: deleting twice is harmless.
 */
import { fileStore } from '@chatninja/core';
import { Attachment, runAsSystem } from '@chatninja/db';
import { logger } from '@chatninja/shared';

const SWEEP_MS = 10 * 60_000;
const BATCH = 200;

export async function sweepAttachments(now = new Date()): Promise<number> {
  const store = fileStore();
  if (!store) return 0;

  return runAsSystem('attachment sweep: delete unwanted files', async () => {
    const unscoped = { skipTenancy: true };
    const due = await Attachment.find({ deleteAfter: { $lte: now } })
      .setOptions(unscoped)
      .select('fileKey')
      .limit(BATCH)
      .lean();

    let deleted = 0;
    for (const { _id, fileKey } of due) {
      // Marked first, so a message being sent right now can no longer pick this file up.
      const marked = await Attachment.updateOne(
        { _id, deleteAfter: { $lte: now } },
        { $set: { status: 'deleting' } },
      ).setOptions(unscoped);
      if (marked.matchedCount === 0) continue;
      try {
        await store.remove(fileKey);
        await Attachment.deleteOne({ _id }).setOptions(unscoped);
        deleted += 1;
      } catch (error) {
        logger().error({ err: error, attachmentId: _id }, 'could not delete a file; will retry');
      }
    }
    return deleted;
  });
}

/** Sweeps until stopped; `stop` waits for a sweep in progress. */
export function startAttachmentSweep(): { stop: () => Promise<void> } {
  let current: Promise<void> = Promise.resolve();
  const run = (): void => {
    current = current
      .then(() => sweepAttachments())
      .then(
        () => undefined,
        (error: unknown) => logger().error({ err: error }, 'attachment sweep failed'),
      );
  };
  run();
  const timer = setInterval(run, SWEEP_MS);
  return {
    stop: () => {
      clearInterval(timer);
      return current;
    },
  };
}
