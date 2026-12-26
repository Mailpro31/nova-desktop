//! Notes structurées — des notes brutes rangées selon leur type.
//!
//! La structure est écrite par le serveur (`/api/structured-notes`). Le poste ne
//! reçoit jamais de consigne de l'interface : seulement un type connu.

/// Les cinq types et leurs sections, dans l'ordre. Identiques au serveur.
pub const NOTE_TYPES: [(&str, &[&str]); 5] = [
    (
        "meeting",
        &[
            "Summary",
            "Decisions",
            "Action items (owner and deadline when stated)",
            "Open questions",
        ],
    ),
    (
        "lecture",
        &[
            "Summary",
            "Key concepts",
            "Definitions and formulas",
            "Examples",
            "Questions to review",
        ],
    ),
    (
        "observation",
        &["Observation", "Hypothesis", "Method", "Result", "Action"],
    ),
    (
        "ideas",
        &["Ideas", "Why they matter", "Open questions", "Next steps"],
    ),
    ("free", &["Summary", "Key points", "Details", "Next steps"]),
];

/// La consigne d'un type, ou `None` si le type est inconnu.
pub fn instruction(note_type: &str, member_instruction: &str) -> Option<String> {
    let (_, sections) = NOTE_TYPES.iter().find(|(id, _)| *id == note_type)?;
    let mut text = format!(
        "Organize the raw notes into these sections, in this order: {}. \
         Give each section a short heading and use bullet points inside it. Omit a \
         section that has nothing to put in it. Keep every fact, number, name and \
         date exactly as written, never invent anything, and mark what is unclear \
         as uncertain. Write in the same language as the notes.",
        sections.join(", ")
    );
    let extra = member_instruction.trim();
    if !extra.is_empty() {
        text.push_str("\nAdditional instruction: ");
        text.push_str(extra);
    }
    Some(text)
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn each_type_has_its_own_sections() {
        let meeting = instruction("meeting", "").unwrap();
        assert!(meeting.contains("Decisions"));
        assert!(meeting.contains("Action items"));
        let lecture = instruction("lecture", "").unwrap();
        assert!(lecture.contains("Key concepts"));
        let observation = instruction("observation", "").unwrap();
        assert!(observation.contains("Hypothesis"));
        let all: std::collections::HashSet<String> = NOTE_TYPES
            .iter()
            .map(|(id, _)| instruction(id, "").unwrap())
            .collect();
        assert_eq!(all.len(), NOTE_TYPES.len());
    }

    #[test]
    fn every_instruction_keeps_facts_and_language() {
        for (id, _) in NOTE_TYPES {
            let text = instruction(id, "").unwrap();
            assert!(text.contains("never invent"));
            assert!(text.contains("same language"));
        }
    }

    #[test]
    fn an_unknown_type_has_no_instruction() {
        assert!(instruction("poem", "").is_none());
    }

    #[test]
    fn the_member_instruction_is_added_after_the_structure() {
        let text = instruction("free", "  put dates in bold ").unwrap();
        assert!(text.contains("Summary"));
        assert!(text.ends_with("Additional instruction: put dates in bold"));
    }
}
