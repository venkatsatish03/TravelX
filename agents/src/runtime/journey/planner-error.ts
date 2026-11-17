export class PlannerError extends Error {
  constructor(
    public readonly kind: 'failed' | 'needs_input',
    message: string,
    /** One line for the traveller (e.g. "You'll be about 15 min late for your 10:30 meeting"), sent as data.alert. */
    public readonly alert?: string,
    /** needs_input: answers the app can offer as one-tap replies ("Tomorrow", "This weekend"), sent as data.suggestions. */
    public readonly suggestions?: string[],
  ) {
    super(message);
    this.name = 'PlannerError';
  }
}
