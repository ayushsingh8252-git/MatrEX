/**
 * The cloud browser's only way out to the network (audit MX-01, MX-30).
 *
 * Chromium is started with this process as its proxy, with loopback not
 * bypassed, so every connection it makes (pages, redirects, frames,
 * scripts, images, WebSockets) arrives here as CONNECT host:port or as an
 * absolute-form http:// request. For each one the proxy:
 *
 *  1. refuses ports other than the web's (80, 443, 8080, 8443);
 *  2. resolves the host itself and refuses it unless *every* address is a
 *     public one (blockedIp: private, loopback, link-local, metadata,
 *     reserved, documentation, multicast, and IPv6 forms that embed one of
 *     those: IPv4-mapped, IPv4-compatible, NAT64, 6to4; Teredo and other
 *     tunnels are refused outright);
 *  3. connects to the exact address it checked. Chromium never resolves the
 *     name for the connection, so a second, different DNS answer (rebinding)
 *     can't send the browser anywhere else.
 *
 * Hosts in WORKER_ALLOW_HOSTS (tests only) skip step 2 and any port is
 * allowed for them.
 */
import dns from "node:dns/promises";
import http from "node:http";
import net from "node:net";

/* --------------------------------------------------------- addresses */

/** 16 bytes of an IPv6 address, or 4 of an IPv4 one; null if neither. */
export function ipBytes(ip) {
  let s = String(ip).trim().replace(/^\[|\]$/g, "");
  const zone = s.indexOf("%");
  if (zone >= 0) s = s.slice(0, zone);
  if (net.isIPv4(s)) return Uint8Array.from(s.split(".").map(Number));
  if (!net.isIPv6(s)) return null;
  // "::ffff:127.0.0.1" → "::ffff:7f00:1"
  const lastColon = s.lastIndexOf(":");
  if (s.slice(lastColon + 1).includes(".")) {
    const [a, b, c, d] = s.slice(lastColon + 1).split(".").map(Number);
    s = `${s.slice(0, lastColon + 1)}${((a << 8) | b).toString(16)}:${((c << 8) | d).toString(16)}`;
  }
  const part = (x) => (x ? x.split(":").map((p) => parseInt(p, 16)) : []);
  let words;
  if (s.includes("::")) {
    const [head, rest] = s.split("::");
    const h = part(head);
    const r = part(rest);
    words = [...h, ...Array(Math.max(0, 8 - h.length - r.length)).fill(0), ...r];
  } else words = part(s);
  if (words.length !== 8 || words.some((w) => !(w >= 0 && w <= 0xffff))) return null;
  const out = new Uint8Array(16);
  words.forEach((w, i) => ((out[2 * i] = w >> 8), (out[2 * i + 1] = w & 0xff)));
  return out;
}

const cidr = (text) => {
  const [ip, bits] = text.split("/");
  return { bytes: ipBytes(ip), bits: Number(bits), text };
};
const inRange = (b, { bytes, bits }) => {
  if (b.length !== bytes.length) return false;
  for (let i = 0; i < bits; i++) {
    const m = 0x80 >> i % 8;
    if ((b[i >> 3] & m) !== (bytes[i >> 3] & m)) return false;
  }
  return true;
};

/** IPv4 that is not on the public internet (IANA special-purpose registry and more). */
const V4_BLOCKED = [
  "0.0.0.0/8", "10.0.0.0/8", "100.64.0.0/10", "127.0.0.0/8", "169.254.0.0/16", "172.16.0.0/12",
  "192.0.0.0/24", "192.0.2.0/24", "192.31.196.0/24", "192.52.193.0/24", "192.88.99.0/24", "192.168.0.0/16",
  "192.175.48.0/24", "198.18.0.0/15", "198.51.100.0/24", "203.0.113.0/24", "224.0.0.0/4", "240.0.0.0/4",
].map(cidr);

/** IPv6 ranges that carry an IPv4 address: the IPv4 one decides. [range, byte offset of the IPv4]. */
const V6_EMBEDS = [
  [cidr("::ffff:0:0/96"), 12], // IPv4-mapped
  [cidr("::ffff:0:0:0/96"), 12], // IPv4-translated (RFC 2765)
  [cidr("64:ff9b::/96"), 12], // NAT64 well-known prefix
  [cidr("2002::/16"), 2], // 6to4
];
/** IPv6 refused outright. Anything outside 2000::/3 is refused as well. */
const V6_BLOCKED = [
  "::/96", // unspecified, loopback and the deprecated IPv4-compatible block
  "64:ff9b:1::/48", // local-use NAT64
  "100::/64", // discard
  "2001::/23", // IETF protocol assignments, Teredo (2001::/32), ORCHID, benchmarking
  "2001:db8::/32", // documentation
  "3fff::/20", // documentation
  "5f00::/16", // SRv6
  "fc00::/7", "fe80::/10", "fec0::/10", "ff00::/8",
].map(cidr);
const V6_GLOBAL = cidr("2000::/3");

/** Why the browser may not connect to this address; null for a public one. */
export function blockedIp(ip) {
  const b = ipBytes(ip);
  if (!b) return "not an IP address";
  if (b.length === 4) {
    const hit = V4_BLOCKED.find((r) => inRange(b, r));
    return hit ? `private or reserved IPv4 (${hit.text})` : null;
  }
  for (const [range, at] of V6_EMBEDS) {
    if (inRange(b, range)) {
      const v4 = [...b.slice(at, at + 4)].join(".");
      const why = blockedIp(v4);
      return why ? `${range.text} carrying ${v4}: ${why}` : null;
    }
  }
  const hit = V6_BLOCKED.find((r) => inRange(b, r));
  if (hit) return `reserved IPv6 (${hit.text})`;
  if (!inRange(b, V6_GLOBAL)) return "IPv6 outside global unicast";
  return null;
}

/** Names that are internal whatever DNS says. */
const INTERNAL_NAME = /(^|\.)(localhost|local|internal|intranet|lan|home|corp|localdomain|home\.arpa)$|^metadata(\.google\.internal)?$|^instance-data$/;

/* ------------------------------------------------------------ policy */

export const WEB_PORTS = new Set([80, 443, 8080, 8443]);

/**
 * Decides where a connection to host:port may go: { ip } of the vetted
 * address to connect to, or { refused } with the reason.
 */
export function makeVetter({ allowHosts = [], lookup = (h) => dns.lookup(h, { all: true, verbatim: true }) } = {}) {
  const allow = new Set(allowHosts.map((h) => h.toLowerCase()));
  return async function vet(rawHost, port) {
    const host = String(rawHost).replace(/^\[|\]$/g, "").toLowerCase().replace(/\.$/, "");
    if (!host) return { refused: "no host" };
    if (!(Number.isInteger(port) && port > 0 && port < 65536)) return { refused: "bad port" };
    if (allow.has(host)) {
      if (net.isIP(host)) return { ip: host };
      const addrs = await lookup(host).catch(() => []);
      return addrs.length ? { ip: addrs[0].address } : { refused: `${host} does not resolve` };
    }
    if (!WEB_PORTS.has(port)) return { refused: `port ${port} is not a web port` };
    if (net.isIP(host)) {
      const why = blockedIp(host);
      return why ? { refused: why } : { ip: host };
    }
    if (INTERNAL_NAME.test(host)) return { refused: `${host} is an internal name` };
    let addrs;
    try {
      addrs = await lookup(host);
    } catch {
      return { refused: `${host} does not resolve` };
    }
    if (!addrs?.length) return { refused: `${host} does not resolve` };
    for (const a of addrs) {
      const why = blockedIp(a.address);
      if (why) return { refused: `${host} resolves to ${a.address}: ${why}` };
    }
    // the exact address checked is the one connected to
    const v4 = addrs.find((a) => net.isIPv4(a.address));
    return { ip: (v4 ?? addrs[0]).address };
  };
}

/* ------------------------------------------------------------- proxy */

const HOP = new Set(["proxy-connection", "proxy-authorization", "connection", "keep-alive", "te", "trailer", "transfer-encoding", "upgrade"]);

/**
 * Starts the proxy on 127.0.0.1 (a free port). Returns its address, the
 * Chromium arguments that force every connection through it, a log of
 * refusals and close().
 */
export async function startEgress({ allowHosts = [], lookup, onRefuse } = {}) {
  const vet = makeVetter({ allowHosts, lookup });
  const refused = [];
  const refuse = (host, port, why) => {
    const entry = { host, port, why, at: new Date().toISOString() };
    refused.push(entry);
    if (refused.length > 200) refused.shift();
    onRefuse?.(entry);
  };

  const server = http.createServer(async (req, res) => {
    // absolute-form: GET http://host:port/path (plain http through a proxy)
    let u;
    try {
      u = new URL(req.url);
    } catch {
      res.writeHead(400).end();
      return;
    }
    if (u.protocol !== "http:") {
      res.writeHead(403).end();
      return;
    }
    const port = Number(u.port || 80);
    const v = await vet(u.hostname, port);
    if (v.refused) {
      refuse(u.hostname, port, v.refused);
      res.writeHead(403, { "content-type": "text/plain" }).end("Blocked by MATRIX: this address is not public.");
      return;
    }
    const headers = Object.fromEntries(Object.entries(req.headers).filter(([k]) => !HOP.has(k.toLowerCase())));
    headers.host = u.host;
    const up = http.request({ host: v.ip, port, method: req.method, path: u.pathname + u.search, headers, setHost: false }, (r) => {
      res.writeHead(r.statusCode ?? 502, Object.fromEntries(Object.entries(r.headers).filter(([k]) => !HOP.has(k.toLowerCase()))));
      r.pipe(res);
    });
    up.setTimeout(60_000, () => up.destroy());
    up.on("error", () => {
      if (!res.headersSent) res.writeHead(502);
      res.end();
    });
    req.pipe(up);
  });

  // https and WebSockets: CONNECT host:port
  server.on("connect", async (req, client, head) => {
    client.on("error", () => {});
    const m = /^\[?([^\]]+?)\]?:(\d+)$/.exec(req.url ?? "");
    if (!m) {
      client.end("HTTP/1.1 400 Bad Request\r\n\r\n");
      return;
    }
    const port = Number(m[2]);
    const v = await vet(m[1], port);
    if (v.refused) {
      refuse(m[1], port, v.refused);
      client.end("HTTP/1.1 403 Forbidden\r\n\r\n");
      return;
    }
    const up = net.connect({ host: v.ip, port });
    up.setTimeout(120_000, () => up.destroy());
    up.on("connect", () => {
      client.write("HTTP/1.1 200 Connection Established\r\n\r\n");
      if (head?.length) up.write(head);
      up.pipe(client);
      client.pipe(up);
    });
    up.on("error", () => client.end("HTTP/1.1 502 Bad Gateway\r\n\r\n"));
    client.on("close", () => up.destroy());
  });
  // Upgrades outside CONNECT are not used by Chromium through a proxy: refused.
  server.on("upgrade", (_req, socket) => socket.end("HTTP/1.1 403 Forbidden\r\n\r\n"));
  server.on("clientError", (_e, socket) => socket.destroy());
  // open tunnels and keep-alive connections end with the proxy
  const sockets = new Set();
  server.on("connection", (s) => {
    sockets.add(s);
    s.on("close", () => sockets.delete(s));
  });

  await new Promise((resolve) => server.listen(0, "127.0.0.1", resolve));
  const { port } = server.address();
  const proxy = `http://127.0.0.1:${port}`;
  return {
    proxy,
    port,
    refused,
    /** Chromium arguments: everything through the proxy, loopback included, no UDP around it. */
    chromiumArgs: [
      `--proxy-server=${proxy}`,
      "--proxy-bypass-list=<-loopback>",
      "--disable-quic",
      "--force-webrtc-ip-handling-policy=disable_non_proxied_udp",
      "--webrtc-ip-handling-policy=disable_non_proxied_udp",
    ],
    close: () =>
      new Promise((r) => {
        server.close(() => r());
        for (const s of sockets) s.destroy();
      }),
  };
}
