//! A polite HTTP client for crawling: obeys robots.txt, waits between
//! requests to the same host, caps response size and times out.

use std::{
    collections::HashMap,
    time::{Duration, Instant},
};

use anyhow::{anyhow, bail, Context};
use serde::de::DeserializeOwned;
use tokio::sync::Mutex;
use url::Url;

const MAX_BYTES: usize = 6 * 1024 * 1024;

pub struct Fetcher {
    client: reqwest::Client,
    /// Product token matched against robots.txt `User-agent` lines.
    agent_token: String,
    delay: Duration,
    /// Per-origin robots rules. `None` = robots.txt could not be read, so the
    /// host is skipped for this run.
    robots: Mutex<HashMap<String, Option<Robots>>>,
    last_hit: Mutex<HashMap<String, Instant>>,
}

impl Fetcher {
    pub fn new(user_agent: &str, delay: Duration) -> anyhow::Result<Self> {
        let client = reqwest::Client::builder()
            .user_agent(user_agent)
            .timeout(Duration::from_secs(30))
            .connect_timeout(Duration::from_secs(10))
            .redirect(reqwest::redirect::Policy::limited(5))
            .build()?;
        let agent_token = user_agent
            .split(|c: char| c == '/' || c.is_whitespace() || c == ';' || c == '(')
            .rev()
            .find(|t| t.to_ascii_lowercase().contains("bot"))
            .unwrap_or("*")
            .to_ascii_lowercase();
        Ok(Self {
            client,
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

    async fn load_robots(&self, origin: &str) -> Option<Robots> {
        let url = format!("{origin}/robots.txt");
        self.throttle(origin).await;
        match self.client.get(&url).send().await {
            Ok(r) if r.status().is_success() => {
                let text = r.text().await.ok()?;
                Some(Robots::parse(&text, &self.agent_token))
            }
            // no robots.txt → everything is allowed
            Ok(r) if r.status().is_client_error() => Some(Robots::default()),
            // server error or unreachable → stay away this run
            Ok(r) => {
                tracing::warn!("robots.txt at {origin} returned {}", r.status());
                None
            }
            Err(e) => {
                tracing::warn!("robots.txt at {origin} unreachable: {e}");
                None
            }
        }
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
