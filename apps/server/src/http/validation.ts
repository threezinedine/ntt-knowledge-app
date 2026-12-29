import type { z } from 'zod';

/** Parses `schema` or throws `ZodError`, which the error handler turns into a 400. */
export function parse<S extends z.ZodType>(schema: S, value: unknown): z.output<S> {
  return schema.parse(value);
}
