/**
 * HTTP client spans (the OpenTelemetry HTTP conventions): a `fetch` that writes a client span of
 * each request it makes, the child of the span current when it is called. Only the method, the
 * server and the answer's status go on it: never the URL's path or query (a provider's signed
 * links carry tokens there), the headers or the bodies.
 */
import type { Tracer } from "./traces.js";

/** The port a URL goes to: its own, else its scheme's. */
function portOf(url: URL): number | undefined {
  if (url.port !== "") {
    return Number(url.port);
  }
  return url.protocol === "https:" ? 443 : url.protocol === "http:" ? 80 : undefined;
}

function urlOf(input: Parameters<typeof fetch>[0]): URL | undefined {
  try {
    return new URL(input instanceof Request ? input.url : String(input));
  } catch {
    return undefined;
  }
}

/**
 * `fetch` with a client span per request (`POST`, `GET`: the conventions' name without a route):
 * `http.request.method`, `server.address`, `server.port`, `url.scheme` and the answer's
 * `http.response.status_code`. An answer of 400 or more is an error with its status as
 * `error.type`; a request that got no answer, with the error's name or code.
 */
export function tracedFetch(tracer: Tracer, fetcher: typeof fetch): typeof fetch {
  return async (input, init) => {
    if (!tracer.enabled) {
      return fetcher(input, init);
    }
    const method = (
      init?.method ?? (input instanceof Request ? input.method : "GET")
    ).toUpperCase();
    const url = urlOf(input);
    const port = url === undefined ? undefined : portOf(url);
    const span = tracer.start(method, {
      kind: "client",
      attributes: {
        "http.request.method": method,
        "server.address": url?.hostname,
        "server.port": port,
        "url.scheme": url?.protocol.replace(/:$/, ""),
      },
    });
    try {
      const response = await tracer.run(span, () => fetcher(input, init));
      span.setAttribute("http.response.status_code", response.status);
      if (response.status >= 400) {
        span.setAttribute("error.type", String(response.status));
        span.fail(`HTTP ${response.status}`);
      }
      return response;
    } catch (error) {
      const code = (error as { cause?: { code?: unknown } }).cause?.code;
      const type =
        typeof code === "string" && /^[A-Z0-9_]{1,40}$/.test(code)
          ? code
          : ((error as Error).name ?? "Error");
      span.setAttribute("error.type", type);
      span.fail(type);
      throw error;
    } finally {
      span.end();
    }
  };
}
