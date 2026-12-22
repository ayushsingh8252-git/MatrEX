//! Skill vocabulary shared by the crawler (skills required by a job) and the
//! resume parser (skills a candidate lists). Using one dictionary for both
//! keeps names identical, so matching compares like with like.
//!
//! Matching is deliberately conservative: only listed spellings count, and
//! ambiguous one-letter names (C, R) and English words (Go) need an explicit
//! form such as "C/C++", "Embedded C" or "Golang".

use std::sync::OnceLock;

/// (canonical name, spellings to look for — lowercase)
const SKILLS: &[(&str, &[&str])] = &[
    // languages
    ("JavaScript", &["javascript", "ecmascript", "es6"]),
    ("TypeScript", &["typescript"]),
    ("Python", &["python"]),
    ("Java", &["java", "core java", "j2ee"]),
    ("C#", &["c#", "c sharp"]),
    ("C++", &["c++", "cpp", "c/c++"]),
    ("C", &["c/c++", "embedded c", "c programming", "c language"]),
    ("Golang", &["golang"]),
    ("Rust", &["rust"]),
    ("Kotlin", &["kotlin"]),
    ("Swift", &["swiftui", "swift programming"]),
    ("Dart", &["dart"]),
    ("PHP", &["php"]),
    ("Ruby", &["ruby", "ruby on rails"]),
    ("Scala", &["scala"]),
    ("SQL", &["sql", "t-sql", "pl/sql"]),
    ("Bash", &["bash", "shell scripting"]),
    ("PowerShell", &["powershell"]),
    // frontend
    ("React", &["react", "react.js", "reactjs"]),
    ("Next.js", &["next.js", "nextjs"]),
    ("Angular", &["angular", "angularjs"]),
    ("Vue.js", &["vue", "vue.js", "vuejs"]),
    ("Redux", &["redux"]),
    ("HTML", &["html", "html5"]),
    ("CSS", &["css", "css3", "scss", "sass"]),
    ("Tailwind CSS", &["tailwind", "tailwind css"]),
    ("jQuery", &["jquery"]),
    // backend & frameworks
    ("Node.js", &["node.js", "nodejs", "node js"]),
    ("Express", &["express.js", "expressjs"]),
    ("NestJS", &["nestjs", "nest.js"]),
    (".NET", &[".net", "dotnet", "asp.net"]),
    (".NET Core", &[".net core", "asp.net core", "dotnet core"]),
    ("Spring Boot", &["spring boot", "springboot"]),
    ("Django", &["django"]),
    ("FastAPI", &["fastapi"]),
    ("Flask", &["flask"]),
    ("Laravel", &["laravel"]),
    ("WordPress", &["wordpress"]),
    ("GraphQL", &["graphql"]),
    (
        "REST APIs",
        &[
            "rest api",
            "rest apis",
            "restful",
            "restful api",
            "restful apis",
            "rest services",
            "web api",
            "web apis",
        ],
    ),
    ("Microservices", &["microservices", "microservice"]),
    // mobile
    ("Flutter", &["flutter"]),
    ("React Native", &["react native"]),
    ("Android", &["android"]),
    ("iOS", &["ios"]),
    // data & AI
    ("Machine Learning", &["machine learning", "ml models"]),
    ("Deep Learning", &["deep learning"]),
    (
        "LLMs",
        &[
            "llm",
            "llms",
            "large language model",
            "large language models",
            "generative ai",
            "genai",
            "gen ai",
        ],
    ),
    (
        "RAG",
        &[
            "rag",
            "retrieval augmented generation",
            "retrieval-augmented generation",
        ],
    ),
    ("LangChain", &["langchain"]),
    ("LangGraph", &["langgraph"]),
    ("Prompt Engineering", &["prompt engineering"]),
    (
        "Vector Databases",
        &[
            "vector database",
            "vector databases",
            "vector db",
            "pinecone",
            "chromadb",
            "weaviate",
            "pgvector",
        ],
    ),
    ("PyTorch", &["pytorch"]),
    ("TensorFlow", &["tensorflow"]),
    ("scikit-learn", &["scikit-learn", "sklearn"]),
    ("Pandas", &["pandas"]),
    ("NumPy", &["numpy"]),
    ("OpenCV", &["opencv", "computer vision"]),
    ("NLP", &["nlp", "natural language processing"]),
    ("Power BI", &["power bi", "powerbi"]),
    ("Tableau", &["tableau"]),
    ("Excel", &["ms excel", "advanced excel", "microsoft excel"]),
    ("Spark", &["spark", "pyspark", "apache spark"]),
    ("Databricks", &["databricks"]),
    ("Snowflake", &["snowflake"]),
    ("dbt", &["dbt"]),
    (
        "Data Factory",
        &["data factory", "azure data factory", "adf"],
    ),
    ("Kafka", &["kafka"]),
    ("Airflow", &["airflow"]),
    ("ETL", &["etl", "elt"]),
    // databases
    ("PostgreSQL", &["postgresql", "postgres"]),
    ("MySQL", &["mysql"]),
    ("SQL Server", &["sql server", "mssql", "ms sql"]),
    ("Oracle", &["oracle db", "oracle database", "oracle"]),
    ("MongoDB", &["mongodb", "mongo db"]),
    ("Redis", &["redis"]),
    ("Elasticsearch", &["elasticsearch", "elastic search"]),
    ("Firebase", &["firebase"]),
    // cloud & devops
    ("AWS", &["aws", "amazon web services"]),
    ("Azure", &["azure", "microsoft azure"]),
    ("GCP", &["gcp", "google cloud"]),
    ("Docker", &["docker", "containerization"]),
    ("Kubernetes", &["kubernetes", "k8s", "aks", "eks", "gke"]),
    ("Terraform", &["terraform"]),
    ("Ansible", &["ansible"]),
    (
        "CI/CD",
        &[
            "ci/cd",
            "ci cd",
            "continuous integration",
            "github actions",
            "gitlab ci",
            "jenkins",
            "azure devops",
        ],
    ),
    ("Linux", &["linux", "unix"]),
    ("Nginx", &["nginx"]),
    ("Git", &["git", "github", "gitlab", "bitbucket"]),
    ("Monitoring", &["prometheus", "grafana", "observability"]),
    // Not bare "networking": in sales and HR listings it means meeting people.
    (
        "Networking",
        &["computer networking", "network engineering", "tcp/ip", "network protocols", "networking protocols", "lan/wan", "ccna", "routing and switching"],
    ),
    ("ITSM", &["itsm", "servicenow", "itil"]),
    // testing
    ("Selenium", &["selenium"]),
    ("Playwright", &["playwright"]),
    ("Cypress", &["cypress"]),
    ("Appium", &["appium"]),
    ("Jest", &["jest"]),
    ("JMeter", &["jmeter"]),
    ("Postman", &["postman"]),
    ("REST Assured", &["rest assured", "restassured"]),
    ("Cucumber", &["cucumber", "bdd"]),
    ("TestNG", &["testng"]),
    (
        "Test Automation",
        &["test automation", "automation testing", "automated testing"],
    ),
    ("Manual Testing", &["manual testing"]),
    ("API Testing", &["api testing"]),
    // embedded & hardware
    (
        "Embedded Systems",
        &["embedded systems", "embedded software", "firmware"],
    ),
    ("RTOS", &["rtos", "freertos"]),
    ("AUTOSAR", &["autosar"]),
    ("CAN", &["can bus", "can protocol"]),
    (
        "Microcontrollers",
        &["microcontroller", "microcontrollers", "arm cortex", "stm32"],
    ),
    ("PCB Design", &["pcb design", "pcb layout"]),
    ("Altium", &["altium"]),
    ("Embedded Linux", &["embedded linux", "yocto"]),
    ("IoT", &["iot", "internet of things"]),
    ("MATLAB", &["matlab", "simulink"]),
    // design
    ("Figma", &["figma"]),
    ("Adobe XD", &["adobe xd"]),
    ("Photoshop", &["photoshop"]),
    ("Illustrator", &["illustrator"]),
    (
        "UI Design",
        &["ui design", "ui/ux", "user interface design"],
    ),
    (
        "UX Research",
        &["ux research", "user research", "usability testing"],
    ),
    ("Wireframing", &["wireframing", "wireframes"]),
    (
        "Video Editing",
        &["video editing", "premiere pro", "after effects"],
    ),
    // microsoft & business apps
    ("Power Apps", &["power apps", "powerapps"]),
    ("Power Automate", &["power automate"]),
    ("SharePoint", &["sharepoint"]),
    ("Dynamics 365", &["dynamics 365", "dynamics crm", "d365"]),
    ("Salesforce", &["salesforce"]),
    ("SAP", &["sap"]),
    // practices & business
    ("Agile", &["agile", "scrum", "kanban"]),
    ("Jira", &["jira"]),
    (
        "Business Analysis",
        &["business analysis", "business analyst"],
    ),
    (
        "Requirements",
        &[
            "requirement gathering",
            "requirements gathering",
            "brd",
            "frd",
            "user stories",
        ],
    ),
    (
        "Project Management",
        &["project management", "pmp", "prince2"],
    ),
    ("Stakeholder Management", &["stakeholder management"]),
    ("SEO", &["seo", "search engine optimization"]),
    ("Google Analytics", &["google analytics", "ga4"]),
    (
        "Social Media Marketing",
        &["social media marketing", "social media"],
    ),
    ("Content Writing", &["content writing", "copywriting"]),
    ("Lead Generation", &["lead generation"]),
    ("CRM", &["crm", "hubspot", "zoho crm"]),
    ("IT Sales", &["it sales", "b2b sales"]),
    ("Recruitment", &["recruitment", "talent acquisition"]),
];

struct Entry {
    name: &'static str,
    spellings: Vec<String>,
}

fn entries() -> &'static [Entry] {
    static E: OnceLock<Vec<Entry>> = OnceLock::new();
    E.get_or_init(|| {
        SKILLS
            .iter()
            .map(|(name, sp)| Entry {
                name,
                spellings: sp.iter().map(|s| s.to_string()).collect(),
            })
            .collect()
    })
}

fn is_word(c: char) -> bool {
    c.is_alphanumeric() || c == '_'
}

/// True when `needle` occurs in `hay` as a whole term. A term that starts
/// (ends) with a word character may not touch another word character on that
/// side, and a term ending in a letter may not be followed by `+` or `#`, so
/// "c" never matches "c++" and "java" never matches "javascript".
fn contains_term(hay: &str, needle: &str) -> bool {
    let first_is_word = needle.chars().next().is_some_and(is_word);
    let last_is_word = needle.chars().next_back().is_some_and(is_word);
    for (start, _) in hay.match_indices(needle) {
        let end = start + needle.len();
        let before = hay[..start].chars().next_back();
        let after = hay[end..].chars().next();
        let before_ok = !(first_is_word && before.is_some_and(is_word));
        let after_ok = match after {
            None => true,
            Some(c) if last_is_word => !(is_word(c) || c == '+' || c == '#'),
            Some(c) => !is_word(c),
        };
        if before_ok && after_ok {
            return true;
        }
    }
    false
}

/// Spellings that are also plain English, and the next words that show the
/// plain meaning ("react to feedback", "spark creativity").
const PLAIN_ENGLISH: &[(&str, &[&str])] = &[
    ("react", &["to", "quickly", "promptly", "swiftly", "fast", "calmly", "positively"]),
    ("spark", &["creativity", "innovation", "ideas", "curiosity", "conversations", "interest", "joy", "change", "growth"]),
];

/// Spellings that are also French, and the word before that shows it:
/// "points de vue", "en vue de" (job ads in French, SmartRecruiters' Ubisoft).
const PLAIN_AFTER: &[(&str, &[&str])] = &[("vue", &["de", "en", "une", "la", "bonne"])];

/// True when every occurrence of `needle` in `hay` is followed (or, for
/// [`PLAIN_AFTER`], preceded) by a word that shows its plain meaning.
fn only_plain_english(hay: &str, needle: &str) -> bool {
    let next_words = PLAIN_ENGLISH.iter().find(|(s, _)| *s == needle).map(|(_, w)| *w).unwrap_or(&[]);
    let prev_words = PLAIN_AFTER.iter().find(|(s, _)| *s == needle).map(|(_, w)| *w).unwrap_or(&[]);
    if next_words.is_empty() && prev_words.is_empty() {
        return false;
    }
    hay.match_indices(needle).all(|(i, _)| {
        let rest = &hay[i + needle.len()..];
        let next = rest.split(|c: char| !c.is_alphanumeric()).find(|w| !w.is_empty()).unwrap_or("");
        let attached = rest.chars().next().is_some_and(is_word);
        let prev = hay[..i].split(|c: char| !c.is_alphanumeric()).rev().find(|w| !w.is_empty()).unwrap_or("");
        let glued = hay[..i].chars().next_back().is_some_and(is_word);
        attached || glued || next_words.contains(&next) || (prev_words.contains(&prev) && !rest.starts_with(".js") && !rest.starts_with("js"))
    })
}

/// Canonical skill names mentioned in `text`, in dictionary order.
pub fn extract(text: &str) -> Vec<String> {
    let hay = text.to_lowercase();
    entries()
        .iter()
        .filter(|e| e.spellings.iter().any(|s| contains_term(&hay, s) && !only_plain_english(&hay, s)))
        .map(|e| e.name.to_string())
        .collect()
}

/// Maps a free-form skill (e.g. from an ATS tag) to its canonical name when
/// known; otherwise returns it trimmed.
pub fn canonical(skill: &str) -> String {
    let k = skill.trim().to_lowercase();
    entries()
        .iter()
        .find(|e| e.name.to_lowercase() == k || e.spellings.contains(&k))
        .map(|e| e.name.to_string())
        .unwrap_or_else(|| skill.trim().to_string())
}

/// Key used to compare skills: canonical name, lowercased.
pub fn key(skill: &str) -> String {
    canonical(skill).to_lowercase()
}

/// Knowing the first skill means knowing the second (canonical keys): MySQL
/// is SQL, Next.js is React, Spring Boot is Java.
const IMPLIES: &[(&str, &str)] = &[
    ("mysql", "sql"),
    ("postgresql", "sql"),
    ("sql server", "sql"),
    ("oracle", "sql"),
    ("next.js", "react"),
    ("redux", "react"),
    ("react native", "react"),
    ("react", "javascript"),
    ("vue.js", "javascript"),
    ("angular", "typescript"),
    ("typescript", "javascript"),
    ("node.js", "javascript"),
    ("express", "node.js"),
    ("nestjs", "node.js"),
    ("django", "python"),
    ("flask", "python"),
    ("fastapi", "python"),
    ("pandas", "python"),
    ("spring boot", "java"),
    ("laravel", "php"),
    ("wordpress", "php"),
    (".net core", ".net"),
    ("kubernetes", "docker"),
    ("deep learning", "machine learning"),
    ("pytorch", "deep learning"),
    ("tensorflow", "deep learning"),
    ("scikit-learn", "machine learning"),
    ("rag", "llms"),
    ("langchain", "llms"),
    ("langgraph", "langchain"),
    ("selenium", "test automation"),
    ("playwright", "test automation"),
    ("cypress", "test automation"),
    ("appium", "test automation"),
    ("rest assured", "api testing"),
    ("postman", "api testing"),
    ("salesforce", "crm"),
    ("dynamics 365", "crm"),
    ("tailwind css", "css"),
    ("embedded linux", "linux"),
    ("rtos", "embedded systems"),
];

/// Close alternatives: one counts for half of the other (canonical keys).
const SIMILAR: &[&[&str]] = &[
    &["mysql", "postgresql", "sql server", "oracle"],
    &["react", "angular", "vue.js"],
    &["aws", "azure", "gcp"],
    &["selenium", "playwright", "cypress"],
    &["pytorch", "tensorflow"],
    &["django", "flask", "fastapi"],
    &["power bi", "tableau"],
    &["figma", "adobe xd"],
    &["photoshop", "illustrator"],
    &["java", "kotlin"],
    &["flutter", "react native"],
    &["terraform", "ansible"],
    &["spark", "databricks"],
    &["snowflake", "databricks"],
    &["mongodb", "firebase"],
];

/// `keys` plus every skill they imply, repeatedly (Next.js → React → JavaScript).
pub fn with_implied(keys: &std::collections::HashSet<String>) -> std::collections::HashSet<String> {
    let mut all = keys.clone();
    loop {
        let before = all.len();
        for (from, to) in IMPLIES {
            if all.contains(*from) {
                all.insert(to.to_string());
            }
        }
        if all.len() == before {
            return all;
        }
    }
}

/// True when `keys` holds a close alternative to `key`.
pub fn has_similar(keys: &std::collections::HashSet<String>, key: &str) -> bool {
    SIMILAR
        .iter()
        .any(|group| group.contains(&key) && group.iter().any(|k| *k != key && keys.contains(*k)))
}

/// A list of skills as stored: trimmed, in canonical spelling ("reactjs" →
/// "React"), without empties or duplicates (compared by `key`), order kept.
pub fn canonical_list<I, S>(items: I) -> Vec<String>
where
    I: IntoIterator<Item = S>,
    S: AsRef<str>,
{
    let mut seen = std::collections::HashSet::new();
    items
        .into_iter()
        .map(|s| canonical(s.as_ref()))
        .filter(|s| !s.is_empty() && seen.insert(s.to_lowercase()))
        .collect()
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn finds_terms_without_false_positives() {
        let s = extract("Strong in JavaScript, Node.js and C#. Experience with REST APIs, Docker; Go-getter attitude.");
        assert!(s.contains(&"JavaScript".to_string()));
        assert!(s.contains(&"Node.js".to_string()));
        assert!(s.contains(&"C#".to_string()));
        assert!(s.contains(&"REST APIs".to_string()));
        assert!(s.contains(&"Docker".to_string()));
        assert!(!s.contains(&"Java".to_string()));
        assert!(!s.contains(&"C".to_string()));
        assert!(!s.contains(&"Golang".to_string()));
    }

    #[test]
    fn c_family() {
        let s = extract("Embedded C and C++ on ARM Cortex");
        assert!(s.contains(&"C".to_string()));
        assert!(s.contains(&"C++".to_string()));
        assert!(s.contains(&"Microcontrollers".to_string()));
        assert_eq!(canonical("reactjs"), "React");
        assert_eq!(key("Postgres"), "postgresql");
    }

    #[test]
    fn plain_english_is_not_a_skill() {
        let s = extract("You react to customer feedback, spark creativity and build your networking skills.");
        assert!(s.is_empty(), "{s:?}");
        let s = extract("Build UIs in React; tune Spark jobs; CCNA preferred.");
        assert!(s.contains(&"React".to_string()) && s.contains(&"Spark".to_string()) && s.contains(&"Networking".to_string()), "{s:?}");
        // One plain use doesn't hide a real one.
        assert!(extract("We react to change. Stack: react, node.js").contains(&"React".to_string()));
    }

    #[test]
    fn french_vue_is_not_vue_js() {
        // live, 22 Dec 2026: a Ubisoft ad in French ("points de vue") was tagged Vue.js
        let fr = "Nous croyons que la diversité des points de vue fait progresser les joueurs. En vue de votre stage…";
        assert!(!extract(fr).contains(&"Vue.js".to_string()), "{:?}", extract(fr));
        assert!(extract("Front end in Vue and TypeScript").contains(&"Vue.js".to_string()));
        assert!(extract("Stack : Vue.js, Nuxt").contains(&"Vue.js".to_string()));
        assert!(extract("La diversité des points de vue. Stack : vue, vite").contains(&"Vue.js".to_string()), "one real use counts");
    }

    #[test]
    fn relations_use_dictionary_keys() {
        let names: Vec<String> = entries().iter().map(|e| e.name.to_lowercase()).collect();
        let used = IMPLIES.iter().flat_map(|(a, b)| [*a, *b]).chain(SIMILAR.iter().flat_map(|g| g.iter().copied()));
        for k in used {
            assert!(names.iter().any(|n| n == k), "{k} is not a skill in the dictionary");
        }
    }

    #[test]
    fn implied_and_similar() {
        let mine: std::collections::HashSet<String> = ["next.js", "mysql"].iter().map(|s| s.to_string()).collect();
        let all = with_implied(&mine);
        for k in ["react", "javascript", "sql"] {
            assert!(all.contains(k), "{k}");
        }
        assert!(!all.contains("typescript"));
        assert!(has_similar(&all, "postgresql"));
        assert!(has_similar(&all, "angular"));
        assert!(!has_similar(&all, "kafka"));
    }

    #[test]
    fn canonical_list_dedupes_by_key() {
        let l = canonical_list(["reactjs", " React ", "Postgres", "", "Some Niche Tool", "some niche tool"]);
        assert_eq!(l, vec!["React", "PostgreSQL", "Some Niche Tool"]);
    }
}

/// One free, official place to learn each skill (hand-picked; no AI lists).
/// (skill, title, url); looked up by canonical key.
const LEARN: &[(&str, &str, &str)] = &[
    ("Java", "Learn Java (dev.java)", "https://dev.java/learn/"),
    ("Spring Boot", "Spring guides", "https://spring.io/guides"),
    ("Python", "The Python tutorial", "https://docs.python.org/3/tutorial/"),
    ("Django", "Django tutorial", "https://docs.djangoproject.com/en/stable/intro/tutorial01/"),
    ("JavaScript", "MDN JavaScript guide", "https://developer.mozilla.org/en-US/docs/Web/JavaScript/Guide"),
    ("TypeScript", "TypeScript handbook", "https://www.typescriptlang.org/docs/handbook/intro.html"),
    ("React", "Learn React (react.dev)", "https://react.dev/learn"),
    ("Angular", "Angular tutorials", "https://angular.dev/tutorials"),
    ("Vue.js", "Vue guide", "https://vuejs.org/guide/introduction.html"),
    ("Node.js", "Learn Node.js", "https://nodejs.org/en/learn"),
    ("HTML", "MDN: learn web development", "https://developer.mozilla.org/en-US/docs/Learn"),
    ("CSS", "MDN: learn web development", "https://developer.mozilla.org/en-US/docs/Learn"),
    ("SQL", "PostgreSQL tutorial", "https://www.postgresql.org/docs/current/tutorial.html"),
    ("MySQL", "MySQL tutorial", "https://dev.mysql.com/doc/refman/8.0/en/tutorial.html"),
    ("PostgreSQL", "PostgreSQL tutorial", "https://www.postgresql.org/docs/current/tutorial.html"),
    ("MongoDB", "MongoDB University", "https://learn.mongodb.com/"),
    ("Redis", "Redis learn", "https://redis.io/learn"),
    ("Docker", "Docker: get started", "https://docs.docker.com/get-started/"),
    ("Kubernetes", "Kubernetes tutorials", "https://kubernetes.io/docs/tutorials/"),
    ("AWS", "AWS Skill Builder (free courses)", "https://skillbuilder.aws/"),
    ("Azure", "Microsoft Learn: Azure", "https://learn.microsoft.com/en-us/training/azure/"),
    ("Git", "Pro Git book", "https://git-scm.com/book/en/v2"),
    ("Go", "A Tour of Go", "https://go.dev/tour/"),
    ("Kotlin", "Kotlin: get started", "https://kotlinlang.org/docs/getting-started.html"),
    ("Android", "Android courses", "https://developer.android.com/courses"),
    ("Flutter", "Flutter: get started", "https://docs.flutter.dev/get-started"),
    ("C#", "Microsoft Learn: C#", "https://learn.microsoft.com/en-us/dotnet/csharp/"),
    (".NET", "Microsoft Learn: .NET", "https://learn.microsoft.com/en-us/dotnet/"),
    ("PHP", "PHP manual tutorial", "https://www.php.net/manual/en/tutorial.php"),
    ("Laravel", "Laravel docs", "https://laravel.com/docs"),
    ("GraphQL", "Learn GraphQL", "https://graphql.org/learn/"),
    ("Kafka", "Apache Kafka quickstart", "https://kafka.apache.org/quickstart"),
    ("Terraform", "Terraform tutorials", "https://developer.hashicorp.com/terraform/tutorials"),
    ("Selenium", "Selenium documentation", "https://www.selenium.dev/documentation/"),
    ("Power BI", "Microsoft Learn: Power BI", "https://learn.microsoft.com/en-us/training/powerplatform/power-bi"),
    ("Tailwind CSS", "Tailwind CSS docs", "https://tailwindcss.com/docs"),
    ("Linux", "Linux Foundation free courses", "https://training.linuxfoundation.org/resources/?_sft_content_type=free-course"),
];

/// The free official resource for a skill, if one is listed: (title, url).
pub fn learn_link(skill: &str) -> Option<(&'static str, &'static str)> {
    let k = key(skill);
    LEARN.iter().find(|(s, _, _)| key(s) == k).map(|(_, t, u)| (*t, *u))
}
