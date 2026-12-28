type ErrorOptions = {
  timestamp?: Date;
  id?: string;
  severity?: "error" | "warning" | "info";
};

export class AppError extends Error {
  data?: any;
  id: string;
  timestamp: Date;
  severity: "error" | "warning" | "info";
  constructor(message?: string, data?: any, options?: ErrorOptions) {
    super(message);
    Object.setPrototypeOf(this, new.target.prototype);
    this.name = new.target.name;
    this.data = data;
    this.timestamp = options?.timestamp ?? new Date();
    this.id = options?.id ?? Math.random().toString(36).substring(2, 15);
    this.severity = options?.severity ?? "error";
  }

  toJSON() {
    return {
      id: this.id,
      timestamp: this.timestamp.toISOString(),
      name: this.name,
      message: this.message,
      stack: this.stack,
      data: this.data,
    };
  }
}

export function isAppError(err: unknown): err is AppError {
  return err instanceof AppError;
}

type UpgradeErrorOptions = {
  feature: string;
  requiredPlan: "PRO" | "TEAM";
  /** current usage vs cap, e.g. { used: 1, limit: 1 } */
  usage?: { used: number; limit: number };
};

/**
 * Thrown when a user attempts to use a feature that their current
 * plan does not allow, or when they've exceeded their monthly quota.
 */
export class UpgradeRequiredError extends Error {
  readonly feature: string;
  readonly requiredPlan: "PRO" | "TEAM";
  readonly usage?: { used: number; limit: number };

  constructor(message: string, options: UpgradeErrorOptions) {
    super(message);
    Object.setPrototypeOf(this, new.target.prototype);
    this.name = "UpgradeRequiredError";
    this.feature = options.feature;
    this.requiredPlan = options.requiredPlan;
    this.usage = options.usage;
  }
}

export function isUpgradeRequiredError(
  err: unknown,
): err is UpgradeRequiredError {
  return err instanceof UpgradeRequiredError;
}

/**
 * Thrown when a user makes too many requests in a short time. The message is
 * safe to show; `retryAfter` is in seconds.
 */
export class RateLimitError extends Error {
  readonly retryAfter: number;

  constructor(retryAfter: number) {
    const seconds = Math.max(1, Math.ceil(retryAfter));
    super(
      `Too many requests. Try again in ${seconds} second${seconds === 1 ? "" : "s"}.`,
    );
    Object.setPrototypeOf(this, new.target.prototype);
    this.name = "RateLimitError";
    this.retryAfter = seconds;
  }
}

export function isRateLimitError(err: unknown): err is RateLimitError {
  return err instanceof RateLimitError;
}

/**
 * Thrown when what the user entered can't be sent on, such as a job
 * description that's too long. The message is safe to show.
 */
export class InputError extends Error {
  constructor(message: string) {
    super(message);
    Object.setPrototypeOf(this, new.target.prototype);
    this.name = "InputError";
  }
}

export function isInputError(err: unknown): err is InputError {
  return err instanceof InputError;
}
