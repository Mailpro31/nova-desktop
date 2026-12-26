//! Licences & paliers de Nova pour nova-desktop : Free / Pro / Ultra.
//!
//! Une licence est un jeton « NOVA1.<payload_b64url>.<sig_b64url> » signé
//! Ed25519 et vérifié LOCALEMENT avec la clé publique ci-dessous — aucun
//! serveur, 100 % hors ligne, infalsifiable sans la clé privée de l'éditeur.
//! On réutilise la clé publique de Nova : les licences déjà vendues (backend
//! Supabase/Stripe) déverrouillent donc nova-desktop directement.
//!
//! Décision produit : le verrou machine (`m`) présent dans les jetons Nova est
//! IGNORÉ ici (l'empreinte de nova-desktop diffère de celle de l'app Python).
//!
//! État dormant : si `PUBLIC_KEY_B64` est vide, tout est débloqué (Ultra).
//! Toutes les fonctions sont défensives — jamais d'exception propagée.

use base64::Engine;
use ed25519_dalek::{Signature, VerifyingKey};
use serde::{Deserialize, Serialize};
use specta::Type;
use std::sync::atomic::{AtomicBool, Ordering};

/// Mode campus : toutes les fonctionnalités sont débloquées par l'établissement.
static ORGANIZATION_ENABLED: AtomicBool = AtomicBool::new(false);

/// Active/désactive le bypass de palier pour le mode campus.
pub fn set_organization_enabled(enabled: bool) {
    ORGANIZATION_ENABLED.store(enabled, Ordering::Relaxed);
}

/// Le mode campus est-il actif côté backend ?
pub fn is_organization_enabled() -> bool {
    ORGANIZATION_ENABLED.load(Ordering::Relaxed)
}

/// L'organisation a suspendu le membre connecté (`/api/me` répond 403).
///
/// Distinct de [`is_organization_enabled`], qui dit l'**édition** du poste — lue
/// notamment par `get_deployment_state`. Une suspension ne change pas
/// l'édition : elle retire seulement ce que l'organisation fournit.
static ORGANIZATION_SUSPENDED: AtomicBool = AtomicBool::new(false);

pub fn set_organization_suspended(suspended: bool) {
    ORGANIZATION_SUSPENDED.store(suspended, Ordering::Relaxed);
}

pub fn is_organization_suspended() -> bool {
    ORGANIZATION_SUSPENDED.load(Ordering::Relaxed)
}

/// L'organisation sert-elle ce poste — dictées envoyées, palier débloqué ?
///
/// Pas pour un membre suspendu : voir [`organization_blocks_member`].
pub fn organization_serves(organization_enabled: bool, suspended: bool) -> bool {
    organization_enabled && !suspended
}

/// Un membre suspendu n'a plus accès à rien sur un poste Organization : ni
/// dictée, ni repli Personal. Seul le serveur en décide (`/api/me` répond
/// 403) ; un serveur injoignable ne suspend personne, la dictée locale continue.
pub fn organization_blocks_member(organization_enabled: bool, suspended: bool) -> bool {
    organization_enabled && suspended
}

pub fn dictation_blocked_by_suspension() -> bool {
    organization_blocks_member(is_organization_enabled(), is_organization_suspended())
}

/// Un membre est connecté à l'organisation sur ce poste.
///
/// Tenu par la session elle-même (`commands::organization`) : enregistrée, relue ou
/// effacée. **Vrai par défaut** : au lancement, avant que la session soit
/// relue, un membre connecté ne doit jamais voir une offre payante s'afficher
/// un instant ; un poste déconnecté, lui, peut rester débloqué le temps de
/// cette relecture.
static ORGANIZATION_SIGNED_IN: AtomicBool = AtomicBool::new(true);

pub fn set_organization_signed_in(signed_in: bool) {
    ORGANIZATION_SIGNED_IN.store(signed_in, Ordering::Relaxed);
}

/// Le serveur de l'organisation transcrit-il les dictées de ce poste ?
///
/// Si oui, aucun modèle local ne démarre pendant la dictée : il ne sert que si
/// le serveur échoue (`TranscriptionManager::transcribe` le charge alors).
pub fn organization_transcribes() -> bool {
    organization_serves(is_organization_enabled(), is_organization_suspended())
        && ORGANIZATION_SIGNED_IN.load(Ordering::Relaxed)
}

/// L'édition Organisation lève-t-elle les paliers ? Toujours.
///
/// Il n'y a plus qu'un seul Nova, Nova Organisation (décision du 01/10). Un
/// membre déconnecté ou suspendu ne « retombe » plus en Personal : ni paliers,
/// ni badge d'achat, ni essai. Ce qui le protège ne passe pas par les paliers :
/// l'organisation ne sert plus un membre suspendu (`organization_serves`), et
/// sa dictée, hors serveur, est transcrite sur le poste sans être reformulée
/// (`actions::local_rewrite_allowed`). Les deux derniers paramètres restent
/// pour l'édition personnelle suspendue, dont le code est gardé.
pub fn organization_unlocks_tier(
    organization_enabled: bool,
    _suspended: bool,
    _signed_in: bool,
) -> bool {
    organization_enabled
}

fn organization_unlocks() -> bool {
    organization_unlocks_tier(
        is_organization_enabled(),
        is_organization_suspended(),
        ORGANIZATION_SIGNED_IN.load(Ordering::Relaxed),
    )
}

/// La DSI autorise-t-elle le repli Personal d'un poste sans session ?
///
/// Lu depuis la stratégie machine (`PersonalFallback`) au passage en mode
/// Organization. **Vrai par défaut**, comme sans stratégie.
static PERSONAL_FALLBACK_ALLOWED: AtomicBool = AtomicBool::new(true);

pub fn set_personal_fallback_allowed(allowed: bool) {
    PERSONAL_FALLBACK_ALLOWED.store(allowed, Ordering::Relaxed);
}

/// Faut-il se reconnecter avant de dicter ? Seulement sur un poste
/// Organization, sans session, dont la DSI interdit le repli Personal.
pub fn organization_requires_sign_in(
    organization_enabled: bool,
    signed_in: bool,
    fallback_allowed: bool,
) -> bool {
    organization_enabled && !signed_in && !fallback_allowed
}

pub fn dictation_requires_organization_sign_in() -> bool {
    organization_requires_sign_in(
        is_organization_enabled(),
        ORGANIZATION_SIGNED_IN.load(Ordering::Relaxed),
        PERSONAL_FALLBACK_ALLOWED.load(Ordering::Relaxed),
    )
}

/// Clé publique Ed25519 de l'éditeur (base64 standard, 32 octets bruts).
/// VIDE = licences dormantes (accès complet). Renseignée = paliers actifs.
const PUBLIC_KEY_B64: &str = "Q+U/LqaeFgLSDkvqiAXRcHQ8DSwqU9NcrHiPt8A6EJE=";

#[derive(Debug, Clone, Copy, PartialEq, Eq, Serialize, Deserialize, Type)]
#[serde(rename_all = "lowercase")]
pub enum Tier {
    Free,
    Pro,
    Ultra,
    Business,
}

impl Tier {
    /// Niveau de fonctionnalités : Business = niveau Pro (multi-postes).
    fn level(self) -> u8 {
        match self {
            Tier::Free => 0,
            Tier::Business | Tier::Pro => 1,
            Tier::Ultra => 2,
        }
    }

    fn from_code(s: &str) -> Option<Tier> {
        match s {
            "free" => Some(Tier::Free),
            "pro" => Some(Tier::Pro),
            "ultra" => Some(Tier::Ultra),
            "business" => Some(Tier::Business),
            _ => None,
        }
    }
}

/// Fonctionnalité → palier minimum requis. (Ajuster ici = changer l'offre.)
pub fn feature_min_tier(feature: &str) -> Tier {
    match feature {
        // Pro : reformulation illimitée + les 7 Styles + profils de puissance,
        // et la reformulation en ligne « Turbo » (relais serveur Anthropic,
        // zéro rétention) — le local reste le repli automatique.
        "unlimited" | "all_styles" | "power_profiles" | "custom_variables"
        | "cloud_styles" => Tier::Pro,
        // Ultra : meilleure IA + personnalisation avancée.
        "online_engine" | "best_models" | "custom_styles" | "custom_auto_rules"
        | "orb_customization" | "custom_naming" | "priority_updates"
        // Lecture de contexte : Nova lit le contenu de la fenêtre active pour
        // ancrer la reformulation dans la situation. Fonctionnalité phare Ultra.
        | "context_reading" => Tier::Ultra,
        _ => Tier::Free,
    }
}

/// Styles inclus dans le palier Free (les autres nécessitent Pro). Exactement
/// trois : « Transcription améliorée » (nettoyage par défaut), « E-mail » et
/// « Notes ». Tous les autres presets intégrés (Messages, To-do, Prompt IA,
/// Voix → texte, Réunion) nécessitent Nova Pro (`all_styles`) ; les Styles
/// personnels restent gatés Nova Ultra (`custom_styles`).
pub const FREE_STYLE_IDS: &[&str] = &[
    "default_improve_transcriptions",
    "nova_style_email",
    "nova_style_notes",
];

/// Styles INTÉGRÉS de Nova (presets d'origine). Doit rester synchronisé avec
/// `settings::default_post_process_prompts`. Tout Style hors de cette liste est
/// un Style PERSONNEL créé par l'utilisateur → nécessite `custom_styles`
/// (Nova Ultra) pour être créé, modifié ou appliqué.
pub const BUILTIN_STYLE_IDS: &[&str] = &[
    "default_improve_transcriptions",
    "nova_style_everyday",
    "nova_style_course_notes",
    "nova_style_email",
    "nova_style_messages",
    "nova_style_prompt",
    "nova_style_todo",
    "nova_style_notes",
    "nova_style_meeting",
    "nova_style_voice_to_text",
];

/// Préfixe des Styles publiés par une organisation. Attribué par le serveur
/// (`package_identifier`), jamais saisi par un auteur : un Style d'organisation
/// ne peut donc ni masquer un preset intégré, ni se faire passer pour un Style
/// personnel.
pub const ORGANIZATION_STYLE_PREFIX: &str = "org_style_";

/// Provenance d'un Style. Trois origines, trois règles d'autorisation.
///
/// Jusqu'ici le code ne connaissait que deux cas — intégré, ou « le reste ».
/// « Le reste » signifiait Style personnel, donc Nova Ultra. Un Style distribué
/// par un établissement y tombait par défaut, et ses membres auraient dû
/// acheter Ultra pour utiliser le contenu que leur organisation leur fournit.
#[derive(Debug, Clone, Copy, PartialEq, Eq)]
pub enum StyleOrigin {
    /// Preset livré avec Nova. Palier Free ou Pro selon le Style.
    Builtin,
    /// Publié par l'organisation. **Aucun palier personnel exigé** :
    /// l'organisation paie déjà son déploiement, et facturer deux fois le même
    /// contenu se défendrait mal. L'autorisation vient de l'appartenance à
    /// l'organisation, du package actif et des policies applicables.
    Organization,
    /// Créé par l'utilisateur. Reste Nova Ultra (`custom_styles`).
    Personal,
}

pub fn style_origin(id: &str) -> StyleOrigin {
    if BUILTIN_STYLE_IDS.contains(&id) {
        StyleOrigin::Builtin
    } else if id.starts_with(ORGANIZATION_STYLE_PREFIX) {
        StyleOrigin::Organization
    } else {
        StyleOrigin::Personal
    }
}

/// Un Style est-il un preset intégré (par opposition à un Style personnel) ?
pub fn is_builtin_style(id: &str) -> bool {
    BUILTIN_STYLE_IDS.contains(&id)
}

/// Le palier requis pour appliquer un Style, ou `None` si aucun ne l'est.
///
/// C'est le seul endroit qui traduit une provenance en exigence commerciale.
/// Le dupliquer ferait diverger la règle entre la liste et l'exécution — et
/// c'est à l'exécution que l'utilisateur s'en apercevrait.
pub fn style_required_feature(id: &str) -> Option<&'static str> {
    match style_origin(id) {
        StyleOrigin::Builtin if FREE_STYLE_IDS.contains(&id) => None,
        StyleOrigin::Builtin => Some("all_styles"),
        StyleOrigin::Organization => None,
        StyleOrigin::Personal => Some("custom_styles"),
    }
}

/// Infos extraites d'un jeton valide.
#[derive(Debug, Clone)]
pub struct LicenseInfo {
    pub tier: Tier,
    pub email: String,
}

/// Le système de licence est-il ACTIF (clé publique configurée) ?
pub fn enabled() -> bool {
    !PUBLIC_KEY_B64.is_empty()
}

fn b64url_decode(s: &str) -> Option<Vec<u8>> {
    let t = s.trim().trim_end_matches('=');
    base64::engine::general_purpose::URL_SAFE_NO_PAD
        .decode(t)
        .ok()
}

/// Vérifie un jeton « NOVA1.<payload>.<sig> ». → LicenseInfo si signature
/// valide et non expirée, sinon None. Ne panique jamais.
pub fn verify_key(key: &str) -> Option<LicenseInfo> {
    if !enabled() || key.trim().is_empty() {
        return None;
    }
    let parts: Vec<&str> = key.trim().split('.').collect();
    if parts.len() != 3 || parts[0] != "NOVA1" {
        return None;
    }
    let payload = b64url_decode(parts[1])?;
    let sig_bytes = b64url_decode(parts[2])?;
    let pub_bytes = base64::engine::general_purpose::STANDARD
        .decode(PUBLIC_KEY_B64)
        .ok()?;

    let pub_arr: [u8; 32] = pub_bytes.as_slice().try_into().ok()?;
    let sig_arr: [u8; 64] = sig_bytes.as_slice().try_into().ok()?;
    let vk = VerifyingKey::from_bytes(&pub_arr).ok()?;
    let sig = Signature::from_bytes(&sig_arr);
    vk.verify_strict(&payload, &sig).ok()?;

    let data: serde_json::Value = serde_json::from_slice(&payload).ok()?;
    let tier = Tier::from_code(data.get("t")?.as_str()?)?;
    let expiry = data.get("x").and_then(|x| x.as_i64()).unwrap_or(0);
    if expiry > 0 && now_secs() > expiry {
        return None; // expirée
    }
    // Verrou machine (`m`) volontairement ignoré ici.
    let email = data
        .get("e")
        .and_then(|e| e.as_str())
        .unwrap_or("")
        .to_string();
    Some(LicenseInfo { tier, email })
}

/// Palier courant d'après la clé stockée. Dormant → Ultra ; actif sans clé
/// valide → Free ; sinon le palier de la licence. En mode campus, l'établissement
/// paie : on renvoie toujours Ultra pour court-circuiter tous les verrous.
pub fn current_tier(license_key: &str) -> Tier {
    // Un membre suspendu garde l'édition Organization mais perd ce qu'elle
    // débloque : il retombe sur le palier de sa licence personnelle.
    if organization_unlocks() || !enabled() {
        return Tier::Ultra; // campus ou dormant = tout débloqué
    }
    verify_key(license_key)
        .map(|i| i.tier)
        .unwrap_or(Tier::Free)
}

fn now_secs() -> i64 {
    std::time::SystemTime::now()
        .duration_since(std::time::UNIX_EPOCH)
        .map(|d| d.as_secs() as i64)
        .unwrap_or(0)
}

/// Palier réellement appliqué. Le champ historique `trial_started_at` reste
/// accepté pour préserver le format des réglages, mais ne donne plus aucun
/// droit : Nova Free n'inclut plus l'essai Pro automatique.
pub fn effective_tier(license_key: &str, _trial_started_at: i64) -> Tier {
    current_tier(license_key)
}

/// La fonctionnalité est-elle accessible avec la licence active ?
/// En mode campus, l'établissement débloque toutes les fonctionnalités.
pub fn has(feature: &str, license_key: &str, trial_started_at: i64) -> bool {
    if organization_unlocks() {
        return true;
    }
    effective_tier(license_key, trial_started_at).level() >= feature_min_tier(feature).level()
}

/// Fonctionnalités sur lesquelles l'interface pose réellement un verrou.
///
/// Miroir de `TIER_FOR_FEATURE` dans `src/components/settings/license/TierBadge.tsx` :
/// ce sont exactement les clés pour lesquelles un badge « NÉCESSITE NOVA PRO /
/// ULTRA » peut s'afficher. Toute entrée ajoutée là-bas doit l'être ici, faute
/// de quoi un nouvel argumentaire commercial pourrait apparaître en campus sans
/// qu'aucun test ne le remarque.
#[cfg(test)]
pub(crate) const UI_GATED_FEATURES: &[&str] = &[
    "online_engine",
    "cloud_styles",
    "all_styles",
    "power_profiles",
    "custom_variables",
    "best_models",
    "custom_styles",
    "custom_auto_rules",
    "orb_customization",
    "custom_naming",
    "context_reading",
];

/// Frontière campus / personnel.
///
/// Ces tests portent sur le **comportement observable**, pas sur
/// l'implémentation : ils échoueraient si quelqu'un modifiait le calcul de
/// palier de telle sorte qu'un badge d'achat redevienne possible en campus,
/// quelle que soit la manière dont le changement est écrit.
#[cfg(test)]
mod organization_boundary_tests {
    use super::*;

    /// Le mode et la session sont des états globaux, et les tests tournent en
    /// parallèle : sans verrou, un test rendait le mode pendant qu'un autre
    /// l'attendait posé (échec intermittent de la CI de la 1.0.51). Chaque
    /// test qui lit ou pose cet état le prend d'abord.
    static STATE: std::sync::Mutex<()> = std::sync::Mutex::new(());

    fn state() -> std::sync::MutexGuard<'static, ()> {
        STATE
            .lock()
            .unwrap_or_else(|poisoned| poisoned.into_inner())
    }

    /// Le mode campus est un état global : chaque test le pose et le rend.
    struct OrganizationMode;
    impl OrganizationMode {
        fn on() -> Self {
            set_organization_enabled(true);
            OrganizationMode
        }
    }
    impl Drop for OrganizationMode {
        fn drop(&mut self) {
            set_organization_enabled(false);
        }
    }

    #[test]
    fn organization_can_never_show_an_upsell() {
        let _state = state();
        let _organization = OrganizationMode::on();
        // Sans clé de licence : le cas exact d'un poste étudiant.
        for feature in UI_GATED_FEATURES {
            assert!(
                has(feature, "", 0),
                "« {feature} » verrouillé en campus : un badge d'achat s'afficherait                  à un étudiant dont l'établissement fournit déjà l'accès"
            );
        }
    }

    /// L'état global de la session, posé par le test et rendu ensuite.
    struct Session;
    impl Session {
        fn signed_out_and_suspended() -> Self {
            set_organization_signed_in(false);
            set_organization_suspended(true);
            Session
        }
    }
    impl Drop for Session {
        fn drop(&mut self) {
            set_organization_signed_in(true);
            set_organization_suspended(false);
        }
    }

    #[test]
    fn organization_never_shows_an_upsell_even_signed_out_or_suspended() {
        let _state = state();
        let _organization = OrganizationMode::on();
        let _session = Session::signed_out_and_suspended();
        for feature in UI_GATED_FEATURES {
            assert!(
                has(feature, "", 0),
                "« {feature} » verrouillé pour un membre déconnecté ou suspendu :                  Nova personnel réapparaîtrait dans Nova Organisation"
            );
        }
    }

    #[test]
    fn no_local_model_runs_while_the_organization_transcribes() {
        let _state = state();
        assert!(!organization_transcribes());
        let _organization = OrganizationMode::on();
        assert!(organization_transcribes());
        let _session = Session::signed_out_and_suspended();
        assert!(!organization_transcribes());
        set_organization_suspended(false);
        assert!(
            !organization_transcribes(),
            "sans session, le poste transcrit"
        );
    }

    #[test]
    fn organization_unlocks_every_writing_style() {
        let _state = state();
        let _organization = OrganizationMode::on();
        // La liste des Styles se construit sur ces deux clés côté interface.
        assert!(has("all_styles", "", 0));
        assert!(has("custom_styles", "", 0));
    }

    #[test]
    fn organization_mode_is_released_and_restrictions_return() {
        let _state = state();
        {
            let _organization = OrganizationMode::on();
            assert!(has("custom_styles", "", 0));
        }
        // Sans le rétablissement, un build personnel hériterait des droits
        // campus après un simple basculement de mode.
        assert!(!has("custom_styles", "", 0));
    }

    #[test]
    fn personal_free_keeps_its_restrictions() {
        let _state = state();
        assert!(
            !has("all_styles", "", 0),
            "Free ne débloque pas tous les Styles"
        );
        assert!(!has("custom_styles", "", 0), "Free ne crée pas de Style");
        // Ce qui n'est pas listé reste ouvert : la liste est une allowlist de
        // verrous, pas de fonctionnalités.
        assert!(has("dictation", "", 0));
    }

    #[test]
    fn feature_tiers_are_ordered_pro_then_ultra() {
        // Protège la hiérarchie : un Style Pro ne doit pas devenir Ultra, ni
        // l'inverse, par un remaniement du `match`.
        assert_eq!(feature_min_tier("all_styles"), Tier::Pro);
        assert_eq!(feature_min_tier("custom_variables"), Tier::Pro);
        assert_eq!(feature_min_tier("custom_styles"), Tier::Ultra);
        assert_eq!(feature_min_tier("dictation"), Tier::Free);
    }

    #[test]
    fn pro_unlocks_pro_features_but_not_ultra() {
        assert!(Tier::Pro.level() >= feature_min_tier("all_styles").level());
        assert!(Tier::Pro.level() < feature_min_tier("custom_styles").level());
    }

    #[test]
    fn ultra_unlocks_everything_the_ui_gates() {
        for feature in UI_GATED_FEATURES {
            assert!(
                Tier::Ultra.level() >= feature_min_tier(feature).level(),
                "« {feature} » resterait verrouillé pour Nova Ultra"
            );
        }
    }

    #[test]
    fn every_ui_gated_feature_is_actually_gated() {
        // Un badge annoncé sur une fonctionnalité en réalité gratuite serait un
        // faux argumentaire — il inviterait à payer pour ce qu'on a déjà.
        for feature in UI_GATED_FEATURES {
            assert_ne!(
                feature_min_tier(feature),
                Tier::Free,
                "« {feature} » est annoncé payant par l'interface mais est gratuit"
            );
        }
    }
}

#[cfg(test)]
mod style_gating_tests {
    use super::*;

    #[test]
    fn presets_are_builtin_custom_are_not() {
        for id in BUILTIN_STYLE_IDS {
            assert!(is_builtin_style(id), "{id} devrait être un preset intégré");
        }
        // Les Styles créés par l'utilisateur portent un id horodaté `prompt_…`.
        assert!(!is_builtin_style("prompt_1712345678901"));
        assert!(!is_builtin_style("mon_style_perso"));
        assert!(!is_builtin_style(""));
    }

    #[test]
    fn free_styles_are_all_builtin_presets() {
        for id in FREE_STYLE_IDS {
            assert!(
                BUILTIN_STYLE_IDS.contains(id),
                "{id} gratuit doit exister parmi les presets intégrés"
            );
        }
    }

    #[test]
    fn legacy_trial_timestamp_never_unlocks_pro() {
        let recent_trial = now_secs();
        assert_eq!(effective_tier("", recent_trial), Tier::Free);
        assert!(!has("cloud_styles", "", recent_trial));
    }
}

/// Une organisation ne débloque Nova — et ne reçoit les dictées — que tant
/// que son membre n'est pas suspendu. Suspendu, le poste ne dicte plus du
/// tout : aucun repli Personal.
#[cfg(test)]
mod organization_suspension_tests {
    use super::{organization_blocks_member, organization_serves};

    #[test]
    fn un_membre_suspendu_ne_dicte_plus_du_tout() {
        assert!(organization_blocks_member(true, true));
    }

    #[test]
    fn un_membre_actif_n_est_pas_bloque() {
        assert!(!organization_blocks_member(true, false));
    }

    #[test]
    fn hors_organisation_aucune_suspension_ne_bloque() {
        assert!(!organization_blocks_member(false, true));
    }

    #[test]
    fn une_organisation_active_sert_son_membre() {
        assert!(organization_serves(true, false));
    }

    #[test]
    fn un_membre_suspendu_retombe_en_personal() {
        assert!(!organization_serves(true, true));
    }

    #[test]
    fn hors_organisation_rien_n_est_debloque() {
        assert!(!organization_serves(false, false));
        assert!(!organization_serves(false, true));
    }
}

/// Un seul Nova, Nova Organisation (décision du 01/10) : il n'y a plus de
/// paliers dans l'édition Organisation, quel que soit l'état de la session.
///
/// Auparavant, un membre déconnecté ou suspendu « retombait en Personal » :
/// paliers Free/Pro/Ultra, badges d'achat, essai Pro. Ce repli est supprimé.
/// Ce qui protège encore un membre suspendu ne passe plus par les paliers :
/// l'organisation ne le sert plus (`organization_serves`), et sa dictée reste
/// sur le poste, transcrite sans être reformulée.
#[cfg(test)]
mod organization_session_tests {
    use super::organization_unlocks_tier;

    #[test]
    fn un_membre_connecte_et_servi_n_a_aucun_palier() {
        assert!(organization_unlocks_tier(true, false, true));
    }

    #[test]
    fn un_membre_deconnecte_ne_retombe_plus_en_personal() {
        assert!(organization_unlocks_tier(true, false, false));
    }

    #[test]
    fn un_membre_suspendu_ne_voit_pas_non_plus_de_palier() {
        assert!(organization_unlocks_tier(true, true, true));
        assert!(organization_unlocks_tier(true, true, false));
    }

    #[test]
    fn hors_organisation_la_session_ne_debloque_rien() {
        assert!(!organization_unlocks_tier(false, false, true));
    }
}

/// Quand la DSI interdit le repli Personal, un poste Organization sans session
/// ne dicte plus : il attend que le membre se reconnecte. Rien ne change pour un
/// membre connecté, ni hors de l'édition Organization.
#[cfg(test)]
mod personal_fallback_sign_in_tests {
    use super::organization_requires_sign_in;

    #[test]
    fn repli_interdit_et_sans_session_la_connexion_est_exigee() {
        assert!(organization_requires_sign_in(true, false, false));
    }

    #[test]
    fn repli_autorise_le_poste_continue_en_personal() {
        assert!(!organization_requires_sign_in(true, false, true));
    }

    #[test]
    fn un_membre_connecte_n_est_jamais_bloque() {
        assert!(!organization_requires_sign_in(true, true, false));
    }

    #[test]
    fn hors_organisation_la_strategie_ne_bloque_rien() {
        assert!(!organization_requires_sign_in(false, false, false));
    }
}
