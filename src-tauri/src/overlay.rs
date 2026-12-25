use crate::input;
use crate::settings;
use crate::settings::{OverlayPosition, OverlayStyle};
use std::sync::atomic::{AtomicBool, AtomicU64, Ordering};
use std::time::{SystemTime, UNIX_EPOCH};
use tauri::{AppHandle, Emitter, Manager, PhysicalPosition, PhysicalSize};

#[cfg(not(target_os = "macos"))]
use log::debug;

#[cfg(not(target_os = "macos"))]
use tauri::WebviewWindowBuilder;

#[cfg(target_os = "macos")]
use tauri::WebviewUrl;

#[cfg(target_os = "macos")]
use tauri_nspanel::{tauri_panel, CollectionBehavior, PanelBuilder, PanelLevel, StyleMask};

#[cfg(target_os = "linux")]
use gtk_layer_shell::{Edge, KeyboardMode, Layer, LayerShell};

#[cfg(target_os = "linux")]
use std::env;

#[cfg(target_os = "macos")]
tauri_panel! {
    panel!(RecordingOverlayPanel {
        config: {
            can_become_key_window: false,
            is_floating_panel: true
        }
    })
}

// Native overlay window sizes (logical points). One window is reused for every
// state and resized in `show_overlay_state`; each size need only be at least as
// large as the card it hosts (the `--ov-*` vars in RecordingOverlay.css). The
// card is CSS-anchored flush to the screen edge, so window height doesn't move
// where the card sits — only OVERLAY_TOP_OFFSET / OVERLAY_BOTTOM_OFFSET do. Keep
// these in sync with the CSS card geometry.
//
// Compact overlay (Minimal / transcribing / processing): the 46h pill animates
// width from --ov-rest-w to --ov-work-w and expands from center, so the window
// must fit the widest state plus a little slack.
// Match the native window to the visible card for each compact state. This
// prevents transparent window slack from intercepting clicks on Windows.
const OVERLAY_IDLE_WIDTH: f64 = 124.0;
const OVERLAY_COMPACT_WIDTH: f64 = 142.0;
const OVERLAY_WORK_WIDTH: f64 = 226.0;
const OVERLAY_MENU_WIDTH: f64 = 232.0;
const OVERLAY_HEIGHT: f64 = 48.0;

// Bulle au repos repliée : une fine poignée. Toujours affichée au-dessus de
// toutes les fenêtres, la pilule entière masquait le bas des applications ;
// elle ne se déplie plus qu'au survol (voir `src/overlay/idleBubble.ts`).
const OVERLAY_HANDLE_WIDTH: f64 = 48.0;
const OVERLAY_HANDLE_HEIGHT: f64 = 14.0;

// État « recording » uniquement : un peu plus haut que le repos pour loger,
// SOUS/ AU-DESSUS de la pilule (selon le placement), l'indice micro discret
// (« Je vous entends » / « Parlez un peu plus fort »). La carte reste ancrée
// flush au bord de l'écran, donc cette hauteur supplémentaire n'apparaît que du
// côté opposé au bord (transparent le reste du temps). On NE grossit PAS l'état
// de repos (`idle`, toujours affiché) pour ne pas agrandir sa zone de clics.
const OVERLAY_RECORDING_HEIGHT: f64 = 68.0;

// Actual is 394x118, just a little extra
const OVERLAY_STREAM_WIDTH: f64 = 400.0;
const OVERLAY_STREAM_HEIGHT: f64 = 126.0;
const OVERLAY_ERROR_WIDTH: f64 = 280.0;
// Quatre lignes : « Nova n'a pas bien entendu… » fait 86 px en anglais, 69 en
// français (mesuré dans les 22 langues).
const OVERLAY_ERROR_HEIGHT: f64 = 88.0;
// La carte « après collage » : le Style, « Texte dicté » et « Annuler ».
const OVERLAY_AFTER_PASTE_WIDTH: f64 = 340.0;

/// Overlay window size (logical) for a given UI state.
fn overlay_dimensions(state: &str) -> (f64, f64) {
    if state == "capture-error" {
        (OVERLAY_ERROR_WIDTH, OVERLAY_ERROR_HEIGHT)
    } else if state == "after-paste" {
        (OVERLAY_AFTER_PASTE_WIDTH, OVERLAY_HEIGHT)
    } else if state == "streaming" || state == "paste-fallback" {
        (OVERLAY_STREAM_WIDTH, OVERLAY_STREAM_HEIGHT)
    } else if state == "recording" {
        (OVERLAY_COMPACT_WIDTH, OVERLAY_RECORDING_HEIGHT)
    } else if state == "idle" {
        (OVERLAY_HANDLE_WIDTH, OVERLAY_HANDLE_HEIGHT)
    } else {
        (OVERLAY_WORK_WIDTH, OVERLAY_HEIGHT)
    }
}

static LAST_MIC_LEVEL_EMIT: AtomicU64 = AtomicU64::new(0);
const EMIT_THROTTLE_MS: u64 = 33; // ~30 FPS

#[cfg(target_os = "macos")]
const OVERLAY_TOP_OFFSET: f64 = 46.0;
#[cfg(any(target_os = "windows", target_os = "linux"))]
const OVERLAY_TOP_OFFSET: f64 = 4.0;

#[cfg(target_os = "macos")]
const OVERLAY_BOTTOM_OFFSET: f64 = 15.0;

#[cfg(target_os = "linux")]
const OVERLAY_BOTTOM_OFFSET: f64 = 40.0;

// Compté depuis la barre des tâches, pas depuis le bord de l'écran : 40 px
// laissaient la bulle à cheval sur celle de Windows 11 (48 px).
#[cfg(target_os = "windows")]
const OVERLAY_BOTTOM_OFFSET: f64 = 10.0;

#[cfg(target_os = "linux")]
fn update_gtk_layer_shell_anchors(overlay_window: &tauri::webview::WebviewWindow) {
    let window_clone = overlay_window.clone();
    let _ = overlay_window.run_on_main_thread(move || {
        // Try to get the GTK window from the Tauri webview
        if let Ok(gtk_window) = window_clone.gtk_window() {
            let settings = settings::get_settings(window_clone.app_handle());
            match settings.overlay_position {
                OverlayPosition::Top => {
                    gtk_window.set_anchor(Edge::Top, true);
                    gtk_window.set_anchor(Edge::Bottom, false);
                }
                OverlayPosition::Bottom => {
                    gtk_window.set_anchor(Edge::Bottom, true);
                    gtk_window.set_anchor(Edge::Top, false);
                }
            }
        }
    });
}

/// Returns true when the environment variable is set to a truthy value
/// (e.g. "1", "true", "yes", "on").
/// "0", "false", "no", "off" and empty string are treated as falsy (case-insensitive).
/// Returns false when the variable is not set.
#[cfg(target_os = "linux")]
fn env_flag_enabled(name: &str) -> bool {
    match env::var(name) {
        Ok(v) => !matches!(
            v.trim().to_ascii_lowercase().as_str(),
            "" | "0" | "false" | "no" | "off"
        ),
        Err(_) => false,
    }
}

/// Initializes GTK layer shell for Linux overlay window
/// Returns true if layer shell was successfully initialized, false otherwise
#[cfg(target_os = "linux")]
fn init_gtk_layer_shell(overlay_window: &tauri::webview::WebviewWindow) -> bool {
    if env_flag_enabled("HANDY_NO_GTK_LAYER_SHELL") {
        debug!("Skipping GTK layer shell init (HANDY_NO_GTK_LAYER_SHELL is enabled)");
        return false;
    }

    if !gtk_layer_shell::is_supported() {
        return false;
    }

    // Try to get the GTK window from the Tauri webview
    if let Ok(gtk_window) = overlay_window.gtk_window() {
        // Initialize layer shell
        gtk_window.init_layer_shell();
        gtk_window.set_layer(Layer::Overlay);
        gtk_window.set_keyboard_mode(KeyboardMode::None);
        gtk_window.set_exclusive_zone(0);

        update_gtk_layer_shell_anchors(overlay_window);

        return true;
    }
    false
}

/// Forces a window to be topmost using Win32 API (Windows only)
/// This is more reliable than Tauri's set_always_on_top which can be overridden
#[cfg(target_os = "windows")]
fn force_overlay_topmost(overlay_window: &tauri::webview::WebviewWindow) {
    use windows::Win32::UI::WindowsAndMessaging::{
        SetWindowPos, HWND_TOPMOST, SWP_NOACTIVATE, SWP_NOMOVE, SWP_NOSIZE, SWP_SHOWWINDOW,
    };

    // Clone because run_on_main_thread takes 'static
    let overlay_clone = overlay_window.clone();

    // Make sure the Win32 call happens on the UI thread
    let _ = overlay_clone.clone().run_on_main_thread(move || {
        if let Ok(hwnd) = overlay_clone.hwnd() {
            unsafe {
                // Force Z-order: make this window topmost without changing size/pos or stealing focus
                let _ = SetWindowPos(
                    hwnd,
                    Some(HWND_TOPMOST),
                    0,
                    0,
                    0,
                    0,
                    SWP_NOMOVE | SWP_NOSIZE | SWP_NOACTIVATE | SWP_SHOWWINDOW,
                );
            }
        }
    });
}

fn get_monitor_with_cursor(app_handle: &AppHandle) -> Option<tauri::Monitor> {
    if let Some(mouse_location) = input::get_cursor_position(app_handle) {
        if let Ok(monitors) = app_handle.available_monitors() {
            for monitor in monitors {
                // Tauri's monitor position/size are physical pixels, but enigo
                // may return logical coordinates (confirmed on macOS via
                // NSEvent::mouseLocation; on Windows, GetCursorPos behavior
                // depends on the process DPI-awareness context). Dividing by
                // scale_factor normalizes to logical, which is safe regardless:
                // if enigo returns logical it matches directly, and if it returns
                // physical on a scale=1 monitor the division is a no-op.
                let scale = monitor.scale_factor();
                let pos = PhysicalPosition::new(
                    (monitor.position().x as f64 / scale) as i32,
                    (monitor.position().y as f64 / scale) as i32,
                );
                let size = PhysicalSize::new(
                    (monitor.size().width as f64 / scale) as u32,
                    (monitor.size().height as f64 / scale) as u32,
                );
                if is_mouse_within_monitor(mouse_location, &pos, &size) {
                    return Some(monitor);
                }
            }
        }
    }

    app_handle.primary_monitor().ok().flatten()
}

fn is_mouse_within_monitor(
    mouse_pos: (i32, i32),
    monitor_pos: &PhysicalPosition<i32>,
    monitor_size: &PhysicalSize<u32>,
) -> bool {
    let (mouse_x, mouse_y) = mouse_pos;
    let PhysicalPosition {
        x: monitor_x,
        y: monitor_y,
    } = *monitor_pos;
    let PhysicalSize {
        width: monitor_width,
        height: monitor_height,
    } = *monitor_size;

    mouse_x >= monitor_x
        && mouse_x < (monitor_x + monitor_width as i32)
        && mouse_y >= monitor_y
        && mouse_y < (monitor_y + monitor_height as i32)
}

/// Returns overlay position in logical coordinates (points on macOS).
///
/// Windows anchors to work_area(), which follows the real taskbar (size, side,
/// auto-hide). Elsewhere we use monitor position/size directly: work_area() can
/// return incorrect coordinates on macOS for monitors with negative positions,
/// and OVERLAY_TOP_OFFSET / OVERLAY_BOTTOM_OFFSET account for system chrome.
///
/// We must use LogicalPosition (not PhysicalPosition) because Tauri/tao
/// converts PhysicalPosition using the scale factor of the monitor the window
/// is *currently* on, which is wrong when moving cross-monitor.
fn calculate_overlay_position(
    app_handle: &AppHandle,
    width: f64,
    height: f64,
) -> Option<(f64, f64)> {
    let monitor = get_monitor_with_cursor(app_handle)?;
    let scale = monitor.scale_factor();
    #[cfg(target_os = "windows")]
    let (position, size) = (monitor.work_area().position, monitor.work_area().size);
    #[cfg(not(target_os = "windows"))]
    let (position, size) = (*monitor.position(), *monitor.size());
    let monitor_x = position.x as f64 / scale;
    let monitor_y = position.y as f64 / scale;
    let monitor_width = size.width as f64 / scale;
    let monitor_height = size.height as f64 / scale;

    let settings = settings::get_settings(app_handle);

    let x = monitor_x + (monitor_width - width) / 2.0;
    let y = match settings.overlay_position {
        OverlayPosition::Top => monitor_y + OVERLAY_TOP_OFFSET,
        OverlayPosition::Bottom => monitor_y + monitor_height - height - OVERLAY_BOTTOM_OFFSET,
    };

    Some((x, y))
}

/// Current overlay window size in logical units (points), for repositioning
/// without assuming a fixed size (compact vs. streaming).
fn current_overlay_logical_size(window: &tauri::webview::WebviewWindow) -> Option<(f64, f64)> {
    let size = window.inner_size().ok()?;
    let scale = window.scale_factor().ok()?;
    Some((size.width as f64 / scale, size.height as f64 / scale))
}

/// Creates the recording overlay window and keeps it hidden by default
#[cfg(not(target_os = "macos"))]
pub fn create_recording_overlay(app_handle: &AppHandle) {
    // On Linux (Wayland), monitor detection often fails, but we don't need exact coordinates
    // for Layer Shell as we use anchors. On other platforms, we require a monitor.
    #[cfg(not(target_os = "linux"))]
    {
        let position = calculate_overlay_position(app_handle, OVERLAY_IDLE_WIDTH, OVERLAY_HEIGHT);
        if position.is_none() {
            debug!("Failed to determine overlay position, not creating overlay window");
            return;
        }
    }

    // Position starts unset — update_overlay_position() sets the correct
    // LogicalPosition before the overlay is shown.
    let mut builder = WebviewWindowBuilder::new(
        app_handle,
        "recording_overlay",
        tauri::WebviewUrl::App("src/overlay/index.html".into()),
    )
    .title("Nova — dictée")
    .resizable(false)
    .inner_size(OVERLAY_IDLE_WIDTH, OVERLAY_HEIGHT)
    .shadow(false)
    .maximizable(false)
    .minimizable(false)
    .closable(false)
    .accept_first_mouse(true)
    .decorations(false)
    .always_on_top(true)
    .skip_taskbar(true)
    .transparent(true)
    .focusable(false)
    .focused(false)
    .visible(false);

    if let Some(data_dir) = crate::portable::data_dir() {
        builder = builder.data_directory(data_dir.join("webview"));
    }

    #[allow(unused_variables)]
    match builder.build() {
        Ok(window) => {
            #[cfg(target_os = "linux")]
            {
                // Try to initialize GTK layer shell, ignore errors if compositor doesn't support it
                if init_gtk_layer_shell(&window) {
                    debug!("GTK layer shell initialized for overlay window");
                } else {
                    debug!("GTK layer shell not available, falling back to regular window");
                }
            }

            // La bulle est traversante par défaut (les clics passent vers l'app
            // en dessous). Le veilleur de survol ci-dessous la rend cliquable
            // uniquement quand la souris est au-dessus (pour l'engrenage / annuler).
            // Windows keeps this compact, non-focusable overlay interactive.
            // Toggling click-through from a polling thread caused visible
            // buttons to pass their clicks to the window underneath.
            #[cfg(target_os = "linux")]
            {
                let _ = window.set_ignore_cursor_events(true);
                start_overlay_hover_watcher(app_handle);
            }

            debug!("Recording overlay window created successfully (hidden)");
        }
        Err(e) => {
            debug!("Failed to create recording overlay window: {}", e);
        }
    }
}

/// Creates the recording overlay panel and keeps it hidden by default (macOS)
#[cfg(target_os = "macos")]
pub fn create_recording_overlay(app_handle: &AppHandle) {
    if let Some((x, y)) = calculate_overlay_position(app_handle, OVERLAY_IDLE_WIDTH, OVERLAY_HEIGHT)
    {
        // PanelBuilder creates a Tauri window then converts it to NSPanel.
        // The window remains registered, so get_webview_window() still works.
        match PanelBuilder::<_, RecordingOverlayPanel>::new(app_handle, "recording_overlay")
            .url(WebviewUrl::App("src/overlay/index.html".into()))
            .title("Nova — dictée")
            .position(tauri::Position::Logical(tauri::LogicalPosition { x, y }))
            .level(PanelLevel::Status)
            .size(tauri::Size::Logical(tauri::LogicalSize {
                width: OVERLAY_IDLE_WIDTH,
                height: OVERLAY_HEIGHT,
            }))
            .has_shadow(false)
            .transparent(true)
            .no_activate(true)
            .corner_radius(0.0)
            .style_mask(StyleMask::empty().borderless().nonactivating_panel())
            .with_window(|w| w.decorations(false).transparent(true).focusable(false))
            .collection_behavior(
                CollectionBehavior::new()
                    .can_join_all_spaces()
                    .full_screen_auxiliary(),
            )
            .build()
        {
            Ok(panel) => {
                panel.hide();
            }
            Err(e) => {
                log::error!("Failed to create recording overlay panel: {}", e);
            }
        }
    }
}

/// Compte les affichages de la bulle : un masquage différé n'agit que si rien
/// ne s'est affiché depuis.
static SHOWN: AtomicU64 = AtomicU64::new(0);

fn show_overlay_state(app_handle: &AppHandle, state: &str) {
    // L'état de dictée est diffusé AVANT le test d'affichage : il doit
    // parvenir à la fenêtre principale même lorsque l'overlay est désactivé,
    // sans quoi l'accueil resterait muet pour ces utilisateurs.
    crate::dictation_state::set_from_overlay(app_handle, state);
    // Un nouvel état remplace la carte « après collage » : plus rien à annuler.
    crate::after_paste::forget();

    // Whether the overlay shows at all is governed by overlay_style; position
    // only chooses Top vs Bottom placement.
    let settings = settings::get_settings(app_handle);
    if settings.overlay_style == OverlayStyle::None && state != "capture-error" {
        return;
    }
    SHOWN.fetch_add(1, Ordering::SeqCst);

    // Size the overlay for this state (compact vs. streaming), then position it.
    let (width, height) = overlay_dimensions(state);
    if let Some(overlay_window) = app_handle.get_webview_window("recording_overlay") {
        #[cfg(target_os = "linux")]
        update_gtk_layer_shell_anchors(&overlay_window);

        let size_started = std::time::Instant::now();
        let _ = overlay_window.set_size(tauri::Size::Logical(tauri::LogicalSize { width, height }));
        let size_elapsed = size_started.elapsed();

        let pos_started = std::time::Instant::now();
        let mut set_pos_elapsed = std::time::Duration::ZERO;
        if let Some((x, y)) = calculate_overlay_position(app_handle, width, height) {
            let set_pos_started = std::time::Instant::now();
            let _ = overlay_window
                .set_position(tauri::Position::Logical(tauri::LogicalPosition { x, y }));
            set_pos_elapsed = set_pos_started.elapsed();
        }
        let pos_calc_elapsed = pos_started.elapsed() - set_pos_elapsed;

        let show_started = std::time::Instant::now();
        let _ = overlay_window.show();
        let show_elapsed = show_started.elapsed();

        // On Windows, aggressively re-assert "topmost" in the native Z-order after showing
        #[cfg(target_os = "windows")]
        force_overlay_topmost(&overlay_window);

        let _ = overlay_window.emit("show-overlay", state);
        log::debug!(
            "overlay '{}': set_size={:?} pos_calc={:?} set_pos={:?} show={:?}",
            state,
            size_elapsed,
            pos_calc_elapsed,
            set_pos_elapsed,
            show_elapsed
        );
    }
}

/// Shows the recording overlay window with fade-in animation
pub fn show_recording_overlay(app_handle: &AppHandle) {
    show_overlay_state(app_handle, "recording");
}

/// Explains a cold engine start while microphone capture starts independently.
pub fn show_preparing_overlay(app_handle: &AppHandle) {
    show_overlay_state(app_handle, "preparing");
}

/// Capture errors must surface even when the regular overlay is disabled.
pub fn show_capture_error_overlay(app_handle: &AppHandle) {
    show_overlay_state(app_handle, "capture-error");
}

/// Le serveur n'a pas compris la dictée : rien n'est collé, et la bulle le dit
/// (« parlez un peu plus fort ou plus près du micro »), même quand la bulle est
/// masquée d'ordinaire, comme une erreur de micro.
pub fn show_unclear_overlay(app_handle: &AppHandle) {
    show_overlay_state(app_handle, "capture-error");
    if let Some(window) = app_handle.get_webview_window("recording_overlay") {
        let _ = window.emit("transcription-unclear", ());
    }
}

/// La transcription a échoué : la bulle le dit, au lieu de disparaître. `saved` :
/// l'enregistrement est dans l'historique, d'où la dictée peut être relancée.
pub fn show_transcription_failed_overlay(app_handle: &AppHandle, saved: bool) {
    show_overlay_state(app_handle, "capture-error");
    if let Some(window) = app_handle.get_webview_window("recording_overlay") {
        let _ = window.emit("transcription-failed", saved);
    }
}

/// La carte « après collage » (`after_paste`).
pub fn show_after_paste_overlay(app_handle: &AppHandle) {
    show_overlay_state(app_handle, "after-paste");
}

/// Ce point de l'écran (pixels physiques) est-il dans la bulle ?
#[cfg(target_os = "windows")]
pub fn contains(app: &AppHandle, x: i32, y: i32) -> bool {
    let Some(window) = app.get_webview_window("recording_overlay") else {
        return false;
    };
    match (window.outer_position(), window.outer_size()) {
        (Ok(at), Ok(size)) => {
            x >= at.x && y >= at.y && x < at.x + size.width as i32 && y < at.y + size.height as i32
        }
        _ => false,
    }
}

/// Shows the larger streaming overlay that displays live transcription text
pub fn show_streaming_overlay(app_handle: &AppHandle) {
    show_overlay_state(app_handle, "streaming");
}

/// Shows the transcribing overlay window
pub fn show_transcribing_overlay(app_handle: &AppHandle) {
    show_overlay_state(app_handle, "transcribing");
}

/// Keep the last transcription available when Nova cannot paste it safely.
pub fn show_paste_fallback(app_handle: &AppHandle, text: &str) {
    show_overlay_state(app_handle, "paste-fallback");
    if let Some(window) = app_handle.get_webview_window("recording_overlay") {
        let _ = window.emit("paste-fallback", text);
    }
}

/// Affiche la bulle au repos (mode « toujours affichée »). Rendue au démarrage
/// et après chaque dictée quand `persistent_overlay` est actif.
pub fn show_idle_overlay(app_handle: &AppHandle) {
    show_overlay_state(app_handle, "idle");
}

/// Redimensionne la fenêtre de la bulle au repos : poignée, pilule au survol, ou
/// assez haute pour le menu de choix de Style et la carte de suggestion. On
/// la ré-ancre au bord de l'écran après redimensionnement (ancrage bas → le menu
/// s'étend vers le haut ; ancrage haut → vers le bas).
#[tauri::command]
#[specta::specta]
pub fn set_overlay_menu_height(app: AppHandle, height: f64) -> Result<(), String> {
    if let Some(window) = app.get_webview_window("recording_overlay") {
        let (width, h) = idle_window_size(height);
        let _ = window.set_size(tauri::Size::Logical(tauri::LogicalSize {
            width,
            height: h,
        }));
        if let Some((x, y)) = calculate_overlay_position(&app, width, h) {
            let _ = window.set_position(tauri::Position::Logical(tauri::LogicalPosition { x, y }));
        }
        #[cfg(target_os = "windows")]
        force_overlay_topmost(&window);
    }
    Ok(())
}

/// Taille de la fenêtre au repos pour la hauteur demandée par la bulle : la
/// poignée par défaut, la pilule au survol, le menu ou la suggestion au-delà.
fn idle_window_size(height: f64) -> (f64, f64) {
    if height > OVERLAY_HEIGHT {
        (OVERLAY_MENU_WIDTH, height)
    } else if height >= OVERLAY_HEIGHT {
        (OVERLAY_IDLE_WIDTH, OVERLAY_HEIGHT)
    } else {
        (OVERLAY_HANDLE_WIDTH, OVERLAY_HANDLE_HEIGHT)
    }
}

/// La souris est-elle au-dessus de la bulle ? (coordonnées logiques, comme
/// `get_monitor_with_cursor`). Sert au veilleur de survol pour basculer le
/// click-through.
#[cfg(target_os = "linux")]
fn cursor_over_overlay(app: &AppHandle, window: &tauri::webview::WebviewWindow) -> Option<bool> {
    let (cx, cy) = input::get_cursor_position(app)?;
    let scale = window.scale_factor().ok()?;
    let pos = window.outer_position().ok()?;
    let size = window.outer_size().ok()?;
    let x = pos.x as f64 / scale;
    let y = pos.y as f64 / scale;
    let w = size.width as f64 / scale;
    let h = size.height as f64 / scale;
    // Enigo renvoie des pixels PHYSIQUES : sans la division par le facteur
    // d'échelle, le test de survol ratait dès que Windows est en zoom 125/150 %
    // — la bulle restait traversante et aucun clic n'arrivait jamais.
    let (cx, cy) = (cx as f64 / scale, cy as f64 / scale);
    Some(cx >= x && cx < x + w && cy >= y && cy < y + h)
}

/// Veilleur léger : rend la bulle cliquable seulement quand la souris la
/// survole, sinon traversante (les clics passent vers l'app en dessous). Un
/// seul thread pour la durée de vie de l'app ; ne fait un appel système que sur
/// changement d'état de survol.
#[cfg(target_os = "linux")]
fn start_overlay_hover_watcher(app_handle: &AppHandle) {
    let app = app_handle.clone();
    std::thread::spawn(move || {
        let mut last_interactive: Option<bool> = None;
        loop {
            std::thread::sleep(std::time::Duration::from_millis(25));
            let Some(window) = app.get_webview_window("recording_overlay") else {
                continue;
            };
            // Traversante quand masquée ; sinon interactive uniquement au survol.
            let interactive = if window.is_visible().unwrap_or(false) {
                cursor_over_overlay(&app, &window).unwrap_or(false)
            } else {
                false
            };
            if last_interactive != Some(interactive) {
                let _ = window.set_ignore_cursor_events(!interactive);
                last_interactive = Some(interactive);
            }
        }
    });
}

/// Updates the overlay window position based on current settings
pub fn update_overlay_position(app_handle: &AppHandle) {
    if let Some(overlay_window) = app_handle.get_webview_window("recording_overlay") {
        #[cfg(target_os = "linux")]
        {
            update_gtk_layer_shell_anchors(&overlay_window);
        }

        // Use the window's current size so centering stays correct whether the
        // overlay is in compact or streaming layout.
        let (width, height) = current_overlay_logical_size(&overlay_window)
            .unwrap_or((OVERLAY_IDLE_WIDTH, OVERLAY_HEIGHT));
        if let Some((x, y)) = calculate_overlay_position(app_handle, width, height) {
            let _ = overlay_window
                .set_position(tauri::Position::Logical(tauri::LogicalPosition { x, y }));
        }

        // La position (haut/bas) est aussi lue par le webview pour ancrer la carte
        // au bon bord de la fenêtre. `show-overlay` la synchronise à l'affichage,
        // mais un changement Top↔Bottom pendant que la bulle est déjà visible
        // (mode « toujours affichée », actif par défaut) ne repasse pas par là :
        // sans cet événement, la fenêtre native bouge mais la carte reste ancrée
        // au mauvais bord (décalage / menu du mauvais côté).
        let settings = settings::get_settings(app_handle);
        let position = match settings.overlay_position {
            OverlayPosition::Top => "top",
            OverlayPosition::Bottom => "bottom",
        };
        let _ = overlay_window.emit("overlay-position", position);

        #[cfg(target_os = "windows")]
        force_overlay_topmost(&overlay_window);
    }
}

/// Hides the recording overlay window with fade-out animation
pub fn hide_recording_overlay(app_handle: &AppHandle) {
    // Mode « bulle toujours affichée » : au lieu de masquer, on retourne à
    // l'état de repos (la bulle reste à l'écran avec l'engrenage de Styles).
    let settings = settings::get_settings(app_handle);
    if settings.persistent_overlay && settings.overlay_style != OverlayStyle::None {
        show_overlay_state(app_handle, "idle");
        return;
    }

    // Masquer l'overlay, c'est revenir au repos — y compris quand la fenêtre
    // n'existe pas ou que l'overlay est désactivé.
    crate::dictation_state::set(
        app_handle,
        crate::dictation_state::DictationState::Idle,
        None,
    );

    // Always hide the overlay regardless of settings - if setting was changed while recording,
    // we still want to hide it properly
    if let Some(overlay_window) = app_handle.get_webview_window("recording_overlay") {
        let shown = SHOWN.load(Ordering::SeqCst);
        // Emit event to trigger fade-out animation
        let _ = overlay_window.emit("hide-overlay", ());
        // Hide the window after a short delay to allow animation to complete
        let window_clone = overlay_window.clone();
        std::thread::spawn(move || {
            std::thread::sleep(std::time::Duration::from_millis(300));
            // Une dictée relancée entre-temps garde sa bulle.
            if SHOWN.load(Ordering::SeqCst) == shown {
                let _ = window_clone.hide();
            }
        });
    }
}

// Cached "overlay is enabled" flag, kept in sync with overlay_style. Avoids
// reading the Tauri store on every audio callback (~24 Hz during recording).
// Defaults to false so the audio path doesn't emit until lib.rs::setup
// populates the cache from initial settings.
static OVERLAY_ENABLED: AtomicBool = AtomicBool::new(false);

/// Update the cached overlay-enabled flag. Called from `lib.rs` at
/// startup after settings load, and from `change_overlay_style_setting`
/// whenever the user changes whether the overlay is shown.
pub fn update_overlay_enabled_cache(enabled: bool) {
    OVERLAY_ENABLED.store(enabled, Ordering::Relaxed);
}

pub fn emit_levels(app_handle: &AppHandle, levels: &[f32]) {
    // Skip emission when the overlay is disabled. The recording_overlay
    // window is created at boot regardless of overlay_style, so without this
    // guard a hidden overlay's WebKit subprocess still
    // processes every event. Each event drives some kind of WebKit
    // C++ allocation that accumulates without bound (mechanism not
    // directly characterized; see issue #1279 for the investigation).
    // For users with `overlay_style: none` (the Linux default) this skip
    // eliminates the upstream driver of that accumulation.
    if !OVERLAY_ENABLED.load(Ordering::Relaxed) {
        return;
    }

    // Throttle to ~30 FPS. Even with the overlay enabled, the raw audio
    // callback fires far faster than the UI needs; capping emission rate
    // cuts the per-frame `eval_script`/IPC volume that drives the wry
    // memory growth in issue #1279 (upstream tauri-apps/wry#1489).
    let now = SystemTime::now()
        .duration_since(UNIX_EPOCH)
        .unwrap_or_default()
        .as_millis() as u64;
    let last = LAST_MIC_LEVEL_EMIT.load(Ordering::Relaxed);
    if now.saturating_sub(last) < EMIT_THROTTLE_MS {
        return;
    }
    LAST_MIC_LEVEL_EMIT.store(now, Ordering::Relaxed);

    // Target only the overlay window. In Tauri 2 both `AppHandle::emit`
    // and `WebviewWindow::emit` broadcast to all webviews; Tauri's
    // listener filter then skips webviews with no registered listener
    // for the event, so the settings webview never received `mic-level`.
    // But the previous dual-call pattern still produced two `eval_script`
    // calls to the overlay per audio callback (one from each .emit()).
    // `emit_to` with the overlay's window label produces a single
    // eval_script call per callback, cutting the per-callback WebKit
    // dispatch work in half.
    let _ = app_handle.emit_to("recording_overlay", "mic-level", levels);
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn compact_states_use_their_visible_footprint() {
        // Au repos, la bulle n'est qu'une fine poignée : la pilule entière
        // masquait le bas des applications (champ de saisie, boutons).
        assert_eq!(overlay_dimensions("idle"), (48.0, 14.0));
        assert_eq!(overlay_dimensions("recording"), (142.0, 68.0));
        assert_eq!(overlay_dimensions("preparing"), (226.0, 48.0));
        assert_eq!(overlay_dimensions("transcribing"), (226.0, 48.0));
        assert_eq!(overlay_dimensions("processing"), (226.0, 48.0));
        assert_eq!(overlay_dimensions("after-paste"), (340.0, 48.0));
    }

    #[test]
    fn the_idle_window_grows_only_when_asked() {
        // Poignée par défaut ; pilule au survol ; menu ou suggestion au besoin.
        assert_eq!(idle_window_size(0.0), (48.0, 14.0));
        assert_eq!(idle_window_size(14.0), (48.0, 14.0));
        assert_eq!(idle_window_size(48.0), (124.0, 48.0));
        assert_eq!(idle_window_size(230.0), (232.0, 230.0));
    }

    #[test]
    fn expanded_states_keep_their_existing_footprint() {
        assert_eq!(overlay_dimensions("streaming"), (400.0, 126.0));
        assert_eq!(overlay_dimensions("paste-fallback"), (400.0, 126.0));
    }
}
