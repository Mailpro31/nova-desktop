//! Détection automatique du Style de reformulation d'après l'application au
//! premier plan (Style « Automatique »).
//!
//! Conception (voir l'étude d'intégration) : résolution PONCTUELLE au moment où
//! l'utilisateur relâche la touche de dictée (`TranscribeAction::stop`) — un
//! seul appel `GetForegroundWindow`, aucun thread de fond, aucun hook, aucune
//! pompe de messages. C'est la façon dont l'ancien Nova procédait, et c'est
//! robuste : la fenêtre lue est celle que l'utilisateur regarde à cet instant.
//!
//! Confidentialité par design : si l'exécutable au premier plan figure sur la
//! liste noire (gestionnaire de mots de passe, banque…), on ne lit MÊME PAS le
//! titre de la fenêtre — on retombe sur le Style par défaut.
//!
//! Tout est défensif (« jamais de plantage ») : le moindre échec Win32 renvoie
//! le Style par défaut. La résolution `resolve_auto_style` est PURE (donc
//! testable hors Windows).

use crate::app_catalog::Place;
use crate::settings::AppSettings;
use std::collections::HashMap;

/// Id réservé du Style « Automatique » (valeur possible de
/// `post_process_selected_prompt_id`). Jamais un vrai `LLMPrompt`.
pub const AUTO_STYLE_ID: &str = "auto";

/// Style de repli du palier Free, qui n'a pas accès aux autres Styles.
const DEFAULT_AUTO_STYLE_ID: &str = "default_improve_transcriptions";

/// Style appliqué quand aucune règle ne correspond : l'écriture de tous les
/// jours d'un élève (traitement de texte, ENT, formulaire, app inconnue).
pub const EVERYDAY_STYLE_ID: &str = "nova_style_everyday";

/// Style « Réunion ». Sert aussi de définition unique de « l'app au premier plan
/// EST une réunion » pour la capture des autres participants
/// (voir [`foreground_meeting_target`]).
pub const MEETING_STYLE_ID: &str = "nova_style_meeting";

/// Liste noire intégrée : ces exécutables ne sont jamais inspectés (ni titre ni
/// process routé) — confidentialité par défaut, complétée par l'utilisateur.
const BUILTIN_BLOCKLIST: &[&str] = &[
    "keepass",
    "keepassxc",
    "keepassx",
    "1password",
    "onepassword",
    "bitwarden",
    "lastpass",
    "dashlane",
    "keeper",
    "nordpass",
    "enpass",
    "roboform",
    "protonpass",
    "proton pass",
    "passwordsafe",
    "stickypassword",
    "truekey",
    "psono",
    "vaultwarden",
];

/// Règles intégrées : (id de Style, repères de titre, repères de process).
/// Repères de titre = correspondance MOT ENTIER (pas de sous-chaîne) ; repères
/// de process = nom d'exécutable (correspondance simple, les exes sont distincts).
// Règles intégrées, PRIORITÉ décroissante (première catégorie qui matche gagne) :
// E-mail → Messages → Prompt → To-do → Notes.
//
// Prudence anti-faux-positifs : les repères de TITRE sont des noms de marque ou
// des expressions multi-mots distinctives (jamais un mot courant isolé comme
// « chat », « word », « note », « line », « height »…). Les mots trop génériques
// sont, quand c'est possible, relégués aux repères de PROCESS (nom d'exe, borné
// en mot entier : « line » matche « line.exe » mais pas « outline.exe »).
const BUILTIN_RULES: &[(&str, &[&str], &[&str])] = &[
    (
        MEETING_STYLE_ID,
        &[
            "zoom meeting",
            "google meet",
            "teams meeting",
            "réunion microsoft teams",
            "webex meeting",
            "réunion webex",
            "jitsi meet",
        ],
        &["zoom", "zoommeeting", "gotomeeting", "jitsi"],
    ),
    (
        "nova_style_email",
        &[
            // Services / clients (EN)
            "gmail",
            "google mail",
            "googlemail",
            "inbox",
            "outlook",
            "outlook.com",
            "hotmail",
            "live mail",
            "microsoft outlook",
            "office 365 mail",
            "thunderbird",
            "betterbird",
            "proton mail",
            "protonmail",
            "tutanota",
            "tuta mail",
            "mailbox.org",
            "posteo",
            "yahoo mail",
            "icloud mail",
            "aol mail",
            "gmx",
            "mail.com",
            "web.de",
            "fastmail",
            "zoho mail",
            "superhuman",
            "spark mail",
            "mailbird",
            "em client",
            "postbox",
            "canary mail",
            "newton mail",
            "bluemail",
            "k-9 mail",
            "roundcube",
            "horde",
            "squirrelmail",
            "zimbra",
            "rainloop",
            "yandex mail",
            "mail.ru",
            "seznam",
            // FR
            "courriel",
            "courrier",
            "boîte de réception",
            "boite de reception",
            "boîte mail",
            "messagerie",
            "webmail",
            "laposte.net",
            "mail orange",
            "orange mail",
            "sfr mail",
            "bbox mail",
        ],
        &[
            "outlook",
            "olk",
            "thunderbird",
            "betterbird",
            "protonmail",
            "mailspring",
            "mailbird",
            "emclient",
            "postbox",
            "canary",
            "bluemail",
            "spark",
            "spike",
        ],
    ),
    (
        "nova_style_messages",
        &[
            // Apps de messagerie / chat (marques)
            "whatsapp",
            "whatsapp web",
            "messenger",
            "facebook messenger",
            "telegram",
            "discord",
            "slack",
            "microsoft teams",
            "teams",
            "google chat",
            "hangouts",
            "wechat",
            "weixin",
            "kakaotalk",
            "viber",
            "snapchat",
            "instagram",
            "instagram direct",
            "imessage",
            "google messages",
            "android messages",
            "skype",
            "mattermost",
            "rocket.chat",
            "zulip",
            "threema",
            "beeper",
            "gitter",
            "webex",
            "groupme",
            "kik",
            "olvid",
            "tchap",
            "jami",
            "teamspeak",
            "guilded",
            // FR
            "messagerie instantanée",
            "messages privés",
        ],
        &[
            "whatsapp",
            "messenger",
            "telegram",
            "signal",
            "discord",
            "slack",
            "teams",
            "ms-teams",
            "wechat",
            "line",
            "kakaotalk",
            "viber",
            "snapchat",
            "instagram",
            "skype",
            "mattermost",
            "rocketchat",
            "zulip",
            "element",
            "session",
            "wire",
            "threema",
            "beeper",
            "webex",
            "groupme",
            "olvid",
            "tchap",
            "jami",
            "teamspeak",
            "guilded",
            "revolt",
            "franz",
            "ferdium",
            "rambox",
            "caprine",
        ],
    ),
    (
        "nova_style_prompt",
        &[
            "chatgpt",
            "chat gpt",
            "openai",
            "gpt-4",
            "gpt-4o",
            "gpt-5",
            "claude",
            "claude.ai",
            "anthropic",
            "gemini",
            "google gemini",
            "copilot",
            "microsoft copilot",
            "github copilot",
            "perplexity",
            "mistral",
            "le chat mistral",
            "deepseek",
            "grok",
            "character.ai",
            "character ai",
            "huggingface",
            "hugging face",
            "huggingchat",
            "google ai studio",
            "ai studio",
            "notebooklm",
            "phind",
            "you.com",
            "pi.ai",
            "meta ai",
            "qwen",
            "kimi",
            "doubao",
            "jasper",
            "writesonic",
            "copy.ai",
            "notion ai",
            "cursor",
            "windsurf",
            "codeium",
            "tabnine",
            "replit ai",
            "lovable",
            "bolt.new",
            "v0.dev",
            "librechat",
            "openrouter",
        ],
        &[
            "chatgpt",
            "claude",
            "msty",
            "lmstudio",
            "jan",
            "gpt4all",
            "cursor",
            "windsurf",
            "librechat",
            "anythingllm",
            "ollama",
        ],
    ),
    (
        "nova_style_todo",
        &[
            "todoist",
            "ticktick",
            "microsoft to do",
            "google tasks",
            "omnifocus",
            "things 3",
            "any.do",
            "remember the milk",
            "trello",
            "asana",
            "clickup",
            "monday.com",
            "jira",
            "linear",
            "basecamp",
            "wrike",
            "teamwork",
            "sunsama",
            "akiflow",
            "superlist",
            "taskade",
            "meistertask",
            "github issues",
            "github projects",
            "gitlab issues",
            "azure boards",
            "youtrack",
            "shortcut",
            // FR / EN génériques mais sûrs (multi-mots)
            "liste de tâches",
            "liste de taches",
            "to-do list",
            "to do list",
            "mes tâches",
        ],
        &[
            "todoist",
            "ticktick",
            "omnifocus",
            "things3",
            "trello",
            "asana",
            "clickup",
            "jira",
            "linear",
            "basecamp",
            "wrike",
            "sunsama",
            "akiflow",
            "superlist",
            "taskade",
            "meistertask",
        ],
    ),
    // Des applications qui affichent le Markdown. Un traitement de texte, un
    // éditeur de texte brut ou un bloc-notes en texte enrichi (Word, Google
    // Docs, Pages, Bloc-notes, OneNote, Evernote, Apple Notes…) collent
    // « ## Titre » et « **gras** » tels quels : ils reçoivent le Style « Au
    // quotidien », en texte simple, par défaut.
    (
        "nova_style_notes",
        &[
            "notion",
            "obsidian",
            "logseq",
            "joplin",
            "roam research",
            "craft docs",
            "anytype",
            "dropbox paper",
            "coda",
            "confluence",
            "nuclino",
            "slite",
            "standard notes",
            "simplenote",
            "typora",
            "zettlr",
            "mem.ai",
            "tana",
            "capacities",
            "amplenote",
            "supernotes",
            "workflowy",
            "dynalist",
            "quip",
            "hackmd",
            // FR
            "prise de notes",
        ],
        &[
            "notion",
            "obsidian",
            "logseq",
            "joplin",
            "anytype",
            "craft",
            "standardnotes",
            "simplenote",
            "typora",
            "zettlr",
            "tana",
            "capacities",
            "workflowy",
            "quip",
            "marktext",
            "ghostwriter",
        ],
    ),
];

/// Le titre `haystack` contient-il `needle` en tant que MOT ENTIER ? Bornes
/// Unicode-correctes (accents inclus) via `char::is_alphanumeric`, pour éviter
/// les faux positifs (« signal » dans « signal processing », « chat » dans
/// « Le chat »). `haystack` et `needle` sont supposés déjà en minuscules.
fn whole_word_contains(haystack: &str, needle: &str) -> bool {
    if needle.is_empty() {
        return false;
    }
    let mut from = 0;
    while let Some(rel) = haystack[from..].find(needle) {
        let idx = from + rel;
        let end = idx + needle.len();
        let before_ok = idx == 0
            || !haystack[..idx]
                .chars()
                .next_back()
                .is_some_and(|c| c.is_alphanumeric());
        let after_ok = end >= haystack.len()
            || !haystack[end..]
                .chars()
                .next()
                .is_some_and(|c| c.is_alphanumeric());
        if before_ok && after_ok {
            return true;
        }
        from = end;
        if from >= haystack.len() {
            break;
        }
    }
    false
}

/// Résolution PURE : (titre, process, règles utilisateur) → id de Style concret.
/// Ne renvoie jamais `AUTO_STYLE_ID` : une app reconnue reçoit son Style, toute
/// autre le Style « Au quotidien ». Testable hors Windows.
pub fn resolve_auto_style(
    title: &str,
    process: &str,
    user_rules: &HashMap<String, Vec<String>>,
) -> String {
    let title_l = title.to_lowercase();
    let proc_l = process.to_lowercase();

    // Règles utilisateur d'abord (prioritaires) : repères testés sur titre ET
    // process, en MOT ENTIER pour éviter les faux positifs.
    for (style_id, tokens) in user_rules {
        if tokens.iter().any(|t| {
            let t = t.trim().to_lowercase();
            !t.is_empty() && (whole_word_contains(&title_l, &t) || whole_word_contains(&proc_l, &t))
        }) {
            return style_id.clone();
        }
    }

    for (style_id, title_tokens, proc_tokens) in BUILTIN_RULES {
        let hit = title_tokens
            .iter()
            .any(|t| whole_word_contains(&title_l, t))
            || proc_tokens.iter().any(|t| whole_word_contains(&proc_l, t));
        if hit {
            return (*style_id).to_string();
        }
    }

    EVERYDAY_STYLE_ID.to_string()
}

/// Le Style choisi pour ce site ou cette application précise. Le repère le plus
/// long gagne : « mail.google.com » passe avant « google.com ».
fn resolve_place(place: &Place, user_rules: &HashMap<String, Vec<String>>) -> Option<String> {
    user_rules
        .iter()
        .flat_map(|(style, tokens)| tokens.iter().map(move |token| (token, style)))
        .filter(|(token, _)| place.is(token))
        .max_by_key(|(token, _)| token.len())
        .map(|(_, style)| style.clone())
}

/// Applique le périmètre de Styles du palier courant à la résolution Auto.
/// Free ne peut résoudre que ses trois Styles essentiels ; Pro, Ultra et le
/// mode licensing dormant conservent tous les Styles auxquels ils ont accès.
fn resolve_auto_style_for_access(
    title: &str,
    process: &str,
    place: &Place,
    user_rules: &HashMap<String, Vec<String>>,
    all_styles: bool,
) -> String {
    let resolved = resolve_place(place, user_rules)
        .unwrap_or_else(|| resolve_auto_style(title, process, user_rules));
    if all_styles || crate::licensing::FREE_STYLE_IDS.contains(&resolved.as_str()) {
        resolved
    } else {
        DEFAULT_AUTO_STYLE_ID.to_string()
    }
}

/// Le process est-il un navigateur ? Sert à n'élargir la détection de réunion
/// « générique » qu'aux onglets web (là où vivent Google Meet, Teams web,
/// Webex web…), sans flaguer un document desktop portant le même mot
/// (« Meeting notes » dans Word). `proc_l` est supposé déjà en minuscules.
pub(crate) fn is_browser(proc_l: &str) -> bool {
    const BROWSERS: &[&str] = &[
        "chrome",
        "msedge",
        "microsoftedge",
        "firefox",
        "brave",
        "opera",
        "vivaldi",
        "arc",
        "chromium",
        "zen",
        "librewolf",
        "waterfox",
        "floorp",
        "yandex",
        "thorium",
        "safari",
    ];
    BROWSERS.iter().any(|b| whole_word_contains(proc_l, b))
}

/// Détection LARGE d'une fenêtre de réunion, réservée AU SÉLECTEUR du mode
/// réunion ([`enumerate_meeting_apps`]) et à son diagnostic.
///
/// Contrairement à [`resolve_auto_style`] — qui doit rester PRÉCIS pour ne pas
/// coller un mauvais Style pendant la dictée — on privilégie ici LE RAPPEL :
/// l'utilisateur choisit explicitement dans une liste, donc un faux positif ne
/// coûte qu'une ligne de trop, tandis qu'un oubli rend la réunion incapturable.
/// Objectif : reconnaître une réunion dans N'IMPORTE QUEL navigateur, sur
/// n'importe quel site, pas seulement les apps natives. PURE, testable hors
/// Windows.
pub fn is_meeting_window(
    title: &str,
    process: &str,
    user_rules: &HashMap<String, Vec<String>>,
) -> bool {
    // 1) Détection précise existante (apps natives + repères stricts + règles
    //    utilisateur) : une réunion « certaine » l'est toujours ici.
    if resolve_auto_style(title, process, user_rules) == MEETING_STYLE_ID {
        return true;
    }

    let title_l = title.to_lowercase();
    let proc_l = process.to_lowercase();

    // 2) Fournisseurs de visioconférence distinctifs : leur nom seul suffit
    //    (titre OU process), quel que soit le process — quasi aucun faux positif
    //    (ce sont des marques). Couvre le web comme le desktop.
    const PROVIDERS: &[&str] = &[
        "webex",
        "whereby",
        "jitsi",
        "bluejeans",
        "gotomeeting",
        "gotomeet",
        "livestorm",
        "bigbluebutton",
        "streamyard",
        "riverside",
        "ringcentral",
        "8x8",
        "livekit",
        "teams",
        "skype",
        "huddle",
        "zoom",
    ];
    if PROVIDERS
        .iter()
        .any(|p| whole_word_contains(&title_l, p) || whole_word_contains(&proc_l, p))
    {
        return true;
    }

    // 3) Mots « réunion » génériques (multi-langues) : ambigus hors contexte
    //    (« Meeting notes », « Rappel »…), donc RESTREINTS aux navigateurs — là
    //    où vit l'onglet de réunion. Ça couvre Google Meet & consorts quel que
    //    soit le site, sans flaguer un document desktop du même mot.
    if is_browser(&proc_l) {
        const GENERIC: &[&str] = &[
            "meet",
            "meeting",
            "réunion",
            "reunion",
            "visio",
            "visioconférence",
            "visioconference",
            "vidéoconférence",
            "videoconference",
            "webinar",
            "webinaire",
            "hangout",
            "hangouts",
            "video call",
            "appel vidéo",
            "appel video",
            "conference call",
        ];
        if GENERIC.iter().any(|g| whole_word_contains(&title_l, g)) {
            return true;
        }
    }

    false
}

/// Entre deux fenêtres d'un même processus, laquelle afficher ? On préfère un
/// vrai libellé lisible (qui contient une espace, ex. « Zoom Workplace ») à un
/// nom de fenêtre interne (ex. « ZPToolBarParentWnd »), puis, à égalité, le plus
/// long. Sert au dédoublonnage du sélecteur de réunion.
#[cfg_attr(not(target_os = "windows"), allow(dead_code))]
fn title_is_better(candidate: &str, current: &str) -> bool {
    let candidate_human = candidate.contains(' ');
    let current_human = current.contains(' ');
    if candidate_human != current_human {
        return candidate_human;
    }
    candidate.len() > current.len()
}

/// L'exécutable est-il sur liste noire (intégrée ou utilisateur) ?
fn is_blocked(process: &str, user_blocklist: &[String]) -> bool {
    if process.is_empty() {
        return false;
    }
    let p = process.to_lowercase();
    BUILTIN_BLOCKLIST.iter().any(|b| p.contains(b))
        || user_blocklist.iter().any(|b| {
            let b = b.trim().to_lowercase();
            !b.is_empty() && p.contains(&b)
        })
}

/// Si le Style sélectionné est « Automatique », capture la fenêtre au premier
/// plan et renvoie l'id de Style concret à appliquer. Sinon `None` (le pipeline
/// garde le Style sélectionné). Ne panique jamais.
pub fn resolve_override(settings: &AppSettings) -> Option<String> {
    if settings.post_process_selected_prompt_id.as_deref() != Some(AUTO_STYLE_ID) {
        return None;
    }

    Some(resolve_foreground(settings).1)
}

/// Le programme au premier plan (vide s'il est écarté), et son Style.
fn resolve_foreground(settings: &AppSettings) -> (String, String) {
    // Les règles personnalisées sont réservées à Nova Ultra ; sans licence, on
    // n'utilise que les règles intégrées (l'auto fonctionne quand même).
    let license_key = settings.license_key.as_deref().unwrap_or("");
    let empty = HashMap::new();
    let rules = if crate::licensing::has("custom_auto_rules", license_key, 0) {
        &settings.auto_style_rules
    } else {
        &empty
    };

    let (title, process, _pid, place) =
        read_foreground(&settings.auto_style_blocklist, rules.values().flatten());
    let all_styles = crate::licensing::has("all_styles", license_key, 0);
    let style = resolve_auto_style_for_access(&title, &process, &place, rules, all_styles);
    (process, style)
}

/// Contexte émis vers l'overlay pour la suggestion de Style contextuelle
/// (point 5). Uniquement des identifiants techniques (nom d'exécutable, ids de
/// Style) — jamais de titre de fenêtre ni de texte dicté : rien de sensible ne
/// quitte le backend.
#[derive(Clone, serde::Serialize)]
pub struct DictationContext {
    /// Nom d'exécutable au premier plan (minuscules, ex. « outlook.exe »).
    pub process: String,
    /// Id de Style que « Automatique » choisirait pour cette app.
    pub resolved: String,
    /// Id de Style actuellement sélectionné (fixe) par l'utilisateur.
    pub selected: String,
}

/// Contexte de dictée pour la SUGGESTION de Style (point 5). Réutilise EXACTEMENT
/// la détection du Style « Automatique » : lit une fois la fenêtre au premier
/// plan (liste noire de confidentialité respectée par `current_foreground`) et
/// renvoie `(process, style_qui_collerait)`. `None` si l'app est sur liste noire
/// ou illisible (process vide) — sans identité d'app, aucune suggestion. La
/// DÉCISION (seuil, « ne plus afficher », gating de palier) est laissée au
/// frontend ; ici on ne fait que fournir le signal. Ne panique jamais.
pub fn suggestion_context(settings: &AppSettings) -> Option<(String, String)> {
    let (process, style) = resolve_foreground(settings);
    (!process.is_empty()).then_some((process, style))
}

// ---------------------------------------------------------------------------
// Capture de la fenêtre au premier plan (Windows). Repli vide partout ailleurs.
// ---------------------------------------------------------------------------

/// (titre, nom d'exécutable en minuscules). Chaînes vides si indisponible ou si
/// l'application est sur liste noire (le titre n'est alors JAMAIS lu). Le PID
/// n'intéresse que la capture de réunion : les autres appelants passent par
/// [`current_foreground`].
fn current_foreground(user_blocklist: &[String]) -> (String, String) {
    let (title, process, _pid) = current_foreground_full(user_blocklist);
    (title, process)
}

/// Identité de la fenêtre au premier plan, **sans son titre**.
///
/// Nova Commands n'a besoin que du PID — l'identité forte de la cible — et du
/// nom de processus, à visée de diagnostic. Ne pas relever le titre évite
/// d'exposer le nom d'un document ou d'une conversation : la question de la
/// liste noire de confidentialité ne se pose donc pas ici.
///
/// Disponible sur toutes les plateformes : la variante non-Windows de
/// [`current_foreground_full`] renvoie simplement une identité vide.
pub fn foreground_window_identity() -> (String, u32) {
    let (_title, process, pid) = current_foreground_full(&[]);
    (process, pid)
}

/// (titre, nom d'exécutable en minuscules, PID). Mêmes garanties que
/// [`current_foreground`] : liste noire respectée (aucun titre lu), champs vides
/// et PID 0 si indisponible.
fn current_foreground_full(user_blocklist: &[String]) -> (String, String, u32) {
    let (title, process, pid, _place) = read_foreground(user_blocklist, std::iter::empty());
    (title, process, pid)
}

/// [`current_foreground_full`], plus l'endroit précis si un repère des règles en
/// dépend : lire l'adresse d'un navigateur prend du temps, on ne le fait pas
/// pour rien.
#[cfg(target_os = "windows")]
fn read_foreground<'a>(
    user_blocklist: &'a [String],
    rule_tokens: impl Iterator<Item = &'a String> + Clone,
) -> (String, String, u32, Place) {
    use crate::app_catalog::{host_of, is_app_id, is_site, window_address, window_app_id};
    use windows::Win32::UI::WindowsAndMessaging::{
        GetForegroundWindow, GetWindowTextLengthW, GetWindowTextW, GetWindowThreadProcessId,
    };

    unsafe {
        let hwnd = GetForegroundWindow();
        if hwnd.0.is_null() {
            return Default::default();
        }

        // Nom du process.
        let mut pid: u32 = 0;
        GetWindowThreadProcessId(hwnd, Some(&mut pid as *mut u32));
        let process = process_name(pid);

        // Confidentialité : app sur liste noire → on ne lit pas le titre, et le
        // PID n'est pas exposé (aucune capture possible sur une app bloquée).
        if is_blocked(&process, user_blocklist) {
            return Default::default();
        }
        let tokens = || user_blocklist.iter().chain(rule_tokens.clone());
        let mut place = Place::default();
        if tokens().any(|token| is_app_id(token)) {
            place.app_id = window_app_id(hwnd.0 as isize, pid);
        }
        if is_browser(&process) && tokens().any(|token| is_site(token)) {
            match window_address(hwnd.0 as isize) {
                Some(address) => place.host = host_of(&address),
                // Un site est écarté et l'adresse est illisible : dans le doute,
                // on ne lit rien.
                None if user_blocklist.iter().any(|token| is_site(token)) => {
                    return Default::default();
                }
                None => {}
            }
        }
        if user_blocklist.iter().any(|token| place.is(token)) {
            return Default::default();
        }

        // Titre de la fenêtre.
        let len = GetWindowTextLengthW(hwnd);
        let title = if len > 0 {
            let mut buf = vec![0u16; len as usize + 1];
            let n = GetWindowTextW(hwnd, &mut buf);
            if n > 0 {
                String::from_utf16_lossy(&buf[..n as usize])
            } else {
                String::new()
            }
        } else {
            String::new()
        };

        (title, process, pid, place)
    }
}

#[cfg(not(target_os = "windows"))]
fn read_foreground<'a>(
    _user_blocklist: &'a [String],
    _rule_tokens: impl Iterator<Item = &'a String> + Clone,
) -> (String, String, u32, Place) {
    Default::default()
}

/// Nom d'exécutable (minuscules) d'un PID, ou chaîne vide si illisible.
#[cfg(target_os = "windows")]
pub(crate) fn process_name(pid: u32) -> String {
    use windows::core::PWSTR;
    use windows::Win32::Foundation::CloseHandle;
    use windows::Win32::System::Threading::{
        OpenProcess, QueryFullProcessImageNameW, PROCESS_NAME_WIN32,
        PROCESS_QUERY_LIMITED_INFORMATION,
    };

    if pid == 0 {
        return String::new();
    }
    unsafe {
        let Ok(handle) = OpenProcess(PROCESS_QUERY_LIMITED_INFORMATION, false, pid) else {
            return String::new();
        };
        let mut buf = [0u16; 260];
        let mut size = buf.len() as u32;
        let ok = QueryFullProcessImageNameW(
            handle,
            PROCESS_NAME_WIN32,
            PWSTR(buf.as_mut_ptr()),
            &mut size,
        )
        .is_ok();
        let _ = CloseHandle(handle);
        if ok {
            let full = String::from_utf16_lossy(&buf[..size as usize]);
            full.rsplit(['\\', '/']).next().unwrap_or("").to_lowercase()
        } else {
            String::new()
        }
    }
}

/// Une application de réunion actuellement ouverte : `(exécutable, PID, titre)`.
pub type MeetingWindow = (String, u32, String);

/// Rappel `EnumWindows` : collecte `(pid, titre)` de chaque fenêtre VISIBLE au
/// titre non vide. Le `lparam` porte un `*mut Vec<(u32, String)>`.
#[cfg(target_os = "windows")]
unsafe extern "system" fn collect_window(
    hwnd: windows::Win32::Foundation::HWND,
    lparam: windows::Win32::Foundation::LPARAM,
) -> windows::core::BOOL {
    use windows::core::BOOL;
    use windows::Win32::UI::WindowsAndMessaging::{
        GetWindowTextLengthW, GetWindowTextW, GetWindowThreadProcessId, IsWindowVisible,
    };

    // TRUE = continuer l'énumération, quoi qu'il arrive (jamais d'arrêt anticipé).
    let keep_going = BOOL(1);
    let collected = &mut *(lparam.0 as *mut Vec<(u32, String)>);

    if !IsWindowVisible(hwnd).as_bool() {
        return keep_going;
    }
    let len = GetWindowTextLengthW(hwnd);
    if len <= 0 {
        return keep_going;
    }
    let mut buf = vec![0u16; len as usize + 1];
    let n = GetWindowTextW(hwnd, &mut buf);
    if n <= 0 {
        return keep_going;
    }
    let title = String::from_utf16_lossy(&buf[..n as usize]);

    let mut pid: u32 = 0;
    GetWindowThreadProcessId(hwnd, Some(&mut pid as *mut u32));
    if pid != 0 {
        collected.push((pid, title));
    }
    keep_going
}

/// TOUTES les applications de réunion actuellement ouvertes (pas seulement au
/// premier plan), dédupliquées par processus. Permet à l'UI de proposer un choix
/// plutôt que de dépendre du focus — donc plus de bascule Alt+Tab.
///
/// Utilise la détection LARGE [`is_meeting_window`] (fournisseurs connus +
/// onglets web génériques), et non le strict [`resolve_auto_style`], pour
/// reconnaître une réunion sur n'importe quel site. Même liste noire de
/// confidentialité. Ne panique jamais.
#[cfg(target_os = "windows")]
pub fn enumerate_meeting_apps(settings: &AppSettings) -> Vec<MeetingWindow> {
    use windows::Win32::Foundation::LPARAM;
    use windows::Win32::UI::WindowsAndMessaging::EnumWindows;

    let mut collected: Vec<(u32, String)> = Vec::new();
    unsafe {
        let _ = EnumWindows(
            Some(collect_window),
            LPARAM(&mut collected as *mut Vec<(u32, String)> as isize),
        );
    }

    // Règles personnalisées seulement si le palier les autorise (même contrat
    // que la détection de Style).
    let license_key = settings.license_key.as_deref().unwrap_or("");
    let empty = HashMap::new();
    let rules = if crate::licensing::has("custom_auto_rules", license_key, 0) {
        &settings.auto_style_rules
    } else {
        &empty
    };

    // Une entrée par PROCESSUS (nom d'exe), pas par fenêtre : une app de réunion
    // ouvre souvent plusieurs fenêtres (Zoom : « Zoom Workplace » + des fenêtres
    // internes comme « ZPToolBarParentWnd »), et un onglet web ne s'isole de
    // toute façon pas — la capture loopback prend tout le processus. On garde la
    // fenêtre au titre le plus lisible pour l'afficher.
    let mut best: HashMap<String, MeetingWindow> = HashMap::new();
    let mut order: Vec<String> = Vec::new();
    for (pid, title) in collected {
        let process = process_name(pid);
        if process.is_empty() || is_blocked(&process, &settings.auto_style_blocklist) {
            continue;
        }
        // Détection LARGE (`is_meeting_window`) : on veut lister TOUTES les
        // réunions, y compris un onglet web sur n'importe quel site.
        if !is_meeting_window(&title, &process, rules) {
            continue;
        }
        let key = process.to_lowercase();
        match best.get(&key) {
            Some((_, _, current)) => {
                if title_is_better(&title, current) {
                    best.insert(key, (process, pid, title));
                }
            }
            None => {
                order.push(key.clone());
                best.insert(key, (process, pid, title));
            }
        }
    }
    // Conserve l'ordre de première apparition (stable pour l'utilisateur).
    order.into_iter().filter_map(|k| best.remove(&k)).collect()
}

#[cfg(not(target_os = "windows"))]
pub fn enumerate_meeting_apps(_settings: &AppSettings) -> Vec<MeetingWindow> {
    Vec::new()
}

/// Application de réunion au premier plan, si c'en est bien une au sens de la
/// détection LARGE [`is_meeting_window`] (mêmes fournisseurs / onglets web que
/// le sélecteur, une seule source de vérité). Même barrière de confidentialité
/// que la détection de Style : app sur liste noire ou illisible → `None`, donc
/// aucune capture possible.
///
/// Renvoie `(nom d'exécutable, PID)`. Ne panique jamais.
pub fn foreground_meeting_target(settings: &AppSettings) -> Option<(String, u32)> {
    let (title, process, pid) = current_foreground_full(&settings.auto_style_blocklist);
    if process.is_empty() || pid == 0 {
        return None;
    }

    // Règles personnalisées seulement si le palier les autorise — même contrat
    // que `resolve_override` / `suggestion_context`.
    let license_key = settings.license_key.as_deref().unwrap_or("");
    let empty = HashMap::new();
    let rules = if crate::licensing::has("custom_auto_rules", license_key, 0) {
        &settings.auto_style_rules
    } else {
        &empty
    };

    if is_meeting_window(&title, &process, rules) {
        Some((process, pid))
    } else {
        None
    }
}

// ---------------------------------------------------------------------------
// Lecture de contexte (palier A) — lit le CONTENU texte de l'élément au premier
// plan via l'arbre d'accessibilité Windows (UI Automation), bien plus léger
// qu'une capture d'écran + OCR. Sert à ancrer la reformulation dans la situation
// (le mail auquel on répond, la conversation…). Repli `None` partout ailleurs.
// ---------------------------------------------------------------------------

/// Renvoie le texte de l'élément focalisé (champ de saisie, document ou zone
/// lue), borné à `max_chars`. Respecte la liste noire de confidentialité (mêmes
/// apps que la détection de Style : si bloquée, on n'inspecte RIEN). Défensif :
/// renvoie `None` au moindre échec, ne panique jamais, ne bloque jamais la
/// dictée. Lu à l'instant de la reformulation puis jeté (rien n'est conservé).
#[cfg(target_os = "windows")]
pub fn read_focused_context(user_blocklist: &[String], max_chars: usize) -> Option<String> {
    read_focused_context_impl(user_blocklist, max_chars, true)
}

/// Fast path used by Nova Air: UI Automation only, never OCR. OCR can occupy a
/// modest CPU for several seconds and must not consume Air's inference budget.
#[cfg(target_os = "windows")]
pub fn read_focused_context_fast(user_blocklist: &[String], max_chars: usize) -> Option<String> {
    read_focused_context_impl(user_blocklist, max_chars, false)
}

#[cfg(target_os = "windows")]
fn read_focused_context_impl(
    user_blocklist: &[String],
    max_chars: usize,
    allow_ocr: bool,
) -> Option<String> {
    use uiautomation::patterns::{UITextPattern, UIValuePattern};
    use uiautomation::UIAutomation;

    // Confidentialité : `current_foreground` renvoie un process vide si l'app est
    // sur liste noire (ou indisponible) → on n'inspecte rien. Même barrière que
    // la détection de Style.
    let (_title, process) = current_foreground(user_blocklist);
    if process.is_empty() {
        return None;
    }

    // COM peut déjà être initialisé sur ce thread ; en cas d'échec on renonce
    // simplement (pas de contexte), la dictée continue normalement.
    let automation = UIAutomation::new().ok()?;
    let element = automation.get_focused_element().ok()?;

    let cap = max_chars.min(i32::MAX as usize) as i32;
    let mut text = String::new();

    // 1) TextPattern : documents, éditeurs, zones riches (le mail lu, la
    //    conversation, le corps d'un doc) — la source la plus utile.
    if let Ok(tp) = element.get_pattern::<UITextPattern>() {
        if let Ok(range) = tp.get_document_range() {
            if let Ok(s) = range.get_text(cap) {
                text = s;
            }
        }
    }

    // 2) ValuePattern : champs simples (objet d'un mail, barre de recherche…).
    if text.trim().is_empty() {
        if let Ok(vp) = element.get_pattern::<UIValuePattern>() {
            if let Ok(s) = vp.get_value() {
                text = s;
            }
        }
    }

    // 3) Nom accessible : dernier recours (libellé du contrôle focalisé).
    if text.trim().is_empty() {
        if let Ok(name) = element.get_name() {
            text = name;
        }
    }

    let trimmed = text.trim();
    if trimmed.is_empty() && allow_ocr {
        // Palier B : accessibilité muette (apps Chromium/Electron, rendu canvas)
        // → repli OCR local sur une capture de la fenêtre au premier plan.
        return crate::screen_ocr::ocr_focused_window(max_chars);
    }

    // Borne dure : `get_text` respecte déjà `cap`, mais Value/Name non.
    Some(trimmed.chars().take(max_chars).collect())
}

/// Une sélection lue par l'accessibilité.
/// Le texte sans les blancs qui l'entourent, et ces blancs.
#[cfg(target_os = "windows")]
fn split_edges(raw: &str) -> (&str, (String, String)) {
    let text = raw.trim();
    let start = raw.len() - raw.trim_start().len();
    let end = (start + text.len()).min(raw.len());
    (text, (raw[..start].to_string(), raw[end..].to_string()))
}

#[cfg(target_os = "windows")]
pub struct ReadSelection {
    pub text: String,
    /// Les blancs autour du texte (la fin d'un paragraphe pris en entier) :
    /// « Remplacer » les remet, sinon deux paragraphes se collent.
    pub edges: (String, String),
    /// Le champ est modifiable : c'est le texte de l'élève.
    pub editable: bool,
    /// Un rectangle par ligne visible (gauche, haut, largeur, hauteur), en
    /// pixels physiques. Vide quand l'application ne les donne pas.
    pub lines: Vec<[f64; 4]>,
}

/// Le texte sélectionné et sa place à l'écran, pour la bulle de sélection. Sans presse-papiers : rien
/// n'est copié, rien n'est simulé. Même barrière de confidentialité que la
/// lecture de contexte ; jamais un champ de mot de passe ; `None` au moindre
/// doute.
#[cfg(target_os = "windows")]
pub fn read_selection(
    user_blocklist: &[String],
    max_chars: usize,
    x: i32,
    y: i32,
) -> Option<ReadSelection> {
    use uiautomation::patterns::{UITextPattern, UIValuePattern};
    use uiautomation::types::Point;
    use uiautomation::variants::SafeArray;
    use uiautomation::UIAutomation;

    let (_title, process) = current_foreground(user_blocklist);
    if process.is_empty() {
        return None;
    }
    let automation = UIAutomation::new().ok()?;
    let walker = automation.get_control_view_walker().ok()?;
    let cap = max_chars.min(i32::MAX as usize) as i32;

    // L'élément focalisé d'abord (un éditeur), puis ce qui est sous la souris
    // et ses parents (une page web, un PDF) : le premier qui a une sélection.
    let mut candidates = Vec::new();
    if let Ok(focused) = automation.get_focused_element() {
        candidates.push(focused);
    }
    if let Ok(mut element) = automation.element_from_point(Point::new(x, y)) {
        for _ in 0..6 {
            let parent = walker.get_parent(&element).ok();
            candidates.push(element);
            match parent {
                Some(next) => element = next,
                None => break,
            }
        }
    }

    for element in candidates {
        if element.is_password().unwrap_or(false) {
            return None;
        }
        let Ok(pattern) = element.get_pattern::<UITextPattern>() else {
            continue;
        };
        let Ok(ranges) = pattern.get_selection() else {
            continue;
        };
        let text = ranges
            .iter()
            .filter_map(|range| range.get_text(cap).ok())
            .collect::<Vec<_>>()
            .join("\n");
        // Word et le Bloc-notes séparent les lignes par « \r » seul.
        let raw = text.replace("\r\n", "\n").replace('\r', "\n");
        let (text, edges) = split_edges(&raw);
        if text.is_empty() {
            continue;
        }
        let editable = element
            .get_pattern::<UIValuePattern>()
            .and_then(|value| value.is_readonly())
            .map(|readonly| !readonly)
            .unwrap_or(false);
        let lines = ranges
            .iter()
            .filter_map(|range| {
                // SAFETY: appel COM sur une plage vivante ; `SafeArray` libère le tableau reçu.
                let array: SafeArray = unsafe { range.as_ref().GetBoundingRectangles() }
                    .ok()?
                    .into();
                TryInto::<Vec<f64>>::try_into(array).ok()
            })
            .flat_map(|values| {
                values
                    .chunks_exact(4)
                    .map(|v| [v[0], v[1], v[2], v[3]])
                    .collect::<Vec<_>>()
            })
            .collect();
        return Some(ReadSelection {
            text: text.chars().take(max_chars).collect(),
            edges,
            editable,
            lines,
        });
    }
    None
}

#[cfg(not(target_os = "windows"))]
pub fn read_focused_context(_user_blocklist: &[String], _max_chars: usize) -> Option<String> {
    None
}

#[cfg(not(target_os = "windows"))]
pub fn read_focused_context_fast(_user_blocklist: &[String], _max_chars: usize) -> Option<String> {
    None
}

#[cfg(test)]
mod tests {
    use super::*;

    fn no_rules() -> HashMap<String, Vec<String>> {
        HashMap::new()
    }

    #[cfg(target_os = "windows")]
    #[test]
    fn a_whole_paragraph_keeps_its_line_break() {
        let (text, edges) = split_edges(" une phrase.\n");
        assert_eq!(text, "une phrase.");
        assert_eq!(edges, (" ".to_string(), "\n".to_string()));
        assert_eq!(split_edges("  ").0, "");
    }

    #[test]
    fn detects_email_from_title() {
        assert_eq!(
            resolve_auto_style(
                "Boîte de réception (12) - moi - Gmail",
                "chrome.exe",
                &no_rules()
            ),
            "nova_style_email"
        );
    }

    #[test]
    fn detects_messages_from_process() {
        assert_eq!(
            resolve_auto_style("", "discord.exe", &no_rules()),
            "nova_style_messages"
        );
    }

    #[test]
    fn detects_prompt() {
        assert_eq!(
            resolve_auto_style("ChatGPT - Google Chrome", "chrome.exe", &no_rules()),
            "nova_style_prompt"
        );
    }

    #[test]
    fn whole_word_avoids_false_positives() {
        // « signal » (repère process-only) ne doit pas matcher dans un titre.
        assert_eq!(
            resolve_auto_style("Signal processing basics", "chrome.exe", &no_rules()),
            EVERYDAY_STYLE_ID
        );
        // « chat » ne doit pas déclencher (le repère est « google chat », entier).
        assert_eq!(
            resolve_auto_style("Le chat de la voisine", "chrome.exe", &no_rules()),
            EVERYDAY_STYLE_ID
        );
    }

    #[test]
    fn an_unrecognised_app_gets_the_everyday_style() {
        // Le mélange voulu le 01/10 : une app reconnue garde son Style (e-mail,
        // messagerie, IA…) ; partout ailleurs, l'élève écrit « au quotidien ».
        assert_eq!(resolve_auto_style("", "", &no_rules()), EVERYDAY_STYLE_ID);
        assert_eq!(EVERYDAY_STYLE_ID, "nova_style_everyday");
    }

    #[test]
    fn apps_that_do_not_render_markdown_get_plain_clean_text() {
        // « ## Réunion » et « **gras** » collés tels quels dans Word : la
        // transcription améliorée, sans balises, y est la bonne sortie.
        for (title, process) in [
            ("Rapport de stage.docx - Word", "winword.exe"),
            ("Compte rendu - Google Docs", "chrome.exe"),
            ("Sans titre - Bloc-notes", "notepad.exe"),
            ("Cours - OneNote", "onenote.exe"),
            ("Document1 - LibreOffice Writer", "soffice.bin"),
        ] {
            assert_eq!(
                resolve_auto_style(title, process, &no_rules()),
                EVERYDAY_STYLE_ID,
                "{title}"
            );
        }
        // Les applications qui affichent le Markdown gardent le Style Notes.
        assert_eq!(
            resolve_auto_style("Cours — Obsidian", "obsidian.exe", &no_rules()),
            "nova_style_notes"
        );
    }

    #[test]
    fn detects_notes_and_todo() {
        assert_eq!(
            resolve_auto_style("Mon document — Notion", "chrome.exe", &no_rules()),
            "nova_style_notes"
        );
        assert_eq!(
            resolve_auto_style("Aujourd'hui - Todoist", "chrome.exe", &no_rules()),
            "nova_style_todo"
        );
    }

    #[test]
    fn detects_meeting_before_generic_messaging() {
        assert_eq!(
            resolve_auto_style(
                "Réunion Microsoft Teams — Projet Nova",
                "teams.exe",
                &no_rules()
            ),
            "nova_style_meeting"
        );
        assert_eq!(
            resolve_auto_style("Zoom Meeting", "zoom.exe", &no_rules()),
            "nova_style_meeting"
        );
    }

    #[test]
    fn process_matching_is_whole_word() {
        // « line » (LINE messagerie) matche line.exe…
        assert_eq!(
            resolve_auto_style("", "line.exe", &no_rules()),
            "nova_style_messages"
        );
        // …mais PAS outline.exe (pas de faux positif).
        assert_eq!(
            resolve_auto_style("Plan — Outline", "outline.exe", &no_rules()),
            EVERYDAY_STYLE_ID
        );
    }

    #[test]
    fn user_rule_takes_priority() {
        let mut rules = HashMap::new();
        rules.insert("nova_style_email".to_string(), vec!["moncrm".to_string()]);
        assert_eq!(
            resolve_auto_style("MonCRM - tableau de bord", "chrome.exe", &rules),
            "nova_style_email"
        );
    }

    #[test]
    fn free_auto_only_resolves_essential_styles() {
        assert_eq!(
            resolve_auto_style_for_access(
                "Boîte de réception - Gmail",
                "chrome.exe",
                &Place::default(),
                &no_rules(),
                false,
            ),
            "nova_style_email"
        );
        assert_eq!(
            resolve_auto_style_for_access("", "discord.exe", &Place::default(), &no_rules(), false),
            DEFAULT_AUTO_STYLE_ID
        );
    }

    #[test]
    fn unlocked_auto_keeps_builtin_and_custom_styles() {
        assert_eq!(
            resolve_auto_style_for_access("", "discord.exe", &Place::default(), &no_rules(), true),
            "nova_style_messages"
        );

        let mut rules = HashMap::new();
        rules.insert("prompt_personnel".to_string(), vec!["moncrm".to_string()]);
        assert_eq!(
            resolve_auto_style_for_access("MonCRM", "chrome.exe", &Place::default(), &rules, true),
            "prompt_personnel"
        );
        assert_eq!(
            resolve_auto_style_for_access("MonCRM", "chrome.exe", &Place::default(), &rules, false),
            DEFAULT_AUTO_STYLE_ID
        );
    }

    #[test]
    fn blocklist_hides_context() {
        assert!(is_blocked("keepassxc.exe", &[]));
        assert!(is_blocked("mabanque.exe", &["mabanque".to_string()]));
        assert!(!is_blocked("chrome.exe", &[]));
    }

    #[test]
    fn picker_detects_web_meetings_on_any_site() {
        // Google Meet en onglet Chrome : titre réel souvent « Meet — abc-defg-hij »,
        // que resolve_auto_style (strict « google meet ») ne voit pas.
        assert!(is_meeting_window(
            "Meet - abc-defg-hij",
            "chrome.exe",
            &no_rules()
        ));
        assert_ne!(
            resolve_auto_style("Meet - abc-defg-hij", "chrome.exe", &no_rules()),
            MEETING_STYLE_ID
        );
        // Teams web, Webex web, Whereby, Jitsi web — marques distinctives.
        assert!(is_meeting_window(
            "Chat | Microsoft Teams",
            "msedge.exe",
            &no_rules()
        ));
        assert!(is_meeting_window(
            "Webex | Accueil",
            "firefox.exe",
            &no_rules()
        ));
        assert!(is_meeting_window(
            "whereby.com — Salle",
            "chrome.exe",
            &no_rules()
        ));
        assert!(is_meeting_window(
            "Réunion en cours",
            "brave.exe",
            &no_rules()
        ));
        // Apps natives déjà reconnues restent vraies.
        assert!(is_meeting_window("Zoom Meeting", "zoom.exe", &no_rules()));
    }

    #[test]
    fn picker_ignores_desktop_docs_with_meeting_words() {
        // « Meeting notes » dans Word (pas un navigateur) → pas une réunion.
        assert!(!is_meeting_window(
            "Meeting notes",
            "winword.exe",
            &no_rules()
        ));
        // « Rappel » / mot générique hors navigateur → pas une réunion.
        assert!(!is_meeting_window(
            "Réunion — plan",
            "notepad.exe",
            &no_rules()
        ));
        // Onglet web sans repère de réunion → pas listé.
        assert!(!is_meeting_window(
            "Facture 2024 - Google Sheets",
            "chrome.exe",
            &no_rules()
        ));
        // « outline.exe » n'est pas un navigateur malgré « ...line » — pas de
        // faux positif de is_browser.
        assert!(!is_browser("outline.exe"));
        assert!(is_browser("chrome.exe"));
        assert!(is_browser("msedge.exe"));
    }

    #[test]
    fn picker_prefers_human_window_titles() {
        // Un vrai libellé (avec espace) l'emporte sur une fenêtre interne Zoom.
        assert!(title_is_better("Zoom Workplace", "ZPToolBarParentWnd"));
        assert!(!title_is_better("ZPToolBarParentWnd", "Zoom Workplace"));
        // À humanité égale, le plus long gagne (plus informatif).
        assert!(title_is_better("Réunion — Projet Nova", "Réunion"));
        // Deux noms internes : départage par longueur, jamais de panique.
        assert!(!title_is_better("Wnd", "PopupHostWnd"));
    }

    #[test]
    fn a_chosen_site_wins_over_its_domain_and_its_browser() {
        let rules = HashMap::from([
            (
                "mail".to_string(),
                vec!["https://mail.google.com".to_string()],
            ),
            ("google".to_string(), vec!["https://google.com".to_string()]),
            ("browser".to_string(), vec!["chrome.exe".to_string()]),
            ("store".to_string(), vec!["Pub.App_x!App".to_string()]),
        ]);
        let style = |app_id: Option<&str>, host: Option<&str>| {
            let place = Place {
                app_id: app_id.map(String::from),
                host: host.map(String::from),
            };
            resolve_auto_style_for_access("Page", "chrome.exe", &place, &rules, true)
        };
        assert_eq!(style(None, Some("mail.google.com")), "mail");
        assert_eq!(style(None, Some("docs.google.com")), "google");
        assert_eq!(style(None, Some("example.fr")), "browser");
        assert_eq!(style(Some("pub.app_x!App"), None), "store");
    }
}
