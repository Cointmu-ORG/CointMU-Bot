import type { Logger } from '../logger.js';

/** Where every announcement action is recorded (a Discord channel in production). */
export interface AuditSink {
  post(text: string): Promise<void>;
}

/**
 * Writes each action to the structured log, then to the audit channel. A failing channel is
 * logged and never undoes or blocks the action itself.
 */
export class AuditLog {
  constructor(
    private readonly sink: AuditSink | null,
    private readonly log: Logger,
  ) {}

  async record(text: string, fields: Record<string, unknown> = {}): Promise<void> {
    this.log.info('announcement audit', { ...fields, text });
    if (!this.sink) return;
    try {
      await this.sink.post(text);
    } catch (error) {
      this.log.error('audit channel post failed', { ...fields, error });
    }
  }
}
