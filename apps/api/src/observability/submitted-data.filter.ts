import { Catch } from "@nestjs/common";
import type { ArgumentsHost } from "@nestjs/common";

import { deadlineAsUnavailable } from "../outside-call/deadline-failure.js";
import { SentryExceptionFilter } from "./sentry-exception.filter.js";
import { withoutSubmittedData } from "./submitted-data.js";

/**
 * The global {@link SentryExceptionFilter} for a route whose request holds
 * personal data: same answers, but the log and the error tracker get
 * {@link withoutSubmittedData}. Bound with `@UseFilters` on the handler, it
 * covers every step of the request there: guards, pipes, interceptors and the
 * handler itself.
 */
@Catch()
export class SubmittedDataFilter extends SentryExceptionFilter {
  override catch(exception: unknown, host: ArgumentsHost): void {
    super.catch(withoutSubmittedData(deadlineAsUnavailable(exception)), host);
  }
}
