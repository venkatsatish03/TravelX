/**
 * Time and delay calculation utilities for transit events.
 */

export class DelayCalculator {
  /**
   * Calculates difference in minutes between scheduled and actual/estimated time.
   * Returns positive number for delays, 0 or negative for early arrivals.
   */
  static calculateDelayMinutes(scheduledIso: string, actualOrEstimatedIso?: string): number {
    if (!actualOrEstimatedIso) return 0;
    try {
      const scheduled = new Date(scheduledIso).getTime();
      const actual = new Date(actualOrEstimatedIso).getTime();
      if (isNaN(scheduled) || isNaN(actual)) return 0;
      const diffMs = actual - scheduled;
      return Math.round(diffMs / (60 * 1000));
    } catch {
      return 0;
    }
  }

  /**
   * Calculates connection time available between arrival of segment A and departure of segment B in minutes.
   */
  static calculateAvailableConnectionMinutes(
    inboundScheduledEndIso: string,
    inboundDelayMinutes: number,
    outboundScheduledStartIso: string,
  ): {
    scheduledMinutes: number;
    availableMinutes: number;
  } {
    const inboundEnd = new Date(inboundScheduledEndIso).getTime();
    const outboundStart = new Date(outboundScheduledStartIso).getTime();

    if (isNaN(inboundEnd) || isNaN(outboundStart)) {
      return { scheduledMinutes: 0, availableMinutes: 0 };
    }

    const scheduledMinutes = Math.round((outboundStart - inboundEnd) / (60 * 1000));
    const availableMinutes = scheduledMinutes - inboundDelayMinutes;

    return {
      scheduledMinutes,
      availableMinutes,
    };
  }
}
