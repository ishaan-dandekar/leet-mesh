export const CORS_HEADERS = {
  "Access-Control-Allow-Origin": "*",
  "Access-Control-Allow-Methods": "POST, OPTIONS",
  "Access-Control-Allow-Headers": "Content-Type",
};

export function json(body, status = 200, extraHeaders = {}) {
  return new Response(JSON.stringify(body), {
    status,
    headers: {
      "content-type": "application/json; charset=utf-8",
      "Cache-Control": "no-store",
      ...CORS_HEADERS,
      ...extraHeaders,
    },
  });
}

export function errorResponse(error, status) {
  return json({ ok: false, error }, status);
}

export function unixNow() {
  return Math.floor(Date.now() / 1000);
}

export function isDiscordId(value) {
  return typeof value === "string" && /^[1-9][0-9]{16,19}$/.test(value) &&
    BigInt(value) <= 18446744073709551615n;
}

export async function readBody(request, maxBytes) {
  if (Number(request.headers.get("Content-Length")) > maxBytes) {
    return { error: "Request body is too large.", status: 413 };
  }

  if (!request.body) {
    return { body: "" };
  }

  const decoder = new TextDecoder("utf-8", { fatal: true });
  const reader = request.body.getReader();
  let size = 0;
  let body = "";

  try {
    while (true) {
      const { done, value } = await reader.read();
      if (done) return { body: body + decoder.decode() };

      size += value.byteLength;
      if (size > maxBytes) {
        await reader.cancel().catch(() => {});
        return { error: "Request body is too large.", status: 413 };
      }

      body += decoder.decode(value, { stream: true });
    }
  } catch {
    return { error: "Invalid request body.", status: 400 };
  } finally {
    reader.releaseLock();
  }
}

export async function readJson(request, maxBytes = 4096) {
  const received = await readBody(request, maxBytes);
  if (received.error) return received;

  try {
    const body = JSON.parse(received.body);
    if (body && typeof body === "object" && !Array.isArray(body)) {
      return { body };
    }
  } catch {
    // Reject malformed JSON along with valid JSON that is not an object.
  }

  return { error: "Expected a JSON object.", status: 400 };
}
