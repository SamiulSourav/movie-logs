import { HTTPException } from 'hono/http-exception'
import type { ContentfulStatusCode } from 'hono/utils/http-status'

// Every error the API sends is `{ message }`: web/src/api/client.ts shows that text to the user.
export function fail(status: ContentfulStatusCode, message: string): never {
  throw new HTTPException(status, { message })
}
