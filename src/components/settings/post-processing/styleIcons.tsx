import React from "react";
import {
  ClipboardList,
  Feather,
  ListCollapse,
  MessageSquare,
  MessageSquareText,
  Mic,
  NotebookPen,
  PencilLine,
  Sparkles,
  WandSparkles,
  type IconType,
} from "@/components/icons/iconsax";
import { styleColor } from "@/lib/styleColors";

const ICONS: Record<string, IconType> = {
  auto: Sparkles,
  nova_style_everyday: PencilLine,
  nova_style_course_notes: NotebookPen,
  nova_style_email: MessageSquareText,
  nova_style_messages: MessageSquare,
  nova_style_prompt: WandSparkles,
  nova_style_todo: ClipboardList,
  nova_style_notes: ListCollapse,
  nova_style_voice_to_text: Mic,
};

/** Le repère d'un Style : son icône foncée, sur sa couleur. */
export const StyleBadge: React.FC<{ id: string; size?: number }> = ({
  id,
  size = 38,
}) => {
  const Icon = ICONS[id] ?? Feather;
  return (
    <span
      aria-hidden="true"
      className="flex shrink-0 items-center justify-center rounded-[30%] text-[#0e1628] shadow-[inset_0_0_0_1px_rgba(255,255,255,.55)]"
      style={{ width: size, height: size, background: styleColor(id) }}
    >
      <Icon size={size * 0.52} />
    </span>
  );
};
