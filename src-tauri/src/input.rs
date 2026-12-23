use enigo::{Enigo, Key, Keyboard, Mouse, Settings};
use std::sync::Mutex;
use tauri::{AppHandle, Manager};

#[cfg(target_os = "windows")]
use std::sync::atomic::{AtomicIsize, Ordering};

#[cfg(target_os = "windows")]
static LAST_TEXT_TARGET: AtomicIsize = AtomicIsize::new(0);

/// Remember the foreground window before Nova displays any recording UI. Since
/// the overlay is non-activating, its caret normally remains the insertion
/// point; this handle is a recovery path if focus changes while processing.
pub fn remember_text_target() {
    #[cfg(target_os = "windows")]
    unsafe {
        use windows::Win32::UI::WindowsAndMessaging::GetForegroundWindow;
        let window = GetForegroundWindow();
        LAST_TEXT_TARGET.store(window.0 as isize, Ordering::Relaxed);
    }
}

/// The window `restore_text_target` would bring back, as a raw handle.
pub fn text_target() -> isize {
    #[cfg(target_os = "windows")]
    return LAST_TEXT_TARGET.load(Ordering::Relaxed);
    #[cfg(not(target_os = "windows"))]
    0
}

pub fn set_text_target(_window: isize) {
    #[cfg(target_os = "windows")]
    LAST_TEXT_TARGET.store(_window, Ordering::Relaxed);
}

/// Restore the window that owned the caret when dictation started. Returns
/// `true` ONLY when the captured target is genuinely the foreground window at
/// return time — either because focus never left it, or because we brought it
/// back and CONFIRMED it. Returns `false` when the window is gone or when the
/// foreground can't be safely restored to the captured target; the caller then
/// degrades to the copy-to-clipboard paste-fallback rather than typing into
/// whatever unrelated window happens to be in front.
///
/// The confirmation matters: `SetForegroundWindow` can return `TRUE` while the
/// foreground did NOT actually change (Windows foreground-lock rules), so its
/// boolean alone is not proof. We re-read `GetForegroundWindow` after the call
/// and only trust an equality check. All defensive («jamais de plantage»): any
/// Win32 hiccup ends in `false`, i.e. the safe clipboard fallback.
pub fn restore_text_target() -> bool {
    #[cfg(target_os = "windows")]
    unsafe {
        use windows::Win32::Foundation::HWND;
        use windows::Win32::UI::WindowsAndMessaging::{
            GetForegroundWindow, IsWindow, SetForegroundWindow,
        };

        let raw = LAST_TEXT_TARGET.load(Ordering::Relaxed);
        if raw == 0 {
            return false;
        }
        let target = HWND(raw as *mut core::ffi::c_void);
        if !IsWindow(Some(target)).as_bool() {
            return false;
        }
        // Fast path: focus never left the captured target — nothing to restore.
        if GetForegroundWindow() == target {
            return true;
        }

        // Focus drifted while we were transcribing/reformulating. Try to bring
        // the captured target back, then VERIFY it actually became foreground
        // (poll briefly — the switch is not always instantaneous). We never
        // return `true` on the strength of `SetForegroundWindow`'s return value
        // alone: only a confirmed equality lets us paste.
        let _ = SetForegroundWindow(target);
        // 150 ms ne suffisaient pas toujours : « Collage impossible » sur une
        // dictée courte (n° 8 ter, 20/10). Jusqu'à 500 ms, avec une seconde
        // demande à mi-chemin.
        for attempt in 0..20 {
            std::thread::sleep(std::time::Duration::from_millis(25));
            if GetForegroundWindow() == target {
                return true;
            }
            if attempt == 8 {
                let _ = SetForegroundWindow(target);
            }
        }
        // Couldn't confirm the target is in front → refuse to paste into the
        // wrong window; the caller falls back to the clipboard overlay.
        false
    }

    #[cfg(not(target_os = "windows"))]
    true
}

/// Wrapper for Enigo to store in Tauri's managed state.
/// Enigo is wrapped in a Mutex since it requires mutable access.
pub struct EnigoState(pub Mutex<Enigo>);

impl EnigoState {
    pub fn new() -> Result<Self, String> {
        let enigo = Enigo::new(&Settings::default())
            .map_err(|e| format!("Failed to initialize Enigo: {}", e))?;
        Ok(Self(Mutex::new(enigo)))
    }
}

/// Get the current mouse cursor position using the managed Enigo instance.
/// Returns None if the state is not available or if getting the location fails.
pub fn get_cursor_position(app_handle: &AppHandle) -> Option<(i32, i32)> {
    let enigo_state = app_handle.try_state::<EnigoState>()?;
    let enigo = enigo_state.0.lock().ok()?;
    enigo.location().ok()
}

/// Sends a Ctrl+V or Cmd+V paste command using platform-specific virtual key codes.
/// This ensures the paste works regardless of keyboard layout (e.g., Russian, AZERTY, DVORAK).
/// Note: On Wayland, this may not work - callers should check for Wayland and use alternative methods.
pub fn send_paste_ctrl_v(enigo: &mut Enigo) -> Result<(), String> {
    // Platform-specific key definitions
    #[cfg(target_os = "macos")]
    let (modifier_key, v_key_code) = (Key::Meta, Key::Other(9));
    #[cfg(target_os = "windows")]
    let (modifier_key, v_key_code) = (Key::Control, Key::Other(0x56)); // VK_V
    #[cfg(target_os = "linux")]
    let (modifier_key, v_key_code) = (Key::Control, Key::Unicode('v'));

    // Press modifier + V
    enigo
        .key(modifier_key, enigo::Direction::Press)
        .map_err(|e| format!("Failed to press modifier key: {}", e))?;
    enigo
        .key(v_key_code, enigo::Direction::Click)
        .map_err(|e| format!("Failed to click V key: {}", e))?;

    std::thread::sleep(std::time::Duration::from_millis(100));

    enigo
        .key(modifier_key, enigo::Direction::Release)
        .map_err(|e| format!("Failed to release modifier key: {}", e))?;

    Ok(())
}

/// Sends Ctrl+Z / Cmd+Z, to take back the dictation Nova just pasted.
/// `VK_Z` names the letter, not the position: AZERTY needs no special case.
pub fn send_undo(enigo: &mut Enigo) -> Result<(), String> {
    #[cfg(target_os = "macos")]
    let (modifier_key, z_key) = (Key::Meta, Key::Unicode('z'));
    #[cfg(target_os = "windows")]
    let (modifier_key, z_key) = (Key::Control, Key::Other(0x5A)); // VK_Z
    #[cfg(target_os = "linux")]
    let (modifier_key, z_key) = (Key::Control, Key::Unicode('z'));

    enigo
        .key(modifier_key, enigo::Direction::Press)
        .map_err(|e| format!("Failed to press modifier key: {}", e))?;
    let clicked = enigo
        .key(z_key, enigo::Direction::Click)
        .map_err(|e| format!("Failed to click Z key: {}", e));
    std::thread::sleep(std::time::Duration::from_millis(100));
    enigo
        .key(modifier_key, enigo::Direction::Release)
        .map_err(|e| format!("Failed to release modifier key: {}", e))?;
    clicked
}

/// Sends a Ctrl+C or Cmd+C copy command using platform-specific virtual key codes.
///
/// Mirrors [`send_paste_ctrl_v`] exactly — same key-code strategy (layout
/// independent), same press/click/release sequence, same inter-key delay — so
/// the two behave identically across keyboard layouts.
///
/// Used only by the Nova Commands selection capture (`nova_commands.rs`); the
/// dictation pipeline never sends a copy keystroke.
pub fn send_copy_ctrl_c(enigo: &mut Enigo) -> Result<(), String> {
    #[cfg(target_os = "macos")]
    let (modifier_key, c_key_code) = (Key::Meta, Key::Other(8)); // kVK_ANSI_C
    #[cfg(target_os = "windows")]
    let (modifier_key, c_key_code) = (Key::Control, Key::Other(0x43)); // VK_C
    #[cfg(target_os = "linux")]
    let (modifier_key, c_key_code) = (Key::Control, Key::Unicode('c'));

    enigo
        .key(modifier_key, enigo::Direction::Press)
        .map_err(|e| format!("Failed to press modifier key: {}", e))?;
    enigo
        .key(c_key_code, enigo::Direction::Click)
        .map_err(|e| format!("Failed to click C key: {}", e))?;

    std::thread::sleep(std::time::Duration::from_millis(100));

    enigo
        .key(modifier_key, enigo::Direction::Release)
        .map_err(|e| format!("Failed to release modifier key: {}", e))?;

    Ok(())
}

/// Sends a Ctrl+Shift+V paste command.
/// This is commonly used in terminal applications on Linux to paste without formatting.
/// Note: On Wayland, this may not work - callers should check for Wayland and use alternative methods.
pub fn send_paste_ctrl_shift_v(enigo: &mut Enigo) -> Result<(), String> {
    // Platform-specific key definitions
    #[cfg(target_os = "macos")]
    let (modifier_key, v_key_code) = (Key::Meta, Key::Other(9)); // Cmd+Shift+V on macOS
    #[cfg(target_os = "windows")]
    let (modifier_key, v_key_code) = (Key::Control, Key::Other(0x56)); // VK_V
    #[cfg(target_os = "linux")]
    let (modifier_key, v_key_code) = (Key::Control, Key::Unicode('v'));

    // Press Ctrl/Cmd + Shift + V
    enigo
        .key(modifier_key, enigo::Direction::Press)
        .map_err(|e| format!("Failed to press modifier key: {}", e))?;
    enigo
        .key(Key::Shift, enigo::Direction::Press)
        .map_err(|e| format!("Failed to press Shift key: {}", e))?;
    enigo
        .key(v_key_code, enigo::Direction::Click)
        .map_err(|e| format!("Failed to click V key: {}", e))?;

    std::thread::sleep(std::time::Duration::from_millis(100));

    enigo
        .key(Key::Shift, enigo::Direction::Release)
        .map_err(|e| format!("Failed to release Shift key: {}", e))?;
    enigo
        .key(modifier_key, enigo::Direction::Release)
        .map_err(|e| format!("Failed to release modifier key: {}", e))?;

    Ok(())
}

/// Sends a Shift+Insert paste command (Windows and Linux only).
/// This is more universal for terminal applications and legacy software.
/// Note: On Wayland, this may not work - callers should check for Wayland and use alternative methods.
pub fn send_paste_shift_insert(enigo: &mut Enigo) -> Result<(), String> {
    #[cfg(target_os = "windows")]
    let insert_key_code = Key::Other(0x2D); // VK_INSERT
    #[cfg(not(target_os = "windows"))]
    let insert_key_code = Key::Other(0x76); // XK_Insert (keycode 118 / 0x76, also used as fallback)

    // Press Shift + Insert
    enigo
        .key(Key::Shift, enigo::Direction::Press)
        .map_err(|e| format!("Failed to press Shift key: {}", e))?;
    enigo
        .key(insert_key_code, enigo::Direction::Click)
        .map_err(|e| format!("Failed to click Insert key: {}", e))?;

    std::thread::sleep(std::time::Duration::from_millis(100));

    enigo
        .key(Key::Shift, enigo::Direction::Release)
        .map_err(|e| format!("Failed to release Shift key: {}", e))?;

    Ok(())
}

/// Pastes text directly using the enigo text method.
/// This tries to use system input methods if possible, otherwise simulates keystrokes one by one.
pub fn paste_text_direct(enigo: &mut Enigo, text: &str) -> Result<(), String> {
    enigo
        .text(text)
        .map_err(|e| format!("Failed to send text directly: {}", e))?;

    Ok(())
}
