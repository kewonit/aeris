// Scope lettering is typed in capitals, as real consoles are; no class does it.
"use client";

import { useImperativeHandle, useRef, useState } from "react";

export type PreviewAreaHandle = {
  focus: () => void;
  clear: () => void;
};

export type PreviewAreaProps = {
  ref?: React.Ref<PreviewAreaHandle>;
  /** The system's answer to the last entry, e.g. "ILL TRK". */
  response: string | null;
  /** What an armed tool waits for, e.g. "RBL: PICK THE FIRST POINT"; shown over the response. */
  armedHint: string | null;
  onSubmit: (text: string) => void;
  /** Escape on an empty entry: the scope cancels whatever is armed or selected. */
  onEscape: () => void;
  className?: string;
};

const MAX_ENTRY = 8;

/**
 * The preview area under the status area: the last response, then the
 * entry line. Typing a callsign or squawk and pressing Enter sends it,
 * as a controller's keyboard entry echoes here before it executes.
 */
export function PreviewArea({ ref, response, armedHint, onSubmit, onEscape, className = "" }: PreviewAreaProps) {
  const [text, setText] = useState("");
  const inputRef = useRef<HTMLInputElement>(null);

  useImperativeHandle(
    ref,
    () => ({
      focus: () => inputRef.current?.focus(),
      clear: () => setText(""),
    }),
    [],
  );

  const message = armedHint ?? response;

  return (
    <section
      aria-label="Preview area"
      className={`scope-preview scope-text ${className}`}
      data-blank={!message && !text ? "" : undefined}
    >
      <p
        role="status"
        className={`scope-preview-line ${armedHint ? "scope-tone-caution" : "scope-tone-list"}`}
      >
        {/* A blank line keeps the entry from jumping when a response clears. */}
        {message ?? " "}
      </p>
      <input
        ref={inputRef}
        type="text"
        value={text}
        onChange={(event) => setText(event.target.value.toUpperCase().slice(0, MAX_ENTRY))}
        onKeyDown={(event) => {
          if (event.key === "Enter") {
            event.preventDefault();
            event.stopPropagation();
            onSubmit(text);
            setText("");
          } else if (event.key === "Escape") {
            event.preventDefault();
            event.stopPropagation();
            if (text) setText("");
            else onEscape();
          }
        }}
        aria-label="Type a callsign or squawk, then Enter"
        autoCapitalize="characters"
        autoComplete="off"
        autoCorrect="off"
        spellCheck={false}
        enterKeyHint="go"
        maxLength={MAX_ENTRY}
        className="scope-preview-entry scope-tone-list"
      />
    </section>
  );
}
