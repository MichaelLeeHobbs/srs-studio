export interface Fix {
  readonly verb: string;
  readonly args: readonly string[];
}

export interface ErrorShape {
  readonly code: string;
  readonly message: string;
  readonly fix: Fix | null;
}

export class SrsError extends Error implements ErrorShape {
  override readonly name = 'SrsError';
  readonly code: string;
  readonly fix: Fix | null;

  constructor(code: string, message: string, fix: Fix | null = null, options?: ErrorOptions) {
    super(message, options);
    this.code = code;
    this.fix = fix;
  }

  toJSON(): ErrorShape {
    return { code: this.code, message: this.message, fix: this.fix };
  }
}

export function isSrsError(value: unknown, code?: string): value is SrsError {
  return value instanceof SrsError && (code === undefined || value.code === code);
}
