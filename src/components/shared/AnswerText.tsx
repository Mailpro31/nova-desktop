import React from "react";
import ReactMarkdown, { type Components } from "react-markdown";

import { displayMarkdown } from "@/lib/answerLayout";

const Heading: Components["h1"] = ({ children }) => (
  <p>
    <strong>{children}</strong>
  </p>
);

/** Une réponse d'IA, mise en page pour être lue sans effort : voir `answerLayout`. */
const AnswerText: React.FC<{ text: string; className?: string }> = ({
  text,
  className = "text-[15px]",
}) => (
  // La réponse garde le sens de sa langue, pas celui de l'application.
  <div
    dir="auto"
    className={`select-text break-words text-start leading-[1.6] text-text ${className} [&_li>p]:inline [&_li]:mt-[0.55em] [&_li]:ps-1 [&_li]:marker:font-semibold [&_li]:marker:text-accent [&_ol]:list-decimal [&_ol]:ps-[1.9em] [&_strong]:font-bold [&_ul]:list-disc [&_ul]:ps-[1.2em] [&>*+*]:mt-[0.75em] [&>*>li:first-child]:mt-0`}
  >
    <ReactMarkdown
      allowedElements={[
        "p",
        "strong",
        "em",
        "ul",
        "ol",
        "li",
        "br",
        "code",
        "h1",
        "h2",
        "h3",
        "h4",
      ]}
      components={{ h1: Heading, h2: Heading, h3: Heading, h4: Heading }}
      unwrapDisallowed
    >
      {displayMarkdown(text)}
    </ReactMarkdown>
  </div>
);

export default AnswerText;
