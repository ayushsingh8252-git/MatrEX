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
    ("Networking", &["networking", "tcp/ip", "network protocols"]),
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

/// Canonical skill names mentioned in `text`, in dictionary order.
pub fn extract(text: &str) -> Vec<String> {
    let hay = text.to_lowercase();
    entries()
        .iter()
        .filter(|e| e.spellings.iter().any(|s| contains_term(&hay, s)))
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
    fn canonical_list_dedupes_by_key() {
        let l = canonical_list(["reactjs", " React ", "Postgres", "", "Some Niche Tool", "some niche tool"]);
        assert_eq!(l, vec!["React", "PostgreSQL", "Some Niche Tool"]);
    }
}
