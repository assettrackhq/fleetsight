// The refusal an API call carries: the HTTP status, the sentence, and the route's own fault code.

export class ApiError extends Error {
  constructor(
    readonly status: number,
    message: string,
    /** The refusal's own code, where the route has one: a screen draws it rather than the sentence. */
    readonly fault?: string,
  ) {
    super(message);
  }
}
