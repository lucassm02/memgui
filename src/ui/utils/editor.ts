import { HighlightStyle, syntaxHighlighting } from "@codemirror/language";
import { EditorView } from "@codemirror/view";
import { tags } from "@lezer/highlight";

/** Follows the CSS variables of the app, so it serves both light and dark. */
export const editorTheme = [
  EditorView.theme({
    "&": {
      backgroundColor: "transparent",
      color: "var(--fg)",
      fontSize: "12px",
      height: "100%"
    },
    "&.cm-focused": { outline: "none" },
    ".cm-scroller": {
      fontFamily: '"JetBrains Mono Variable", ui-monospace, monospace',
      lineHeight: "20px"
    },
    ".cm-content": { caretColor: "var(--fg)", padding: "8px 0" },
    ".cm-line": { padding: "0 12px" },
    ".cm-cursor": { borderLeftColor: "var(--fg)" },
    ".cm-placeholder": { color: "var(--muted)" },
    ".cm-gutters": {
      backgroundColor: "transparent",
      color: "var(--muted)",
      border: "none"
    },
    "&.cm-focused > .cm-scroller > .cm-selectionLayer .cm-selectionBackground, .cm-selectionBackground":
      { backgroundColor: "var(--focus)" },
    ".cm-activeLineGutter": {
      backgroundColor: "transparent",
      color: "var(--fg)"
    },
    ".cm-panels, .cm-tooltip": {
      backgroundColor: "var(--dialog)",
      color: "var(--fg)",
      border: "1px solid var(--edge)"
    },
    "&.cm-focused .cm-matchingBracket": {
      backgroundColor: "var(--selected)"
    }
  }),
  syntaxHighlighting(
    HighlightStyle.define([
      { tag: [tags.keyword, tags.tagName], color: "var(--keyword)" },
      { tag: [tags.string, tags.regexp], color: "var(--ok)" },
      { tag: [tags.number, tags.atom, tags.bool], color: "var(--number)" },
      { tag: [tags.propertyName, tags.typeName], color: "var(--link)" },
      { tag: tags.comment, color: "var(--muted)" }
    ])
  )
];
