"use client";

import { useMemo, useState, useSyncExternalStore } from "react";
import {
  API_ENDPOINTS,
  API_INFO,
  API_TAGS,
  type EndpointSpec,
  type HttpMethod,
} from "@/src/lib/docs/api-spec";

interface LiveResponse {
  status: number;
  statusText: string;
  durationMs: number;
  body: string;
}

const METHOD_STYLES: Record<
  HttpMethod,
  {
    badge: string;
    card: string;
    header: string;
    button: string;
  }
> = {
  GET: {
    badge: "bg-sky-600 text-white",
    card: "border-sky-200 bg-sky-50/35",
    header: "hover:bg-sky-50",
    button: "bg-sky-600 hover:bg-sky-700 text-white",
  },
  POST: {
    badge: "bg-emerald-600 text-white",
    card: "border-emerald-200 bg-emerald-50/35",
    header: "hover:bg-emerald-50",
    button: "bg-emerald-600 hover:bg-emerald-700 text-white",
  },
  DELETE: {
    badge: "bg-rose-600 text-white",
    card: "border-rose-200 bg-rose-50/35",
    header: "hover:bg-rose-50",
    button: "bg-rose-600 hover:bg-rose-700 text-white",
  },
};

function subscribeNoop() {
  return () => {};
}

function useOriginBaseUrl(): string {
  return useSyncExternalStore(
    subscribeNoop,
    () => window.location.origin,
    () => API_INFO.defaultBaseUrl
  );
}

function shellSingleQuote(value: string): string {
  return `'${value.replace(/'/g, `'\\''`)}'`;
}

function buildRequestUrl(
  baseUrl: string,
  endpoint: EndpointSpec,
  queryValues: Record<string, string>
): string {
  const cleanBase = baseUrl.replace(/\/+$/, "");
  const params = new URLSearchParams();

  for (const param of endpoint.queryParams ?? []) {
    const val = (queryValues[param.name] ?? "").trim();
    if (val) {
      params.set(param.name, val);
    }
  }

  const queryString = params.toString();
  return `${cleanBase}${endpoint.path}${queryString ? `?${queryString}` : ""}`;
}

function buildCurlCommand(
  endpoint: EndpointSpec,
  requestUrl: string,
  bearerToken: string,
  rawBody: string
): string {
  const lines: string[] = [
    `curl -X ${endpoint.method} ${shellSingleQuote(requestUrl)}`,
  ];

  if (endpoint.auth === "bearer") {
    const tokenValue = bearerToken.trim() || "YOUR_SESSION_TOKEN";
    lines.push(
      `  -H ${shellSingleQuote(`Authorization: Bearer ${tokenValue}`)}`
    );
  } else if (endpoint.auth === "cookie") {
    lines.push(`  -H 'Cookie: nexnify_google_oauth_state=YOUR_OAUTH_STATE'`);
  }

  if (endpoint.bodyFields?.length) {
    lines.push(`  -H 'Content-Type: application/json'`);
    let bodyPayload = rawBody.trim() || "{}";
    try {
      bodyPayload = JSON.stringify(JSON.parse(bodyPayload), null, 2);
    } catch {
      // Keep raw input while editing
    }
    lines.push(`  -d ${shellSingleQuote(bodyPayload)}`);
  }

  return lines.join(" \\\n");
}

function getStatusClass(status: number): string {
  if (status >= 200 && status < 300) {
    return "bg-emerald-50 text-emerald-700 border-emerald-200";
  }
  if (status >= 300 && status < 400) {
    return "bg-sky-50 text-sky-700 border-sky-200";
  }
  if (status >= 400 && status < 500) {
    return "bg-amber-50 text-amber-700 border-amber-200";
  }
  return "bg-rose-50 text-rose-700 border-rose-200";
}

function getInitialQueryValues(endpoint: EndpointSpec): Record<string, string> {
  const initial: Record<string, string> = {};
  for (const param of endpoint.queryParams ?? []) {
    initial[param.name] = param.example ?? "";
  }
  return initial;
}

function getInitialBody(endpoint: EndpointSpec): string {
  if (!endpoint.exampleBody) return "";
  return JSON.stringify(endpoint.exampleBody, null, 2);
}

interface EndpointCardProps {
  endpoint: EndpointSpec;
  baseUrl: string;
  bearerToken: string;
}

function EndpointCard({ endpoint, baseUrl, bearerToken }: EndpointCardProps) {
  const styles = METHOD_STYLES[endpoint.method];
  const [isExpanded, setIsExpanded] = useState(false);
  const [queryValues, setQueryValues] = useState<Record<string, string>>(() =>
    getInitialQueryValues(endpoint)
  );
  const [rawBody, setRawBody] = useState<string>(() => getInitialBody(endpoint));
  const [isLoading, setIsLoading] = useState(false);
  const [requestError, setRequestError] = useState<string | null>(null);
  const [liveResponse, setLiveResponse] = useState<LiveResponse | null>(null);
  const [copiedCurl, setCopiedCurl] = useState(false);

  const hasBody = Boolean(endpoint.bodyFields?.length);

  const jsonValidationError = useMemo(() => {
    if (!hasBody) return null;
    try {
      JSON.parse(rawBody);
      return null;
    } catch (error) {
      return error instanceof Error ? error.message : "Invalid JSON";
    }
  }, [hasBody, rawBody]);

  const requestUrl = useMemo(
    () => buildRequestUrl(baseUrl, endpoint, queryValues),
    [baseUrl, endpoint, queryValues]
  );

  const curlCommand = useMemo(
    () => buildCurlCommand(endpoint, requestUrl, bearerToken, rawBody),
    [endpoint, requestUrl, bearerToken, rawBody]
  );

  async function handleCopyCurl() {
    try {
      await navigator.clipboard.writeText(curlCommand);
      setCopiedCurl(true);
      setTimeout(() => setCopiedCurl(false), 1500);
    } catch {
      setCopiedCurl(false);
    }
  }

  async function handleExecute() {
    if (hasBody && jsonValidationError) {
      setRequestError("Invalid JSON body.");
      return;
    }

    setIsLoading(true);
    setRequestError(null);

    const headers: Record<string, string> = {};
    if (endpoint.auth === "bearer" && bearerToken.trim()) {
      headers.Authorization = `Bearer ${bearerToken.trim()}`;
    }
    if (hasBody) {
      headers["Content-Type"] = "application/json";
    }

    const start = performance.now();

    try {
      const response = await fetch(requestUrl, {
        method: endpoint.method,
        headers,
        body: hasBody ? rawBody : undefined,
        cache: "no-store",
      });

      const durationMs = Math.round(performance.now() - start);
      const contentType = response.headers.get("content-type") ?? "";
      const rawText = await response.text();

      let formattedBody = rawText;
      if (contentType.includes("application/json") && rawText) {
        try {
          formattedBody = JSON.stringify(JSON.parse(rawText), null, 2);
        } catch {
          formattedBody = rawText;
        }
      }

      setLiveResponse({
        status: response.status,
        statusText: response.statusText,
        durationMs,
        body: formattedBody || "(empty response body)",
      });
    } catch (error) {
      setLiveResponse(null);
      setRequestError(
        error instanceof Error ? error.message : "Network request failed."
      );
    } finally {
      setIsLoading(false);
    }
  }

  return (
    <div className={`overflow-hidden rounded-lg border ${styles.card}`}>
      <button
        type="button"
        onClick={() => setIsExpanded((prev) => !prev)}
        className={`flex w-full cursor-pointer items-center justify-between gap-3 px-4 py-3 text-left transition-colors ${styles.header}`}
        aria-expanded={isExpanded}
      >
        <div className="flex min-w-0 flex-1 items-center gap-3">
          <span
            className={`inline-flex w-14 shrink-0 items-center justify-center rounded px-2 py-1 font-mono text-xs font-bold ${styles.badge}`}
          >
            {endpoint.method}
          </span>
          <span className="truncate font-mono text-sm font-semibold text-zinc-900">
            {endpoint.path}
          </span>
          <span className="hidden truncate text-xs text-zinc-600 sm:inline">
            {endpoint.summary}
          </span>
        </div>

        <div className="flex shrink-0 items-center gap-2">
          {endpoint.auth === "bearer" && (
            <span className="rounded border border-amber-200 bg-amber-50 px-2 py-0.5 text-[11px] font-medium text-amber-800">
              Bearer
            </span>
          )}
          {endpoint.auth === "cookie" && (
            <span className="rounded border border-violet-200 bg-violet-50 px-2 py-0.5 text-[11px] font-medium text-violet-800">
              Cookie
            </span>
          )}
          <span
            className={`text-xs text-zinc-500 transition-transform ${
              isExpanded ? "rotate-180" : ""
            }`}
          >
            ▾
          </span>
        </div>
      </button>

      {isExpanded && (
        <div className="space-y-5 border-t border-zinc-200 bg-white px-4 py-4">
          <div className="space-y-1.5">
            <p className="text-sm text-zinc-700">{endpoint.description}</p>
            {endpoint.authNote && (
              <p className="inline-block rounded border border-zinc-200 bg-zinc-50 px-2 py-0.5 font-mono text-xs text-zinc-700">
                {endpoint.authNote}
              </p>
            )}
          </div>

          {endpoint.queryParams && endpoint.queryParams.length > 0 && (
            <section className="space-y-2">
              <h4 className="text-xs font-bold tracking-wide text-zinc-500 uppercase">
                Query Parameters
              </h4>
              <div className="space-y-2">
                {endpoint.queryParams.map((param) => (
                  <div
                    key={param.name}
                    className="flex flex-col gap-1.5 rounded-md border border-zinc-200 bg-zinc-50 p-3 sm:flex-row sm:items-center sm:justify-between"
                  >
                    <div>
                      <div className="font-mono text-xs font-semibold text-zinc-900">
                        {param.name}
                        {param.required && (
                          <span className="ml-1 text-rose-600">*</span>
                        )}
                        <span className="ml-2 font-normal text-zinc-500">
                          {param.type}
                        </span>
                      </div>
                      <p className="text-xs text-zinc-600">
                        {param.description}
                      </p>
                    </div>
                    <input
                      type="text"
                      value={queryValues[param.name] ?? ""}
                      onChange={(event) =>
                        setQueryValues((prev) => ({
                          ...prev,
                          [param.name]: event.target.value,
                        }))
                      }
                      placeholder={param.example ?? param.name}
                      className="w-full rounded border border-zinc-300 bg-white px-2.5 py-1.5 font-mono text-xs text-zinc-900 outline-none focus:border-sky-500 sm:w-72"
                    />
                  </div>
                ))}
              </div>
            </section>
          )}

          {endpoint.bodyFields && endpoint.bodyFields.length > 0 && (
            <section className="space-y-2.5">
              <h4 className="text-xs font-bold tracking-wide text-zinc-500 uppercase">
                Request Body
              </h4>
              <div className="overflow-x-auto rounded-md border border-zinc-200">
                <table className="w-full min-w-[480px] border-collapse text-left text-xs">
                  <thead className="bg-zinc-50 text-zinc-600">
                    <tr>
                      <th className="px-3 py-2 font-semibold">Field</th>
                      <th className="px-3 py-2 font-semibold">Type</th>
                      <th className="px-3 py-2 font-semibold">Description</th>
                    </tr>
                  </thead>
                  <tbody className="divide-y divide-zinc-200 bg-white">
                    {endpoint.bodyFields.map((field) => (
                      <tr key={field.name}>
                        <td className="px-3 py-2 align-top font-mono font-semibold text-zinc-900">
                          {field.name}
                          {field.required && (
                            <span className="ml-1 text-rose-600">*</span>
                          )}
                        </td>
                        <td className="px-3 py-2 align-top font-mono text-[11px] text-zinc-600">
                          {field.type}
                          {field.constraints ? ` (${field.constraints})` : ""}
                          {field.defaultValue
                            ? ` • default: ${field.defaultValue}`
                            : ""}
                        </td>
                        <td className="px-3 py-2 align-top text-zinc-600">
                          {field.description}
                          {field.enumValues && (
                            <div className="mt-1 flex flex-wrap gap-1">
                              {field.enumValues.map((value) => (
                                <span
                                  key={value}
                                  className="rounded border border-zinc-200 bg-zinc-50 px-1.5 py-0.5 font-mono text-[10px] text-zinc-700"
                                >
                                  {value}
                                </span>
                              ))}
                            </div>
                          )}
                        </td>
                      </tr>
                    ))}
                  </tbody>
                </table>
              </div>

              <div>
                <textarea
                  value={rawBody}
                  onChange={(event) => setRawBody(event.target.value)}
                  rows={Math.min(12, Math.max(4, rawBody.split("\n").length + 1))}
                  spellCheck={false}
                  aria-label={`${endpoint.path} JSON request body`}
                  className={`w-full rounded-md border bg-zinc-50 p-3 font-mono text-xs leading-relaxed text-zinc-900 outline-none ${
                    jsonValidationError
                      ? "border-rose-500"
                      : "border-zinc-300 focus:border-sky-500"
                  }`}
                />
                {jsonValidationError && (
                  <p className="mt-1 font-mono text-xs text-rose-600">
                    JSON Error: {jsonValidationError}
                  </p>
                )}
              </div>
            </section>
          )}

          <section className="space-y-2">
            <div className="flex items-center justify-between">
              <h4 className="text-xs font-bold tracking-wide text-zinc-500 uppercase">
                cURL
              </h4>
              <button
                type="button"
                onClick={handleCopyCurl}
                className="cursor-pointer rounded border border-zinc-300 bg-white px-2.5 py-1 text-[11px] font-medium text-zinc-700 hover:bg-zinc-50"
              >
                {copiedCurl ? "Copied!" : "Copy"}
              </button>
            </div>
            <pre className="overflow-x-auto rounded-md border border-zinc-200 bg-zinc-50 p-3 font-mono text-xs leading-relaxed text-zinc-900">
              {curlCommand}
            </pre>
          </section>

          <section className="flex flex-wrap items-center gap-3">
            {endpoint.openInBrowser ? (
              <a
                href={requestUrl}
                target="_blank"
                rel="noopener noreferrer"
                className={`inline-flex items-center rounded-md px-4 py-2 text-xs font-semibold ${styles.button}`}
              >
                Open OAuth Flow ↗
              </a>
            ) : endpoint.isRedirect ? (
              <p className="rounded border border-zinc-200 bg-zinc-50 px-3 py-1.5 text-xs text-zinc-600">
                Google OAuth callback redirect endpoint.
              </p>
            ) : (
              <button
                type="button"
                onClick={handleExecute}
                disabled={isLoading || Boolean(jsonValidationError)}
                className={`inline-flex cursor-pointer items-center rounded-md px-4 py-2 text-xs font-semibold disabled:cursor-not-allowed disabled:opacity-50 ${styles.button}`}
              >
                {isLoading ? "Sending..." : "Execute"}
              </button>
            )}
          </section>

          {requestError && (
            <div className="rounded-md border border-rose-200 bg-rose-50 px-3 py-2 text-xs text-rose-700">
              {requestError}
            </div>
          )}

          {liveResponse && (
            <section className="space-y-2">
              <div className="flex items-center gap-2">
                <h4 className="text-xs font-bold tracking-wide text-zinc-500 uppercase">
                  Response
                </h4>
                <span
                  className={`rounded border px-2 py-0.5 font-mono text-[11px] font-bold ${getStatusClass(
                    liveResponse.status
                  )}`}
                >
                  {liveResponse.status} {liveResponse.statusText}
                </span>
                <span className="font-mono text-[11px] text-zinc-500">
                  {liveResponse.durationMs} ms
                </span>
              </div>
              <pre className="max-h-96 overflow-auto rounded-md border border-zinc-200 bg-zinc-50 p-3 font-mono text-xs leading-relaxed text-zinc-900">
                {liveResponse.body}
              </pre>
            </section>
          )}

          <section className="space-y-2 border-t border-zinc-200 pt-4">
            <h4 className="text-xs font-bold tracking-wide text-zinc-500 uppercase">
              Responses
            </h4>
            <div className="space-y-1.5">
              {endpoint.responses.map((res) => (
                <details
                  key={res.status}
                  className="rounded-md border border-zinc-200 bg-white"
                >
                  <summary className="flex cursor-pointer list-none items-center gap-3 px-3 py-2 text-xs hover:bg-zinc-50">
                    <span
                      className={`rounded border px-2 py-0.5 font-mono font-bold ${getStatusClass(
                        res.status
                      )}`}
                    >
                      {res.status}
                    </span>
                    <span className="text-zinc-700">{res.description}</span>
                  </summary>
                  <pre className="overflow-x-auto border-t border-zinc-200 bg-zinc-50 p-3 font-mono text-xs text-zinc-800">
                    {JSON.stringify(res.example, null, 2)}
                  </pre>
                </details>
              ))}
            </div>
          </section>
        </div>
      )}
    </div>
  );
}

export function ApiDocsExplorer() {
  const baseUrl = useOriginBaseUrl();
  const [bearerToken, setBearerToken] = useState("");

  return (
    <div className="min-h-screen bg-white font-sans text-zinc-900">
      <header className="border-b border-zinc-200 bg-white">
        <div className="mx-auto flex max-w-5xl flex-wrap items-center justify-between gap-4 px-4 py-5 sm:px-6">
          <div>
            <div className="flex items-center gap-2">
              <h1 className="text-xl font-bold tracking-tight text-zinc-900">
                {API_INFO.title}
              </h1>
              <span className="rounded bg-zinc-100 px-2 py-0.5 font-mono text-xs text-zinc-700">
                v{API_INFO.version}
              </span>
              <span className="rounded border border-amber-200 bg-amber-50 px-2 py-0.5 font-mono text-[11px] font-semibold text-amber-800">
                DEV ONLY
              </span>
            </div>
            <p className="mt-1 font-mono text-xs text-zinc-500">{baseUrl}</p>
          </div>

          <div className="flex w-full items-center gap-2 sm:w-auto">
            <input
              type="text"
              value={bearerToken}
              onChange={(event) => setBearerToken(event.target.value)}
              placeholder="Bearer token (optional)"
              aria-label="Bearer token"
              className="w-full rounded-md border border-zinc-300 bg-white px-3 py-1.5 font-mono text-xs text-zinc-900 outline-none focus:border-emerald-500 sm:w-72"
            />
            {bearerToken && (
              <button
                type="button"
                onClick={() => setBearerToken("")}
                className="cursor-pointer rounded-md border border-zinc-300 bg-white px-2.5 py-1.5 text-xs text-zinc-600 hover:bg-zinc-50"
              >
                Clear
              </button>
            )}
          </div>
        </div>
      </header>

      <main className="mx-auto max-w-5xl space-y-8 px-4 py-6 sm:px-6">
        {API_TAGS.map((tagMeta) => {
          const endpoints = API_ENDPOINTS.filter(
            (endpoint) => endpoint.tag === tagMeta.name
          );

          return (
            <section key={tagMeta.name} className="space-y-3">
              <div className="border-b border-zinc-200 pb-2">
                <h2 className="text-lg font-bold text-zinc-900">
                  {tagMeta.name}
                </h2>
              </div>

              <div className="space-y-2.5">
                {endpoints.map((endpoint) => (
                  <EndpointCard
                    key={endpoint.id}
                    endpoint={endpoint}
                    baseUrl={baseUrl}
                    bearerToken={bearerToken}
                  />
                ))}
              </div>
            </section>
          );
        })}
      </main>
    </div>
  );
}
