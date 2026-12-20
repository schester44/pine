import type { JobWithMetadata } from "pg-boss";

export function makeJob<T>(
  data: T,
  overrides?: Partial<JobWithMetadata<T>>,
): JobWithMetadata<T> {
  return {
    data,
    retryCount: 0,
    retryLimit: 3,
    ...overrides,
  } as JobWithMetadata<T>;
}
