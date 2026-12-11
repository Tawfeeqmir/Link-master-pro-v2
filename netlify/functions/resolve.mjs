
import dns from "node:dns/promises";
import net from "node:net";

const MAX = 12;
const TIMEOUT = 9000;

const known = [
  {
    name: "TipsGuru",
    match: h => h === "tipsguru.in" || h.endsWith(".tipsguru.in")
  },
  {
    name: "TestUK",
    match: h => h === "testuk.org" || h.endsWith(".testuk.org")
  },
  {
    name: "AroLinks",
    match: h => h === "arolinks.com" || h.endsWith(".arolinks.com")
  }
];

function service(host) {
  const item = known.find(x => x.match(host.toLowerCase()));
  return item?.name || "Standard HTTP redirect";
}

function checkpoint(host) {
  host = host.toLowerCase();

  if (host === "tipsguru.in" || host.endsWith(".tipsguru.in"))
    return "TipsGuru detected. Complete provider-required steps directly on its website.";

  if (host === "testuk.org" || host.endsWith(".testuk.org"))
    return "TestUK detected. Access-key or verification may be required.";

  if (host === "arolinks.com" || host.endsWith(".arolinks.com"))
    return "AroLinks detected. Complete any required provider verification directly.";

  return null;
}

function priv4(ip) {
  const p = ip.split(".").map(Number);
  return p.length !== 4 ||
    p.some(n => !Number.isInteger(n) || n < 0 || n > 255) ||
    p[0] === 0 || p[0] === 10 || p[0] === 127 ||
    p[0] >= 224 ||
    (p[0] === 169 && p[1] === 254) ||
    (p[0] === 172 && p[1] >= 16 && p[1] <= 31) ||
    (p[0] === 192 && p[1] === 168) ||
    (p[0] === 100 && p[1] >= 64 && p[1] <= 127);
}

function priv6(ip) {
  const x = ip.toLowerCase();
  return x === "::" || x === "::1" ||
    x.startsWith("fc") || x.startsWith("fd") ||
    /^fe[89ab]/.test(x) ||
    x.startsWith("::ffff:127.") ||
    x.startsWith("::ffff:10.") ||
    x.startsWith("::ffff:192.168.");
}

async function check(host) {
  const h = host.replace(/^\[|\]$/g, "").toLowerCase();

  if (h === "localhost" || h.endsWith(".localhost") || h.endsWith(".local"))
    throw Error("Private/local hosts are not allowed.");

  if (net.isIP(h)) {
    if (net.isIPv4(h) ? priv4(h) : priv6(h))
      throw Error("Private IP addresses are not allowed.");
    return;
  }

  const addresses = await dns.lookup(h, { all: true, verbatim: true });

  if (!addresses.length || addresses.some(x =>
    net.isIPv4(x.address) ? priv4(x.address) : priv6(x.address)
  )) {
    throw Error("Host does not resolve exclusively to public IP addresses.");
  }
}

const out = (statusCode, data) => ({
  statusCode,
  headers: {
    "Content-Type": "application/json",
    "Cache-Control": "no-store"
  },
  body: JSON.stringify(data)
});

export async function handler(event) {
  if (event.httpMethod !== "POST")
    return out(405, { error: "Use POST." });

  try {
    const { url } = JSON.parse(event.body || "{}");
    let cur = new URL(url);

    if (!["http:", "https:"].includes(cur.protocol) ||
        cur.username || cur.password) {
      return out(400, { error: "Enter a public HTTP or HTTPS URL." });
    }

    const start = Date.now();
    let hops = 0;
    const seen = new Set();
    const detectedServices = new Set();

    for (;;) {
      if (seen.has(cur.href))
        throw Error("Redirect loop detected.");

      seen.add(cur.href);
      await check(cur.hostname);

      const currentService = service(cur.hostname);

      if (currentService !== "Standard HTTP redirect")
        detectedServices.add(currentService);

      const controller = new AbortController();
      const timer = setTimeout(() => controller.abort(), TIMEOUT);

      let response;

      try {
        response = await fetch(cur, {
          method: "GET",
          redirect: "manual",
          signal: controller.signal,
          headers: {
            "User-Agent": "LinkMasterPro/2.1",
            "Range": "bytes=0-0"
          }
        });
      } finally {
        clearTimeout(timer);
      }

      if ([301, 302, 303, 307, 308].includes(response.status)) {
        const location = response.headers.get("location");

        if (!location)
          throw Error("Redirect destination missing.");

        if (hops >= MAX)
          throw Error("Redirect limit reached.");

        cur = new URL(location, cur);

        if (!["http:", "https:"].includes(cur.protocol) ||
            cur.username || cur.password) {
          throw Error("Redirect destination is not allowed.");
        }

        hops++;
        continue;
      }

      if (response.status >= 400)
        throw Error(`Destination responded with HTTP ${response.status}.`);

      return out(200, {
        finalUrl: cur.href,
        hops,
        elapsedMs: Date.now() - start,
        service: service(cur.hostname),
        detectedServices: [...detectedServices],
        checkpoint: checkpoint(cur.hostname)
      });
    }
  } catch (error) {
    return out(400, {
      error: error.name === "AbortError"
        ? "Destination timed out."
        : error.message || "Invalid URL."
    });
  }
}
