use crate::actions::process_transcription_output;
use crate::managers::{
    history::{HistoryManager, PaginatedHistory},
    transcription::TranscriptionManager,
};
use serde::Serialize;
use specta::Type;
use std::sync::Arc;
use tauri::{AppHandle, State};

/// Copie un texte avec sa mise en forme : une fiche de révision copiée arrive
/// dans Word ou OneNote avec de vrais titres et de vraies listes, et en texte
/// simple partout ailleurs (`rich_paste`).
#[tauri::command]
#[specta::specta]
pub fn copy_formatted_text(app: AppHandle, text: String) -> Result<(), String> {
    crate::clipboard::write_block(&app, &text)
}

/// Un terme qu'une correction de l'élève propose au vocabulaire : ce qu'il a
/// écrit, à la place de ce que le moteur avait transcrit.
#[derive(Debug, Clone, Serialize, Type)]
pub struct LearnableTerm {
    pub expected: String,
    pub heard: String,
}

/// L'élève corrige une dictée de l'historique.
///
/// La correction remplace le texte de l'entrée, et ce qu'il a corrigé est
/// renvoyé comme **proposition** de vocabulaire — voir
/// `voice_calibration::corrected_terms` pour ce qui peut s'apprendre et ce qui
/// ne s'apprend jamais. Rien n'est ajouté au vocabulaire ici : l'écran le
/// demande à l'élève.
#[tauri::command]
#[specta::specta]
pub async fn correct_history_entry(
    history_manager: State<'_, Arc<HistoryManager>>,
    id: i64,
    corrected_text: String,
) -> Result<Vec<LearnableTerm>, String> {
    let corrected = corrected_text.trim().to_string();
    if corrected.is_empty() {
        return Err("the corrected text is empty".to_string());
    }
    let entry = history_manager
        .get_entry_by_id(id)
        .await
        .map_err(|e| e.to_string())?
        .ok_or_else(|| format!("History entry {} not found", id))?;
    // L'élève corrige ce qu'il voit : la version mise au propre quand il y en a une.
    let (transcription, polished, terms) = match entry.post_processed_text {
        Some(shown) if !shown.trim().is_empty() => {
            let terms = crate::voice_calibration::corrected_terms(&shown, &corrected);
            (entry.transcription_text, Some(corrected), terms)
        }
        _ => {
            let terms =
                crate::voice_calibration::corrected_terms(&entry.transcription_text, &corrected);
            (corrected, None, terms)
        }
    };
    history_manager
        .update_transcription(id, transcription, polished, entry.post_process_prompt)
        .map_err(|e| e.to_string())?;
    Ok(terms
        .into_iter()
        .map(|term| LearnableTerm {
            expected: term.expected,
            heard: term.heard,
        })
        .collect())
}

/// Réécrit une dictée passée dans un autre Style. Le texte transcrit reste : seule
/// la version mise au propre change.
#[tauri::command]
#[specta::specta]
pub async fn restyle_history_entry(
    app: AppHandle,
    history_manager: State<'_, Arc<HistoryManager>>,
    id: i64,
    style_id: String,
) -> Result<(), String> {
    let entry = history_manager
        .get_entry_by_id(id)
        .await
        .map_err(|e| e.to_string())?
        .ok_or_else(|| format!("History entry {} not found", id))?;
    let (text, style) =
        crate::actions::write_in_style(&app, &entry.transcription_text, &style_id).await?;
    history_manager
        .update_transcription(id, entry.transcription_text, Some(text), Some(style))
        .map(|_| ())
        .map_err(|e| e.to_string())
}

/// Met un texte dans un Style, pour la transcription d'un fichier.
#[tauri::command]
#[specta::specta]
pub async fn format_text_in_style(
    app: AppHandle,
    text: String,
    style_id: String,
) -> Result<String, String> {
    crate::actions::write_in_style(&app, &text, &style_id)
        .await
        .map(|(text, _)| text)
}

#[tauri::command]
#[specta::specta]
pub async fn get_history_entries(
    _app: AppHandle,
    history_manager: State<'_, Arc<HistoryManager>>,
    cursor: Option<i64>,
    limit: Option<usize>,
) -> Result<PaginatedHistory, String> {
    history_manager
        .get_history_entries(cursor, limit)
        .await
        .map_err(|e| e.to_string())
}

#[tauri::command]
#[specta::specta]
pub async fn toggle_history_entry_saved(
    _app: AppHandle,
    history_manager: State<'_, Arc<HistoryManager>>,
    id: i64,
) -> Result<(), String> {
    history_manager
        .toggle_saved_status(id)
        .await
        .map_err(|e| e.to_string())
}

#[tauri::command]
#[specta::specta]
pub async fn get_audio_file_path(
    _app: AppHandle,
    history_manager: State<'_, Arc<HistoryManager>>,
    file_name: String,
) -> Result<String, String> {
    let path = history_manager.get_audio_file_path(&file_name);
    path.to_str()
        .ok_or_else(|| "Invalid file path".to_string())
        .map(|s| s.to_string())
}

#[tauri::command]
#[specta::specta]
pub async fn delete_history_entry(
    _app: AppHandle,
    history_manager: State<'_, Arc<HistoryManager>>,
    id: i64,
) -> Result<(), String> {
    history_manager
        .delete_entry(id)
        .await
        .map_err(|e| e.to_string())
}

#[tauri::command]
#[specta::specta]
pub async fn retry_history_entry_transcription(
    app: AppHandle,
    history_manager: State<'_, Arc<HistoryManager>>,
    transcription_manager: State<'_, Arc<TranscriptionManager>>,
    id: i64,
) -> Result<(), String> {
    let entry = history_manager
        .get_entry_by_id(id)
        .await
        .map_err(|e| e.to_string())?
        .ok_or_else(|| format!("History entry {} not found", id))?;

    let audio_path = history_manager.get_audio_file_path(&entry.file_name);
    let samples = crate::audio_toolkit::read_wav_samples(&audio_path)
        .map_err(|e| format!("Failed to load audio: {}", e))?;

    if samples.is_empty() {
        return Err("Recording has no audio samples".to_string());
    }

    transcription_manager.initiate_model_load();

    let tm = Arc::clone(&transcription_manager);
    let transcription = tauri::async_runtime::spawn_blocking(move || tm.transcribe(samples))
        .await
        .map_err(|e| format!("Transcription task panicked: {}", e))?
        .map_err(|e| e.to_string())?;

    if transcription.is_empty() {
        return Err("Recording contains no speech".to_string());
    }

    // Rejeu d'historique : pas de détection auto (on ne re-lit pas la fenêtre).
    // Rejouée sur le poste : en édition Organisation, jamais reformulée ici.
    let post_process = crate::actions::local_rewrite_allowed(
        crate::commands::organization::is_organization_enabled(&app),
        false,
        entry.post_process_requested,
    );
    let processed =
        process_transcription_output(&app, &transcription, post_process, None, false).await;
    history_manager
        .update_transcription(
            id,
            transcription,
            processed.post_processed_text,
            processed.post_process_prompt,
        )
        .map(|_| ())
        .map_err(|e| e.to_string())
}

#[tauri::command]
#[specta::specta]
pub async fn update_history_limit(
    app: AppHandle,
    history_manager: State<'_, Arc<HistoryManager>>,
    limit: usize,
) -> Result<(), String> {
    let mut settings = crate::settings::get_settings(&app);
    settings.history_limit = limit;
    crate::settings::write_settings(&app, settings);

    history_manager
        .cleanup_old_entries()
        .map_err(|e| e.to_string())?;

    Ok(())
}

#[tauri::command]
#[specta::specta]
pub async fn update_recording_retention_period(
    app: AppHandle,
    history_manager: State<'_, Arc<HistoryManager>>,
    period: String,
) -> Result<(), String> {
    use crate::settings::RecordingRetentionPeriod;

    let retention_period = match period.as_str() {
        "never" => RecordingRetentionPeriod::Never,
        "preserve_limit" => RecordingRetentionPeriod::PreserveLimit,
        "days3" => RecordingRetentionPeriod::Days3,
        "weeks2" => RecordingRetentionPeriod::Weeks2,
        "months3" => RecordingRetentionPeriod::Months3,
        _ => return Err(format!("Invalid retention period: {}", period)),
    };

    let mut settings = crate::settings::get_settings(&app);
    settings.recording_retention_period = retention_period;
    crate::settings::write_settings(&app, settings);

    history_manager
        .cleanup_old_entries()
        .map_err(|e| e.to_string())?;

    Ok(())
}
