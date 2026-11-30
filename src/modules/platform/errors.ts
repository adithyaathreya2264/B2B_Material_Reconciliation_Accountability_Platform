export class AppError extends Error {
  constructor(public readonly code: string, message: string, public readonly status = 409) { super(message); }
}
export function requireState(condition: unknown, code: string, message: string, status = 409): asserts condition {
  if (!condition) throw new AppError(code, message, status);
}
