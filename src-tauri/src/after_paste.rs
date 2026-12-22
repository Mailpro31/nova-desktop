//! Ce que la bulle propose juste après un collage : revenir au texte dicté, ou
//! annuler.
//!
//! Le Style réécrit la dictée. Quand le résultat ne convient pas, l'élève
//! devait ouvrir l'historique de Nova, copier, revenir, effacer, coller. La
//! carte reste quelques secondes, puis disparaît.
//!
//! Annuler, c'est envoyer Ctrl + Z à l'application : juste seulement si le
//! collage est **la dernière chose** qui s'y est passée. La carte s'efface donc
//! à la première touche ou au premier clic hors d'elle (`selection_bubble`
//! écoute déjà les deux), et n'existe pas là où Ctrl + Z veut dire autre chose.

use crate::settings::{AppSettings, OverlayStyle, PasteMethod};
use serde::Serialize;
use std::sync::Mutex;
use tauri::{AppHandle, Emitter, Manager};

/// Le texte dicté, tant que la carte est à l'écran.
static RAW: Mutex<Option<String>> = Mutex::new(None);

/// Ctrl + Z y suspend un programme ou s'écrit en toutes lettres.
const TERMINALS: &[&str] = &[
    "windowsterminal",
    "cmd",
    "powershell",
    "pwsh",
    "conhost",
    "openconsole",
    "mintty",
    "alacritty",
    "wezterm-gui",
    "putty",
];

/// Le contenu de la carte.
#[derive(Clone, Serialize)]
struct AfterPaste {
    /// Le Style appliqué, `None` si la dictée est collée sans mise au propre.
    style: Option<String>,
    can_undo: bool,
}

/// Le collage peut-il être défait par un seul Ctrl + Z ?
fn undoable(settings: &AppSettings, process: &str) -> bool {
    let name = process.strip_suffix(".exe").unwrap_or(process);
    cfg!(target_os = "windows")
        && !settings.auto_submit
        && matches!(
            settings.paste_method,
            PasteMethod::CtrlV | PasteMethod::ShiftInsert
        )
        && !name.is_empty()
        && !TERMINALS.contains(&name)
}

/// La dictée vient d'être collée : montre la carte si elle a quelque chose à
/// dire, sinon range la bulle. `missed` : un Style était demandé, il n'a pas
/// été appliqué.
pub fn show(app: &AppHandle, raw: &str, pasted: &str, style: Option<String>, missed: bool) {
    let settings = crate::settings::get_settings(app);
    let (process, _) = crate::auto_style::foreground_window_identity();
    let can_undo = !missed && raw.trim() != pasted.trim() && undoable(&settings, &process);
    if settings.overlay_style == OverlayStyle::None || !(missed || can_undo) {
        crate::overlay::hide_recording_overlay(app);
        return;
    }
    crate::overlay::show_after_paste_overlay(app);
    if let Ok(mut slot) = RAW.lock() {
        *slot = Some(raw.to_string());
    }
    if let Some(window) = app.get_webview_window("recording_overlay") {
        let style = style.filter(|_| !missed);
        let _ = window.emit("after-paste", AfterPaste { style, can_undo });
    }
}

/// La carte n'est plus à l'écran, ou ne doit plus l'être.
pub fn forget() -> Option<String> {
    RAW.lock().ok().and_then(|mut slot| slot.take())
}

/// L'élève a repris la main (touche, ou clic hors de la bulle).
#[cfg(target_os = "windows")]
pub fn on_user_input(app: &AppHandle, click: Option<(i32, i32)>) {
    if RAW.lock().map_or(true, |slot| slot.is_none()) {
        return;
    }
    if click.is_some_and(|(x, y)| crate::overlay::contains(app, x, y)) {
        return;
    }
    if forget().is_some() {
        crate::overlay::hide_recording_overlay(app);
    }
}

/// Annule le dernier collage. `restore_raw` : colle à sa place le texte dicté.
#[tauri::command]
#[specta::specta]
pub fn undo_last_dictation(app: AppHandle, restore_raw: bool) {
    let Some(raw) = forget() else {
        return;
    };
    let result = crate::clipboard::undo_last_paste(&app).and_then(|()| {
        if restore_raw {
            crate::clipboard::paste(raw.clone(), app.clone())
        } else {
            Ok(())
        }
    });
    match result {
        Ok(()) => crate::overlay::hide_recording_overlay(&app),
        Err(error) => {
            log::warn!("After paste: undo failed ({error})");
            crate::overlay::show_paste_fallback(&app, &raw);
        }
    }
}

#[cfg(all(test, target_os = "windows"))]
mod tests {
    use super::*;

    fn settings(paste_method: PasteMethod, auto_submit: bool) -> AppSettings {
        AppSettings {
            paste_method,
            auto_submit,
            ..crate::settings::get_default_settings()
        }
    }

    #[test]
    fn undo_is_offered_only_where_one_ctrl_z_removes_the_paste() {
        let pasted = settings(PasteMethod::CtrlV, false);
        assert!(undoable(&pasted, "winword.exe"));
        assert!(!undoable(&pasted, "windowsterminal.exe"));
        assert!(!undoable(&pasted, ""), "application inconnue");
        // Le message est déjà parti : Ctrl + Z ne le rappelle pas.
        assert!(!undoable(&settings(PasteMethod::CtrlV, true), "slack.exe"));
        // Tapé lettre par lettre : il faudrait autant de Ctrl + Z.
        assert!(!undoable(
            &settings(PasteMethod::Direct, false),
            "winword.exe"
        ));
    }
}
