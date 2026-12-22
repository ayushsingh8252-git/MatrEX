//! A polite HTTP client for crawling: obeys robots.txt, waits between
//! requests to the same host, caps response size and times out.

use std::{
    collections::HashMap,
    net::{IpAddr, SocketAddr, ToSocketAddrs},
    sync::Arc,
    time::{Duration, Instant},
};

use anyhow::{anyhow, bail, Context};
use serde::de::DeserializeOwned;
use tokio::sync::Mutex;
use url::Url;

const MAX_BYTES: usize = 6 * 1024 * 1024;

pub struct Fetcher {
    client: reqwest::Client,
    /// Host names allowed despite a private address; for tests only
    /// (INTAKE_ALLOW_HOSTS). Empty in real use.
    allow: Arc<[String]>,
    /// Product token matched against robots.txt `User-agent` lines.
    agent_token: String,
    delay: Duration,
    /// Per-origin robots rules. `None` = robots.txt could not be read, so the
    /// host is skipped for this run.
    robots: Mutex<HashMap<String, Option<Robots>>>,
    last_hit: Mutex<HashMap<String, Instant>>,
}

/// The pause before robots.txt is asked for a second time.
const ROBOTS_RETRY_AFTER: Duration = Duration::from_secs(2);

impl Fetcher {
    pub fn new(user_agent: &str, delay: Duration) -> anyhow::Result<Self> {
        Self::allowing(user_agent, delay, &[])
    }

    /// The same, also letting through the given host names (tests only).
    pub fn allowing(user_agent: &str, delay: Duration, allow: &[String]) -> anyhow::Result<Self> {
        let allow: Arc<[String]> = allow.iter().map(|h| h.trim().to_ascii_lowercase()).filter(|h| !h.is_empty()).collect();
        let redirect_allow = allow.clone();
        let client = reqwest::Client::builder()
            .user_agent(user_agent)
            .timeout(Duration::from_secs(30))
            .connect_timeout(Duration::from_secs(10))
            // Only the public internet: crawled pages (and their redirects)
            // can't send the server to its own network or the cloud metadata
            // address (169.254.169.254).
            .dns_resolver(Arc::new(PublicOnly { allow: allow.clone() }))
            .redirect(reqwest::redirect::Policy::custom(move |attempt| {
                if attempt.previous().len() >= 5 {
                    attempt.error("too many redirects")
                } else if !matches!(attempt.url().scheme(), "http" | "https") {
                    attempt.error("redirect to a non-web address refused")
                } else if !host_allowed(attempt.url(), &redirect_allow) {
                    attempt.error("redirect to a private address refused")
                } else {
                    attempt.follow()
                }
            }))
            .build()?;
        let agent_token = user_agent
            .split(|c: char| c == '/' || c.is_whitespace() || c == ';' || c == '(')
            .rev()
            .find(|t| t.to_ascii_lowercase().contains("bot"))
            .unwrap_or("*")
            .to_ascii_lowercase();
        Ok(Self {
            client,
            allow,
            agent_token,
            delay,
            robots: Mutex::new(HashMap::new()),
            last_hit: Mutex::new(HashMap::new()),
        })
    }

    pub async fn get_text(&self, url: &str) -> anyhow::Result<String> {
        let res = self
            .send(reqwest::Method::GET, url, None, "text/html,*/*;q=0.8")
            .await?;
        let bytes = read_capped(res).await?;
        Ok(String::from_utf8_lossy(&bytes).into_owned())
    }

    /// A web page: refused unless the server says it is HTML (or sends no
    /// type and it looks like markup), so an image, PDF or API answer is
    /// never read as a job.
    pub async fn get_html(&self, url: &str) -> anyhow::Result<String> {
        Ok(self.get_html_at(url).await?.0)
    }

    /// [`Self::get_html`], with the address the page came from after any
    /// redirects (each hop checked like the first).
    pub async fn get_html_at(&self, url: &str) -> anyhow::Result<(String, reqwest::Url)> {
        let res = self.send(reqwest::Method::GET, url, None, "text/html,application/xhtml+xml;q=0.9").await?;
        let at = res.url().clone();
        let kind = res
            .headers()
            .get(reqwest::header::CONTENT_TYPE)
            .and_then(|v| v.to_str().ok())
            .map(|v| v.to_ascii_lowercase());
        if let Some(k) = &kind {
            if !(k.contains("text/html") || k.contains("application/xhtml")) {
                bail!("not a web page: {url} is {}", k.split(';').next().unwrap_or_default());
            }
        }
        let bytes = read_capped(res).await?;
        let text = String::from_utf8_lossy(&bytes).into_owned();
        if kind.is_none() && !text.trim_start().starts_with('<') {
            bail!("not a web page: {url} sent no type and no markup");
        }
        Ok((text, at))
    }

    /// Hosts allowed despite private addresses (tests only).
    pub fn allowed_hosts(&self) -> &[String] {
        &self.allow
    }

    pub async fn get_json<T: DeserializeOwned>(&self, url: &str) -> anyhow::Result<T> {
        let res = self
            .send(reqwest::Method::GET, url, None, "application/json")
            .await?;
        let bytes = read_capped(res).await?;
        serde_json::from_slice(&bytes).with_context(|| format!("unexpected JSON from {url}"))
    }

    pub async fn post_json<T: DeserializeOwned>(
        &self,
        url: &str,
        body: &serde_json::Value,
    ) -> anyhow::Result<T> {
        let res = self
            .send(reqwest::Method::POST, url, Some(body), "application/json")
            .await?;
        let bytes = read_capped(res).await?;
        serde_json::from_slice(&bytes).with_context(|| format!("unexpected JSON from {url}"))
    }

    /// True when robots.txt lets us fetch `url` (fetching robots.txt if needed).
    pub async fn allowed(&self, url: &Url) -> bool {
        let origin = url.origin().ascii_serialization();
        if let Some(r) = self.robots.lock().await.get(&origin) {
            return r.as_ref().is_some_and(|r| r.allows(&path_and_query(url)));
        }
        let rules = self.load_robots(&origin).await;
        let ok = rules
            .as_ref()
            .is_some_and(|r| r.allows(&path_and_query(url)));
        self.robots.lock().await.insert(origin, rules);
        ok
    }

    /// The site's robots.txt rules. A server error or a network error is tried
    /// once more after a pause: one dropped connection used to skip the whole
    /// source for the crawl (audit MX-23). Still failing → stay away this run.
    async fn load_robots(&self, origin: &str) -> Option<Robots> {
        let url = format!("{origin}/robots.txt");
        for attempt in 1..=2 {
            self.throttle(origin).await;
            let why = match self.client.get(&url).send().await {
                Ok(r) if r.status().is_success() => {
                    let text = r.text().await.ok()?;
                    return Some(Robots::parse(&text, &self.agent_token));
                }
                // no robots.txt → everything is allowed
                Ok(r) if r.status().is_client_error() => return Some(Robots::default()),
                Ok(r) => format!("returned {}", r.status()),
                Err(e) => format!("unreachable: {e}"),
            };
            if attempt == 2 {
                tracing::warn!("robots.txt at {origin} {why}; skipping the site this run");
                return None;
            }
            tracing::info!("robots.txt at {origin} {why}; trying once more");
            tokio::time::sleep(ROBOTS_RETRY_AFTER).await;
        }
        None
    }

    async fn throttle(&self, origin: &str) {
        let wait = {
            let mut hits = self.last_hit.lock().await;
            let now = Instant::now();
            let next = hits
                .get(origin)
                .map(|t| *t + self.delay)
                .filter(|t| *t > now)
                .unwrap_or(now);
            hits.insert(origin.to_string(), next);
            next - now
        };
        if !wait.is_zero() {
            tokio::time::sleep(wait).await;
        }
    }

    async fn send(
        &self,
        method: reqwest::Method,
        url: &str,
        body: Option<&serde_json::Value>,
        accept: &str,
    ) -> anyhow::Result<reqwest::Response> {
        let parsed = Url::parse(url).with_context(|| format!("bad URL {url}"))?;
        if parsed.scheme() != "https" && parsed.scheme() != "http" {
            bail!("unsupported URL scheme in {url}");
        }
        if !host_allowed(&parsed, &self.allow) {
            bail!("private address refused: {url}");
        }
        if !self.allowed(&parsed).await {
            bail!("robots.txt does not allow {url}");
        }
        self.throttle(&parsed.origin().ascii_serialization()).await;
        let mut req = self
            .client
            .request(method, parsed)
            .header(reqwest::header::ACCEPT, accept);
        if let Some(b) = body {
            req = req.json(b);
        }
        let res = req
            .send()
            .await
            .with_context(|| format!("request to {url} failed"))?;
        if !res.status().is_success() {
            bail!("{url} returned HTTP {}", res.status().as_u16());
        }
        Ok(res)
    }
}

/// False for an address on a private, loopback, link-local (cloud metadata),
/// shared, multicast or otherwise non-public network.
pub fn public_ip(ip: IpAddr) -> bool {
    match ip {
        IpAddr::V4(v4) => {
            let [a, b, ..] = v4.octets();
            !(v4.is_private()
                || v4.is_loopback()
                || v4.is_link_local()
                || v4.is_unspecified()
                || v4.is_broadcast()
                || v4.is_multicast()
                || v4.is_documentation()
                || a == 0
                || (a == 100 && (64..128).contains(&b)) // shared (CGNAT)
                || (a == 192 && b == 0 && v4.octets()[2] == 0) // IETF protocol
                || (a == 198 && (b == 18 || b == 19)) // benchmarking
                || a >= 240) // reserved
        }
        IpAddr::V6(v6) => {
            if let Some(v4) = v6.to_ipv4_mapped() {
                return public_ip(IpAddr::V4(v4));
            }
            let first = v6.segments()[0];
            !(v6.is_loopback()
                || v6.is_unspecified()
                || v6.is_multicast()
                || (first & 0xfe00) == 0xfc00 // unique local
                || (first & 0xffc0) == 0xfe80 // link-local
                || (first == 0x64 && v6.segments()[1] == 0xff9b) // NAT64 (wraps a v4 address)
                || first == 0x2002 // 6to4 (wraps a v4 address)
                || (first == 0x2001 && v6.segments()[1] == 0x0000) // Teredo (wraps a v4 address)
                || (first == 0x2001 && v6.segments()[1] == 0x0db8)) // documentation
        }
    }
}

/// A URL whose host is an IP literal must be a public one; names are checked
/// when resolved (`PublicOnly`).
fn host_allowed(url: &Url, allow: &[String]) -> bool {
    if url.host_str().is_some_and(|h| allow.iter().any(|a| a.eq_ignore_ascii_case(h))) {
        return true;
    }
    match url.host() {
        Some(url::Host::Ipv4(ip)) => public_ip(IpAddr::V4(ip)),
        Some(url::Host::Ipv6(ip)) => public_ip(IpAddr::V6(ip)),
        Some(url::Host::Domain(d)) => !d.eq_ignore_ascii_case("localhost") && !d.to_ascii_lowercase().ends_with(".localhost"),
        None => false,
    }
}

/// DNS that answers only with public addresses: a name that resolves to a
/// private one (DNS rebinding included) fails to connect.
struct PublicOnly {
    allow: Arc<[String]>,
}

impl reqwest::dns::Resolve for PublicOnly {
    fn resolve(&self, name: reqwest::dns::Name) -> reqwest::dns::Resolving {
        let host = name.as_str().to_string();
        let allowed = self.allow.iter().any(|a| a.eq_ignore_ascii_case(&host));
        Box::pin(async move {
            let addrs: Vec<SocketAddr> = tokio::task::spawn_blocking(move || (host.as_str(), 0).to_socket_addrs().map(|a| a.collect::<Vec<_>>()))
                .await
                .map_err(|e| -> Box<dyn std::error::Error + Send + Sync> { Box::new(e) })??;
            let public: Vec<SocketAddr> = addrs.into_iter().filter(|a| allowed || public_ip(a.ip())).collect();
            if public.is_empty() {
                return Err("the name has no public address".into());
            }
            Ok::<reqwest::dns::Addrs, Box<dyn std::error::Error + Send + Sync>>(Box::new(public.into_iter()))
        })
    }
}

async fn read_capped(mut res: reqwest::Response) -> anyhow::Result<Vec<u8>> {
    if res.content_length().is_some_and(|n| n as usize > MAX_BYTES) {
        bail!("response too large");
    }
    let mut out = Vec::new();
    while let Some(chunk) = res.chunk().await? {
        out.extend_from_slice(&chunk);
        if out.len() > MAX_BYTES {
            return Err(anyhow!("response too large"));
        }
    }
    Ok(out)
}

fn path_and_query(url: &Url) -> String {
    match url.query() {
        Some(q) => format!("{}?{q}", url.path()),
        None => url.path().to_string(),
    }
}

/* ------------------------------------------------------------ robots.txt */

/// (user agents, rules) of one robots.txt group.
type RobotsGroup = (Vec<String>, Vec<(bool, String)>);

/// The rules of the robots.txt group that applies to us.
#[derive(Debug, Default, Clone)]
pub struct Robots {
    /// (allow?, pattern)
    rules: Vec<(bool, String)>,
}

impl Robots {
    /// Uses the group naming our product token if there is one, else `*`.
    pub fn parse(text: &str, agent_token: &str) -> Self {
        let mut groups: Vec<RobotsGroup> = Vec::new();
        let mut in_agents = false;
        for raw in text.lines() {
            let line = raw.split('#').next().unwrap_or("").trim();
            let Some((key, value)) = line.split_once(':') else {
                continue;
            };
            let key = key.trim().to_ascii_lowercase();
            let value = value.trim().to_string();
            match key.as_str() {
                "user-agent" => {
                    if !in_agents {
                        groups.push((Vec::new(), Vec::new()));
                        in_agents = true;
                    }
                    if let Some(g) = groups.last_mut() {
                        g.0.push(value.to_ascii_lowercase());
                    }
                }
                "allow" | "disallow" => {
                    in_agents = false;
                    if let Some(g) = groups.last_mut() {
                        if !value.is_empty() {
                            g.1.push((key == "allow", value));
                        }
                    }
                }
                _ => in_agents = false,
            }
        }
        let token = agent_token.to_ascii_lowercase();
        let pick = |want: &dyn Fn(&str) -> bool| {
            groups
                .iter()
                .filter(|(agents, _)| agents.iter().any(|a| want(a)))
                .flat_map(|(_, r)| r.iter().cloned())
                .collect::<Vec<_>>()
        };
        let specific = if token != "*" {
            pick(&|a: &str| a != "*" && token.contains(a))
        } else {
            Vec::new()
        };
        let has_specific = groups.iter().any(|(agents, _)| {
            token != "*"
                && agents
                    .iter()
                    .any(|a| a != "*" && token.contains(a.as_str()))
        });
        Robots {
            rules: if has_specific {
                specific
            } else {
                pick(&|a: &str| a == "*")
            },
        }
    }

    /// Longest matching rule wins; on a tie, allow wins.
    pub fn allows(&self, path: &str) -> bool {
        let mut best: Option<(usize, bool)> = None;
        for (allow, pattern) in &self.rules {
            if pattern_matches(pattern, path) {
                let len = pattern.len();
                best = match best {
                    Some((l, a)) if l > len || (l == len && a) => Some((l, a)),
                    _ => Some((len, *allow)),
                };
            }
        }
        best.is_none_or(|(_, allow)| allow)
    }
}

/// robots.txt pattern match with `*` wildcards and a `$` end anchor.
fn pattern_matches(pattern: &str, path: &str) -> bool {
    let (pattern, anchored) = match pattern.strip_suffix('$') {
        Some(p) => (p, true),
        None => (pattern, false),
    };
    let parts: Vec<&str> = pattern.split('*').collect();
    let mut pos = 0;
    for (i, part) in parts.iter().enumerate() {
        if i == 0 {
            if !path.starts_with(part) {
                return false;
            }
            pos = part.len();
        } else if let Some(found) = path[pos..].find(part) {
            pos += found + part.len();
        } else {
            return false;
        }
    }
    !anchored || pos == path.len() || parts.last().is_some_and(|p| p.is_empty())
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn only_public_addresses() {
        // 2002:a9fe:a9fe:: is 6to4 around 169.254.169.254; 2001:0:… is Teredo
        for bad in ["169.254.169.254", "127.0.0.1", "10.0.0.5", "172.17.0.1", "192.168.1.1", "100.64.0.1", "0.0.0.0", "::1", "fd00::1", "fe80::1", "::ffff:169.254.169.254", "64:ff9b::a9fe:a9fe", "2002:a9fe:a9fe::1", "2001:0:4136:e378::1"] {
            assert!(!public_ip(bad.parse().unwrap()), "{bad}");
        }
        for good in ["8.8.8.8", "104.18.0.1", "2606:4700::6810:1", "2001:4860::8888"] {
            assert!(public_ip(good.parse().unwrap()), "{good}");
        }
        let none: [String; 0] = [];
        assert!(!host_allowed(&Url::parse("http://169.254.169.254/latest/meta-data/").unwrap(), &none));
        assert!(!host_allowed(&Url::parse("http://[::1]:8080/").unwrap(), &none));
        assert!(!host_allowed(&Url::parse("http://localhost:5432/").unwrap(), &none));
        assert!(host_allowed(&Url::parse("https://careers.example.com/jobs").unwrap(), &none));
        // the test-only allow-list names hosts exactly; it never widens to addresses
        let allow = ["host.docker.internal".to_string()];
        assert!(host_allowed(&Url::parse("http://host.docker.internal:8096/x").unwrap(), &allow));
        assert!(!host_allowed(&Url::parse("http://169.254.169.254/").unwrap(), &allow));
    }

    #[tokio::test]
    async fn refuses_private_targets_before_any_request() {
        let f = Fetcher::new("matrix-test-bot", Duration::ZERO).unwrap();
        let e = f.get_text("http://169.254.169.254/latest/meta-data/").await.unwrap_err();
        assert!(e.to_string().contains("private address refused"), "{e}");
        // a name that resolves to loopback gets no address to connect to
        use reqwest::dns::Resolve;
        let r = PublicOnly { allow: Arc::from(Vec::<String>::new()) }.resolve("localhost".parse().unwrap()).await;
        assert!(r.is_err());
    }

    /// MX-23: a robots.txt request whose connection drops once is tried
    /// again, instead of skipping the site for the whole crawl.
    #[tokio::test]
    async fn one_dropped_connection_to_robots_txt_does_not_skip_the_site() {
        use tokio::io::{AsyncReadExt, AsyncWriteExt};
        let listener = tokio::net::TcpListener::bind("127.0.0.1:0").await.unwrap();
        let port = listener.local_addr().unwrap().port();
        let asked = Arc::new(std::sync::atomic::AtomicUsize::new(0));
        let seen = asked.clone();
        tokio::spawn(async move {
            loop {
                let (mut s, _) = listener.accept().await.unwrap();
                if seen.fetch_add(1, std::sync::atomic::Ordering::SeqCst) == 0 {
                    drop(s); // the first connection is cut without an answer
                    continue;
                }
                let mut buf = [0u8; 2048];
                let _ = s.read(&mut buf).await;
                let body = "User-agent: *\nDisallow: /admin\n";
                let head = format!("HTTP/1.1 200 OK\r\ncontent-type: text/plain\r\ncontent-length: {}\r\nconnection: close\r\n\r\n", body.len());
                let _ = s.write_all(format!("{head}{body}").as_bytes()).await;
            }
        });
        let f = Fetcher::allowing("matrix-test-bot", Duration::ZERO, &["127.0.0.1".to_string()]).unwrap();
        let at = |p: &str| Url::parse(&format!("http://127.0.0.1:{port}{p}")).unwrap();
        assert!(f.allowed(&at("/careers")).await, "read on the second try");
        assert!(!f.allowed(&at("/admin")).await, "and its rules are kept");
        assert_eq!(asked.load(std::sync::atomic::Ordering::SeqCst), 2, "asked twice, then remembered");
    }

    #[test]
    fn keka_style_allows_careers_only() {
        let r = Robots::parse(
            "User-agent: *\nDisallow: /\nAllow: /careers\nAllow: /careers/\n",
            "jobdiscoverybot",
        );
        assert!(r.allows("/careers/api/embedjobs/default/active/x"));
        assert!(!r.allows("/hr/login"));
    }

    #[test]
    fn disallow_all_and_wildcards() {
        let r = Robots::parse("User-agent: *\nDisallow: /\n", "jobdiscoverybot");
        assert!(!r.allows("/career/x"));
        let r = Robots::parse(
            "User-agent: *\nDisallow: /wp-admin/\nDisallow: /*?p=\nDisallow: /*.pdf$\n",
            "jobdiscoverybot",
        );
        assert!(r.allows("/careers/role/"));
        assert!(!r.allows("/index.php?p=12"));
        assert!(!r.allows("/files/a.pdf"));
        assert!(r.allows("/files/a.pdf?x=1"));
    }

    #[test]
    fn specific_group_overrides_star() {
        let r = Robots::parse(
            "User-agent: *\nDisallow: /\n\nUser-agent: JobDiscoveryBot\nAllow: /\n",
            "jobdiscoverybot",
        );
        assert!(r.allows("/careers"));
        let r = Robots::parse("User-agent: GPTBot\nDisallow: /\n", "jobdiscoverybot");
        assert!(r.allows("/careers"));
    }
}
