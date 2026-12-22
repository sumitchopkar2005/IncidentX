import { prisma } from '../config/prisma';
import { logger } from '../config/logger';
import { sendEmail } from '../modules/notifications/mailer';
import { emailWorkerState } from './state';

/**
 * Deliver pending email jobs with bounded retries. Each job is claimed with a
 * conditional update so two workers cannot process the same attempt.
 */
export async function processEmailJobs(limit = 25, now: Date = new Date()): Promise<number> {
  const started = Date.now();
  emailWorkerState.lastRunAt = new Date().toISOString();
  try {
    const jobs = await prisma.emailDeliveryJob.findMany({
      where: { status: 'PENDING', nextAttemptAt: { lte: now } },
      orderBy: { createdAt: 'asc' },
      take: limit,
    });

    let processed = 0;
    for (const job of jobs) {
      const claim = await prisma.emailDeliveryJob.updateMany({
        where: { id: job.id, status: 'PENDING', attempts: job.attempts },
        data: {
          attempts: { increment: 1 },
          nextAttemptAt: new Date(now.getTime() + 60_000),
        },
      });
      if (claim.count === 0) continue;

      try {
        await sendEmail({ to: job.toEmail, subject: job.subject, html: job.html, text: job.text });
        await prisma.emailDeliveryJob.update({
          where: { id: job.id },
          data: { status: 'SENT', sentAt: new Date(), lastError: null },
        });
        processed += 1;
      } catch (error) {
        const attempts = job.attempts + 1;
        const message = (error instanceof Error ? error.message : 'SMTP delivery failed').slice(0, 500);
        const exhausted = attempts >= job.maxAttempts;
        await prisma.emailDeliveryJob.update({
          where: { id: job.id },
          data: {
            status: exhausted ? 'FAILED' : 'PENDING',
            lastError: message,
            nextAttemptAt: exhausted
              ? job.nextAttemptAt
              : new Date(now.getTime() + Math.min(300_000, 5_000 * 2 ** attempts)),
          },
        });
        logger.warn({ jobId: job.id, attempts, exhausted, err: message }, 'Email delivery attempt failed');
      }
    }

    emailWorkerState.lastSuccessAt = new Date().toISOString();
    emailWorkerState.lastError = null;
    emailWorkerState.lastProcessed = processed;
    return processed;
  } catch (error) {
    emailWorkerState.lastError = error instanceof Error ? error.message : 'Email worker failed';
    logger.error({ err: error }, 'Email worker pass failed');
    throw error;
  } finally {
    emailWorkerState.lastDurationMs = Date.now() - started;
  }
}

let timer: NodeJS.Timeout | null = null;
let passInProgress = false;

export function startEmailWorker(intervalMs: number) {
  if (timer) return;
  emailWorkerState.running = true;
  const tick = async () => {
    if (passInProgress) return;
    passInProgress = true;
    try {
      await processEmailJobs();
    } catch {
      // Recorded in worker state; next tick retries pending jobs.
    } finally {
      passInProgress = false;
    }
  };
  void tick();
  timer = setInterval(() => void tick(), intervalMs);
}

export function stopEmailWorker() {
  if (timer) clearInterval(timer);
  timer = null;
  emailWorkerState.running = false;
}
