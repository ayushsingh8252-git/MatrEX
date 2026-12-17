/**
 * Which addresses the cloud browser may open. Job links come from crawled
 * pages, so a link to an internal address (the database, the API, a cloud
 * metadata endpoint) must not be followed: only public http(s) hosts, plus
 * the hosts in WORKER_ALLOW_HOSTS (for tests).
 *
 * This is the early check, used before a page is opened and on each request
 * Playwright sees, so a refusal has a clear reason. It is not what keeps the
 * browser in: that is egress.mjs, the proxy every connection goes through,
 * which also connects to the address it checked (no DNS rebinding) and sees
 * redirects and WebSockets.
 */
import dns from "node:dns/promises";
import net from "node:net";
import { blockedIp } from "./egress.mjs";

/** True for any address the browser must not reach (see egress.mjs blockedIp). */
export function privateIp(ip) {
  return blockedIp(ip) !== null;
}

export function makeGuard(allowHosts = [], lookup = (h) => dns.lookup(h, { all: true })) {
  const allow = new Set(allowHosts.map((h) => h.toLowerCase()));
  const cache = new Map();
  return async function allowed(url) {
    let u;
    try {
      u = new URL(url);
    } catch {
      return false;
    }
    if (u.protocol === "data:" || u.protocol === "blob:" || u.protocol === "about:") return true;
    if (u.protocol !== "http:" && u.protocol !== "https:") return false;
    const host = u.hostname.replace(/^\[|\]$/g, "").toLowerCase();
    if (allow.has(host)) return true;
    if (net.isIP(host)) return !privateIp(host);
    if (!cache.has(host)) {
      cache.set(
        host,
        lookup(host)
          .then((addrs) => addrs.length > 0 && addrs.every((a) => !privateIp(a.address)))
          .catch(() => false),
      );
      // a name's answer can change: don't keep it for the whole run
      setTimeout(() => cache.delete(host), 60_000).unref?.();
    }
    return cache.get(host);
  };
}
