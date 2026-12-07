/**
 * Which addresses the cloud browser may open. Job links come from crawled
 * pages, so a link to an internal address (the database, the API, a cloud
 * metadata endpoint) must not be followed: only public http(s) hosts, plus
 * the hosts in WORKER_ALLOW_HOSTS (for tests).
 */
import dns from "node:dns/promises";
import net from "node:net";

export function privateIp(ip) {
  if (net.isIPv4(ip)) {
    const [a, b] = ip.split(".").map(Number);
    return (
      a === 0 ||
      a === 10 ||
      a === 127 ||
      (a === 100 && b >= 64 && b <= 127) ||
      (a === 169 && b === 254) ||
      (a === 172 && b >= 16 && b <= 31) ||
      (a === 192 && b === 168) ||
      (a === 198 && (b === 18 || b === 19)) ||
      a >= 224
    );
  }
  const v = ip.toLowerCase();
  if (v.startsWith("::ffff:")) return privateIp(v.slice(7));
  return v === "::" || v === "::1" || v.startsWith("fc") || v.startsWith("fd") || v.startsWith("fe80");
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
    }
    return cache.get(host);
  };
}
