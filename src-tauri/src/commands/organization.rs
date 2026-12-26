use serde::{Deserialize, Serialize};
use sha2::{Digest, Sha256};
use specta::Type;
use std::collections::HashMap;
use std::path::{Path, PathBuf};
use std::sync::atomic::{AtomicBool, Ordering};
use std::sync::Mutex;
use std::time::{Duration, Instant};
use tauri::{AppHandle, Emitter, Manager};
use tauri_plugin_store::StoreExt;

#[cfg(feature = "lab")]
use once_cell::sync::Lazy;

use crate::portable;
use crate::settings::{get_settings, write_settings};

const ORGANIZATION_CONFIG_FILENAME: &str = "campus-config.json";
const ORGANIZATION_SESSION_STORE: &str = "organization_session.json";
const ORGANIZATION_SESSION_KEY: &str = "organization_session";
#[cfg(not(feature = "lab"))]
const ORGANIZATION_CREDENTIAL_SERVICE: &str = "app.novaspeak.desktop.campus";
#[cfg(feature = "lab")]
const ORGANIZATION_CREDENTIAL_SERVICE: &str = "app.novaspeak.desktop.lab.campus";

/// Metadonnees de l'enrolement Lab. **Aucun secret ici** — voir
/// `LAB_DEVICE_CREDENTIAL_SERVICE`.
#[cfg(feature = "lab")]
const LAB_CONNECTION_STORE: &str = "lab_connection.json";
#[cfg(feature = "lab")]
const LAB_CONNECTION_KEY: &str = "lab_connection";

/// Le jeton du peripherique, dans le trousseau du systeme.
///
/// Service distinct de celui de la session Campus : ce sont deux secrets de
/// natures differentes, et se deconnecter de son organisation ne doit pas
/// effacer l'enrolement de la machine dans le Lab — ni l'inverse.
#[cfg(feature = "lab")]
const LAB_DEVICE_CREDENTIAL_SERVICE: &str = "app.novaspeak.desktop.lab.device";

pub const ORGANIZATION_SESSION_INVALID_EVENT: &str = "campus-session-invalid";
pub const ORGANIZATION_SERVER_UNREACHABLE_EVENT: &str = "campus-server-unreachable";
/// L'organisation a refusé une requête (403). L'interface vérifie sur
/// `/api/me` s'il s'agit d'une suspension : le poste ne conclut pas seul.
pub const ORGANIZATION_ACCESS_FORBIDDEN_EVENT: &str = "campus-access-forbidden";

#[derive(Serialize, Deserialize, Debug, Clone, Type)]
pub struct OrganizationConfig {
    /// Adresse du serveur — schéma historique. Vide quand la DSI déclare
    /// plutôt une organisation à découvrir.
    #[serde(default)]
    pub server_url: String,
    /// Identifiant d'organisation, pour le mode découverte. Ce n'est pas un
    /// secret : le connaître ne donne rien.
    #[serde(default)]
    pub organization_code: Option<String>,
    /// `dedicated` (défaut, schéma historique) ou `discovery`.
    #[serde(default)]
    pub bootstrap_mode: Option<String>,
    /// Nature de l'organisation : `education` ou `business`.
    ///
    /// C'est l'**amorçage** de la nature du tenant — ce que le déploiement
    /// annonce avant toute authentification. `/api/me` reste l'autorité une
    /// fois le membre connecté. Absent d'un serveur plus ancien, et le repli
    /// historique `education` s'applique alors côté poste.
    #[serde(default)]
    pub organization_type: Option<String>,
    #[serde(default)]
    pub organization: Option<ConfiguredOrganization>,
    #[serde(default)]
    pub capabilities: Option<OrganizationCapabilitiesConfig>,
    #[serde(default)]
    pub education_mode: Option<String>,
    /// `external_ai_provider` quand le serveur passe par une IA en ligne : le
    /// poste le dit à l'élève (n° 59).
    #[serde(default)]
    pub processing_location: Option<String>,
    #[serde(default)]
    pub ai_skills: Option<OrganizationAiSkillsPolicyConfig>,
    #[serde(default)]
    pub auth_methods: Option<Vec<String>>,
    #[serde(default)]
    pub privacy: Option<OrganizationPrivacyConfig>,
}

#[derive(Serialize, Deserialize, Debug, Clone, Type)]
#[serde(rename_all = "camelCase")]
pub struct OrganizationAiSkillsPolicyConfig {
    #[serde(default)]
    pub enabled: Option<bool>,
    #[serde(default)]
    pub required: Option<bool>,
    #[serde(default)]
    pub track_progress: Option<bool>,
}

#[derive(Serialize, Deserialize, Debug, Clone, Type)]
#[serde(rename_all = "camelCase")]
pub struct ConfiguredOrganization {
    pub id: String,
    pub name: String,
    #[serde(default)]
    pub short_name: Option<String>,
    #[serde(default)]
    pub organization_name: Option<String>,
    #[serde(default)]
    pub role: Option<String>,
    #[serde(default)]
    pub cohort: Option<String>,
    #[serde(default = "default_managed")]
    pub managed: bool,
    #[serde(default)]
    pub branding: Option<OrganizationBrandingConfig>,
    #[serde(default)]
    pub support: Option<OrganizationSupportConfig>,
}

fn default_managed() -> bool {
    true
}

#[derive(Serialize, Deserialize, Debug, Clone, Type)]
#[serde(rename_all = "camelCase")]
pub struct OrganizationBrandingConfig {
    #[serde(default)]
    pub logo_url: Option<String>,
    #[serde(default)]
    pub accent_color: Option<String>,
}

#[derive(Serialize, Deserialize, Debug, Clone, Type)]
pub struct OrganizationSupportConfig {
    #[serde(default)]
    pub email: Option<String>,
    #[serde(default)]
    pub website: Option<String>,
}

#[derive(Serialize, Deserialize, Debug, Clone, Type)]
#[serde(rename_all = "camelCase")]
pub struct OrganizationCapabilitiesConfig {
    #[serde(default)]
    pub dictation: Option<bool>,
    #[serde(default)]
    pub rewrite: Option<bool>,
    #[serde(default)]
    pub styles: Option<bool>,
    #[serde(default)]
    pub file_transcription: Option<bool>,
    #[serde(default)]
    pub commands: Option<bool>,
    #[serde(default)]
    pub dictionary: Option<bool>,
    #[serde(default)]
    pub snippets: Option<bool>,
    #[serde(default)]
    pub formatting_rules: Option<bool>,
    #[serde(default)]
    pub screen_context: Option<bool>,
    #[serde(default)]
    pub cloud_inference: Option<bool>,
    #[serde(default)]
    pub engineering_notes: Option<bool>,
    #[serde(default)]
    pub ai_skills: Option<bool>,
    #[serde(default)]
    pub personalization: Option<bool>,
}

#[derive(Serialize, Deserialize, Debug, Clone, Type)]
#[serde(rename_all = "camelCase")]
pub struct OrganizationPrivacyConfig {
    #[serde(default)]
    pub verified: Option<bool>,
    #[serde(default)]
    pub content_retention: Option<String>,
    #[serde(default)]
    pub usage_counters: Option<String>,
    #[serde(default)]
    pub infrastructure: Option<String>,
}

#[derive(Serialize, Deserialize, Debug, Clone, Type)]
pub struct OrganizationSession {
    pub server_url: String,
    pub email: String,
    /// Identifiant d'organisation, quand il est connu.
    ///
    /// Il sert de **périmètre du trousseau** : voir `credential_username`.
    /// Absent des sessions créées avant la découverte, d'où l'`Option`.
    #[serde(default)]
    pub organization: Option<String>,
}

#[derive(Serialize, Deserialize, Debug, Clone)]
struct StoredOrganizationSession {
    server_url: String,
    email: String,
    #[serde(default, skip_serializing_if = "Option::is_none")]
    organization: Option<String>,
    /// Legacy field used only to migrate sessions created before secure storage.
    #[serde(default, skip_serializing_if = "Option::is_none")]
    token: Option<String>,
}

#[derive(Debug, Clone)]
pub struct OrganizationCredentials {
    pub session: OrganizationSession,
    token: String,
}

impl std::ops::Deref for OrganizationCredentials {
    type Target = OrganizationSession;

    fn deref(&self) -> &Self::Target {
        &self.session
    }
}

/// État runtime indiquant si le frontend a été buildé en mode campus.
#[derive(Default)]
pub struct OrganizationState {
    pub enabled: AtomicBool,
}

/// Connexion a un Lab : l'adresse, le certificat epingle, le jeton du
/// peripherique.
///
/// ## Ce qui est secret, et ce qui ne l'est pas
///
/// Le jeton d'acces est un secret : il authentifie la machine aupres du
/// serveur. Il ne quitte jamais le trousseau du systeme — jamais de JSON,
/// jamais de fichier de configuration, jamais de journal.
///
/// Le certificat, lui, **n'est pas un secret** : le serveur le presente a tout
/// client lors de chaque poignee de main TLS. L'epingler protege l'integrite de
/// la liaison, pas la confidentialite du certificat. Il est donc conserve en
/// clair aux cotes de l'adresse — quiconque peut lire ce fichier peut deja
/// observer le certificat sur le reseau, et ne peut toujours pas s'authentifier
/// sans le jeton.
///
/// ## Pourquoi cela a change
///
/// Cette connexion ne vivait qu'en memoire. Apres un redemarrage, Nova Lab
/// perdait donc le certificat, la liaison TLS echouait, et le poste retombait
/// en mode local alors qu'il etait correctement enrole. La commodite n'etait
/// pas le probleme ; l'enrolement devenait simplement inutilisable.
#[cfg(feature = "lab")]
#[derive(Clone, PartialEq, Eq)]
pub(crate) struct LabConnection {
    pub endpoint: String,
    pub certificate_der: Vec<u8>,
    pub device_token: String,
}

/// `Debug` ecrit a la main, et volontairement opaque.
///
/// `assert_eq!` en a besoin, et un `derive` l'aurait donne — en imprimant le
/// jeton du peripherique en clair au premier `{:?}`. Le jeton ne doit jamais
/// atteindre un journal ; la seule facon de s'en assurer est qu'il ne soit
/// **pas imprimable**, plutot que de compter sur personne pour ne jamais
/// formater cette structure. Meme raison, meme forme que
/// `crate::lab_tls::PinnedIdentityVerifier`.
#[cfg(feature = "lab")]
impl std::fmt::Debug for LabConnection {
    fn fmt(&self, f: &mut std::fmt::Formatter<'_>) -> std::fmt::Result {
        f.write_str("LabConnection { endpoint: [REDACTED], certificate_der: [REDACTED], device_token: [REDACTED] }")
    }
}

/// La part publique, telle qu'elle est ecrite sur le disque.
#[cfg(feature = "lab")]
#[derive(Serialize, Deserialize, Debug, Clone, PartialEq, Eq)]
pub(crate) struct LabConnectionRecord {
    pub endpoint: String,
    /// Certificat du serveur (DER), en base64. Public par nature.
    pub certificate_b64: String,
}

#[cfg(feature = "lab")]
static LAB_CONNECTION: Lazy<Mutex<Option<LabConnection>>> = Lazy::new(|| Mutex::new(None));

#[cfg(feature = "lab")]
pub(crate) fn set_lab_connection(connection: LabConnection) -> Result<(), String> {
    // Derniere porte avant l'etat du poste : ce qui passe ici est ce que
    // `organization_request_client_with_timeout` utilisera sans plus rien verifier.
    validate_device_token(&connection.device_token)?;
    let mut stored = LAB_CONNECTION
        .lock()
        .map_err(|_| "LAB_CONNECTION_STATE_UNAVAILABLE".to_string())?;
    *stored = Some(connection);
    Ok(())
}

#[cfg(feature = "lab")]
fn current_lab_connection() -> Option<LabConnection> {
    LAB_CONNECTION.lock().ok()?.clone()
}

/// Ce poste est-il reellement enrole dans un Lab ?
///
/// L'interface retenait la reponse dans un indicateur local, ecrit a
/// l'enrolement. Un indicateur ne peut pas savoir que le secret qu'il resume a
/// disparu : apres une desinstallation, un nettoyage du trousseau ou une
/// version qui ne persistait rien, il continuait d'affirmer « enrole » et
/// masquait l'ecran qui aurait permis de se reenroler. La seule autorite est
/// donc ici, pas dans le navigateur.
#[cfg(feature = "lab")]
#[tauri::command]
#[specta::specta]
pub fn lab_connection_active() -> bool {
    current_lab_connection().is_some()
}

/// Separe le secret du reste. C'est la frontiere que le reste du module ne doit
/// jamais franchir : tout ce qui part vers un fichier passe par `LabConnectionRecord`.
#[cfg(feature = "lab")]
pub(crate) fn split_lab_connection(connection: &LabConnection) -> (LabConnectionRecord, String) {
    use base64::Engine as _;
    (
        LabConnectionRecord {
            endpoint: connection.endpoint.clone(),
            certificate_b64: base64::engine::general_purpose::STANDARD
                .encode(&connection.certificate_der),
        },
        connection.device_token.clone(),
    )
}

/// Ce qu'un jeton de peripherique doit etre pour pouvoir servir.
///
/// Deux conditions, et il en faut bien deux.
///
/// `HeaderValue::from_str` ecarte ce qui casserait le cadrage des en-tetes :
/// retour chariot, saut de ligne, caracteres de controle. Il ne suffit pas.
/// Sa regle est `b >= 32 && b != 127`, donc **tout octet non-ASCII lui
/// convient** — l'`obs-text` que la RFC 9110 tolere par heritage. Un jeton de
/// peripherique n'a aucune raison d'en contenir, et un octet non-ASCII y est
/// bien plus probablement le signe d'un stockage corrompu ou d'un mauvais
/// encodage que d'un jeton legitime. L'appartenance a l'ASCII est donc exigee
/// separement.
///
/// ## Pourquoi valider a l'entree, et non a l'usage
///
/// Le jeton ne venait que du serveur, en memoire, et disparaissait a la
/// fermeture. Depuis que l'enrolement est memorise, il revient du trousseau du
/// systeme au demarrage : son contenu n'est plus sous notre controle. Or le
/// seul endroit qui le controlait etait `lab_device_headers`, au moment de
/// batir la requete — trop tard pour faire autre chose que paniquer, c'est-a-
/// dire tuer l'application pour une valeur qui ne concerne qu'un poste.
///
/// Valider ici rend l'echec local et reparable : le jeton n'est jamais ecrit,
/// jamais installe, et le poste se retrouve simplement non enrole.
#[cfg(feature = "lab")]
pub(crate) fn validate_device_token(device_token: &str) -> Result<(), String> {
    if device_token.trim().is_empty() {
        return Err("LAB_DEVICE_TOKEN_MISSING".to_string());
    }
    if !device_token.is_ascii() {
        return Err("LAB_DEVICE_TOKEN_INVALID".to_string());
    }
    // La valeur construite est jetee : seule sa reussite nous interesse. Un
    // jeton qui echoue ici ne pourrait jamais partir sur le fil.
    reqwest::header::HeaderValue::from_str(device_token)
        .map_err(|_| "LAB_DEVICE_TOKEN_INVALID".to_string())?;
    Ok(())
}

/// Recompose la connexion a partir de ses deux moities.
#[cfg(feature = "lab")]
pub(crate) fn join_lab_connection(
    record: &LabConnectionRecord,
    device_token: &str,
) -> Result<LabConnection, String> {
    use base64::Engine as _;
    // Porte d'entree du jeton relu depuis le trousseau.
    validate_device_token(device_token)?;
    let certificate_der = base64::engine::general_purpose::STANDARD
        .decode(&record.certificate_b64)
        .map_err(|_| "LAB_CERTIFICATE_INVALID".to_string())?;
    // Un certificat qui ne se relit pas ne protegerait plus rien : mieux vaut
    // refuser la restauration et redemander une invitation.
    reqwest::Certificate::from_der(&certificate_der)
        .map_err(|_| "LAB_CERTIFICATE_INVALID".to_string())?;
    Ok(LabConnection {
        endpoint: record.endpoint.clone(),
        certificate_der,
        device_token: device_token.to_string(),
    })
}

/// En-tetes portant l'identite du peripherique.
#[cfg(feature = "lab")]
fn lab_device_headers(connection: &LabConnection) -> Result<reqwest::header::HeaderMap, String> {
    let mut headers = reqwest::header::HeaderMap::new();
    let value = connection
        .device_token
        .parse()
        .map_err(|_| "LAB_DEVICE_TOKEN_INVALID".to_string())?;
    headers.insert("X-Nova-Lab-Device", value);
    Ok(headers)
}

/// Ce qu'il faut pour parler a un Lab : l'identite du peripherique et le
/// transport epingle. Les deux peuvent echouer ; les reunir ici evite d'avoir
/// a traiter cet echec deux fois sur le chemin de la requete.
#[cfg(feature = "lab")]
fn lab_transport(
    connection: &LabConnection,
) -> Result<(reqwest::header::HeaderMap, rustls::ClientConfig), String> {
    let device_headers = lab_device_headers(connection)?;
    let tls = crate::lab_tls::pinned_client_config(connection.certificate_der.clone())?;
    Ok((device_headers, tls))
}

#[cfg(feature = "lab")]
fn lab_credential_entry(endpoint: &str) -> Result<keyring::Entry, String> {
    let username = format!(
        "{:x}",
        Sha256::digest(normalize_base_url(endpoint).as_bytes())
    );
    keyring::Entry::new(LAB_DEVICE_CREDENTIAL_SERVICE, &username)
        .map_err(|e| format!("secure credential store unavailable: {e}"))
}

#[cfg(feature = "lab")]
fn lab_connection_store(
    app: &AppHandle,
) -> Result<std::sync::Arc<tauri_plugin_store::Store<tauri::Wry>>, String> {
    app.store(portable::store_path(LAB_CONNECTION_STORE))
        .map_err(|e| e.to_string())
}

/// Retient l'enrolement : le jeton au trousseau, le reste sur le disque.
///
/// Si l'ecriture des metadonnees echoue, le jeton est retire : mieux vaut un
/// enrolement absent qu'un secret orphelin que plus rien ne reference.
#[cfg(feature = "lab")]
pub(crate) fn save_lab_connection(
    app: &AppHandle,
    connection: LabConnection,
) -> Result<(), String> {
    // Avant toute ecriture : un jeton non conforme ne doit pas atteindre le
    // trousseau, sans quoi chaque demarrage suivant aurait a le rejeter.
    validate_device_token(&connection.device_token)?;

    let (record, device_token) = split_lab_connection(&connection);
    let entry = lab_credential_entry(&record.endpoint)?;
    entry
        .set_password(&device_token)
        .map_err(|e| format!("failed to protect lab credential: {e}"))?;

    let store = lab_connection_store(app)?;
    let persisted = (|| -> Result<(), String> {
        store.set(
            LAB_CONNECTION_KEY,
            serde_json::to_value(&record).map_err(|e| e.to_string())?,
        );
        store.save().map_err(|e| e.to_string())
    })();
    if let Err(error) = persisted {
        let _ = entry.delete_credential();
        return Err(error);
    }

    set_lab_connection(connection)
}

/// Recharge l'enrolement au demarrage. `Ok(false)` quand il n'y en a pas.
#[cfg(feature = "lab")]
pub(crate) fn restore_lab_connection(app: &AppHandle) -> Result<bool, String> {
    let store = lab_connection_store(app)?;
    let Some(value) = store.get(LAB_CONNECTION_KEY) else {
        return Ok(false);
    };
    if value.is_null() {
        return Ok(false);
    }
    let record: LabConnectionRecord = serde_json::from_value(value).map_err(|e| e.to_string())?;
    let entry = lab_credential_entry(&record.endpoint)?;
    let device_token = match entry.get_password() {
        Ok(token) => token,
        // Metadonnees sans secret : l'enrolement n'est plus utilisable. On
        // nettoie plutot que de laisser une adresse pointer vers rien.
        Err(keyring::Error::NoEntry) => {
            let _ = forget_lab_connection(app);
            return Ok(false);
        }
        Err(other) => return Err(format!("failed to read lab credential: {other}")),
    };
    let connection = match join_lab_connection(&record, &device_token) {
        Ok(connection) => connection,
        Err(error) => {
            let _ = forget_lab_connection(app);
            return Err(error);
        }
    };
    set_lab_connection(connection)?;
    Ok(true)
}

/// Abandonne l'enrolement en memoire, sans toucher au disque.
///
/// Le nettoyage du disque et du trousseau reclame un `AppHandle` que tous les
/// appelants n'ont pas. Il n'est pas perdu pour autant : au prochain
/// demarrage, `restore_lab_connection` rejettera la meme connexion et
/// appellera `forget_lab_connection`, qui, lui, efface tout.
#[cfg(feature = "lab")]
fn drop_lab_connection() {
    if let Ok(mut stored) = LAB_CONNECTION.lock() {
        *stored = None;
    }
}

/// Efface l'enrolement : secret d'abord, metadonnees ensuite, memoire enfin.
#[cfg(feature = "lab")]
pub(crate) fn forget_lab_connection(app: &AppHandle) -> Result<(), String> {
    let store = lab_connection_store(app)?;
    if let Some(value) = store.get(LAB_CONNECTION_KEY) {
        if let Ok(record) = serde_json::from_value::<LabConnectionRecord>(value) {
            if let Ok(entry) = lab_credential_entry(&record.endpoint) {
                if let Err(error) = entry.delete_credential() {
                    if !matches!(error, keyring::Error::NoEntry) {
                        return Err(format!("failed to delete lab credential: {error}"));
                    }
                }
            }
        }
    }
    store.delete(LAB_CONNECTION_KEY);
    store.save().map_err(|e| e.to_string())?;
    drop_lab_connection();
    Ok(())
}

/// Active ou désactive la logique campus côté backend.
#[tauri::command]
#[specta::specta]
pub fn set_organization_mode(enabled: bool, app: AppHandle) -> Result<(), String> {
    if let Some(state) = app.try_state::<OrganizationState>() {
        state.enabled.store(enabled, Ordering::Relaxed);
    }
    crate::licensing::set_organization_enabled(enabled);
    // La stratégie machine est lue ici, au passage en mode Organization : la
    // DSI peut interdire le repli Personal d'un poste sans session.
    crate::licensing::set_personal_fallback_allowed(crate::deployment::personal_fallback_allowed(
        crate::deployment::read_personal_fallback_policy(),
    ));
    Ok(())
}

/// Le poste refuse une dictée faute de connexion : la DSI interdit le repli
/// Personal et aucune session n'est ouverte. L'interface ramène la fenêtre, où
/// la connexion attend.
pub const ORGANIZATION_SIGN_IN_REQUIRED_EVENT: &str = "campus-sign-in-required";

/// Le poste refuse une dictée : l'organisation a suspendu ce membre.
/// L'interface ramène la fenêtre, où l'écran de suspension l'explique.
pub const ORGANIZATION_ACCESS_SUSPENDED_EVENT: &str = "campus-access-suspended";

/// L'organisation a suspendu ce membre, ou l'a rétabli.
///
/// Suspendu, le poste ne dicte plus du tout — aucun repli Personal — et
/// l'interface affiche un écran bloquant. La session reste, rien n'est
/// supprimé, et l'édition du poste ne change pas.
#[tauri::command]
#[specta::specta]
pub fn set_organization_suspended(suspended: bool) -> Result<(), String> {
    crate::licensing::set_organization_suspended(suspended);
    Ok(())
}

pub fn is_organization_enabled(app: &AppHandle) -> bool {
    app.try_state::<OrganizationState>()
        .map(|state| state.enabled.load(Ordering::Relaxed))
        .unwrap_or(false)
}

/// Répertoire de configuration **à l'échelle de la machine**, déposé par la DSI.
///
/// Sur Windows, `%ProgramData%\Nova` est l'emplacement prévu par le système pour
/// une donnée d'application commune à tous les comptes : lisible par un
/// utilisateur standard, modifiable seulement par un administrateur, et situé
/// hors du répertoire d'installation — donc préservé par une mise à jour de
/// Nova. Un déploiement Intune ou GPO y écrit une fois pour le poste, là où un
/// fichier dans le profil devrait être recopié pour chaque étudiant.
#[cfg(windows)]
fn machine_config_dir() -> Option<PathBuf> {
    std::env::var_os("ProgramData").map(|dir| PathBuf::from(dir).join("Nova"))
}

#[cfg(target_os = "macos")]
fn machine_config_dir() -> Option<PathBuf> {
    Some(PathBuf::from("/Library/Application Support/Nova"))
}

#[cfg(all(unix, not(target_os = "macos")))]
fn machine_config_dir() -> Option<PathBuf> {
    Some(PathBuf::from("/etc/nova"))
}

/// Choisit la configuration Campus à lire, de la plus gérée à la moins gérée.
///
/// 1. la configuration machine, déployée par la DSI ;
/// 2. le fichier à côté de l'exécutable — l'emplacement historique, conservé
///    pour les postes déjà déployés ainsi que pour l'installation portable, qui
///    n'a par définition aucune configuration machine ;
/// 3. rien : l'utilisateur saisit lui-même l'adresse du serveur.
///
/// Aucune adresse n'est codée en dur : sans fichier, Nova ne connaît aucun
/// établissement.
fn resolve_organization_config_path(machine_dir: Option<&Path>, exe_dir: &Path) -> Option<PathBuf> {
    let managed = machine_dir.map(|dir| dir.join(ORGANIZATION_CONFIG_FILENAME));
    if let Some(path) = managed.filter(|path| path.is_file()) {
        return Some(path);
    }

    let beside_executable = exe_dir.join(ORGANIZATION_CONFIG_FILENAME);
    beside_executable.is_file().then_some(beside_executable)
}

/// Lit la configuration Campus déposée par l'IT. Voir `resolve_organization_config_path`.
#[tauri::command]
#[specta::specta]
pub fn get_organization_config() -> Result<Option<OrganizationConfig>, String> {
    let exe_path = std::env::current_exe().map_err(|e| e.to_string())?;
    let exe_dir = exe_path
        .parent()
        .ok_or("Could not determine executable directory")?;

    let machine_dir = machine_config_dir();
    let Some(config_path) = resolve_organization_config_path(machine_dir.as_deref(), exe_dir)
    else {
        return Ok(None);
    };

    let content = std::fs::read_to_string(&config_path).map_err(|e| e.to_string())?;
    let config: OrganizationConfig = serde_json::from_str(&content).map_err(|e| e.to_string())?;
    Ok(Some(config))
}

fn organization_session_store(
    app: &AppHandle,
) -> Result<std::sync::Arc<tauri_plugin_store::Store<tauri::Wry>>, String> {
    app.store(portable::store_path(ORGANIZATION_SESSION_STORE))
        .map_err(|e| e.to_string())
}

/// Emplacement de la session dans le trousseau du système.
///
/// ## Pourquoi l'organisation plutôt que l'adresse
///
/// Cette clé était dérivée de l'adresse du serveur. C'était correct tant qu'une
/// organisation avait une adresse fixe — mais une organisation doit pouvoir
/// déménager, et la découverte rend ce déménagement banal. Avec l'ancienne
/// clé, un changement d'adresse **perdait silencieusement la session** : le
/// poste redemandait une connexion sans que personne comprenne pourquoi.
///
/// La clé suit donc l'identité de l'organisation, qui ne change pas quand son
/// hébergement change.
///
/// ## Compatibilité
///
/// Les sessions créées avant la découverte n'ont pas d'organisation : elles
/// gardent la clé dérivée de l'adresse, et continuent de fonctionner. Aucune
/// migration forcée, aucune reconnexion imposée.
fn credential_username(session: &OrganizationSession) -> String {
    let scope = match session.organization.as_deref().map(str::trim) {
        Some(organization) if !organization.is_empty() => organization.to_string(),
        _ => normalize_base_url(&session.server_url),
    };
    let identity = format!("{}|{}", scope, session.email);
    format!("{:x}", Sha256::digest(identity.as_bytes()))
}

fn credential_entry(session: &OrganizationSession) -> Result<keyring::Entry, String> {
    keyring::Entry::new(
        ORGANIZATION_CREDENTIAL_SERVICE,
        &credential_username(session),
    )
    .map_err(|e| format!("secure credential store unavailable: {e}"))
}

fn persist_session_metadata(app: &AppHandle, session: &OrganizationSession) -> Result<(), String> {
    let store = organization_session_store(app)?;
    let stored = StoredOrganizationSession {
        server_url: session.server_url.clone(),
        email: session.email.clone(),
        organization: session.organization.clone(),
        token: None,
    };
    store.set(
        ORGANIZATION_SESSION_KEY,
        serde_json::to_value(stored).map_err(|e| e.to_string())?,
    );
    store.save().map_err(|e| e.to_string())
}

pub(crate) fn save_organization_credentials(
    app: &AppHandle,
    session: OrganizationSession,
    token: String,
) -> Result<(), String> {
    let entry = credential_entry(&session)?;
    entry
        .set_password(&token)
        .map_err(|e| format!("failed to protect campus credential: {e}"))?;
    if let Err(error) = persist_session_metadata(app, &session) {
        let _ = entry.delete_credential();
        return Err(error);
    }
    crate::licensing::set_organization_signed_in(true);

    Ok(())
}

fn load_organization_credentials(
    app: &AppHandle,
) -> Result<Option<OrganizationCredentials>, String> {
    let store = organization_session_store(app)?;
    let Some(value) = store.get(ORGANIZATION_SESSION_KEY) else {
        return Ok(None);
    };
    if value.is_null() {
        return Ok(None);
    }

    let stored: StoredOrganizationSession =
        serde_json::from_value(value).map_err(|e| e.to_string())?;
    let session = OrganizationSession {
        server_url: stored.server_url,
        email: stored.email,
        organization: stored.organization,
    };
    let entry = credential_entry(&session)?;

    // One-time migration from the previous plaintext tauri-store record.
    let token = if let Some(legacy_token) = stored.token {
        entry
            .set_password(&legacy_token)
            .map_err(|e| format!("failed to migrate campus credential: {e}"))?;
        persist_session_metadata(app, &session)?;
        legacy_token
    } else {
        entry.get_password().map_err(|e| match e {
            keyring::Error::NoEntry => "campus credential is missing".to_string(),
            other => format!("failed to read campus credential: {other}"),
        })?
    };

    Ok(Some(OrganizationCredentials { session, token }))
}

#[tauri::command]
#[specta::specta]
pub fn load_organization_session(app: AppHandle) -> Result<Option<OrganizationSession>, String> {
    let session = load_organization_credentials(&app)?.map(|credentials| credentials.session);
    // Relue au lancement : c'est ici que le poste apprend s'il est encore
    // connecté. Une erreur de trousseau, elle, ne tranche rien — elle ne doit
    // pas faire apparaître une offre payante à un membre connecté.
    crate::licensing::set_organization_signed_in(session.is_some());
    Ok(session)
}

#[tauri::command]
#[specta::specta]
pub fn clear_organization_session(app: AppHandle) -> Result<(), String> {
    let store = organization_session_store(&app)?;
    if let Some(value) = store.get(ORGANIZATION_SESSION_KEY) {
        if !value.is_null() {
            if let Ok(stored) = serde_json::from_value::<StoredOrganizationSession>(value) {
                let session = OrganizationSession {
                    server_url: stored.server_url,
                    email: stored.email,
                    organization: stored.organization,
                };
                if let Ok(entry) = credential_entry(&session) {
                    if let Err(error) = entry.delete_credential() {
                        if !matches!(error, keyring::Error::NoEntry) {
                            return Err(format!("failed to delete campus credential: {error}"));
                        }
                    }
                }
            }
        }
    }
    store.delete(ORGANIZATION_SESSION_KEY);
    // Sans session, l'organisation ne débloque plus rien : Personal.
    crate::licensing::set_organization_signed_in(false);
    store.save().map_err(|e| e.to_string())?;
    Ok(())
}

/// Marque l'onboarding comme terminé sans toucher à la session campus.
#[tauri::command]
#[specta::specta]
pub fn complete_organization_onboarding(app: AppHandle) -> Result<(), String> {
    let mut settings = get_settings(&app);
    settings.onboarding_completed = true;
    write_settings(&app, settings);
    Ok(())
}

/// Efface la session et notifie le frontend qu'il faut retourner à l'onboarding.
pub fn clear_organization_session_and_notify(app: &AppHandle) {
    let _ = clear_organization_session(app.clone());
    // Le serveur a rejete cette identite : garder le jeton du peripherique
    // laisserait un secret que plus rien ne peut utiliser.
    #[cfg(feature = "lab")]
    let _ = forget_lab_connection(app);
    let _ = app.emit(ORGANIZATION_SESSION_INVALID_EVENT, ());
}

#[derive(Serialize, Deserialize, Debug, Clone, Type)]
pub struct OrganizationAuthRequestResponse {
    pub sent: bool,
}

#[derive(Serialize, Deserialize, Debug, Clone, Type)]
pub struct OrganizationEntraStartResponse {
    pub flow_id: String,
    pub user_code: String,
    pub verification_uri: String,
    pub verification_uri_complete: Option<String>,
    pub expires_in: i64,
    pub interval: i64,
    pub message: String,
}

#[derive(Serialize, Deserialize, Debug, Clone, Type)]
pub struct OrganizationEntraPollResponse {
    pub status: String,
    pub email: Option<String>,
    pub retry_after: Option<i64>,
}

#[derive(Deserialize)]
struct OrganizationEntraPollServerResponse {
    status: String,
    email: Option<String>,
    token: Option<String>,
    retry_after: Option<i64>,
}

#[derive(Deserialize)]
struct OrganizationTokenResponse {
    token: String,
}

/// Groupe annoncé par le serveur (promo, filière, équipe, service).
#[derive(Serialize, Deserialize, Debug, Clone, Type)]
pub struct OrganizationGroup {
    pub id: String,
    pub label: String,
    pub source: String,
    #[serde(default)]
    pub external_group_id: Option<String>,
}

/// Appartenance du membre à l'organisation, telle que le serveur la décide.
#[derive(Serialize, Deserialize, Debug, Clone, Type)]
pub struct OrganizationMembership {
    #[serde(default)]
    pub member_type: Option<String>,
    #[serde(default)]
    pub security_role: Option<String>,
    #[serde(default)]
    pub groups: Option<Vec<OrganizationGroup>>,
    /// Faux quand l'organisation masque au membre ses groupes.
    #[serde(default)]
    pub groups_visible: Option<bool>,
    #[serde(default)]
    pub status: Option<String>,
}

/// Mode d'authentification employé. Le sujet externe n'est pas transmis au
/// poste : il n'en a aucun usage.
#[derive(Serialize, Deserialize, Debug, Clone, Type)]
pub struct OrganizationIdentityInfo {
    #[serde(default)]
    pub provider: Option<String>,
    #[serde(default)]
    pub has_external_identity: Option<bool>,
}

/// Réponse de `GET /api/me`.
///
/// Les quatre premiers champs sont le contrat historique ; tout le reste est
/// **optionnel**, parce qu'un serveur d'établissement plus ancien que le poste
/// est un cas normal. `organization` reste une **chaîne** — le nom d'affichage :
/// en faire un objet casserait chaque poste déjà déployé.
#[derive(Serialize, Deserialize, Debug, Clone, Type)]
pub struct OrganizationMeResponse {
    pub email: String,
    pub role: String,
    pub cohort: String,
    /// Nom de l'établissement, déduit côté serveur du domaine de l'adresse.
    /// Absent des anciennes réponses : `default` évite de casser la
    /// désérialisation contre un serveur non mis à jour.
    #[serde(default)]
    pub organization: String,
    /// `None` avec un serveur antérieur au contrat étendu.
    #[serde(default)]
    pub contract_version: Option<i32>,
    #[serde(default)]
    pub user_id: Option<String>,
    /// Identifiant de tenant immuable, attribué par le serveur.
    #[serde(default)]
    pub organization_id: Option<String>,
    #[serde(default)]
    pub organization_type: Option<String>,
    #[serde(default)]
    pub membership: Option<OrganizationMembership>,
    #[serde(default)]
    pub identity: Option<OrganizationIdentityInfo>,
    /// Capacités déclarées par l'organisation. Ne peut jamais fermer une
    /// capacité du Nova Core — voir `src/lib/organization/resolve.ts`.
    #[serde(default)]
    pub capabilities: Option<Vec<String>>,
    /// Bornes fixées par l'organisation. Absentes d'un serveur plus ancien :
    /// aucune limite ne s'applique alors.
    #[serde(default)]
    pub limits: Option<OrganizationLimits>,
    /// Catégories du Nova Core que l'organisation a fermées, nommées
    /// explicitement. Sans ce champ, serde l'écartait et aucune fermeture
    /// n'atteignait l'interface.
    #[serde(default)]
    pub closed_capabilities: Option<Vec<String>>,
    /// Styles que l'organisation a désactivés. Absent d'un serveur plus ancien :
    /// aucun Style n'est alors désactivé.
    #[serde(default)]
    pub style_policy: Option<OrganizationStylePolicy>,
    /// Durée de conservation des dictées sur le poste, fixée par l'école.
    /// Absente d'un serveur plus ancien : chacun choisit.
    #[serde(default)]
    pub past_dictations: Option<OrganizationPastDictations>,
    /// Rapports de plantage (5.2). Absent d'un serveur plus ancien : ouverts.
    #[serde(default)]
    pub crash_reports: Option<OrganizationCrashReports>,
}

#[derive(Serialize, Deserialize, Debug, Clone, Type)]
pub struct OrganizationPastDictations {
    /// Jours de conservation, dictées gardées comprises ; 0 : chacun choisit.
    #[serde(default)]
    pub days: Option<u32>,
}

#[derive(Serialize, Deserialize, Debug, Clone, Type)]
pub struct OrganizationCrashReports {
    pub enabled: bool,
}

#[derive(Serialize, Deserialize, Debug, Clone, Type)]
pub struct OrganizationStylePolicy {
    /// Identifiants des Styles désactivés — intégrés ou d'organisation.
    #[serde(default)]
    pub disabled_style_ids: Vec<String>,
}

#[derive(Serialize, Deserialize, Debug, Clone, Type)]
pub struct OrganizationLimits {
    /// Durée maximale d'une dictée, en secondes.
    #[serde(default)]
    pub max_dictation_seconds: Option<u32>,
}

fn organization_client_no_auth() -> reqwest::Client {
    organization_request_client(None)
}

async fn parse_error_text(response: reqwest::Response) -> String {
    let status = response.status();
    let text = response.text().await.unwrap_or_default();
    if let Ok(value) = serde_json::from_str::<serde_json::Value>(&text) {
        if let Some(detail) = value.get("detail").and_then(|v| v.as_str()) {
            return format!("HTTP {}: {}", status, detail);
        }
    }
    if text.is_empty() {
        return format!("HTTP {}", status);
    }
    format!("HTTP {}: {}", status, text)
}

/// Vérifie la réponse d'une commande authentifiée : si le serveur a révoqué la
/// session (401), on efface la session locale et on notifie le frontend pour
/// qu'il retourne à l'onboarding. Renvoie la réponse consommable sinon.
async fn handle_authed_response(
    app: &AppHandle,
    response: reqwest::Response,
) -> Result<reqwest::Response, String> {
    if response.status() == reqwest::StatusCode::UNAUTHORIZED {
        clear_organization_session_and_notify(app);
        return Err(parse_error_text(response).await);
    }
    if !response.status().is_success() {
        return Err(parse_error_text(response).await);
    }
    Ok(response)
}

/// Joignabilite du serveur, telle que l'interface la demande.
///
/// Cette commande portait sa **propre copie** de la regle, et gardait donc
/// l'ancienne apres correction de l'autre : elle exigeait un statut 2xx, si
/// bien qu'un serveur Lab repondant `401` sur `/api/health` faisait afficher
/// « Nova Local est actif » a un poste correctement connecte. Deux definitions
/// de « joignable » valaient une de trop ; il n'en reste qu'une.
#[tauri::command]
#[specta::specta]
pub async fn check_organization_server_reachability(server_url: String) -> Result<bool, String> {
    Ok(check_server_reachability(&normalize_base_url(&server_url)).await)
}

#[tauri::command]
#[specta::specta]
pub async fn fetch_organization_server_config(
    server_url: String,
) -> Result<OrganizationConfig, String> {
    let base_url = normalize_base_url(&server_url);
    let client = organization_client_no_auth();
    let response = client
        .get(format!("{}/api/config", base_url))
        .send()
        .await
        .map_err(|e| format!("network error: {}", e))?;
    if !response.status().is_success() {
        return Err(parse_error_text(response).await);
    }
    let mut value = response
        .json::<serde_json::Value>()
        .await
        .map_err(|e| format!("invalid response: {}", e))?;
    value["server_url"] = serde_json::Value::String(base_url);
    serde_json::from_value(value).map_err(|e| format!("invalid campus config: {}", e))
}

#[tauri::command]
#[specta::specta]
pub async fn request_organization_auth(
    server_url: String,
    email: String,
    machine: String,
) -> Result<OrganizationAuthRequestResponse, String> {
    let base_url = normalize_base_url(&server_url);
    let client = organization_client_no_auth();
    let response = client
        .post(format!("{}/api/auth/request", base_url))
        .json(&serde_json::json!({ "email": email, "machine": machine }))
        .send()
        .await
        .map_err(|e| format!("network error: {}", e))?;

    if !response.status().is_success() {
        return Err(parse_error_text(response).await);
    }

    response
        .json::<OrganizationAuthRequestResponse>()
        .await
        .map_err(|e| format!("invalid response: {}", e))
}

#[tauri::command]
#[specta::specta]
pub async fn start_organization_entra_auth(
    server_url: String,
    machine: String,
) -> Result<OrganizationEntraStartResponse, String> {
    let base_url = normalize_base_url(&server_url);
    let response = organization_client_no_auth()
        .post(format!("{}/api/auth/entra/start", base_url))
        .json(&serde_json::json!({ "machine": machine }))
        .send()
        .await
        .map_err(|e| format!("network error: {}", e))?;
    if !response.status().is_success() {
        return Err(parse_error_text(response).await);
    }
    response
        .json::<OrganizationEntraStartResponse>()
        .await
        .map_err(|e| format!("invalid response: {}", e))
}

#[tauri::command]
#[specta::specta]
pub async fn poll_organization_entra_auth(
    app: AppHandle,
    server_url: String,
    flow_id: String,
) -> Result<OrganizationEntraPollResponse, String> {
    let base_url = normalize_base_url(&server_url);
    let response = organization_client_no_auth()
        .post(format!("{}/api/auth/entra/poll", base_url))
        .json(&serde_json::json!({ "flow_id": flow_id }))
        .send()
        .await
        .map_err(|e| format!("network error: {}", e))?;
    if !response.status().is_success() {
        return Err(parse_error_text(response).await);
    }
    let response = response
        .json::<OrganizationEntraPollServerResponse>()
        .await
        .map_err(|e| format!("invalid response: {}", e))?;
    if response.status == "complete" {
        let email = response
            .email
            .clone()
            .ok_or_else(|| "Microsoft response is missing email".to_string())?;
        let token = response
            .token
            .ok_or_else(|| "Microsoft response is missing token".to_string())?;
        save_organization_credentials(
            &app,
            OrganizationSession {
                server_url: base_url,
                email,
                organization: None,
            },
            token,
        )?;
    }
    Ok(OrganizationEntraPollResponse {
        status: response.status,
        email: response.email,
        retry_after: response.retry_after,
    })
}

#[tauri::command]
#[specta::specta]
pub async fn verify_organization_auth(
    app: AppHandle,
    server_url: String,
    email: String,
    code: String,
    machine: String,
) -> Result<OrganizationSession, String> {
    let base_url = normalize_base_url(&server_url);
    let client = organization_client_no_auth();
    let response = client
        .post(format!("{}/api/auth/verify", base_url))
        .json(&serde_json::json!({ "email": email, "code": code, "machine": machine }))
        .send()
        .await
        .map_err(|e| format!("network error: {}", e))?;

    if !response.status().is_success() {
        return Err(parse_error_text(response).await);
    }

    let response = response
        .json::<OrganizationTokenResponse>()
        .await
        .map_err(|e| format!("invalid response: {}", e))?;
    let session = OrganizationSession {
        server_url: base_url,
        email: email.to_lowercase(),
        organization: None,
    };
    save_organization_credentials(&app, session.clone(), response.token)?;
    Ok(session)
}

fn organization_client_with_token(token: &str) -> reqwest::Client {
    organization_request_client(Some(token))
}

/// Un seul constructeur de client pour le chemin Campus. En build Lab, après
/// enrôlement, il accepte exclusivement le certificat épinglé par le code et
/// envoie le jeton de périphérique à chaque requête. Les builds ordinaires
/// gardent exactement le transport historique.
pub(crate) fn organization_request_client(token: Option<&str>) -> reqwest::Client {
    organization_request_client_with_timeout(token, Duration::from_secs(30))
}

/// Variante conservant le transport Lab pour les opérations qui ont besoin
/// d'un délai différent (document long, audio ou simple sonde de disponibilité).
/// Aucun appel Campus ne doit reconstruire un client à côté de ce chemin : il
/// perdrait sinon le certificat épinglé et le jeton du périphérique Lab.
fn organization_request_client_with_timeout(
    token: Option<&str>,
    timeout: Duration,
) -> reqwest::Client {
    let mut headers = reqwest::header::HeaderMap::new();
    if let Some(token) = token {
        let auth_value = format!("Bearer {}", token)
            .parse()
            .expect("valid bearer header");
        headers.insert(reqwest::header::AUTHORIZATION, auth_value);
    }
    // La version du poste, que le serveur journalise : savoir qui a reçu une
    // mise à jour (25/10). Ce n'est pas une donnée personnelle.
    headers.insert(
        "X-Nova-Version",
        reqwest::header::HeaderValue::from_static(env!("CARGO_PKG_VERSION")),
    );

    // Le Lab parle rustls, avec un verificateur d'identite epinglee — voir
    // `crate::lab_tls`. Ce n'est pas une preference de bibliotheque : les
    // mesures simultanees ont montre que Nova remet a hyper exactement
    // `Content-Length` octets tandis que la passerelle en recoit davantage.
    // L'excedent nait sous hyper, et c'est la seule couche qu'on puisse
    // substituer sans toucher au serveur.
    //
    // Aucune racine systeme n'est chargee : la seule confiance est le
    // certificat retenu a l'enrolement.
    #[cfg(feature = "lab")]
    if let Some(connection) = current_lab_connection() {
        match lab_transport(&connection) {
            Ok((device_headers, tls)) => {
                headers.extend(device_headers);
                return reqwest::Client::builder()
                    .timeout(timeout)
                    .https_only(true)
                    .use_preconfigured_tls(tls)
                    .default_headers(headers)
                    .build()
                    .expect("Lab reqwest client builds");
            }
            // Hors d'atteinte : le jeton est valide a l'entree
            // (`validate_device_token`) et le certificat l'a ete a
            // l'enrolement. « Hors d'atteinte » n'est pas « impossible », et un
            // `expect` ici tuerait l'application entiere pour une valeur qui,
            // au pire, rend un seul poste non enrole. On abandonne donc la
            // connexion, pas le processus : aucun en-tete de peripherique n'est
            // pose, aucune requete authentifiee ne part, le poste se declare
            // non enrole et l'ecran d'enrolement revient.
            Err(error) => {
                log::error!("Transport Lab inutilisable ({error}) — enrolement abandonne");
                drop_lab_connection();
            }
        }
    }

    reqwest::Client::builder()
        .timeout(timeout)
        .default_headers(headers)
        .build()
        .expect("reqwest client builds")
}

#[derive(Deserialize, Debug)]
struct OrganizationPackageEntry {
    id: String,
    #[serde(rename = "type")]
    package_type: String,
    content: serde_json::Map<String, serde_json::Value>,
}

#[derive(Deserialize, Debug)]
struct OrganizationPackagesResponse {
    #[serde(default)]
    packages: Vec<OrganizationPackageEntry>,
    #[serde(default)]
    catalog_version: String,
}

/// Ce que l'interface reçoit après un rafraîchissement.
#[derive(Serialize, Deserialize, Debug, Clone, Type)]
pub struct OrganizationCatalogSnapshot {
    pub catalog_version: String,
    pub styles: Vec<crate::organization_packages::OrganizationStyle>,
    pub skills: Vec<crate::organization_packages::OrganizationSkill>,
}

/// Les repères de `/api/organization/changes`, sans aucun contenu.
///
/// L'interface les demande souvent et ne recharge que ce qui a bougé : c'est
/// ce qui fait arriver un changement de la console en moins d'une minute.
#[derive(Serialize, Deserialize, Debug, Clone, Type)]
pub struct OrganizationChanges {
    pub policy_revision: i64,
    pub packages_version: String,
    pub learning_version: String,
    /// Ce que `/api/me` montre des groupes du membre. Absent d'un serveur
    /// plus ancien.
    #[serde(default)]
    pub profile_version: Option<String>,
}

/// Un serveur plus ancien répond 404 : l'erreur remonte, et l'interface garde
/// alors son rythme de rafraîchissement complet.
#[tauri::command]
#[specta::specta]
pub async fn fetch_organization_changes(app: AppHandle) -> Result<OrganizationChanges, String> {
    let (base_url, client) = authenticated_client(&app)?;
    let response = client
        .get(format!("{}/api/organization/changes", base_url))
        .send()
        .await
        .map_err(|e| format!("network error: {}", e))?;
    let response = handle_authed_response(&app, response).await?;
    response
        .json::<OrganizationChanges>()
        .await
        .map_err(|e| format!("invalid response: {}", e))
}

// ──────────────────────────────── Learn ────────────────────────────────
//
// Learn appartient au Nova Core, et ces commandes n'en decident rien : elles
// transportent. Le catalogue, la progression et le retour d'un exercice
// viennent tous du serveur, qui applique la capacite `learning` et la policy de
// l'organisation. Le poste ne reconstruit aucun de ces tris.
//
// Le contenu des blocs reste `serde_json::Value` : le moteur de rendu est
// generique cote interface, et figer ici une structure par type de bloc
// obligerait a recompiler l'application pour ajouter un type de contenu — soit
// exactement ce que le catalogue versionne cherche a eviter.

#[derive(Serialize, Deserialize, Debug, Clone, Type)]
pub struct LearningBlock {
    pub id: String,
    #[serde(rename = "type")]
    pub block_type: String,
    pub order: i64,
    pub content: serde_json::Map<String, serde_json::Value>,
}

#[derive(Serialize, Deserialize, Debug, Clone, Type)]
pub struct LearningLesson {
    pub id: String,
    pub title: String,
    pub description: String,
    pub estimated_minutes: i64,
    pub difficulty: String,
    pub order: i64,
    pub version: i64,
    #[serde(default)]
    pub tags: Vec<String>,
    pub blocks: Vec<LearningBlock>,
    /// Rendue obligatoire par l'organisation. Absent d'un serveur plus ancien :
    /// la leçon est alors facultative. Sans ce champ, serde l'écartait en
    /// silence et l'interface ne pouvait jamais le montrer.
    #[serde(default)]
    pub required: bool,
    /// Échéance fixée par l'organisation, en secondes depuis l'époque Unix.
    #[serde(default)]
    pub due_at: Option<f64>,
    /// Langue du texte reçu, pour une leçon écrite par l'organisation. Elle
    /// peut différer de celle du catalogue quand la leçon n'est pas traduite
    /// dans la langue du poste ; sans ce champ, serde l'écartait en silence.
    #[serde(default)]
    pub content_locale: Option<String>,
}

#[derive(Serialize, Deserialize, Debug, Clone, Type)]
pub struct LearningModule {
    pub id: String,
    pub title: String,
    pub description: String,
    pub order: i64,
    pub lessons: Vec<LearningLesson>,
}

#[derive(Serialize, Deserialize, Debug, Clone, Type)]
pub struct LearningPath {
    pub id: String,
    pub pillar: String,
    pub title: String,
    pub description: String,
    #[serde(default)]
    pub icon: Option<String>,
    pub order: i64,
    #[serde(default)]
    pub tags: Vec<String>,
    pub modules: Vec<LearningModule>,
}

#[derive(Serialize, Deserialize, Debug, Clone, Type)]
pub struct LearningCatalog {
    pub catalog_version: i64,
    pub locale: String,
    pub paths: Vec<LearningPath>,
}

#[derive(Serialize, Deserialize, Debug, Clone, Type)]
pub struct LearningLessonProgress {
    pub lesson_id: String,
    pub status: String,
    pub lesson_version: i64,
    pub completed_blocks: Vec<String>,
    pub last_block_id: Option<String>,
    pub started_at: Option<f64>,
    pub updated_at: f64,
    pub completed_at: Option<f64>,
}

#[derive(Serialize, Deserialize, Debug, Clone, Type)]
pub struct LearningProgressSnapshot {
    pub catalog_version: i64,
    pub lessons: Vec<LearningLessonProgress>,
}

#[derive(Serialize, Deserialize, Debug, Clone, Type)]
pub struct LearningExerciseFeedback {
    pub exercise_id: String,
    pub feedback: String,
}

#[derive(Serialize)]
struct LearningProgressBody {
    completed_blocks: Vec<String>,
    last_block_id: Option<String>,
}

#[derive(Serialize)]
struct LearningExerciseBody {
    text: String,
}

/// Adresse du catalogue Learn, dans la langue de l'interface.
///
/// La langue part dans l'URL : seul un code de langue (`fr`, `pt-BR`,
/// `zh-Hans`) y va. Sans code valable, le serveur sert le catalogue anglais,
/// exactement comme avant que Nova n'envoie la langue.
fn learning_catalog_url(base_url: &str, language: &str) -> String {
    let endpoint = format!("{}/api/learning/catalog", base_url);
    let is_code = !language.is_empty()
        && language.len() <= 35
        && language
            .chars()
            .all(|c| c.is_ascii_alphanumeric() || c == '-' || c == '_');
    if is_code {
        format!("{}?locale={}", endpoint, language)
    } else {
        endpoint
    }
}

#[tauri::command]
#[specta::specta]
pub async fn fetch_learning_catalog(app: AppHandle) -> Result<LearningCatalog, String> {
    let (base_url, client) = authenticated_client(&app)?;
    let language = get_settings(&app).app_language;
    let response = client
        .get(learning_catalog_url(&base_url, &language))
        .send()
        .await
        .map_err(|e| format!("network error: {}", e))?;
    let response = handle_authed_response(&app, response).await?;
    response
        .json::<LearningCatalog>()
        .await
        .map_err(|e| format!("invalid response: {}", e))
}

#[tauri::command]
#[specta::specta]
pub async fn fetch_learning_progress(app: AppHandle) -> Result<LearningProgressSnapshot, String> {
    let (base_url, client) = authenticated_client(&app)?;
    let response = client
        .get(format!("{}/api/learning/progress", base_url))
        .send()
        .await
        .map_err(|e| format!("network error: {}", e))?;
    let response = handle_authed_response(&app, response).await?;
    response
        .json::<LearningProgressSnapshot>()
        .await
        .map_err(|e| format!("invalid response: {}", e))
}

/// Avance la progression sur une lecon.
///
/// Le corps ne porte que ce qui a ete traite. L'etat — `in_progress`,
/// `completed` — est calcule par le serveur : c'est lui qui sait ce qu'une
/// lecon exige, et une completion annoncee par le poste ne voudrait rien dire.
#[tauri::command]
#[specta::specta]
pub async fn update_learning_progress(
    app: AppHandle,
    lesson_id: String,
    completed_blocks: Vec<String>,
    last_block_id: Option<String>,
) -> Result<LearningLessonProgress, String> {
    let (base_url, client) = authenticated_client(&app)?;
    let response = client
        .put(format!("{}/api/learning/progress/{}", base_url, lesson_id))
        .json(&LearningProgressBody {
            completed_blocks,
            last_block_id,
        })
        .send()
        .await
        .map_err(|e| format!("network error: {}", e))?;
    let response = handle_authed_response(&app, response).await?;
    response
        .json::<LearningLessonProgress>()
        .await
        .map_err(|e| format!("invalid response: {}", e))
}

/// Demande un retour pedagogique sur ce que la personne vient d'ecrire.
///
/// Seul le texte part. L'instruction destinee au modele vit dans le catalogue
/// du serveur et n'a jamais transite jusqu'ici — il n'y a donc aucun parametre
/// par lequel le poste pourrait la remplacer.
#[tauri::command]
#[specta::specta]
pub async fn request_learning_feedback(
    app: AppHandle,
    exercise_id: String,
    text: String,
) -> Result<LearningExerciseFeedback, String> {
    let (base_url, client) = authenticated_inference_client(&app)?;
    let response = client
        .post(format!(
            "{}/api/learning/exercises/{}/feedback",
            base_url, exercise_id
        ))
        .json(&LearningExerciseBody { text })
        .send()
        .await
        .map_err(|e| format!("network error: {}", e))?;
    let response = handle_authed_response(&app, response).await?;
    response
        .json::<LearningExerciseFeedback>()
        .await
        .map_err(|e| format!("invalid response: {}", e))
}

fn authenticated_client(app: &AppHandle) -> Result<(String, reqwest::Client), String> {
    let credentials = load_organization_credentials(app)?
        .ok_or_else(|| "campus session is missing".to_string())?;
    let base_url = normalize_base_url(&credentials.session.server_url);
    let client = organization_client_with_token(&credentials.token);
    Ok((base_url, client))
}

/// Comme `authenticated_client`, avec le délai d'une inférence.
fn authenticated_inference_client(app: &AppHandle) -> Result<(String, reqwest::Client), String> {
    let credentials = load_organization_credentials(app)?
        .ok_or_else(|| "campus session is missing".to_string())?;
    let base_url = normalize_base_url(&credentials.session.server_url);
    let client =
        organization_request_client_with_timeout(Some(&credentials.token), INFERENCE_TIMEOUT);
    Ok((base_url, client))
}

#[tauri::command]
#[specta::specta]
pub async fn logout_organization_session(app: AppHandle) -> Result<(), String> {
    if let Some(credentials) = load_organization_credentials(&app)? {
        let base_url = normalize_base_url(&credentials.session.server_url);
        let response = organization_client_with_token(&credentials.token)
            .post(format!("{}/api/auth/logout", base_url))
            .send()
            .await;
        let _ = response;
    }
    crate::dictation_limit::set_limit(None);
    crate::style_policy::set_disabled(None);
    crate::managers::history::set_school_kept_days(None);
    crate::telemetry::set_allowed(true);
    clear_organization_session(app)
}

#[tauri::command]
#[specta::specta]
pub async fn get_organization_me(app: AppHandle) -> Result<OrganizationMeResponse, String> {
    let credentials = load_organization_credentials(&app)?
        .ok_or_else(|| "campus session is missing".to_string())?;
    let base_url = normalize_base_url(&credentials.session.server_url);
    let client = organization_client_with_token(&credentials.token);
    let response = client
        .get(format!("{}/api/me", base_url))
        .send()
        .await
        .map_err(|e| format!("network error: {}", e))?;
    let response = handle_authed_response(&app, response).await?;

    let me = response
        .json::<OrganizationMeResponse>()
        .await
        .map_err(|e| format!("invalid response: {}", e))?;
    crate::dictation_limit::set_limit(
        me.limits
            .as_ref()
            .and_then(|limits| limits.max_dictation_seconds),
    );
    crate::style_policy::set_disabled(
        me.style_policy
            .as_ref()
            .map(|policy| policy.disabled_style_ids.clone()),
    );
    crate::managers::history::set_school_kept_days(
        me.past_dictations.as_ref().and_then(|past| past.days),
    );
    if let Some(history) =
        app.try_state::<std::sync::Arc<crate::managers::history::HistoryManager>>()
    {
        if let Err(e) = history.cleanup_old_entries() {
            log::warn!("history cleanup after the school's duration failed: {}", e);
        }
    }
    crate::telemetry::set_allowed(me.crash_reports.as_ref().is_none_or(|c| c.enabled));
    Ok(me)
}

#[derive(Serialize, Deserialize, Debug, Clone, Type)]
pub struct OrganizationSharedDictEntry {
    pub id: i64,
    pub term: String,
    pub replacement: String,
}

#[derive(Serialize, Deserialize, Debug, Clone, Type)]
pub struct OrganizationPersonalDictEntry {
    pub id: i64,
    pub term: String,
    pub replacement: String,
    pub source: String,
}

#[derive(Serialize, Deserialize, Debug, Clone, Type)]
pub struct OrganizationSnippetEntry {
    pub id: i64,
    pub trigger: String,
    pub content: String,
}

#[derive(Serialize, Deserialize, Debug, Clone, Type)]
pub struct OrganizationVocabularyResponse {
    pub shared: Vec<OrganizationSharedDictEntry>,
    pub personal: Vec<OrganizationPersonalDictEntry>,
    pub snippets: Vec<OrganizationSnippetEntry>,
}

#[derive(Serialize, Deserialize, Debug, Clone, Type)]
pub struct OrganizationIdResponse {
    pub id: i64,
}

#[derive(Serialize, Deserialize, Debug, Clone, Type)]
pub struct OrganizationLearnResponse {
    pub learned: bool,
}

#[derive(Serialize, Deserialize, Debug, Clone, Type)]
pub struct OrganizationImportResponse {
    pub imported: i64,
}

#[derive(Serialize, Deserialize, Debug, Clone, Type)]
pub struct OrganizationAnalyzeResponse {
    /// Les termes proposés, que l'élève coche avant tout ajout (n° 69).
    #[serde(default)]
    pub terms: Vec<String>,
}

#[derive(Serialize, Deserialize, Debug, Clone, Type)]
pub struct OrganizationRuleEntry {
    pub id: i64,
    pub rule: String,
}

#[derive(Serialize, Deserialize, Debug, Clone, Type)]
pub struct OrganizationFormattingRulesResponse {
    pub shared: Vec<OrganizationRuleEntry>,
    pub personal: Vec<OrganizationRuleEntry>,
}

#[derive(Serialize, Deserialize, Debug, Clone, Type)]
pub struct OrganizationCommandResponse {
    pub text: String,
}

#[derive(Serialize, Deserialize, Debug, Clone, Type)]
pub struct OrganizationAiSkill {
    pub id: String,
    pub title: String,
    pub summary: String,
    pub practice: String,
    pub duration_minutes: i64,
}

#[derive(Serialize, Deserialize, Debug, Clone, Type)]
pub struct OrganizationAiSkillsResponse {
    pub skills: Vec<OrganizationAiSkill>,
}

#[tauri::command]
#[specta::specta]
pub async fn get_organization_vocabulary(
    app: AppHandle,
) -> Result<OrganizationVocabularyResponse, String> {
    let (base_url, client) = authenticated_client(&app)?;
    let response = client
        .get(format!("{}/api/vocabulary", base_url))
        .send()
        .await
        .map_err(|e| format!("network error: {}", e))?;
    let response = handle_authed_response(&app, response).await?;

    let vocabulary = response
        .json::<OrganizationVocabularyResponse>()
        .await
        .map_err(|e| format!("invalid response: {}", e))?;
    keep_writing_aids(current_organization_id(&app).await, &vocabulary);
    Ok(vocabulary)
}

/// Garde les snippets et le vocabulaire pour dicter sans le serveur.
fn keep_writing_aids(organization_id: Option<String>, vocabulary: &OrganizationVocabularyResponse) {
    crate::writing_aids::set(crate::writing_aids::WritingAids {
        organization_id,
        vocabulary: vocabulary
            .shared
            .iter()
            .map(|entry| (entry.term.clone(), entry.replacement.clone()))
            .chain(
                vocabulary
                    .personal
                    .iter()
                    .map(|entry| (entry.term.clone(), entry.replacement.clone())),
            )
            .collect(),
        snippets: vocabulary
            .snippets
            .iter()
            .map(|snippet| (snippet.trigger.clone(), snippet.content.clone()))
            .collect(),
    });
}

#[tauri::command]
#[specta::specta]
pub async fn add_organization_dictionary_entry(
    app: AppHandle,
    term: String,
    replacement: String,
) -> Result<OrganizationIdResponse, String> {
    let (base_url, client) = authenticated_client(&app)?;
    let response = client
        .post(format!("{}/api/dictionary", base_url))
        .json(&serde_json::json!({ "term": term, "replacement": replacement }))
        .send()
        .await
        .map_err(|e| format!("network error: {}", e))?;
    let response = handle_authed_response(&app, response).await?;

    response
        .json::<OrganizationIdResponse>()
        .await
        .map_err(|e| format!("invalid response: {}", e))
}

#[tauri::command]
#[specta::specta]
pub async fn delete_organization_dictionary_entry(
    app: AppHandle,
    entry_id: i64,
) -> Result<(), String> {
    let (base_url, client) = authenticated_client(&app)?;
    let response = client
        .delete(format!("{}/api/dictionary/{}", base_url, entry_id))
        .send()
        .await
        .map_err(|e| format!("network error: {}", e))?;
    handle_authed_response(&app, response).await?;

    Ok(())
}

#[tauri::command]
#[specta::specta]
pub async fn learn_organization_dictionary(
    app: AppHandle,
    heard: String,
    corrected: String,
) -> Result<OrganizationLearnResponse, String> {
    let (base_url, client) = authenticated_client(&app)?;
    let response = client
        .post(format!("{}/api/dictionary/learn", base_url))
        .json(&serde_json::json!({ "heard": heard, "corrected": corrected }))
        .send()
        .await
        .map_err(|e| format!("network error: {}", e))?;
    let response = handle_authed_response(&app, response).await?;

    response
        .json::<OrganizationLearnResponse>()
        .await
        .map_err(|e| format!("invalid response: {}", e))
}

#[tauri::command]
#[specta::specta]
pub async fn export_organization_dictionary(app: AppHandle) -> Result<String, String> {
    let (base_url, client) = authenticated_client(&app)?;
    let response = client
        .get(format!("{}/api/dictionary/export", base_url))
        .send()
        .await
        .map_err(|e| format!("network error: {}", e))?;
    let response = handle_authed_response(&app, response).await?;

    response
        .text()
        .await
        .map_err(|e| format!("invalid response text: {}", e))
}

#[tauri::command]
#[specta::specta]
pub async fn import_organization_dictionary(
    app: AppHandle,
    csv_content: String,
) -> Result<OrganizationImportResponse, String> {
    let (base_url, client) = authenticated_client(&app)?;

    let part = reqwest::multipart::Part::bytes(csv_content.into_bytes())
        .file_name("dictionary.csv")
        .mime_str("text/csv")
        .map_err(|e| format!("invalid mime: {}", e))?;

    let form = reqwest::multipart::Form::new().part("file", part);

    let response = client
        .post(format!("{}/api/dictionary/import", base_url))
        .multipart(form)
        .send()
        .await
        .map_err(|e| format!("network error: {}", e))?;
    let response = handle_authed_response(&app, response).await?;

    response
        .json::<OrganizationImportResponse>()
        .await
        .map_err(|e| format!("invalid response: {}", e))
}

#[tauri::command]
#[specta::specta]
pub async fn analyze_organization_document(
    app: AppHandle,
    content: Vec<u8>,
    filename: Option<String>,
) -> Result<OrganizationAnalyzeResponse, String> {
    let credentials = load_organization_credentials(&app)?
        .ok_or_else(|| "campus session is missing".to_string())?;
    let base_url = normalize_base_url(&credentials.session.server_url);
    let client = organization_request_client_with_timeout(
        Some(&credentials.token),
        Duration::from_secs(120),
    );

    let fname = filename.unwrap_or_else(|| "document.txt".to_string());
    // Un PDF, un Word ou un PowerPoint : le serveur en lit le texte.
    let part = reqwest::multipart::Part::bytes(content)
        .file_name(fname)
        .mime_str("application/octet-stream")
        .map_err(|e| format!("invalid mime: {}", e))?;

    let form = reqwest::multipart::Form::new().part("file", part);

    let response = client
        .post(format!("{}/api/dictionary/analyze?preview=1", base_url))
        .multipart(form)
        .send()
        .await
        .map_err(|e| format!("network error: {}", e))?;
    let response = handle_authed_response(&app, response).await?;

    response
        .json::<OrganizationAnalyzeResponse>()
        .await
        .map_err(|e| format!("invalid response: {}", e))
}

#[tauri::command]
#[specta::specta]
pub async fn add_organization_snippet(
    app: AppHandle,
    trigger: String,
    content: String,
) -> Result<OrganizationIdResponse, String> {
    let (base_url, client) = authenticated_client(&app)?;
    let response = client
        .post(format!("{}/api/snippets", base_url))
        .json(&serde_json::json!({ "trigger": trigger, "content": content }))
        .send()
        .await
        .map_err(|e| format!("network error: {}", e))?;
    let response = handle_authed_response(&app, response).await?;

    response
        .json::<OrganizationIdResponse>()
        .await
        .map_err(|e| format!("invalid response: {}", e))
}

/// Le mini-sondage du bilan de pilote : une note de 1 à 5, sans nom côté serveur.
#[tauri::command]
#[specta::specta]
pub async fn answer_organization_survey(app: AppHandle, score: u8) -> Result<(), String> {
    let (base_url, client) = authenticated_client(&app)?;
    let response = client
        .post(format!("{}/api/survey", base_url))
        .json(&serde_json::json!({ "score": score }))
        .send()
        .await
        .map_err(|e| format!("network error: {}", e))?;
    handle_authed_response(&app, response).await?;

    Ok(())
}

/// Rapport « Signaler un problème » : des codes et des mesures, jamais de dictée.
/// La description libre (500 caractères) est caviardée côté serveur.
#[derive(Serialize, Deserialize, Debug, Clone, Type)]
pub struct SupportReport {
    pub app_version: String,
    pub os: String,
    pub memory_mb: Option<u32>,
    pub engines: std::collections::HashMap<String, String>,
    pub last_error: String,
    pub reported_at: String,
    pub description: String,
}

#[tauri::command]
#[specta::specta]
pub async fn send_support_report(app: AppHandle, report: SupportReport) -> Result<(), String> {
    let (base_url, client) = authenticated_client(&app)?;
    let response = client
        .post(format!("{}/api/support/report", base_url))
        .json(&report)
        .send()
        .await
        .map_err(|e| format!("network error: {}", e))?;
    handle_authed_response(&app, response).await?;

    Ok(())
}

#[tauri::command]
#[specta::specta]
pub async fn delete_organization_snippet(app: AppHandle, snippet_id: i64) -> Result<(), String> {
    let (base_url, client) = authenticated_client(&app)?;
    let response = client
        .delete(format!("{}/api/snippets/{}", base_url, snippet_id))
        .send()
        .await
        .map_err(|e| format!("network error: {}", e))?;
    handle_authed_response(&app, response).await?;

    Ok(())
}

#[tauri::command]
#[specta::specta]
pub async fn get_organization_formatting_rules(
    app: AppHandle,
) -> Result<OrganizationFormattingRulesResponse, String> {
    let (base_url, client) = authenticated_client(&app)?;
    let response = client
        .get(format!("{}/api/formatting-rules", base_url))
        .send()
        .await
        .map_err(|e| format!("network error: {}", e))?;
    let response = handle_authed_response(&app, response).await?;

    response
        .json::<OrganizationFormattingRulesResponse>()
        .await
        .map_err(|e| format!("invalid response: {}", e))
}

#[tauri::command]
#[specta::specta]
pub async fn add_organization_formatting_rule(
    app: AppHandle,
    rule: String,
) -> Result<OrganizationIdResponse, String> {
    let (base_url, client) = authenticated_client(&app)?;
    let response = client
        .post(format!("{}/api/formatting-rules", base_url))
        .json(&serde_json::json!({ "rule": rule }))
        .send()
        .await
        .map_err(|e| format!("network error: {}", e))?;
    let response = handle_authed_response(&app, response).await?;

    response
        .json::<OrganizationIdResponse>()
        .await
        .map_err(|e| format!("invalid response: {}", e))
}

#[tauri::command]
#[specta::specta]
pub async fn delete_organization_formatting_rule(
    app: AppHandle,
    rule_id: i64,
) -> Result<(), String> {
    let (base_url, client) = authenticated_client(&app)?;
    let response = client
        .delete(format!("{}/api/formatting-rules/{}", base_url, rule_id))
        .send()
        .await
        .map_err(|e| format!("network error: {}", e))?;
    handle_authed_response(&app, response).await?;

    Ok(())
}

#[tauri::command]
#[specta::specta]
pub async fn execute_organization_command(
    app: AppHandle,
    instruction: String,
    text: String,
    language: Option<String>,
) -> Result<OrganizationCommandResponse, String> {
    let credentials = load_organization_credentials(&app)?
        .ok_or_else(|| "campus session is missing".to_string())?;
    let base_url = normalize_base_url(&credentials.session.server_url);
    let client = organization_request_client_with_timeout(
        Some(&credentials.token),
        Duration::from_secs(120),
    );

    let response = client
        .post(format!("{}/api/command", base_url))
        // La langue de l'application : le serveur y écrit une explication ou un
        // résumé (capture de Sash, 10/11 : une explication rendue en anglais).
        .json(&serde_json::json!({
            "instruction": instruction,
            "text": text,
            "language": language,
        }))
        .send()
        .await
        .map_err(|e| format!("network error: {}", e))?;
    let response = handle_authed_response(&app, response).await?;

    response
        .json::<OrganizationCommandResponse>()
        .await
        .map_err(|e| format!("invalid response: {}", e))
}

/// La voix naturelle de l'école (1.1) : le texte lu en MP3, en adresse `data:`.
/// `None` quand le serveur n'a pas de voix (pas de session, ancien serveur,
/// aucun moteur configuré) : le poste garde alors la voix Windows.
#[tauri::command]
#[specta::specta]
pub async fn organization_speech(
    app: AppHandle,
    text: String,
    speed: f64,
) -> Result<Option<String>, String> {
    use base64::Engine as _;

    let Some(credentials) = load_organization_credentials(&app)? else {
        return Ok(None);
    };
    let base_url = normalize_base_url(&credentials.session.server_url);
    let client =
        organization_request_client_with_timeout(Some(&credentials.token), Duration::from_secs(60));
    let response = client
        .post(format!("{base_url}/api/speech"))
        .json(&serde_json::json!({ "text": text, "speed": speed.clamp(0.5, 2.0) }))
        .send()
        .await
        .map_err(|e| format!("network error: {e}"))?;
    if matches!(
        response.status(),
        reqwest::StatusCode::NOT_FOUND | reqwest::StatusCode::SERVICE_UNAVAILABLE
    ) {
        return Ok(None);
    }
    let response = handle_authed_response(&app, response).await?;
    let audio = response
        .bytes()
        .await
        .map_err(|e| format!("invalid response: {e}"))?;
    Ok(Some(format!(
        "data:audio/mpeg;base64,{}",
        base64::engine::general_purpose::STANDARD.encode(audio)
    )))
}

/// Charge le contenu publié par l'organisation et le rend disponible au poste.
///
/// Le catalogue reçu **remplace** le précédent : garder des morceaux de l'ancien
/// produirait un mélange de versions, et personne ne saurait dire laquelle
/// s'applique. C'est aussi ce qui rend le changement de version — et le retour
/// arrière — immédiat, sans redémarrage.
///
/// Le serveur a déjà filtré selon les policies : ce qui arrive ici est ce que
/// l'organisation autorise **et** distribue. Le poste ne réinvente pas ce
/// tri, il applique ce qu'il reçoit.
#[tauri::command]
#[specta::specta]
pub async fn refresh_organization_packages(
    app: AppHandle,
) -> Result<OrganizationCatalogSnapshot, String> {
    let (base_url, client) = authenticated_client(&app)?;
    let response = client
        .get(format!("{}/api/organization/packages", base_url))
        .send()
        .await
        .map_err(|e| format!("network error: {}", e))?;
    let response = handle_authed_response(&app, response).await?;
    let payload = response
        .json::<OrganizationPackagesResponse>()
        .await
        .map_err(|e| format!("invalid response: {}", e))?;

    // L'organisation vient de `/api/me`, jamais de la réponse du catalogue :
    // c'est elle qui décide à qui ce contenu appartient, et un catalogue qui
    // se déclarerait lui-même propriétaire ne prouverait rien.
    let organization_id = current_organization_id(&app).await;

    let mut styles = Vec::new();
    let mut skills = Vec::new();
    for entry in payload.packages {
        match entry.package_type.as_str() {
            "style" => {
                if let (Some(name), Some(instruction)) = (
                    entry.content.get("name").and_then(|v| v.as_str()),
                    entry.content.get("instruction").and_then(|v| v.as_str()),
                ) {
                    styles.push(crate::organization_packages::OrganizationStyle {
                        id: entry.id.clone(),
                        name: name.to_string(),
                        instruction: instruction.to_string(),
                    });
                }
            }
            "ai_skill" => {
                if let Some(title) = entry.content.get("title").and_then(|v| v.as_str()) {
                    skills.push(crate::organization_packages::OrganizationSkill {
                        id: entry.id.clone(),
                        title: title.to_string(),
                        summary: text_field(&entry.content, "summary"),
                        practice: text_field(&entry.content, "practice"),
                        duration_minutes: entry
                            .content
                            .get("duration_minutes")
                            .and_then(|v| v.as_u64())
                            .unwrap_or(5) as u32,
                        steps: entry
                            .content
                            .get("steps")
                            .and_then(|v| v.as_array())
                            .map(|items| {
                                items
                                    .iter()
                                    .filter_map(|item| item.as_str().map(str::to_string))
                                    .collect()
                            })
                            .unwrap_or_default(),
                    });
                }
            }
            // Le vocabulaire est appliqué par le serveur, dans la consigne de
            // reformulation : le poste n'a rien à en faire.
            _ => {}
        }
    }

    let catalog = crate::organization_packages::OrganizationCatalog {
        organization_id,
        catalog_version: payload.catalog_version,
        styles,
        skills,
    };
    crate::organization_packages::set_catalog(catalog.clone());

    // Snippets et vocabulaire en même temps que le catalogue : sans eux, une
    // dictée faite pendant une panne du serveur les perdait. Au mieux : une
    // organisation qui ne partage pas de vocabulaire répond 403, et rien ne
    // doit en échouer.
    if let Ok(response) = client
        .get(format!("{}/api/vocabulary", base_url))
        .send()
        .await
    {
        if response.status().is_success() {
            if let Ok(vocabulary) = response.json::<OrganizationVocabularyResponse>().await {
                keep_writing_aids(catalog.organization_id.clone(), &vocabulary);
            }
        }
    }

    Ok(OrganizationCatalogSnapshot {
        catalog_version: catalog.catalog_version,
        styles: catalog.styles,
        skills: catalog.skills,
    })
}

/// Exécute un AI Skill publié par l'organisation.
///
/// Le poste envoie un **identifiant**, jamais l'instruction : c'est le serveur
/// qui la retrouve dans le package actif. S'il acceptait une instruction du
/// client, n'importe qui pourrait faire exécuter n'importe quoi au modèle en se
/// réclamant d'un Skill, et le catalogue publié ne serait plus qu'une
/// suggestion.
#[tauri::command]
#[specta::specta]
pub async fn run_organization_skill(
    app: AppHandle,
    skill_id: String,
    text: String,
) -> Result<OrganizationCommandResponse, String> {
    let (base_url, client) = authenticated_inference_client(&app)?;
    let response = client
        .post(format!("{}/api/skills/run", base_url))
        .json(&serde_json::json!({ "skill_id": skill_id, "text": text }))
        .send()
        .await
        .map_err(|e| format!("network error: {}", e))?;
    let response = handle_authed_response(&app, response).await?;
    response
        .json::<OrganizationCommandResponse>()
        .await
        .map_err(|e| format!("invalid response: {}", e))
}

/// Oublie le contenu de l'organisation — déconnexion, ou changement d'organisation.
#[tauri::command]
#[specta::specta]
pub fn clear_organization_packages() {
    crate::organization_packages::clear_catalog();
    crate::writing_aids::clear();
}

fn text_field(content: &serde_json::Map<String, serde_json::Value>, key: &str) -> String {
    content
        .get(key)
        .and_then(|value| value.as_str())
        .unwrap_or_default()
        .to_string()
}

async fn current_organization_id(app: &AppHandle) -> Option<String> {
    let (base_url, client) = authenticated_client(app).ok()?;
    let response = client
        .get(format!("{}/api/me", base_url))
        .send()
        .await
        .ok()?;
    let profile = response.json::<serde_json::Value>().await.ok()?;
    profile
        .get("organization_id")
        .and_then(|value| value.as_str())
        .map(str::to_string)
}

#[tauri::command]
#[specta::specta]
pub async fn get_organization_ai_skills(
    app: AppHandle,
) -> Result<OrganizationAiSkillsResponse, String> {
    let (base_url, client) = authenticated_client(&app)?;
    let response = client
        .get(format!("{}/api/ai-skills", base_url))
        .send()
        .await
        .map_err(|e| format!("network error: {}", e))?;
    let response = handle_authed_response(&app, response).await?;

    response
        .json::<OrganizationAiSkillsResponse>()
        .await
        .map_err(|e| format!("invalid response: {}", e))
}

/// Notes structurées rangées par le serveur de l'organisation.
///
/// Un serveur antérieur à `/api/structured-notes` répond 404 : la note part
/// alors vers `/api/engineering-notes`, avec la structure du type en
/// consigne, plutôt que d'échouer tant que le serveur n'est pas à jour.
/// Ce que le poste attend la structuration d'une note : le serveur s'accorde
/// 60 s par morceau de 4000 caractères, qu'il traite l'un après l'autre. Le
/// poste coupait à 30 s, avant que le serveur ait fini une longue
/// transcription.
fn structured_notes_timeout(chars: usize) -> Duration {
    const PIECE_CHARS: usize = 4_000;
    let pieces = chars.div_ceil(PIECE_CHARS).max(1) as u64;
    Duration::from_secs((30 + 60 * pieces).min(600))
}

#[tauri::command]
#[specta::specta]
pub async fn format_organization_structured_notes(
    app: AppHandle,
    text: String,
    note_type: String,
    instruction: String,
) -> Result<OrganizationCommandResponse, String> {
    let credentials = load_organization_credentials(&app)?
        .ok_or_else(|| "campus session is missing".to_string())?;
    let base_url = normalize_base_url(&credentials.session.server_url);
    let client = organization_request_client_with_timeout(
        Some(&credentials.token),
        structured_notes_timeout(text.chars().count()),
    );
    let response = client
        .post(format!("{}/api/structured-notes", base_url))
        .json(&serde_json::json!({
            "text": text,
            "note_type": note_type,
            "instruction": instruction,
        }))
        .send()
        .await
        .map_err(|e| format!("network error: {}", e))?;
    let response = if response.status() == reqwest::StatusCode::NOT_FOUND {
        let legacy_instruction = crate::structured_notes::instruction(&note_type, &instruction)
            .ok_or_else(|| "unknown-note-type".to_string())?;
        client
            .post(format!("{}/api/engineering-notes", base_url))
            .json(&serde_json::json!({ "instruction": legacy_instruction, "text": text }))
            .send()
            .await
            .map_err(|e| format!("network error: {}", e))?
    } else {
        response
    };
    let response = handle_authed_response(&app, response).await?;

    response
        .json::<OrganizationCommandResponse>()
        .await
        .map_err(|e| format!("invalid response: {}", e))
}

#[tauri::command]
#[specta::specta]
pub async fn transcribe_organization_audio_file(
    app: AppHandle,
    file_bytes: Vec<u8>,
    filename: String,
) -> Result<String, String> {
    let credentials = load_organization_credentials(&app)?
        .ok_or_else(|| "campus session is missing".to_string())?;
    let base_url = normalize_base_url(&credentials.session.server_url);
    let client = organization_request_client_with_timeout(
        Some(&credentials.token),
        // Le serveur s'accorde 300 s pour un fichier, envoi non compris.
        Duration::from_secs(360),
    );

    let mime = if filename.ends_with(".mp3") {
        "audio/mpeg"
    } else if filename.ends_with(".m4a") {
        "audio/mp4"
    } else if filename.ends_with(".ogg") {
        "audio/ogg"
    } else {
        "audio/wav"
    };

    // Meme assemblage que la dictee : un seul endroit ou l'enveloppe est ecrite,
    // donc un seul endroit ou elle peut etre mal comptee.
    let multipart = build_audio_multipart("file", &filename, mime, &file_bytes, &[]);

    let response = client
        .post(file_transcription_url(&base_url))
        .header(reqwest::header::CONTENT_TYPE, &multipart.content_type)
        .body(multipart.body)
        .send()
        .await
        .map_err(|e| format!("network error: {}", e))?;
    let response = handle_authed_response(&app, response).await?;

    let resp: TranscribeResponse = response
        .json()
        .await
        .map_err(|e| format!("invalid response: {}", e))?;

    Ok(resp.text)
}

/// Un fichier importé va à la route d'import : `/api/transcribe` est celle de
/// la dictée, bornée à sa durée (10 min par défaut) et à 25 Mo.
fn file_transcription_url(base_url: &str) -> String {
    format!("{base_url}/api/import/transcribe")
}

/// Ce que le poste attend une réponse d'inférence : au moins le budget du
/// serveur (ai_runtime.py : transcription 45 s + relecture 12 s + Style 45 s
/// pour `/api/dictate`, AI Skill 90 s). À 30 s, le poste abandonnait un
/// travail que le serveur menait encore, et annonçait « serveur injoignable ».
const INFERENCE_TIMEOUT: Duration = Duration::from_secs(120);

/// Ce qu'une dictée attend le serveur avant le transcripteur local : l'élève
/// est devant une bulle figée, et le secours existe. Un cours long garde plus
/// de temps.
///
/// shortcut: réglé sur quelques mesures (5,6 s au plus pour 12 s de son), à
/// revoir avec les durées réelles d'un établissement.
pub(crate) fn dictation_deadline(samples: usize) -> Duration {
    let audio = samples as f64 / f64::from(crate::audio_toolkit::constants::WHISPER_SAMPLE_RATE);
    Duration::from_secs_f64(20.0 + audio / 4.0).min(INFERENCE_TIMEOUT)
}

/// Borne un appel au serveur. Trop lent n'est pas injoignable : l'erreur
/// n'annonce pas de panne réseau.
pub(crate) async fn within_deadline<T>(
    limit: Duration,
    call: impl std::future::Future<Output = Result<T, OrganizationError>>,
) -> Result<T, OrganizationError> {
    tokio::time::timeout(limit, call).await.unwrap_or_else(|_| {
        Err(OrganizationError::BadGateway(format!(
            "pas de réponse en {limit:?}"
        )))
    })
}

#[derive(Debug)]
pub enum OrganizationError {
    Unauthorized,
    Forbidden(String),
    BadGateway(String),
    Network(String),
    Other(String),
}

impl std::fmt::Display for OrganizationError {
    fn fmt(&self, f: &mut std::fmt::Formatter<'_>) -> std::fmt::Result {
        match self {
            OrganizationError::Unauthorized => write!(f, "Session campus expirée"),
            OrganizationError::Forbidden(msg) => write!(f, "Compte suspendu : {msg}"),
            OrganizationError::BadGateway(msg) => write!(f, "Moteur IA indisponible : {msg}"),
            OrganizationError::Network(msg) => write!(f, "Serveur injoignable : {msg}"),
            OrganizationError::Other(msg) => write!(f, "Erreur campus : {msg}"),
        }
    }
}

impl std::error::Error for OrganizationError {}

pub(crate) fn normalize_base_url(url: &str) -> String {
    url.trim_end_matches('/').to_string()
}

fn organization_client(token: &str) -> reqwest::Client {
    organization_request_client_with_timeout(Some(token), INFERENCE_TIMEOUT)
}

/// Ce que `/api/transcribe` repond : `{ "text": "..." }`.
///
/// Ces deux structures existaient deja — et n'etaient utilisees que par la
/// transcription de fichier. Les deux chemins de dictee demandaient a la place
/// un `String`, c'est-a-dire une **chaine JSON nue**. `serde` refusait donc un
/// objet parfaitement valide, et l'echec ressortait en « invalid response »
/// sans que rien ne designe la cause.
#[derive(Deserialize, Debug)]
struct TranscribeResponse {
    text: String,
    /// Le serveur n'a pas compris la dictée (confiance trop basse, phrase en
    /// boucle) : rien à coller. Absent sur un serveur plus ancien.
    #[serde(default)]
    unclear: bool,
    /// Les mots que la relecture a changés (1.2). Absent sur un serveur plus ancien.
    #[serde(default)]
    doubtful: Vec<String>,
}

/// Ce que le serveur a transcrit, et s'il l'a compris.
#[derive(Debug)]
pub struct OrganizationTranscript {
    pub text: String,
    pub unclear: bool,
    /// Le texte du Style, quand la dictée est partie avec son Style
    /// (`/api/dictate`, un seul appel) : à vérifier comme une reformulation.
    pub styled: Option<Result<String, OrganizationError>>,
    /// Les mots que la relecture du serveur a changés : à vérifier (1.2).
    pub doubtful: Vec<String>,
}

/// Ce que `/api/dictate` répond : la transcription et le texte du Style.
#[derive(Deserialize, Debug)]
struct DictateResponse {
    relue: String,
    #[serde(rename = "final")]
    final_text: String,
    #[serde(default)]
    unclear: bool,
    #[serde(default)]
    style_error: Option<String>,
    #[serde(default)]
    doubtful: Vec<String>,
}

/// Le serveur n'a pas `/api/dictate` (version antérieure) : on ne le redemande
/// plus jusqu'au redémarrage.
static DICTATE_MISSING: AtomicBool = AtomicBool::new(false);

/// Ce que `/api/reformulate` repond : `{ "text": "..." }`.
#[derive(Deserialize, Debug)]
struct ReformulateResponse {
    text: String,
}

/// Mesure du corps **reellement consomme par le transport**.
///
/// ## Pourquoi cette mesure existe
///
/// La passerelle compte 2 858 octets de contenu multipart arrivant apres le
/// `Content-Length` annonce. Reproduit a l'identique sur Windows — meme
/// Schannel, meme configuration de client, meme fichier audio — le chemin
/// client ecrit exactement ce qu'il declare. Les deux mesures ne peuvent pas
/// avoir raison en meme temps : il manque un point d'observation **entre** ce
/// que Nova assemble et ce qui sort sur le reseau.
///
/// Ce corps est ce point. Il compte les octets que hyper lui prend, et le
/// nombre de fois qu'il les lui prend. Rien d'autre.
///
/// ## Ce qu'il ne fait pas
///
/// Il ne lit pas le contenu, ne le copie pas, ne le resume pas. Aucun octet
/// d'audio, aucun en-tete, aucune adresse, aucune empreinte ne traverse ce
/// code. Le journal ne recoit que des nombres.
///
/// ## Ce qu'il change
///
/// `Body::from(Vec<u8>)` produit un corps *reutilisable* ; un corps enveloppe
/// est *diffuse*. Le cadrage reste identique — `size_hint` est exact, donc
/// `Content-Length` aussi — mais un corps diffuse ne peut pas etre rejoue sur
/// une redirection. C'est pourquoi cette mesure n'existe que dans l'artefact
/// Lab, et pas dans Nova.
#[cfg(feature = "lab")]
pub(crate) mod body_meter {
    use std::pin::Pin;
    use std::sync::atomic::{AtomicU64, Ordering};
    use std::sync::Arc;
    use std::task::{Context, Poll};

    /// Ce que le transport a reellement pris.
    #[derive(Default, Debug)]
    pub(crate) struct Counters {
        bytes: AtomicU64,
        frames: AtomicU64,
    }

    impl Counters {
        pub(crate) fn bytes(&self) -> u64 {
            self.bytes.load(Ordering::SeqCst)
        }

        pub(crate) fn frames(&self) -> u64 {
            self.frames.load(Ordering::SeqCst)
        }
    }

    /// Corps a longueur exacte, qui se laisse compter.
    pub(crate) struct CountedBody {
        data: Option<bytes::Bytes>,
        declared: u64,
        counters: Arc<Counters>,
    }

    impl CountedBody {
        pub(crate) fn new(body: Vec<u8>, counters: Arc<Counters>) -> Self {
            let declared = body.len() as u64;
            Self {
                data: Some(bytes::Bytes::from(body)),
                declared,
                counters,
            }
        }
    }

    impl http_body::Body for CountedBody {
        type Data = bytes::Bytes;
        type Error = std::convert::Infallible;

        fn poll_frame(
            mut self: Pin<&mut Self>,
            _: &mut Context<'_>,
        ) -> Poll<Option<Result<http_body::Frame<Self::Data>, Self::Error>>> {
            match self.data.take() {
                Some(chunk) => {
                    // On compte la taille, jamais le contenu.
                    self.counters
                        .bytes
                        .fetch_add(chunk.len() as u64, Ordering::SeqCst);
                    self.counters.frames.fetch_add(1, Ordering::SeqCst);
                    Poll::Ready(Some(Ok(http_body::Frame::data(chunk))))
                }
                None => Poll::Ready(None),
            }
        }

        /// Exact : c'est ce qui garantit que le cadrage reste un
        /// `Content-Length` et non un decoupage en morceaux.
        fn size_hint(&self) -> http_body::SizeHint {
            http_body::SizeHint::with_exact(self.declared)
        }

        fn is_end_stream(&self) -> bool {
            self.data.is_none()
        }
    }
}

/// Corps multipart d'un envoi audio, **entierement en memoire**.
///
/// ## Pourquoi ne plus laisser la bibliotheque diffuser le corps
///
/// Le serveur a compte les octets : le poste annoncait un `Content-Length` egal
/// a la taille du seul fichier audio, puis envoyait ~138 a 194 octets de plus —
/// l'enveloppe multipart. L'API recevait donc un multipart tronque (422), et les
/// octets excedentaires, lus comme le debut d'une nouvelle requete, faisaient
/// repondre `400 Invalid HTTP request received` a la passerelle.
///
/// Un corps diffuse doit faire calculer sa longueur d'avance par la
/// bibliotheque, et ce calcul est une reconstitution du format d'encodage —
/// deux endroits qui doivent rester d'accord. Ici l'audio tient deja
/// integralement en memoire : le diffuser n'apporte rien, et assembler le corps
/// nous-memes rend la question sans objet. `Content-Length` n'est plus calcule,
/// il **est** la longueur du vecteur envoye.
#[derive(Debug, Clone)]
pub(crate) struct AudioMultipart {
    /// `multipart/form-data; boundary=...`, a poser tel quel.
    pub content_type: String,
    /// Le corps complet : enveloppe et audio.
    pub body: Vec<u8>,
    /// Taille de l'audio seul, pour la trace de diagnostic.
    pub audio_bytes: usize,
}

/// Frontiere unique a cette requete.
///
/// Sans `rand` dans l'arbre de dependances, l'unicite vient d'une empreinte de
/// l'instant et de la taille du corps. Une frontiere n'est pas un secret : elle
/// doit seulement ne pas apparaitre dans le contenu, et 128 bits d'empreinte
/// rendent la collision hors de portee.
fn multipart_boundary(audio_len: usize) -> String {
    use std::time::{SystemTime, UNIX_EPOCH};
    let nanos = SystemTime::now()
        .duration_since(UNIX_EPOCH)
        .map(|d| d.as_nanos())
        .unwrap_or(0);
    let seed = format!("{nanos}:{audio_len}:{:p}", &audio_len as *const usize);
    format!("nova{:x}", Sha256::digest(seed.as_bytes()))[..36].to_string()
}

/// Assemble le corps. La longueur exacte est celle du vecteur rendu.
pub(crate) fn build_audio_multipart(
    field_name: &str,
    file_name: &str,
    mime: &str,
    audio: &[u8],
    fields: &[(&str, &str)],
) -> AudioMultipart {
    let boundary = multipart_boundary(audio.len());
    let fields: String = fields
        .iter()
        .map(|(name, value)| {
            format!(
                "--{boundary}\r\nContent-Disposition: form-data; name=\"{name}\"\r\n\r\n{value}\r\n"
            )
        })
        .collect();
    let header = format!(
        "{fields}--{boundary}\r\n\
         Content-Disposition: form-data; name=\"{field_name}\"; filename=\"{file_name}\"\r\n\
         Content-Type: {mime}\r\n\
         \r\n"
    );
    let trailer = format!("\r\n--{boundary}--\r\n");

    let mut body = Vec::with_capacity(header.len() + audio.len() + trailer.len());
    body.extend_from_slice(header.as_bytes());
    body.extend_from_slice(audio);
    body.extend_from_slice(trailer.as_bytes());

    AudioMultipart {
        content_type: format!("multipart/form-data; boundary={boundary}"),
        body,
        audio_bytes: audio.len(),
    }
}

/// Transcrit une dictee sur le serveur de l'organisation.
///
/// Ne prend pas d'`AppHandle` : il n'etait pas utilise, et son absence permet
/// au test `multipart_wire` d'emprunter **exactement ce chemin**, pas une
/// reconstitution. Un test qui rejoue une construction voisine ne prouve rien
/// sur ce qui part reellement — c'est precisement l'erreur qui a laisse passer
/// les octets excedentaires.
/// L'adresse de transcription, avec la langue de dictée quand c'en est une.
///
/// Imposée à Whisper, la langue a presque divisé par deux les erreurs de mots
/// sur une voix cassée dans le bruit (0,47 → 0,27, mesuré le 05/10). « auto »
/// ou une valeur douteuse ne part pas : le serveur laisse alors Whisper
/// deviner, comme avant. Un ancien serveur ignore le paramètre.
fn transcribe_url(base_url: &str, language: Option<&str>) -> String {
    let code = language
        .map(|value| {
            value
                .split(['-', '_'])
                .next()
                .unwrap_or("")
                .to_ascii_lowercase()
        })
        .filter(|code| {
            (2..=3).contains(&code.len())
                && code.chars().all(|c| c.is_ascii_lowercase())
                && code != "auto"
        });
    match code {
        Some(code) => format!("{base_url}/api/transcribe?language={code}"),
        None => format!("{base_url}/api/transcribe"),
    }
}

pub async fn transcribe_organization(
    wav_path: &Path,
    session: &OrganizationCredentials,
    language: Option<&str>,
) -> Result<String, OrganizationError> {
    transcribe_organization_detailed(wav_path, session, language, None)
        .await
        .map(|transcript| transcript.text)
}

/// L'attente avant de réessayer une dictée refusée par un serveur saturé : le
/// `retry_after` qu'il donne, borné entre 1 et 3 s pour que l'élève n'attende
/// pas plus longtemps qu'un repli local.
fn busy_retry_delay(body: &str) -> std::time::Duration {
    let seconds = serde_json::from_str::<serde_json::Value>(body)
        .ok()
        .and_then(|value| value.get("detail")?.get("retry_after")?.as_f64())
        .unwrap_or(1.0)
        .clamp(1.0, 3.0);
    std::time::Duration::from_secs_f64(seconds)
}

/// Comme `transcribe_organization`, en disant aussi si le serveur a compris
/// la dictée : une dictée incomprise n'est pas collée, et la bulle demande de
/// parler plus fort.
pub async fn transcribe_organization_detailed(
    wav_path: &Path,
    session: &OrganizationCredentials,
    language: Option<&str>,
    style: Option<(&str, &str)>,
) -> Result<OrganizationTranscript, OrganizationError> {
    let base_url = normalize_base_url(&session.server_url);
    let client = organization_client(&session.token);

    let file_bytes = tokio::fs::read(wav_path)
        .await
        .map_err(|e| OrganizationError::Other(format!("failed to read wav: {}", e)))?;

    // Avec un Style, l'audio et le Style partent ensemble (n° 39) : un seul
    // aller-retour. La consigne est nettoyée comme pour `/api/reformulate`.
    let instruction =
        style.map(|(_, prompt)| crate::rewrite::prompt::without_transcript_template(prompt));
    let fields: Vec<(&str, &str)> = match (style, instruction.as_deref()) {
        (Some((id, _)), Some(instruction)) if !DICTATE_MISSING.load(Ordering::Relaxed) => {
            vec![("style_id", id), ("style_prompt", instruction)]
        }
        _ => Vec::new(),
    };
    let mut dictating = !fields.is_empty();
    // Un ancien serveur ignore ces champs sur `/api/transcribe`.
    let multipart =
        build_audio_multipart("file", "recording.wav", "audio/wav", &file_bytes, &fields);
    let audio_bytes = multipart.audio_bytes as u64;
    let declared = multipart.body.len() as u64;
    #[cfg(not(feature = "lab"))]
    let _ = declared;

    // Un serveur saturé (429) est réessayé une fois. Sans cela, le poste
    // passait en silence sur son moteur local et la qualité changeait sans que
    // l'élève le sache (banc du RTX, 09/10 : 5 refus sur 10 dictées simultanées).
    let mut retried = false;
    let response = loop {
        #[cfg(feature = "lab")]
        let counters = std::sync::Arc::new(body_meter::Counters::default());

        #[cfg(feature = "lab")]
        let body = reqwest::Body::wrap(body_meter::CountedBody::new(
            multipart.body.clone(),
            counters.clone(),
        ));
        #[cfg(not(feature = "lab"))]
        let body = reqwest::Body::from(multipart.body.clone());

        let url = transcribe_url(&base_url, language);
        let url = if dictating {
            url.replace("/api/transcribe", "/api/dictate")
        } else {
            url
        };
        let request = client
            .post(url)
            .header(reqwest::header::CONTENT_TYPE, &multipart.content_type)
            .body(body)
            .build()
            .map_err(|e| OrganizationError::Other(format!("invalid request: {}", e)))?;
        let response = send_traced(&client, request, Some(audio_bytes)).await;

        // La mesure vaut aussi — et surtout — quand la requete echoue.
        #[cfg(feature = "lab")]
        {
            let status = match &response {
                Ok(response) => response.status().as_u16().to_string(),
                Err(_) => "transport-error".to_string(),
            };
            log::info!(
                "campus transcribe measurement content_length_declared={declared} \
                 body_bytes_consumed_by_transport={} frames={} http_status={status}",
                counters.bytes(),
                counters.frames(),
            );
        }

        let response = response?;
        if dictating && response.status() == reqwest::StatusCode::NOT_FOUND {
            let text = response.text().await.unwrap_or_default();
            if parse_error_detail(&text) == "Not Found" {
                log::info!("Campus server has no /api/dictate, using /api/transcribe");
                DICTATE_MISSING.store(true, Ordering::Relaxed);
                dictating = false;
                continue;
            }
            return Err(OrganizationError::Other(format!("HTTP 404: {text}")));
        }
        if !retried && response.status() == reqwest::StatusCode::TOO_MANY_REQUESTS {
            let text = response.text().await.unwrap_or_default();
            let delay = busy_retry_delay(&text);
            log::warn!("Campus server busy, retrying the dictation in {delay:?}");
            tokio::time::sleep(delay).await;
            retried = true;
            continue;
        }
        break response;
    };

    if dictating {
        let parsed: DictateResponse = handle_organization_response(response).await?;
        return Ok(OrganizationTranscript {
            text: parsed.relue,
            unclear: parsed.unclear,
            styled: Some(match parsed.style_error {
                Some(code) => Err(OrganizationError::Other(format!("style: {code}"))),
                None => Ok(parsed.final_text),
            }),
            doubtful: parsed.doubtful,
        });
    }
    // La reponse est un objet `{ "text": ... }`, pas une chaine.
    let parsed: TranscribeResponse = handle_organization_response(response).await?;
    Ok(OrganizationTranscript {
        text: parsed.text,
        unclear: parsed.unclear,
        styled: None,
        doubtful: parsed.doubtful,
    })
}

/// Reformule côté serveur, en désignant le Style appliqué.
///
/// `style_id` accompagne toujours la consigne. Pour un Style **intégré** ou
/// **personnel**, la consigne appartient à l'utilisateur et le serveur
/// l'applique telle quelle. Pour un Style **d'organisation**, l'identifiant
/// porte un préfixe réservé et le serveur retrouve lui-même la consigne dans
/// le package actif : le poste n'y fait pas autorité, et un Style dépublié
/// cesse d'être exécutable même si le catalogue local est en retard.
pub async fn reformulate_organization(
    text: &str,
    style_id: &str,
    style_prompt: &str,
    session: &OrganizationCredentials,
) -> Result<String, OrganizationError> {
    let base_url = normalize_base_url(&session.server_url);
    let client = organization_client(&session.token);

    // Le serveur place la dictée dans le message, pas dans la consigne :
    // l'emplacement `${output}` n'y a rien à faire, et un modèle qui le lit
    // complète le gabarit au lieu de reformuler.
    let instruction = crate::rewrite::prompt::without_transcript_template(style_prompt);
    let body = serde_json::json!({
        "text": text,
        "style_id": style_id,
        "style_prompt": instruction,
    });

    let request = client
        .post(format!("{}/api/reformulate", base_url))
        .json(&body)
        .build()
        .map_err(|e| OrganizationError::Other(format!("invalid request: {}", e)))?;
    let response = send_traced(&client, request, None).await?;

    let parsed: ReformulateResponse = handle_organization_response(response).await?;
    Ok(parsed.text)
}

/// Envoie une requete en laissant derriere elle une trace exploitable.
///
/// La trace decrit la **forme** de la requete — methode, chemin, version, la
/// presence de `Content-Length` / `Transfer-Encoding` / `Expect`, le type MIME
/// et la taille du corps — puis son issue. Rien d'autre : voir
/// `crate::organization_trace`, ou aucune valeur d'en-tete sensible n'est meme lue.
///
/// C'est ce qui manquait devant `HTTP 400 Bad Request: Invalid HTTP request
/// received.` : le message ne disait pas comment le corps etait annonce, et
/// c'est precisement ce qu'une passerelle refuse.
async fn send_traced(
    client: &reqwest::Client,
    request: reqwest::Request,
    audio_bytes: Option<u64>,
) -> Result<reqwest::Response, OrganizationError> {
    crate::organization_trace::log_request(
        &crate::organization_trace::RequestShape::observe(&request).with_audio_bytes(audio_bytes),
    );

    match client.execute(request).await {
        Ok(response) => {
            crate::organization_trace::log_outcome(
                &crate::organization_trace::RequestOutcome::Status(response.status().as_u16()),
            );
            Ok(response)
        }
        Err(error) => {
            crate::organization_trace::log_outcome(
                &crate::organization_trace::RequestOutcome::from_error(&error),
            );
            if error.is_connect() || error.is_timeout() || error.is_request() {
                Err(OrganizationError::Network(error.to_string()))
            } else {
                Err(OrganizationError::Other(error.to_string()))
            }
        }
    }
}

async fn handle_organization_response<T: serde::de::DeserializeOwned>(
    response: reqwest::Response,
) -> Result<T, OrganizationError> {
    let status = response.status();
    if status == reqwest::StatusCode::UNAUTHORIZED {
        return Err(OrganizationError::Unauthorized);
    }
    if status == reqwest::StatusCode::FORBIDDEN {
        let text = response.text().await.unwrap_or_default();
        return Err(OrganizationError::Forbidden(parse_error_detail(&text)));
    }
    if status == reqwest::StatusCode::BAD_GATEWAY {
        let text = response.text().await.unwrap_or_default();
        return Err(OrganizationError::BadGateway(parse_error_detail(&text)));
    }
    if !status.is_success() {
        let text = response.text().await.unwrap_or_default();
        return Err(OrganizationError::Other(format!(
            "HTTP {}: {}",
            status, text
        )));
    }

    response
        .json::<T>()
        .await
        .map_err(|e| OrganizationError::Other(format!("invalid response: {}", e)))
}

fn parse_error_detail(text: &str) -> String {
    if text.is_empty() {
        return "erreur inconnue".to_string();
    }
    if let Ok(value) = serde_json::from_str::<serde_json::Value>(text) {
        if let Some(detail) = value.get("detail").and_then(|v| v.as_str()) {
            return detail.to_string();
        }
    }
    text.to_string()
}

#[derive(Clone, Copy)]
struct ReachabilityCacheEntry {
    reachable: bool,
    at: Instant,
}

const REACHABILITY_TTL: Duration = Duration::from_secs(30);

static REACHABILITY_CACHE: Mutex<Option<HashMap<String, ReachabilityCacheEntry>>> =
    Mutex::new(None);

pub fn is_server_reachable_cached(base_url: &str) -> Option<bool> {
    let normalized = normalize_base_url(base_url);
    let now = Instant::now();

    let mut cache_guard = REACHABILITY_CACHE.lock().unwrap_or_else(|e| e.into_inner());
    let cache = cache_guard.get_or_insert_with(HashMap::new);

    if let Some(entry) = cache.get(&normalized) {
        if now.duration_since(entry.at) < REACHABILITY_TTL {
            return Some(entry.reachable);
        }
    }
    None
}

async fn update_reachability_cache(base_url: &str) -> bool {
    let normalized = normalize_base_url(base_url);
    let reachable = check_server_reachability(&normalized).await;
    let now = Instant::now();

    let mut cache_guard = REACHABILITY_CACHE.lock().unwrap_or_else(|e| e.into_inner());
    let cache = cache_guard.get_or_insert_with(HashMap::new);
    cache.insert(normalized, ReachabilityCacheEntry { reachable, at: now });
    reachable
}

/// Le serveur repond-il ?
///
/// **Repondre n'est pas autoriser.** Cette sonde exigeait un statut 2xx, si
/// bien qu'un serveur repondant 401 — parce que la sonde n'envoie deliberement
/// aucun jeton — etait declare injoignable. C'est exactement ce qui se produit
/// sur un serveur Lab : `/api/health` y repond `401`, et le poste annoncait
/// « Serveur injoignable » a propos d'une machine qui lui parlait.
///
/// Seul un echec de transport — connexion refusee, TLS invalide, delai
/// depasse — signifie que le serveur est hors d'atteinte. Toute reponse HTTP,
/// quel que soit son code, prouve le contraire.
async fn check_server_reachability(base_url: &str) -> bool {
    let client = organization_request_client_with_timeout(None, Duration::from_secs(2));
    client
        .get(format!("{}/api/health", base_url))
        .send()
        .await
        .is_ok()
}

/// Retourne vrai si une session campus est présente — utile pour distinguer
/// « serveur injoignable » (session présente mais reachability à faux) de
/// « aucun mode campus » quand `should_use_organization` renvoie None.
pub fn has_organization_session(app: &AppHandle) -> bool {
    load_organization_session(app.clone())
        .ok()
        .flatten()
        .is_some()
}

pub async fn should_use_organization(app: &AppHandle) -> Option<OrganizationCredentials> {
    // Suspendu, le membre dicte en local : l'organisation ne reçoit plus rien
    // jusqu'à ce que `/api/me` le rétablisse.
    if !crate::licensing::organization_serves(
        is_organization_enabled(app),
        crate::licensing::is_organization_suspended(),
    ) {
        return None;
    }
    let session = load_organization_credentials(app).ok().flatten()?;
    match is_server_reachable_cached(&session.server_url) {
        Some(true) => Some(session),
        Some(false) => None,
        None => {
            if update_reachability_cache(&session.server_url).await {
                Some(session)
            } else {
                None
            }
        }
    }
}

pub fn invalidate_server_reachability_cache(base_url: &str) {
    let normalized = normalize_base_url(base_url);
    let mut cache_guard = REACHABILITY_CACHE.lock().unwrap_or_else(|e| e.into_inner());
    if let Some(cache) = cache_guard.as_mut() {
        cache.remove(&normalized);
    }
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn an_audio_file_goes_to_the_import_route() {
        // `/api/transcribe` borne la dictée (10 min par défaut, 25 Mo) :
        // un cours enregistré y était refusé (413).
        assert_eq!(
            file_transcription_url("https://nova.test"),
            "https://nova.test/api/import/transcribe"
        );
    }

    #[test]
    fn the_poste_waits_at_least_the_server_budget() {
        // ai_runtime.py : transcription 45 s + relecture 12 s + Style 45 s
        // (`/api/dictate`), AI Skill 90 s. Le poste coupait à 30 s.
        assert!(INFERENCE_TIMEOUT >= Duration::from_secs(45 + 12 + 45));
        assert!(INFERENCE_TIMEOUT >= Duration::from_secs(90));
    }

    #[test]
    fn a_dictation_does_not_wait_the_whole_server_budget() {
        assert_eq!(dictation_deadline(16_000 * 20), Duration::from_secs(25));
        assert_eq!(dictation_deadline(16_000 * 3600), INFERENCE_TIMEOUT);
    }

    #[test]
    fn a_server_that_never_answers_leaves_room_for_the_local_fallback() {
        let result = tauri::async_runtime::block_on(within_deadline(
            Duration::from_millis(20),
            std::future::pending::<Result<(), _>>(),
        ));
        assert!(matches!(result, Err(OrganizationError::BadGateway(_))));
    }

    #[test]
    fn a_busy_server_is_retried_after_the_delay_it_gives() {
        use std::time::Duration;
        assert_eq!(
            busy_retry_delay(r#"{"detail":{"code":"AI_RUNTIME_BUSY","retry_after":2}}"#),
            Duration::from_secs(2)
        );
        // Sans délai lisible, une seconde ; jamais plus de trois.
        assert_eq!(busy_retry_delay("trop de requêtes"), Duration::from_secs(1));
        assert_eq!(
            busy_retry_delay(r#"{"detail":{"retry_after":60}}"#),
            Duration::from_secs(3)
        );
    }

    #[test]
    fn an_unclear_dictation_is_read_from_the_server_reply() {
        let unclear: TranscribeResponse =
            serde_json::from_str(r#"{"text": "", "unclear": true}"#).unwrap();
        assert!(unclear.unclear);
        assert_eq!(unclear.text, "");
        // Un serveur plus ancien ne dit rien : la dictée est tenue pour comprise.
        let older: TranscribeResponse = serde_json::from_str(r#"{"text": "Bonjour."}"#).unwrap();
        assert!(!older.unclear);
        assert_eq!(older.text, "Bonjour.");
    }

    #[test]
    fn the_dictation_language_travels_with_the_audio() {
        let base = "https://nova.ipsa.fr";
        assert_eq!(
            transcribe_url(base, Some("fr")),
            "https://nova.ipsa.fr/api/transcribe?language=fr"
        );
        assert_eq!(
            transcribe_url(base, Some("en-US")),
            "https://nova.ipsa.fr/api/transcribe?language=en"
        );
        assert_eq!(
            transcribe_url(base, Some("zh-Hans")),
            "https://nova.ipsa.fr/api/transcribe?language=zh"
        );
        // Whisper devine, comme avant : « auto », rien, ou une valeur douteuse.
        for language in [
            None,
            Some("auto"),
            Some(""),
            Some("fr&x=1"),
            Some("français"),
        ] {
            assert_eq!(
                transcribe_url(base, language),
                "https://nova.ipsa.fr/api/transcribe"
            );
        }
    }

    fn lesson_json(extra: &str) -> String {
        format!(
            r#"{{"id":"l1","title":"T","description":"D","estimated_minutes":4,
               "difficulty":"beginner","order":1,"version":1,"tags":[],
               "blocks":[]{extra}}}"#
        )
    }

    #[test]
    fn closed_categories_announced_by_the_server_reach_the_interface() {
        let me: OrganizationMeResponse = serde_json::from_str(
            r#"{"email":"a@example.edu","role":"student","cohort":"",
                "closed_capabilities":["history","styles"]}"#,
        )
        .expect("me");
        assert_eq!(
            me.closed_capabilities,
            Some(vec!["history".to_string(), "styles".to_string()])
        );
        let sent = serde_json::to_value(&me).expect("serialize");
        assert_eq!(
            sent["closed_capabilities"],
            serde_json::json!(["history", "styles"])
        );
    }

    #[test]
    fn a_required_lesson_keeps_its_requirement_and_due_date() {
        let lesson: LearningLesson =
            serde_json::from_str(&lesson_json(r#","required":true,"due_at":1900000000.0"#))
                .expect("lesson");
        assert!(lesson.required);
        assert_eq!(lesson.due_at, Some(1_900_000_000.0));
        // Et l'interface les reçoit : la sérialisation vers le frontend les garde.
        let sent = serde_json::to_value(&lesson).expect("serialize");
        assert_eq!(sent["required"], serde_json::json!(true));
        assert_eq!(sent["due_at"], serde_json::json!(1_900_000_000.0));
    }

    #[test]
    fn a_lesson_from_an_older_server_is_optional_without_due_date() {
        let lesson: LearningLesson = serde_json::from_str(&lesson_json("")).expect("lesson");
        assert!(!lesson.required);
        assert_eq!(lesson.due_at, None);
        assert_eq!(lesson.content_locale, None);
    }

    #[test]
    fn a_lesson_written_by_the_organization_keeps_the_language_of_its_text() {
        let lesson: LearningLesson =
            serde_json::from_str(&lesson_json(r#","custom":true,"content_locale":"fr""#))
                .expect("lesson");
        assert_eq!(lesson.content_locale.as_deref(), Some("fr"));
        let sent = serde_json::to_value(&lesson).expect("serialize");
        assert_eq!(sent["content_locale"], serde_json::json!("fr"));
    }

    #[test]
    fn the_learning_catalog_is_asked_in_the_interface_language() {
        assert_eq!(
            learning_catalog_url("https://nova.example.edu", "fr"),
            "https://nova.example.edu/api/learning/catalog?locale=fr"
        );
        assert_eq!(
            learning_catalog_url("https://nova.example.edu", "pt-BR"),
            "https://nova.example.edu/api/learning/catalog?locale=pt-BR"
        );
    }

    #[test]
    fn a_value_that_is_not_a_language_code_is_never_sent() {
        for language in ["", "fr&admin=1", "../fr", "fr fr"] {
            assert_eq!(
                learning_catalog_url("https://nova.example.edu", language),
                "https://nova.example.edu/api/learning/catalog"
            );
        }
    }

    #[test]
    fn session_metadata_never_serializes_a_token() {
        let stored = StoredOrganizationSession {
            server_url: "https://campus.example.edu".to_string(),
            email: "student@example.edu".to_string(),
            organization: None,
            token: None,
        };

        let value = serde_json::to_value(stored).expect("session metadata serializes");
        assert_eq!(value.get("token"), None);
        assert_eq!(value["email"], "student@example.edu");
    }

    #[test]
    fn legacy_plaintext_session_can_be_migrated() {
        let value = serde_json::json!({
            "server_url": "https://campus.example.edu",
            "email": "student@example.edu",
            "token": "legacy-secret",
        });

        let stored: StoredOrganizationSession =
            serde_json::from_value(value).expect("legacy session deserializes");
        assert_eq!(stored.token.as_deref(), Some("legacy-secret"));
    }

    #[test]
    fn credential_username_does_not_expose_account_identity() {
        let session = OrganizationSession {
            server_url: "https://campus.example.edu".to_string(),
            email: "student@example.edu".to_string(),
            organization: None,
        };

        let username = credential_username(&session);
        assert_eq!(username.len(), 64);
        assert!(!username.contains("student"));
        assert!(!username.contains("example.edu"));
    }

    #[test]
    fn a_session_survives_a_change_of_server_address() {
        // Le défaut que la découverte rendait inévitable : une organisation qui
        // déménage perdait sa session, sans que personne comprenne pourquoi.
        let before = OrganizationSession {
            server_url: "https://avant.example.edu".to_string(),
            email: "etudiant@example.edu".to_string(),
            organization: Some("ecole".to_string()),
        };
        let after = OrganizationSession {
            server_url: "https://apres.example.edu".to_string(),
            ..before.clone()
        };
        assert_eq!(credential_username(&before), credential_username(&after));
    }

    #[test]
    fn two_organizations_never_share_a_keyring_entry() {
        let first = OrganizationSession {
            server_url: "https://nova.example.edu".to_string(),
            email: "personne@example.edu".to_string(),
            organization: Some("ecole-a".to_string()),
        };
        let second = OrganizationSession {
            organization: Some("ecole-b".to_string()),
            ..first.clone()
        };
        assert_ne!(credential_username(&first), credential_username(&second));
    }

    #[test]
    fn a_session_without_an_organization_keeps_its_legacy_entry() {
        // Les sessions créées avant la découverte continuent de fonctionner :
        // aucune migration forcée, aucune reconnexion imposée.
        let legacy = OrganizationSession {
            server_url: "https://campus.example.edu".to_string(),
            email: "student@example.edu".to_string(),
            organization: None,
        };
        let expected = format!(
            "{:x}",
            Sha256::digest("https://campus.example.edu|student@example.edu".as_bytes())
        );
        assert_eq!(credential_username(&legacy), expected);
    }

    // ── Où la configuration Campus est lue ──────────────────────────────

    fn write_config(dir: &Path) {
        std::fs::create_dir_all(dir).expect("config directory is created");
        std::fs::write(
            dir.join(ORGANIZATION_CONFIG_FILENAME),
            r#"{"server_url":"https://campus.example.edu"}"#,
        )
        .expect("config is written");
    }

    #[test]
    fn a_machine_wide_configuration_is_found() {
        let machine = tempfile::tempdir().expect("machine directory");
        let exe = tempfile::tempdir().expect("executable directory");
        write_config(machine.path());

        assert_eq!(
            resolve_organization_config_path(Some(machine.path()), exe.path()),
            Some(machine.path().join(ORGANIZATION_CONFIG_FILENAME))
        );
    }

    #[test]
    fn a_configuration_beside_the_executable_still_works() {
        // Postes déjà déployés et installation portable : ni l'un ni l'autre
        // n'a de configuration machine.
        let machine = tempfile::tempdir().expect("machine directory");
        let exe = tempfile::tempdir().expect("executable directory");
        write_config(exe.path());

        assert_eq!(
            resolve_organization_config_path(Some(machine.path()), exe.path()),
            Some(exe.path().join(ORGANIZATION_CONFIG_FILENAME))
        );
    }

    #[test]
    fn the_managed_configuration_wins_over_the_one_beside_the_executable() {
        // Un fichier laissé à côté de l'exécutable ne doit pas pouvoir
        // détourner un poste géré par la DSI.
        let machine = tempfile::tempdir().expect("machine directory");
        let exe = tempfile::tempdir().expect("executable directory");
        write_config(machine.path());
        write_config(exe.path());

        assert_eq!(
            resolve_organization_config_path(Some(machine.path()), exe.path()),
            Some(machine.path().join(ORGANIZATION_CONFIG_FILENAME))
        );
    }

    #[test]
    fn without_any_configuration_nova_stays_unmanaged() {
        // Comportement inchangé : l'utilisateur saisit lui-même son serveur.
        let machine = tempfile::tempdir().expect("machine directory");
        let exe = tempfile::tempdir().expect("executable directory");

        assert_eq!(
            resolve_organization_config_path(Some(machine.path()), exe.path()),
            None
        );
        assert_eq!(resolve_organization_config_path(None, exe.path()), None);
    }

    #[test]
    fn a_missing_machine_directory_falls_back_instead_of_failing() {
        let exe = tempfile::tempdir().expect("executable directory");
        write_config(exe.path());
        let absent = exe.path().join("no-such-directory");

        assert_eq!(
            resolve_organization_config_path(Some(&absent), exe.path()),
            Some(exe.path().join(ORGANIZATION_CONFIG_FILENAME))
        );
    }

    #[cfg(windows)]
    #[test]
    fn the_machine_directory_is_program_data() {
        // ProgramData, et non un chemin dans le profil : la configuration doit
        // être commune à tous les comptes du poste.
        let dir = machine_config_dir().expect("ProgramData is defined on Windows");
        assert!(dir.ends_with("Nova"));
        assert_eq!(
            dir.parent().map(Path::to_path_buf),
            std::env::var_os("ProgramData").map(PathBuf::from)
        );
    }

    #[test]
    fn no_server_address_is_hard_coded() {
        // Nova ne connaît aucun établissement : l'adresse vient toujours de la
        // configuration déployée, ou de l'utilisateur. Le marqueur est
        // reconstruit pour que cette chaîne ne se coupe pas elle-même.
        let marker = format!("#[cfg({})]", "test");
        let production = include_str!("organization.rs")
            .split(&marker)
            .next()
            .expect("the file has a production section");

        assert!(
            !production.contains("https://") && !production.contains("http://"),
            "an absolute server address must never be compiled into Nova"
        );
    }

    // ── Ce que chaque édition installe ──────────────────────────────────

    #[test]
    fn personal_installs_for_the_current_user_only() {
        // Nova Personal ne doit jamais réclamer de droits administrateur :
        // absence d'`installMode` = `currentUser`, le défaut de Tauri.
        let config: serde_json::Value = serde_json::from_str(include_str!("../../tauri.conf.json"))
            .expect("tauri.conf.json parses");

        assert_eq!(
            config.pointer("/bundle/windows/nsis/installMode"),
            None,
            "adding installMode here would change Nova Personal too"
        );
    }

    #[test]
    fn the_installer_never_touches_the_legacy_machine_configuration() {
        // L'installateur écrit désormais la configuration de déploiement
        // d'entreprise (`organization.json`) — c'est tout l'objet du
        // déploiement géré. Mais `campus-config.json`, déposé par la DSI par
        // un mécanisme séparé, ne lui appartient toujours pas : une mise à
        // jour qui l'écraserait déconnecterait silencieusement un pilote.
        let installer = include_str!("../../nsis/installer.nsi");
        assert!(
            !installer.to_lowercase().contains("campus-config"),
            "the installer must never write to or delete the legacy machine configuration"
        );
    }

    #[test]
    fn the_installer_writes_the_machine_configuration_only_when_asked() {
        // L'invariant qui compte n'est plus « ne touche pas au répertoire
        // machine » mais « ne le réécrit pas tout seul » : une mise à jour
        // lancée sans paramètre de déploiement doit préserver le rattachement
        // à l'organisation.
        let installer = include_str!("../../nsis/installer.nsi");
        let write = installer
            .find(r#"CopyFiles /SILENT "$ManagedConfigSource""#)
            .expect("the managed configuration is written somewhere");
        let guard = installer
            .find(r#"${If} $DeploymentId != """#)
            .expect("the write is guarded by a deployment parameter");
        assert!(
            guard < write,
            "the machine configuration must only be written when this run carries one"
        );
    }

    #[test]
    fn only_an_explicit_purge_deletes_the_machine_configuration() {
        // Une désinstallation ordinaire, une réparation et une mise à jour
        // conservent la configuration. La purger est une action
        // administrative distincte, demandée explicitement.
        let installer = include_str!("../../nsis/installer.nsi");
        let purge = installer
            .find("${If} $PurgeConfigMode = 1")
            .expect("a purge guard exists");
        for deletion in [
            r#"Delete "$COMMONPROGRAMDATA\Nova\organization.json""#,
            r#"Delete "$COMMONPROGRAMDATA\Nova\device.json""#,
            r#"RMDir /r "$COMMONPROGRAMDATA\Nova\logs""#,
            r#"RMDir "$COMMONPROGRAMDATA\Nova""#,
        ] {
            let at = installer
                .find(deletion)
                .unwrap_or_else(|| panic!("deletion not found: {deletion}"));
            assert!(
                purge < at,
                "{deletion} must sit behind the explicit purge guard"
            );
        }
        // Et rien ne supprime le répertoire machine en bloc.
        assert!(
            !installer.contains(r#"RMDir /r "$COMMONPROGRAMDATA\Nova""#),
            "the machine configuration directory must never be removed recursively"
        );
    }

    #[test]
    fn the_installer_accepts_no_dangerous_parameter() {
        // Ni adresse de serveur libre, ni commande, ni script, ni secret : un
        // installeur qui les accepterait deviendrait un moyen d'execution
        // arbitraire declenchable par n'importe quel outil de deploiement.
        let installer = include_str!("../../nsis/installer.nsi");
        for forbidden in [
            "/SERVER_URL",
            "/COMMAND=",
            "/SCRIPT",
            "/TOKEN",
            "/PASSWORD",
            "/SECRET",
        ] {
            assert!(
                !installer.contains(forbidden),
                "the installer must not accept {forbidden}"
            );
        }
    }

    #[test]
    fn organization_installs_for_the_whole_machine() {
        let config: serde_json::Value =
            serde_json::from_str(include_str!("../../tauri.campus.conf.json"))
                .expect("tauri.campus.conf.json parses");

        assert_eq!(
            config.pointer("/bundle/windows/nsis/installMode"),
            Some(&serde_json::Value::String("perMachine".to_string()))
        );
    }
}

/// L'enrolement doit survivre a une fermeture de Nova Lab, et le jeton ne doit
/// jamais toucher le disque.
///
/// Le scenario est joue en entier — enrolement, redemarrage, restauration,
/// appel authentifie — sans trousseau ni AppHandle : la memoire du systeme est
/// remplacee par une `HashMap`, ce que la separation `split`/`join` rend
/// possible. C'est cette separation qui est la propriete de securite ; le
/// trousseau n'en est que l'implementation.
#[cfg(all(test, feature = "lab"))]
mod lab_persistence_tests {
    use super::*;
    use std::collections::HashMap;

    /// Certificat DER auto-signe, fige comme vecteur de test.
    ///
    /// Litteral plutot que genere a l'execution : un test qui fabrique son
    /// propre certificat depend d'une bibliotheque de cryptographie que ce
    /// binaire n'embarque pas, et cesserait de verifier ce qu'il pretend
    /// verifier le jour ou cette generation changerait. Il n'a rien de secret —
    /// c'est une paire jetable, sans usage hors de ce fichier.
    const TEST_CERTIFICATE_B64: &str = concat!(
        "MIIBQTCB6KADAgECAgEBMAoGCCqGSM49BAMCMCAxHjAcBgNVBAMMFW5vdmEtbGFiLXRlc3QtZml4",
        "dHVyZTAeFw0yNjAxMDEwMDAwMDBaFw00NjAxMDEwMDAwMDBaMCAxHjAcBgNVBAMMFW5vdmEtbGFi",
        "LXRlc3QtZml4dHVyZTBZMBMGByqGSM49AgEGCCqGSM49AwEHA0IABHRD7L5o9qRe6FAwE3hDIlJF",
        "jp1BUlU31+14QVeakkeNBUAI8JiNDQkXHAzeEr5Y61mVuRYbO0D+cHFEnBIKQt+jEzARMA8GA1Ud",
        "EwEB/wQFMAMBAf8wCgYIKoZIzj0EAwIDSAAwRQIhAOEXKTIh51Dmi4YrcFO/csclxaBBe/6nvdWR",
        "OfSjBCmYAiAGGLcysIxpYsYbnBvqJRwQH5HTH5jZSfAhsy5xLSyLpQ==",
    );

    fn sample_certificate() -> Vec<u8> {
        use base64::Engine as _;
        base64::engine::general_purpose::STANDARD
            .decode(TEST_CERTIFICATE_B64)
            .expect("vecteur de test decodable")
    }

    fn sample_connection() -> LabConnection {
        LabConnection {
            endpoint: "https://192.168.0.26:8443".to_string(),
            certificate_der: sample_certificate(),
            device_token: "device-token-tres-secret".to_string(),
        }
    }

    #[test]
    fn le_jeton_ne_part_jamais_sur_le_disque() {
        let connection = sample_connection();
        let (record, token) = split_lab_connection(&connection);
        let written = serde_json::to_string(&record).expect("serialisable");

        assert!(
            !written.contains(&token),
            "le jeton du peripherique s'est retrouve dans les metadonnees : {written}"
        );
        assert!(!written.contains("device_token"));
        assert!(written.contains("192.168.0.26"));
    }

    #[test]
    fn enrolement_puis_redemarrage_restaure_la_meme_connexion() {
        let connection = sample_connection();

        // Enrolement : le secret d'un cote, les metadonnees de l'autre.
        let (record, token) = split_lab_connection(&connection);
        let mut vault: HashMap<String, String> = HashMap::new();
        vault.insert(record.endpoint.clone(), token);
        let on_disk = serde_json::to_string(&record).expect("serialisable");

        // Fermeture : tout ce qui vivait en memoire disparait.
        drop(record);
        drop(connection);

        // Redemarrage : on ne dispose que du disque et du trousseau.
        let reread: LabConnectionRecord =
            serde_json::from_str(&on_disk).expect("metadonnees relisibles");
        let recovered_token = vault
            .get(&reread.endpoint)
            .expect("le trousseau porte le jeton");
        let restored = join_lab_connection(&reread, recovered_token).expect("restauration");

        assert_eq!(restored, sample_connection());
    }

    #[test]
    fn la_connexion_restauree_authentifie_ses_appels() {
        let (record, token) = split_lab_connection(&sample_connection());
        let restored = join_lab_connection(&record, &token).expect("restauration");
        let headers = lab_device_headers(&restored).expect("en-tetes");

        // C'est cet en-tete qui manquait apres un redemarrage, et sans lui le
        // serveur repond 401 sur tout `/api/*`.
        assert_eq!(
            headers
                .get("X-Nova-Lab-Device")
                .and_then(|v| v.to_str().ok()),
            Some("device-token-tres-secret")
        );
    }

    #[test]
    fn un_enrolement_sans_jeton_est_refuse() {
        let (record, _) = split_lab_connection(&sample_connection());
        // Metadonnees presentes, secret disparu : on refuse plutot que de
        // fabriquer une connexion qui echouera a chaque appel.
        assert!(join_lab_connection(&record, "").is_err());
        assert!(join_lab_connection(&record, "   ").is_err());
    }

    #[test]
    fn un_certificat_illisible_est_refuse() {
        let mut record = split_lab_connection(&sample_connection()).0;
        record.certificate_b64 = "pas-du-base64-valide!!".to_string();
        assert!(join_lab_connection(&record, "jeton").is_err());

        let mut record = split_lab_connection(&sample_connection()).0;
        use base64::Engine as _;
        record.certificate_b64 = base64::engine::general_purpose::STANDARD.encode([0u8, 1, 2, 3]);
        assert!(join_lab_connection(&record, "jeton").is_err());
    }

    #[test]
    fn la_trace_de_debogage_ne_divulgue_pas_le_jeton() {
        // `assert_eq!` exige `Debug` ; un `derive` aurait imprime le jeton en
        // clair au premier `{:?}`. Ce test tient l'invariant a la place du
        // reviewer.
        let rendered = format!("{:?}", sample_connection());
        assert!(
            !rendered.contains("device-token-tres-secret"),
            "le jeton du peripherique s'est retrouve dans une trace : {rendered}"
        );
        assert!(!rendered.contains("192.168.0.26"));
    }

    /// Tout ce qu'un jeton ne peut pas etre, et pourquoi.
    ///
    /// Ces valeurs ne sont pas theoriques : le jeton revient du trousseau du
    /// systeme au demarrage, et rien ne garantit qu'il en revient intact. Le
    /// retour chariot et le saut de ligne sont les plus graves — ils
    /// terminent une ligne d'en-tete, donc un jeton qui en contient decrit
    /// des en-tetes que Nova n'a pas voulus.
    ///
    /// Les deux dernieres entrees sont celles qui ont fait echouer ce test a
    /// sa premiere execution : `HeaderValue::from_str` les accepte, parce que
    /// sa regle est `b >= 32` et laisse donc passer tout l'`obs-text`. C'est
    /// ce qui a rendu necessaire le controle d'ASCII separe.
    const JETONS_REFUSES: [(&str, &str); 9] = [
        ("", "vide"),
        ("   ", "espaces seulement"),
        ("jeton\r\nX-Injecte: oui", "injection par CRLF"),
        ("jeton\rsuite", "retour chariot seul"),
        ("jeton\nsuite", "saut de ligne seul"),
        ("jeton\u{0}suite", "octet nul"),
        ("jeton\u{1b}[31m", "caractere de controle"),
        ("jeton-\u{e9}chantillon", "non ASCII (accent)"),
        ("jeton-\u{1f512}", "non ASCII (hors BMP)"),
    ];

    #[test]
    fn aucun_jeton_malforme_nest_accepte() {
        for (jeton, pourquoi) in JETONS_REFUSES {
            assert!(
                validate_device_token(jeton).is_err(),
                "jeton accepte alors qu'il ne devait pas l'etre ({pourquoi})"
            );
        }
    }

    #[test]
    fn un_jeton_malforme_ne_se_restaure_pas_depuis_le_stockage() {
        // La porte du chemin 2 : ce qui revient du trousseau au demarrage.
        let (record, _) = split_lab_connection(&sample_connection());
        for (jeton, pourquoi) in JETONS_REFUSES {
            assert!(
                join_lab_connection(&record, jeton).is_err(),
                "une connexion a ete recomposee sur un jeton invalide ({pourquoi})"
            );
        }
    }

    #[test]
    fn un_jeton_malforme_natteint_jamais_letat_du_poste() {
        let _exclusive = super::wire_test_support::exclusive();

        for (jeton, pourquoi) in JETONS_REFUSES {
            let refus = set_lab_connection(LabConnection {
                device_token: jeton.to_string(),
                ..sample_connection()
            });
            assert!(refus.is_err(), "jeton installe malgre tout ({pourquoi})");
            // Et c'est la propriete qui compte : le poste se declare non
            // enrole, donc `organization_request_client_with_timeout` ne prendra pas
            // la branche Lab et aucune requete authentifiee ne partira.
            assert!(
                !lab_connection_active(),
                "le poste se croit enrole apres un jeton invalide ({pourquoi})"
            );
        }

        super::wire_test_support::reset_lab_connection();
    }

    #[test]
    fn un_jeton_conforme_reste_accepte() {
        // Le garde-fou doit refuser, pas tout refuser.
        for jeton in [
            "device-token-tres-secret",
            "eyJhbGciOiJIUzI1NiJ9.eyJzdWIiOiIxIn0.c2ln",
            "Bearer~!@#$%^&*()_+-=[]{}|;:'\",.<>/?",
        ] {
            assert!(
                validate_device_token(jeton).is_ok(),
                "jeton legitime refuse : {jeton}"
            );
        }
    }

    #[test]
    fn le_jeton_accepte_construit_un_en_tete_sans_paniquer() {
        // `lab_device_headers` ne peut plus etre atteint avec une valeur qu'il
        // refuserait : c'est ce qui permet de retirer le `expect` du chemin de
        // production.
        let connection = sample_connection();
        assert!(validate_device_token(&connection.device_token).is_ok());
        assert!(lab_device_headers(&connection).is_ok());
    }

    #[test]
    fn le_trousseau_du_lab_est_distinct_de_celui_du_organization() {
        // Se deconnecter de son organisation ne doit pas desenroler la machine.
        assert_ne!(
            LAB_DEVICE_CREDENTIAL_SERVICE,
            ORGANIZATION_CREDENTIAL_SERVICE
        );
    }
}

/// Ce que le serveur repond, et ce que le poste accepte de lire.
///
/// Le defaut corrige ici etait invisible a la compilation :
/// `handle_organization_response` est generique, et `Result<String, _>` faisait
/// choisir `T = String` par inference. `serde` demandait alors une **chaine
/// JSON nue** la ou le serveur envoie un objet, et l'echec ressortait en
/// « invalid response » — un message qui ne designe pas sa cause. Les
/// structures existaient pourtant deja, utilisees par le seul chemin de
/// transcription de fichier.
#[cfg(test)]
mod organization_response_tests {
    use super::*;

    const SERVER_PAYLOAD: &str = r#"{"text":"Bonjour, ceci est un essai de dictee."}"#;

    #[test]
    fn la_transcription_lit_lobjet_renvoye_par_le_serveur() {
        let parsed: TranscribeResponse =
            serde_json::from_str(SERVER_PAYLOAD).expect("objet deserialisable");
        assert_eq!(parsed.text, "Bonjour, ceci est un essai de dictee.");
    }

    #[test]
    fn structuring_long_notes_waits_as_long_as_the_server_may_work() {
        // Le poste coupait à 30 s alors que le serveur s'en accorde 60 par
        // morceau de 4000 caractères : une longue transcription échouait côté
        // poste avant que le serveur ait fini.
        assert_eq!(structured_notes_timeout(200), Duration::from_secs(90));
        assert_eq!(structured_notes_timeout(4_000), Duration::from_secs(90));
        assert_eq!(structured_notes_timeout(20_000), Duration::from_secs(330));
        assert_eq!(structured_notes_timeout(200_000), Duration::from_secs(600));
    }

    #[test]
    fn la_reformulation_lit_lobjet_renvoye_par_le_serveur() {
        let parsed: ReformulateResponse =
            serde_json::from_str(SERVER_PAYLOAD).expect("objet deserialisable");
        assert_eq!(parsed.text, "Bonjour, ceci est un essai de dictee.");
    }

    #[test]
    fn lancienne_forme_naurait_jamais_pu_marcher() {
        // La regression exacte : demander un `String` pour un objet JSON.
        // Ce test echouerait si quelqu'un revenait a `Result<String, _>` sans
        // structure de reponse.
        let as_bare_string = serde_json::from_str::<String>(SERVER_PAYLOAD);
        assert!(
            as_bare_string.is_err(),
            "un objet JSON ne se lit pas comme une chaine ;              c'est ce que faisaient transcribe_organization et reformulate_organization"
        );
    }

    #[test]
    fn un_champ_texte_absent_est_refuse() {
        // Mieux vaut une erreur nette qu'une transcription vide silencieuse.
        assert!(serde_json::from_str::<TranscribeResponse>(r#"{"result":"x"}"#).is_err());
        assert!(serde_json::from_str::<ReformulateResponse>("{}").is_err());
    }

    #[test]
    fn les_champs_supplementaires_du_serveur_sont_tolerees() {
        // Le serveur doit pouvoir enrichir sa reponse sans casser les postes
        // deja deployes.
        let payload = r#"{"text":"ok","duration_ms":1234,"model":"whisper"}"#;
        let parsed: TranscribeResponse = serde_json::from_str(payload).expect("tolerant");
        assert_eq!(parsed.text, "ok");
    }
}

/// Ce que le poste envoie reellement sur le fil.
///
/// ## Pourquoi un vrai serveur, et pas une assertion sur une structure
///
/// Le defaut corrige ici etait invisible a toute inspection locale : le
/// `Content-Length` annonce etait coherent avec ce que le code croyait envoyer,
/// et faux par rapport a ce qui partait. Seul un tiers qui compte les octets
/// pouvait le voir — c'est le serveur du Lab qui l'a fait, apres coup et en
/// production. Ce test refait ce comptage, en local, avant.
///
/// Le serveur est un `TcpListener` de la bibliotheque standard : il lit les
/// en-tetes, releve le `Content-Length` annonce, puis compte les octets du
/// corps effectivement recus. Aucune dependance de plus, et aucune confiance
/// accordee a la couche qui est precisement mise en doute.
/// Etat partage entre les tests reseau, et le verrou qui les serialise.
///
/// `LAB_CONNECTION` est un `static` : deux tests qui tournent en parallele se
/// le disputent. Le test TLS y installe une connexion, et le test HTTP
/// construit alors un client `https_only` qui refuse son URL `http://` — aucune
/// connexion, delai depasse. Le defaut etait dans mes tests, pas dans le
/// client, mais il rendait la CI rouge pour une mauvaise raison.
#[cfg(test)]
pub(crate) mod wire_test_support {
    use std::sync::{Mutex, MutexGuard, OnceLock};

    static LOCK: OnceLock<Mutex<()>> = OnceLock::new();

    /// Serialise les tests qui touchent a l'etat Lab global, et remet cet etat
    /// a zero avant de rendre la main. Le verrou est volontairement resistant a
    /// l'empoisonnement : un test qui echoue ne doit pas en bloquer un autre.
    pub(crate) fn exclusive() -> MutexGuard<'static, ()> {
        let guard = LOCK
            .get_or_init(|| Mutex::new(()))
            .lock()
            .unwrap_or_else(|poisoned| poisoned.into_inner());
        reset_lab_connection();
        guard
    }

    #[cfg(feature = "lab")]
    pub(crate) fn reset_lab_connection() {
        if let Ok(mut stored) = super::LAB_CONNECTION.lock() {
            *stored = None;
        }
    }

    #[cfg(not(feature = "lab"))]
    pub(crate) fn reset_lab_connection() {}
}

#[cfg(test)]
mod multipart_wire_tests {
    use super::*;
    use std::io::{Read, Write};
    use std::net::TcpListener;

    /// Taille voisine d'une dictee reelle de seize secondes.
    const AUDIO_BYTES: usize = 513_644;

    /// Au-dela, le test echoue au lieu d'attendre. Le client, lui, abandonne
    /// apres 30 s : ce delai laisse la place a un echec propre.
    const TEST_DEADLINE: std::time::Duration = std::time::Duration::from_secs(60);

    /// Ce qu'un tiers a reellement vu passer sur la connexion.
    struct OnTheWire {
        /// Ce que le client a declare.
        announced: u64,
        /// Octets du corps, lus jusqu'a concurrence de ce qui etait declare.
        body_read: usize,
        /// Octets arrives **apres** la fin du corps declare. Doit etre nul.
        trailing: usize,
        content_type: String,
        has_content_length: bool,
        transfer_encoding: Option<String>,
    }

    /// Lit une requete entiere, puis draine tout ce qui suit.
    ///
    /// Le drainage est le coeur du test : le serveur du Lab a mesure 16 692
    /// octets arrivant apres la frontiere annoncee. Un test qui s'arrete a
    /// `Content-Length` ne peut pas les voir — et c'est exactement pour cela
    /// que le precedent passait alors que la production echouait.
    fn observe_on_the_wire(listener: TcpListener) -> OnTheWire {
        let (mut stream, _) = listener.accept().expect("connexion acceptee");
        let mut buffer = Vec::new();
        let mut chunk = vec![0u8; 65536];

        let header_end = loop {
            if let Some(at) = buffer.windows(4).position(|w| w == b"\r\n\r\n") {
                break at + 4;
            }
            let read = stream.read(&mut chunk).expect("lecture des en-tetes");
            assert!(read > 0, "connexion fermee avant la fin des en-tetes");
            buffer.extend_from_slice(&chunk[..read]);
        };

        let headers = String::from_utf8_lossy(&buffer[..header_end]).to_string();
        let value = |name: &str| -> Option<String> {
            headers.lines().find_map(|line| {
                let (key, value) = line.split_once(':')?;
                (key.trim().eq_ignore_ascii_case(name)).then(|| value.trim().to_string())
            })
        };

        let has_content_length = value("content-length").is_some();
        let announced: u64 = value("content-length")
            .unwrap_or_else(|| "0".to_string())
            .parse()
            .expect("longueur numerique");

        let mut body_read = buffer.len() - header_end;
        while (body_read as u64) < announced {
            let read = stream.read(&mut chunk).expect("lecture du corps");
            if read == 0 {
                break;
            }
            body_read += read;
        }

        // Tout ce qui arrive ensuite est de trop. La passerelle l'a lu comme le
        // debut d'une nouvelle requete et a repondu 400.
        let mut trailing = 0usize;
        stream
            .set_read_timeout(Some(std::time::Duration::from_millis(600)))
            .expect("delai de lecture");
        loop {
            match stream.read(&mut chunk) {
                Ok(0) => break,
                Ok(read) => trailing += read,
                Err(_) => break,
            }
        }

        let payload = b"{\"text\":\"transcription du serveur de test\"}";
        let response = format!(
            "HTTP/1.1 200 OK\r\nContent-Type: application/json\r\nContent-Length: {}\r\n\r\n",
            payload.len()
        );
        let _ = stream.write_all(response.as_bytes());
        let _ = stream.write_all(payload);
        let _ = stream.flush();

        OnTheWire {
            announced,
            body_read,
            trailing,
            content_type: value("content-type").unwrap_or_default(),
            has_content_length,
            transfer_encoding: value("transfer-encoding"),
        }
    }

    /// Un WAV credible : en-tete RIFF puis des echantillons.
    fn write_sample_wav(bytes: usize) -> tempfile::NamedTempFile {
        let mut file = tempfile::NamedTempFile::new().expect("fichier temporaire");
        let mut wav = Vec::with_capacity(bytes);
        wav.extend_from_slice(b"RIFF");
        wav.extend_from_slice(&((bytes - 8) as u32).to_le_bytes());
        wav.extend_from_slice(b"WAVEfmt ");
        wav.resize(bytes, 0x5A);
        file.write_all(&wav).expect("ecriture du wav");
        file.flush().expect("vidage");
        file
    }

    /// Le test central : **le vrai `transcribe_organization`**, pas une reconstitution.
    #[test]
    fn transcribe_organization_nenvoie_rien_apres_le_corps_declare() {
        // Etat Lab remis a zero : ce test veut le client HTTP ordinaire.
        let _exclusive = super::wire_test_support::exclusive();

        let listener = TcpListener::bind("127.0.0.1:0").expect("port local");
        let port = listener.local_addr().expect("adresse").port();
        // Le resultat passe par un canal, pas par `join()` : si le client ne se
        // connecte jamais, `accept()` attend indefiniment et `cargo test`, qui
        // n'impose aucun delai, laisserait la CI bloquee des heures. Un test
        // doit echouer, pas se taire.
        let (done, observed) = std::sync::mpsc::channel();
        std::thread::spawn(move || {
            let _ = done.send(observe_on_the_wire(listener));
        });

        let wav = write_sample_wav(AUDIO_BYTES);
        let session = OrganizationCredentials {
            session: OrganizationSession {
                server_url: format!("http://127.0.0.1:{port}"),
                email: "essai@example.test".to_string(),
                organization: None,
            },
            token: "jeton-de-session-factice".to_string(),
        };

        let runtime = tokio::runtime::Builder::new_current_thread()
            .enable_all()
            .build()
            .expect("runtime");
        let transcription = runtime.block_on(transcribe_organization(wav.path(), &session, None));

        let wire = observed
            .recv_timeout(TEST_DEADLINE)
            .expect("le serveur de test n'a rien recu dans le delai imparti");

        // 1. Le client doit declarer une longueur, et une seule facon de cadrer.
        assert!(
            wire.has_content_length,
            "aucun Content-Length declare : le cadrage du corps devient implicite"
        );
        assert_eq!(
            wire.transfer_encoding, None,
            "le corps ne doit pas etre decoupe en morceaux : la passerelle l'a refuse"
        );

        // 2. Rien apres la frontiere annoncee. C'est la regression mesuree par
        //    le serveur : 513 826 declares, 530 518 sur la connexion.
        assert_eq!(
            wire.trailing, 0,
            "{} octets envoyes apres la fin du corps declare ({} annonces, {} lus)",
            wire.trailing, wire.announced, wire.body_read
        );

        // 3. Et le corps declare est bien arrive en entier.
        assert_eq!(wire.body_read as u64, wire.announced);

        // 4. La longueur declaree couvre l'audio **et** son enveloppe.
        assert!(
            wire.announced > AUDIO_BYTES as u64,
            "l'enveloppe multipart doit etre comptee : {} declares pour {} octets d'audio",
            wire.announced,
            AUDIO_BYTES
        );
        assert!(wire
            .content_type
            .starts_with("multipart/form-data; boundary="));

        // 5. Et la reponse du serveur est bien lue comme un objet.
        assert_eq!(
            transcription.expect("le serveur de test a repondu 200"),
            "transcription du serveur de test"
        );
    }

    #[test]
    fn le_corps_encadre_exactement_laudio() {
        let audio = b"des octets d'audio".to_vec();
        let multipart = build_audio_multipart("file", "recording.wav", "audio/wav", &audio, &[]);

        let rendered = String::from_utf8_lossy(&multipart.body);
        assert!(rendered
            .contains("Content-Disposition: form-data; name=\"file\"; filename=\"recording.wav\""));
        assert!(rendered.contains("Content-Type: audio/wav"));

        let boundary = multipart
            .content_type
            .split("boundary=")
            .nth(1)
            .expect("frontiere annoncee");
        assert!(rendered.starts_with(&format!("--{boundary}\r\n")));
        assert!(rendered.ends_with(&format!("\r\n--{boundary}--\r\n")));
        assert_eq!(multipart.audio_bytes, audio.len());
    }

    #[test]
    fn deux_envois_ne_partagent_pas_leur_frontiere() {
        let audio = vec![0u8; 32];
        let first = build_audio_multipart("file", "a.wav", "audio/wav", &audio, &[]);
        let second = build_audio_multipart("file", "a.wav", "audio/wav", &audio, &[]);
        assert_ne!(first.content_type, second.content_type);
    }

    #[test]
    fn le_style_part_avant_l_audio_et_ne_compte_pas_dans_l_audio() {
        let audio = vec![7u8; 16];
        let multipart = build_audio_multipart(
            "file",
            "a.wav",
            "audio/wav",
            &audio,
            &[("style_id", "notes"), ("style_prompt", "Écris des notes.")],
        );
        let body = String::from_utf8_lossy(&multipart.body);
        let style = body
            .find("name=\"style_prompt\"\r\n\r\nÉcris des notes.\r\n")
            .expect("le Style est envoyé");
        assert!(style < body.find("name=\"file\"").expect("l'audio est envoyé"));
        assert!(body.starts_with("--nova") && body.contains("name=\"style_id\"\r\n\r\nnotes\r\n"));
        assert_eq!(multipart.audio_bytes, audio.len());
    }
}

/// Ce que le poste ecrit **sur le transport reel** : HTTPS, certificat epingle.
///
/// ## Pourquoi ce test devait exister
///
/// Le test en HTTP simple passait — zero octet apres le corps declare — pendant
/// que la production echouait. Le serveur a mesure, sur la dictee de 12:16:26 :
/// 308 octets d'en-tetes, `Content-Length: 373666`, 373 666 octets lus par
/// l'API, puis **2 858 octets de multipart en plus**. Un test qui ne reproduit
/// pas le transport ne peut pas voir cela : la difference etait le transport.
///
/// Ce test monte donc un vrai serveur TLS local, epingle son certificat comme
/// le fait un Lab, et appelle `transcribe_organization` — donc `organization_client`, donc
/// le client construit avec `https_only`, `tls_built_in_root_certs(false)` et
/// `add_root_certificate`. Puis il compte les octets **dechiffres**.
#[cfg(all(test, feature = "lab"))]
mod multipart_tls_wire_tests {
    use super::*;
    use std::io::Write as _;
    use std::sync::Arc;
    use tokio::io::{AsyncReadExt, AsyncWriteExt};

    /// Paire jetable, sans usage hors de ce fichier.
    const TEST_CERT_DER_B64: &str = concat!(
        "MIIBVzCB/aADAgECAgIQkjAKBggqhkjOPQQDAjAcMRowGAYDVQQDDBFub3ZhLWxhYi10bHMtdGVz",
        "dDAeFw0yNjAxMDEwMDAwMDBaFw00NjAxMDEwMDAwMDBaMBwxGjAYBgNVBAMMEW5vdmEtbGFiLXRs",
        "cy10ZXN0MFkwEwYHKoZIzj0CAQYIKoZIzj0DAQcDQgAEm2Ih3DvqRLTbrTNVZeBpYTOTITxip/bI",
        "x9QtHiAnDgRa5vLHsSNab12qRCSZtQ2J3Dk0zyqLwEm9vQJOJKSDR6MvMC0wDwYDVR0TAQH/BAUw",
        "AwEB/zAaBgNVHREEEzARhwR/AAABgglsb2NhbGhvc3QwCgYIKoZIzj0EAwIDSQAwRgIhAPyq7POD",
        "oCNxtowibd/Ja5Ay7cS89BL94vkszuexy3wJAiEA/fgmsr6y4DsTB0X/c+IIUx1gMCoG0+PuZey5",
        "OB5QtAM=",
    );
    const TEST_KEY_PKCS8_B64: &str = concat!(
        "MIGHAgEAMBMGByqGSM49AgEGCCqGSM49AwEHBG0wawIBAQQgYgMrFb47pivsnZ/lwwBNaKVyBJJZ",
        "RNQbC3YtaQuyUs6hRANCAASbYiHcO+pEtNutM1Vl4GlhM5MhPGKn9sjH1C0eICcOBFrm8sexI1pv",
        "XapEJJm1DYncOTTPKovASb29Ak4kpINH",
    );

    const AUDIO_BYTES: usize = 373_484;

    /// Aucune attente de ce test n'est illimitee. C'est ce qui manquait : une
    /// poignee de main qui n'aboutit pas transformait un echec en blocage de
    /// plusieurs heures.
    const STEP_DEADLINE: std::time::Duration = std::time::Duration::from_secs(20);
    const TEST_DEADLINE: std::time::Duration = std::time::Duration::from_secs(60);

    fn decode(value: &str) -> Vec<u8> {
        use base64::Engine as _;
        base64::engine::general_purpose::STANDARD
            .decode(value)
            .expect("vecteur de test decodable")
    }

    struct TlsObservation {
        announced: u64,
        body_read: usize,
        /// Octets dechiffres arrives **apres** le corps declare. Doit etre nul.
        trailing: usize,
        alpn: Option<String>,
        has_content_length: bool,
    }

    /// Accepte une connexion TLS et compte ce qui arrive en clair derriere.
    async fn observe_tls(listener: tokio::net::TcpListener) -> TlsObservation {
        let certificate =
            tokio_rustls::rustls::pki_types::CertificateDer::from(decode(TEST_CERT_DER_B64));
        let key =
            tokio_rustls::rustls::pki_types::PrivateKeyDer::try_from(decode(TEST_KEY_PKCS8_B64))
                .expect("cle privee lisible");
        let mut config = tokio_rustls::rustls::ServerConfig::builder()
            .with_no_client_auth()
            .with_single_cert(vec![certificate], key)
            .expect("configuration TLS");
        // On annonce les deux protocoles, exactement comme un serveur reel :
        // c'est le client qui choisit, et son choix fait partie de ce qu'on
        // cherche a observer.
        config.alpn_protocols = vec![b"h2".to_vec(), b"http/1.1".to_vec()];
        let acceptor = tokio_rustls::TlsAcceptor::from(Arc::new(config));

        let (socket, _) = tokio::time::timeout(STEP_DEADLINE, listener.accept())
            .await
            .expect("aucune connexion TCP dans le delai imparti")
            .expect("connexion TCP");
        let mut stream = tokio::time::timeout(STEP_DEADLINE, acceptor.accept(socket))
            .await
            .expect("poignee de main TLS non aboutie dans le delai imparti")
            .expect("poignee de main TLS");
        let alpn = stream
            .get_ref()
            .1
            .alpn_protocol()
            .map(|p| String::from_utf8_lossy(p).to_string());

        let mut buffer = Vec::new();
        let mut chunk = vec![0u8; 65536];

        let header_end = loop {
            if let Some(at) = buffer.windows(4).position(|w| w == b"\r\n\r\n") {
                break at + 4;
            }
            let read = tokio::time::timeout(STEP_DEADLINE, stream.read(&mut chunk))
                .await
                .expect("aucun en-tete recu dans le delai imparti")
                .expect("lecture des en-tetes");
            assert!(read > 0, "connexion fermee avant la fin des en-tetes");
            buffer.extend_from_slice(&chunk[..read]);
        };

        let headers = String::from_utf8_lossy(&buffer[..header_end]).to_string();
        let value = |name: &str| -> Option<String> {
            headers.lines().find_map(|line| {
                let (key, value) = line.split_once(':')?;
                (key.trim().eq_ignore_ascii_case(name)).then(|| value.trim().to_string())
            })
        };
        let has_content_length = value("content-length").is_some();
        let announced: u64 = value("content-length")
            .unwrap_or_else(|| "0".to_string())
            .parse()
            .unwrap_or(0);

        let mut body_read = buffer.len() - header_end;
        while (body_read as u64) < announced {
            match tokio::time::timeout(STEP_DEADLINE, stream.read(&mut chunk)).await {
                Ok(Ok(0)) | Err(_) => break,
                Ok(Ok(read)) => body_read += read,
                Ok(Err(_)) => break,
            }
        }

        // Le coeur de la mesure : ce qui arrive apres la frontiere annoncee.
        let mut trailing = 0usize;
        loop {
            let next = tokio::time::timeout(
                std::time::Duration::from_millis(700),
                stream.read(&mut chunk),
            )
            .await;
            match next {
                Ok(Ok(0)) | Err(_) => break,
                Ok(Ok(read)) => trailing += read,
                Ok(Err(_)) => break,
            }
        }

        let payload = b"{\"text\":\"transcription du serveur de test\"}";
        let response = format!(
            "HTTP/1.1 200 OK\r\nContent-Type: application/json\r\nContent-Length: {}\r\n\r\n",
            payload.len()
        );
        let _ = stream.write_all(response.as_bytes()).await;
        let _ = stream.write_all(payload).await;
        let _ = stream.flush().await;

        TlsObservation {
            announced,
            body_read,
            trailing,
            alpn,
            has_content_length,
        }
    }

    fn write_sample_wav(bytes: usize) -> tempfile::NamedTempFile {
        let mut file = tempfile::NamedTempFile::new().expect("fichier temporaire");
        let mut wav = Vec::with_capacity(bytes);
        wav.extend_from_slice(b"RIFF");
        wav.extend_from_slice(&((bytes - 8) as u32).to_le_bytes());
        wav.extend_from_slice(b"WAVEfmt ");
        wav.resize(bytes, 0x5A);
        file.write_all(&wav).expect("ecriture du wav");
        file.flush().expect("vidage");
        file
    }

    #[test]
    fn en_tls_epingle_rien_ne_part_apres_le_corps_declare() {
        // Ce test installe une connexion Lab dans un `static` : il ne doit pas
        // cohabiter avec un test qui attend le client ordinaire.
        let _exclusive = super::wire_test_support::exclusive();

        let _ = tokio_rustls::rustls::crypto::ring::default_provider().install_default();

        let runtime = tokio::runtime::Builder::new_multi_thread()
            .worker_threads(2)
            .enable_all()
            .build()
            .expect("runtime");

        let (observation, transcription) = runtime.block_on(async {
            let listener = tokio::net::TcpListener::bind("127.0.0.1:0")
                .await
                .expect("port local");
            let port = listener.local_addr().expect("adresse").port();
            let server = tokio::spawn(observe_tls(listener));

            // Le poste epingle ce certificat : `organization_client` construira donc
            // le meme client TLS qu'en production.
            set_lab_connection(LabConnection {
                endpoint: format!("https://127.0.0.1:{port}"),
                certificate_der: decode(TEST_CERT_DER_B64),
                device_token: "jeton-de-peripherique-factice".to_string(),
            })
            .expect("connexion Lab installee");

            let wav = write_sample_wav(AUDIO_BYTES);
            let session = OrganizationCredentials {
                session: OrganizationSession {
                    server_url: format!("https://127.0.0.1:{port}"),
                    email: "essai@example.test".to_string(),
                    organization: None,
                },
                token: "jeton-de-session-factice".to_string(),
            };

            let transcription = transcribe_organization(wav.path(), &session, None).await;
            let observation = tokio::time::timeout(TEST_DEADLINE, server)
                .await
                .expect("le serveur de test n'a pas rendu la main dans le delai imparti")
                .expect("le serveur de test a rendu la main");
            (observation, transcription)
        });

        // Ne pas laisser une connexion Lab derriere soi : le prochain test
        // construirait un client epingle sans l'avoir demande.
        super::wire_test_support::reset_lab_connection();

        // Ce que le client a reellement choisi comme protocole : c'est la
        // difference candidate entre le test HTTP qui passe et la production.
        println!(
            "ALPN negocie = {:?} | Content-Length declare = {} | corps lu = {} | apres le corps = {}",
            observation.alpn, observation.announced, observation.body_read, observation.trailing
        );

        assert!(
            observation.has_content_length,
            "aucun Content-Length declare sur le transport reel"
        );
        assert_eq!(
            observation.trailing, 0,
            "{} octets ecrits apres la fin du corps declare ({} annonces, {} lus) — \
             c'est exactement ce que la passerelle a mesure",
            observation.trailing, observation.announced, observation.body_read
        );
        assert_eq!(observation.body_read as u64, observation.announced);
        assert!(observation.announced > AUDIO_BYTES as u64);
        assert_eq!(
            transcription.expect("le serveur de test a repondu 200"),
            "transcription du serveur de test"
        );
    }
}
